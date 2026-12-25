import asyncio
import json
import os
import shutil
import socket
import subprocess
from contextlib import asynccontextmanager
from pathlib import Path

import httpx

from comfygrid.domain import state


def resolve_server_command(fallback):
    cli = shutil.which("llama.exe" if os.name == "nt" else "llama")
    if cli:
        command = [cli, "serve"]
        try:
            help_result = subprocess.run(
                [*command, "--help"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT, timeout=10, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if help_result.returncode == 0 and b"--models-dir" in help_result.stdout:
                return command
        except (OSError, subprocess.TimeoutExpired):
            pass

    exe = Path(fallback)
    if exe.name.lower() in {"llama-server.exe", "llama-server"} and exe.is_file():
        return [str(exe.absolute())]
    raise ValueError("Could not use 'llama serve' from PATH. Select llama-server.exe in the llama.cpp settings.")


class LlamaServer:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.translation_condition = asyncio.Condition()
        self.active_translations = 0
        self.process = None
        self.config = None
        self.url = ""

    def settings(self):
        opts = state.opts.data
        return (opts.get("ComfyGrid.llama.executable") or "",
                opts.get("ComfyGrid.llama.models_dir") or "")

    async def stop(self):
        async with self.lock:
            await self._stop()

    async def _stop(self):
        proc = self.process
        if proc and proc.poll() is None:
            if os.name == "nt":
                await asyncio.to_thread(subprocess.run, ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                                        capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
            if proc.poll() is None:
                proc.terminate()
            try:
                await asyncio.to_thread(proc.wait, timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                await asyncio.to_thread(proc.wait)
        self.process = None
        self.config = None

    async def ensure(self, client):
        async with self.lock:
            config = self.settings()
            if self.process and self.process.poll() is None and self.config == config:
                return self.url
            await self._stop()
            model_args = []
            if config[1]:
                directory = Path(config[1])
                if not directory.is_dir():
                    raise ValueError("Select a valid GGUF models directory or leave it empty to use the llama.cpp cache.")
                model_args = ["--models-dir", str(directory.resolve())]
            command = await asyncio.to_thread(resolve_server_command, config[0])
            with socket.socket() as listener:
                listener.bind(("127.0.0.1", 0))
                port = listener.getsockname()[1]
            self.url = f"http://127.0.0.1:{port}"
            self.process = subprocess.Popen(
                [*command, "--host", "127.0.0.1", "--port", str(port),
                 *model_args, "--models-max", "1"],
                cwd=Path(command[0]).parent, stdin=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            try:
                deadline = asyncio.get_running_loop().time() + 30
                while asyncio.get_running_loop().time() < deadline:
                    if self.process.poll() is not None:
                        raise RuntimeError(f"llama-server exited during startup (code {self.process.returncode}).")
                    try:
                        response = await client.get(self.url + "/health", timeout=1)
                        if response.is_success:
                            self.config = config
                            return self.url
                    except httpx.TransportError:
                        pass
                    await asyncio.sleep(0.2)
                raise RuntimeError("llama-server startup timed out.")
            finally:
                if self.config is None:
                    await self._stop()

    async def models(self):
        async with httpx.AsyncClient(trust_env=False) as client:
            url = await self.ensure(client)
            response = await client.get(url + "/models", params={"reload": 1})
            response.raise_for_status()
            return [item["id"] for item in response.json()["data"]]

    @asynccontextmanager
    async def _translation_in_progress(self):
        async with self.translation_condition:
            self.active_translations += 1
        try:
            yield
        finally:
            async with self.translation_condition:
                self.active_translations -= 1
                self.translation_condition.notify_all()

    async def unload(self):
        async with self.translation_condition:
            await self.translation_condition.wait_for(lambda: not self.active_translations)
            async with self.lock:
                if not self.process or self.process.poll() is not None:
                    return
                async with httpx.AsyncClient(timeout=60, trust_env=False) as client:
                    async def resident_models():
                        response = await client.get(self.url + "/models")
                        response.raise_for_status()
                        return [m["id"] for m in response.json()["data"] if m["status"]["value"] not in
                                {"unloaded", "incomplete", "downloading"}]

                    models = await resident_models()
                    for model in models:
                        response = await client.post(self.url + "/models/unload", params={"wait": 1}, json={"model": model})
                        response.raise_for_status()
                    if models:
                        # Older routers can acknowledge the request before the model process exits.
                        deadline = asyncio.get_running_loop().time() + 60
                        while await resident_models():
                            if asyncio.get_running_loop().time() >= deadline:
                                raise RuntimeError("Timed out waiting for the translation model to unload.")
                            await asyncio.sleep(0.2)

    async def _watch_model_loading(self, client, url, model, on_phase):
        # Warm requests normally stream before the first poll.
        while True:
            await asyncio.sleep(0.3)
            try:
                response = await client.get(url + "/models", timeout=2)
                response.raise_for_status()
                status = next((m.get("status", {}).get("value") for m in response.json()["data"]
                               if m["id"] == model or model in (m.get("aliases") or [])), None)
            except (httpx.HTTPError, ValueError, KeyError, TypeError):
                return
            if status == "loading":
                on_phase("loading")
                return
            if status != "unloaded":
                return

    async def translate(self, model, prompt, system, seed_mode, think, on_generation_started, on_phase=None):
        if not model:
            raise ValueError("Select a llama.cpp model.")
        messages = [{"role": "system", "content": system}] if system else []
        messages.append({"role": "user", "content": prompt})
        payload = dict(model=model, messages=messages, stream=True, temperature=0.3,
                       seed=-1 if seed_mode == "random" else 0,
                       chat_template_kwargs={"enable_thinking": bool(think)})
        async with self._translation_in_progress(), httpx.AsyncClient(timeout=120, trust_env=False) as client:
            url = await self.ensure(client)
            monitor = None
            if on_phase:
                payload["return_progress"] = True
                monitor = asyncio.create_task(self._watch_model_loading(client, url, model, on_phase))
            try:
                return await self._read_translation(client, url, payload, on_generation_started, on_phase, monitor)
            finally:
                if monitor:
                    monitor.cancel()
                    await asyncio.gather(monitor, return_exceptions=True)

    async def _read_translation(self, client, url, payload, on_generation_started, on_phase, monitor):
        parts = []
        phase = None
        async with client.stream("POST", url + "/v1/chat/completions", json=payload) as response:
            if not response.is_success:
                details = (await response.aread()).decode(errors="replace")[:4096]
                raise RuntimeError(f"llama.cpp HTTP {response.status_code}: {details}")
            async for line in response.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                event = json.loads(data)
                if "error" in event:
                    raise RuntimeError(str(event["error"]))
                if monitor:
                    monitor.cancel()
                if on_phase and phase is None and "prompt_progress" in event:
                    phase = "processing"
                    on_phase(phase)
                for choice in event.get("choices", []):
                    delta = choice.get("delta", {})
                    if on_phase and not parts and phase != "thinking" and delta.get("reasoning_content"):
                        phase = "thinking"
                        on_phase(phase)
                    chunk = delta.get("content")
                    if chunk:
                        if not parts and on_generation_started:
                            on_generation_started()
                        parts.append(chunk)
            else:
                raise RuntimeError("llama.cpp stream closed before completion.")
        if not "".join(parts).strip():
            raise RuntimeError("llama.cpp returned an empty translation.")
        return "".join(parts)


llama_server = LlamaServer()
