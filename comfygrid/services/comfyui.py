import asyncio
import json
import logging
import os
import re
import secrets
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from queue import Queue
from typing import Literal
from urllib.parse import urlparse, urlunparse

import httpx
import toml
import websockets
from fastapi import FastAPI, HTTPException

from comfygrid.services.model_paths import ModelPaths
from comfygrid.schemas.setup import WorkspaceInfo

INSTALL_CONFIG = toml.load(Path("config", "install.toml"))

logger = logging.getLogger(__name__)

ANSI_ESCAPE = re.compile(r'\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])')

DEFAULT_COMFYUI_PORT = 8188


def strip_ansi(text: str) -> str:
    """Remove ANSI escape codes from text"""
    return ANSI_ESCAPE.sub('', text)


def rel_to_abs(base_path: str, path: str) -> str:
    if path is None:
        raise ValueError("path is None")
    if os.path.isabs(path):
        return path
    return os.path.abspath(Path(base_path, path))


class ComfyUIService:
    _instance = None

    proc = None
    url = None
    started: bool = False
    mode: Literal["launch", "connect"] | None = None
    comfyui_path: str = ""
    python_path: str = ""
    comfyui_port: int = DEFAULT_COMFYUI_PORT
    connect_host: str = "127.0.0.1"
    connect_port: int = DEFAULT_COMFYUI_PORT
    comfyui_args: str = ""
    _directories: dict | None = None
    directory_revision = ""
    _directory_token = ""
    _directory_profile = None
    _hook_workspace = None
    startup_log_clients: list = []
    startup_downloading: bool = False
    startup_log_queue: Queue

    def __new__(cls, *args, **kwargs):
        if cls._instance is None:
            cls._instance = super(ComfyUIService, cls).__new__(cls)
            cls._instance._initialized = False
        return cls._instance

    last_args = []

    def __init__(self, app: FastAPI):
        if self._initialized:
            return
        self._initialized = True

        app.state.comfy_service = self

        self.startup_log_queue = Queue()
        self.log_history = []
        self.startup_log_clients = []
        self._monitor_task: asyncio.Task[None] | None = None
        self._monitor_lock = asyncio.Lock()

        self._load_config_if_ready()

    def _load_config_if_ready(self):
        config_path = Path("config", "comfyui.toml")
        if not config_path.exists():
            return

        try:
            config = toml.load(config_path)
        except Exception:
            return

        workspaces: list[dict] = config.get("workspace", [])
        last_workspace_name: str = config.get("last_workspace", "")
        saved_connect_port: int = config.get("connect_port", DEFAULT_COMFYUI_PORT)
        saved_connect_host: str = config.get("connect_host", "127.0.0.1")

        active_workspace = next(
            (w for w in workspaces if w.get("name") == last_workspace_name),
            workspaces[0] if workspaces else None,
        )

        if active_workspace:
            script_path = active_workspace.get("script_path", "")
            self.comfyui_path = os.path.dirname(script_path) if script_path.endswith(".py") else script_path
            self.python_path = active_workspace.get("python_path", "")
            self.comfyui_port = active_workspace.get("comfyui_port", DEFAULT_COMFYUI_PORT)
            self.comfyui_args = active_workspace.get("comfyui_args", "")
            self.connect_host = saved_connect_host
            self.connect_port = saved_connect_port

    def apply_launch_config(self, workspace: WorkspaceInfo):
        self.mode = "launch"
        self.comfyui_path = os.path.dirname(workspace.script_path)
        self.python_path = os.path.dirname(workspace.python_path)
        self.comfyui_port = workspace.comfyui_port
        self.comfyui_args = workspace.comfyui_args

    def apply_connect_config(self, connect_port: int, connect_host: str = "127.0.0.1"):
        self._directories = None
        self.mode = "connect"
        self.connect_host = connect_host or "127.0.0.1"
        self.connect_port = connect_port

    def install_grid_extension(self):
        if not self.comfyui_path:
            logger.info("[ComfyUIService] No ComfyUI path configured, skipping extension install")
            return

        custom_nodes_path = Path(self.comfyui_path, "custom_nodes")
        if not os.path.isdir(custom_nodes_path):
            if self.mode == "connect":
                logger.warning(f"[ComfyUIService] custom_nodes not found: {custom_nodes_path}")
                return
            sys.exit(f"Custom nodes path does not exist: {custom_nodes_path}")

        grid_dest_path = Path(custom_nodes_path, "ComfyUI-comfygrid")

        if grid_dest_path.exists():
            try:
                logger.info(f"[ComfyUIService] Removing invalid or existing path at {grid_dest_path}")
                shutil.rmtree(grid_dest_path)
            except Exception as e:
                logger.error(f"[ComfyUIService] Error removing existing path: {e}")

        logger.info(f"[ComfyUIService] Copying hook folder to {grid_dest_path}")
        try:
            base_path = Path.cwd()
            hook_src_path = Path(base_path, "hook")
            shutil.copytree(hook_src_path, grid_dest_path, dirs_exist_ok=True)
        except Exception as e:
            logger.error(f"[ComfyUIService] Error copying hook folder: {e}")

        print(f"ComfyUI-comfygrid installed at {grid_dest_path}")

    async def run(self, *args):
        self.last_args = list(args)
        if self.mode == "connect":
            await self._connect_to_existing()
        else:
            await self._launch()

    async def restart(self):
        """Restart ComfyUI service"""
        if self.mode == "connect":
            logger.warning("[ComfyUIService] Restart not supported in 'connect' mode")
            return

        logger.info("[ComfyUIService] Restarting ComfyUI...")
        await self.exit()
        self.url = None
        self.started = False
        self._broadcast_startup_log("Restarting ComfyUI...")

        await self.run(*self.last_args)

    @property
    def models_directory(self) -> ModelPaths:
        if not self._directories:
            raise HTTPException(503, "ComfyUI directories unavailable")
        return self._directories["models"]

    @property
    def input_directory(self) -> Path:
        if not self._directories:
            raise HTTPException(503, "ComfyUI directories unavailable")
        return self._directories["input"]

    @property
    def output_directory(self) -> str:
        return str(self._directories["output"]) if self._directories else ""

    @property
    def temp_directory(self) -> str:
        return str(self._directories["temp"]) if self._directories else ""

    async def _refresh_directories(self):
        url = f"http://127.0.0.1:{self.comfyui_port}/comfygrid/directories"
        async with httpx.AsyncClient(trust_env=False, timeout=5) as client:
            response = await client.get(url, headers={"X-ComfyGrid-Token": self._directory_token})
            response.raise_for_status()
            data = response.json()
        paths = {name: Path(data[name]) for name in ("models", "input", "output", "temp")}
        if not all(path.is_absolute() for path in paths.values()):
            raise ValueError("Expected absolute ComfyUI paths")
        models = ModelPaths.from_hook(paths["models"], data["folders"])
        from comfygrid.services.file_service import clear_model_cache
        clear_model_cache(models)
        clear_model_cache(paths["input"])
        if not self._directories or self._directories["models"] != models or self._directories["input"] != paths["input"]:
            self.directory_revision = secrets.token_hex(8)
        self._directories = {**data, **paths, "models": models}

    async def _launch(self):
        await self.exit()

        resolved_python_path = rel_to_abs(self.comfyui_path, self.python_path)

        comfyui_args = self.last_args + shlex.split(self.comfyui_args)

        # The setup form synchronizes --port with the port used by Caddy and
        # the monitor. Pass it once, even for profiles with repeated overrides.
        launch_args = []
        for index, arg in enumerate(comfyui_args):
            if arg == "--port" or arg.startswith("--port="):
                continue
            if index and comfyui_args[index - 1] == "--port" and not arg.startswith("--"):
                continue
            launch_args.append(arg)

        comfy_args = [
            "--listen", "127.0.0.1",
            "--port", str(self.comfyui_port),
            "--windows-standalone-build",
            "--preview-method", "auto",
            *launch_args,
            "--disable-auto-launch",
        ]
        profile = (self.comfyui_path, self.python_path, tuple(comfy_args))
        if self._directory_profile != profile:
            self._directories = None
            self.directory_revision = ""
        self._directory_profile = profile
        # A different base can hide the installed custom_nodes directory.
        # Register only our hook, never the other nodes from the original install.
        if any(arg.partition("=")[0] == "--base-directory" for arg in comfyui_args):
            self._hook_workspace = tempfile.TemporaryDirectory(prefix="comfygrid-hook-")
            workspace = Path(self._hook_workspace.name)
            shutil.copytree(Path.cwd() / "hook", workspace / "nodes" / "ComfyUI-comfygrid")
            config = workspace / "hook.yaml"
            config.write_text("comfygrid:\n  custom_nodes: nodes\n", encoding="utf-8")
            comfy_args.extend(["--extra-model-paths-config", str(config)])
        self._directory_token = secrets.token_urlsafe(32)

        try:
            self.proc = await asyncio.to_thread(
                subprocess.Popen,
                [
                    Path(resolved_python_path, "python.exe"),
                    "-s",
                    Path(self.comfyui_path, "main.py"),
                    *comfy_args
                ],
                cwd=self.comfyui_path,
                env={**os.environ, "COMFYGRID_DIRECTORY_TOKEN": self._directory_token},
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace"
            )

            threading.Thread(
                target=self._monitor_output,
                args=(self.proc,),
                daemon=True
            ).start()

            host = comfy_args[comfy_args.index("--listen") + 1]
            port = int(comfy_args[comfy_args.index("--port") + 1])
            ws_url = f"ws://{host}:{port}/ws?clientId=comfygrid-monitor"

            await self._set_monitor(ws_url)

            logging.info("ComfyUI launch initiated.")
        except Exception as e:
            logging.error(f"Error starting ComfyUI: {e}")
            raise

    async def _connect_to_existing(self):
        await self.exit()
        host = self.connect_host or "127.0.0.1"
        target_url = f"http://{host}:{self.connect_port}"
        if not target_url:
            logging.error("[ComfyUIService] mode is 'connect' but no url configured")
            return

        parsed = urlparse(target_url)

        ws_url = urlunparse(parsed._replace(scheme="ws", path="/ws", query="clientId=comfygrid-monitor"))

        self._broadcast_startup_log(f"Connecting to existing ComfyUI at {target_url} ...")
        self.url = target_url

        await self._set_monitor(ws_url)

    async def _set_monitor(self, ws_url: str | None):
        # Wait for the old socket to close before starting its replacement.
        async with self._monitor_lock:
            if self._monitor_task is not None:
                self._monitor_task.cancel()
                await asyncio.gather(self._monitor_task, return_exceptions=True)
                self._monitor_task = None
            if ws_url is not None:
                self._monitor_task = asyncio.create_task(self._monitor_comfyui_ws(ws_url))

    def _monitor_output(self, proc):
        if not proc:
            return
        for line in proc.stdout:
            stripped = line.strip()
            if stripped.startswith("{"):
                try:
                    parsed = json.loads(stripped)
                    if isinstance(parsed, dict) and "type" in parsed:
                        if not str(parsed["type"]).startswith("comfygrid"):
                            continue
                except ValueError:
                    pass

            print(line, end="")
            self._broadcast_startup_log(line.rstrip())

    async def _monitor_comfyui_ws(self, ws_url: str):
        """Monitor ComfyUI availability via its /ws WebSocket endpoint."""
        while True:
            try:
                async with websockets.connect(ws_url, open_timeout=5, ping_interval=120, ping_timeout=120) as ws:
                    if not self.started:
                        if self.mode == "launch":
                            try:
                                await self._refresh_directories()
                            except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
                                logger.warning("Cannot load ComfyUI directories: %s", exc)
                                self._broadcast_startup_log("ComfyGrid hook: directory information unavailable.")
                        self.started = True
                        logging.info("ComfyUI started successfully.")
                        await self._broadcast_status(True)
                    async for _ in ws:
                        pass
            except Exception as e:
                logging.debug(f"ComfyUI WS disconnected: {e}")

            if self.started:
                self.started = False
                logging.info("ComfyUI is restarting or offline...")
                await self._broadcast_status(False)

            await asyncio.sleep(1)

    def _broadcast_startup_log(self, message: str | dict):
        """Queue startup log message or JSON payload for broadcasting to WebSocket clients"""
        if self.startup_log_queue is not None:
            if isinstance(message, str):
                message = strip_ansi(message)
            self.startup_log_queue.put(message)

    async def _broadcast_status(self, started: bool):
        """Broadcast ComfyUI status to connected WebSocket clients"""
        payload = {"type": "comfygrid.comfyui_status", "started": started, "directoryRevision": self.directory_revision}
        disconnected = []
        for client in self.startup_log_clients:
            try:
                await client.send_json(payload)
            except Exception as e:
                logger.warning(f"[ComfyUIService] Failed to send status to client: {e}")
                disconnected.append(client)
        for client in disconnected:
            if client in self.startup_log_clients:
                self.startup_log_clients.remove(client)

    async def process_startup_logs(self):
        """Process queued startup logs and send to connected WebSocket clients"""
        logger.info("[ComfyUIService] process_startup_logs task started")
        while True:
            if self.startup_log_queue is None:
                await asyncio.sleep(0.1)
                continue
            try:
                message = self.startup_log_queue.get_nowait()

                if isinstance(message, dict):
                    payload = message
                else:
                    self.log_history.append(message)
                    if len(self.log_history) > 200:
                        self.log_history.pop(0)
                    payload = {"type": "comfygrid.startup_log", "message": message}

                disconnected = []
                for client in self.startup_log_clients:
                    try:
                        await client.send_json(payload)
                    except Exception as e:
                        logger.warning(f"[ComfyUIService] Failed to send log to client: {e}")
                        disconnected.append(client)

                for client in disconnected:
                    if client in self.startup_log_clients:
                        self.startup_log_clients.remove(client)
                        logger.info(f"[ComfyUIService] Removed disconnected client. Remaining: {len(self.startup_log_clients)}")

            except Exception:
                await asyncio.sleep(0.05)

    async def exit(self):
        await self._set_monitor(None)
        was_started = self.started
        self.started = False
        self.url = None
        if was_started:
            await self._broadcast_status(False)
        proc = self.proc
        self.proc = None
        try:
            if proc is not None:
                await self._terminate_process(proc)
        finally:
            if self._hook_workspace is not None:
                self._hook_workspace.cleanup()
                self._hook_workspace = None

    async def _terminate_process(self, proc):
        proc.terminate()
        try:
            await asyncio.to_thread(proc.wait, timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
            await asyncio.to_thread(proc.wait)
