import asyncio
import logging
import re
import threading
import tkinter as tk
import urllib.request
from pathlib import Path
from tkinter import filedialog
from urllib.parse import urlsplit, urlunsplit

import httpx
import orjson
from fastapi import (APIRouter, Depends, File, Form, Request, Response,
                     UploadFile)
from fastapi.responses import FileResponse, JSONResponse
from huggingface_hub import ModelCard
from pydantic import BaseModel
from PIL import Image

from comfygrid.core.paths import resolve_within
from comfygrid.infrastructure import model_repository
from comfygrid.infrastructure.cache import delete_thumbnail_cache
from comfygrid.services import comfyui_input_service, file_service
from comfygrid.services.comfyui import ComfyUIService
from comfygrid.services.dependencies import get_comfy_service

router = APIRouter()
logger = logging.getLogger(__name__)


def open_dialog(dialog_func):
    result = {}

    def run():
        root = tk.Tk()
        root.withdraw()
        root.wm_attributes("-topmost", True)
        result["path"] = dialog_func(root)
        root.destroy()
    t = threading.Thread(target=run)
    t.start()
    t.join()
    return result.get("path", "")


class FetchInfoRequest(BaseModel):
    url: str


class FileDialogRequest(BaseModel):
    title: str
    filetypes: list[tuple[str, str]]
    initial_dir: str = ""


@router.post("/dialog/file")
def pick_file(req: FileDialogRequest):
    path = open_dialog(lambda root: filedialog.askopenfilename(
        parent=root,
        title=req.title,
        filetypes=req.filetypes,
        initialdir=req.initial_dir
    ))
    return {"path": path}


@router.post("/dialog/directory")
def pick_directory(req: FileDialogRequest):
    return {"path": open_dialog(lambda root: filedialog.askdirectory(parent=root, title=req.title, mustexist=True))}


@router.get("/list")
def list_files(dir_name: str, ext: str, refresh: bool = False, comfy_service: ComfyUIService = Depends(get_comfy_service)):
    dir_name = dir_name.strip()
    extensions = [e.strip() for e in ext.split(",") if e.strip()]
    if not dir_name or not extensions:
        return JSONResponse({"error": "dir_name and ext are required"}, status_code=400)

    if dir_name not in ("models", "input"):
        return JSONResponse({"error": "Invalid directory"}, status_code=400)
    root = comfy_service.models_directory if dir_name == "models" else comfy_service.input_directory
    if refresh:
        file_service.clear_model_cache(root)
    return JSONResponse(file_service.list_models(root, dir_name, extensions))


@router.get("/file={file_path:path}")
def get_file(file_path: str, comfy_service: ComfyUIService = Depends(get_comfy_service)):
    path = file_service.resolve_file_path(comfy_service.models_directory, file_path)
    if path is None:
        return JSONResponse({"error": "Invalid path"}, status_code=404)
    return FileResponse(path)


@router.get("/model_info={path:path}")
def get_model_info(path: str, comfy_service: ComfyUIService = Depends(get_comfy_service)):
    models_directory = comfy_service.models_directory
    try:
        full_path = file_service.resolve_model_info_path(models_directory, path)
        description_path = file_service.resolve_description_path(full_path)
        civitai_meta_path = resolve_within(full_path.parent, full_path.with_suffix(".civitai.info"))
    except ValueError:
        return JSONResponse({"error": "Invalid path"}, status_code=400)

    info = {}

    if description_path.is_file():
        info["description"] = file_service._read_file(description_path)
        info["descriptionFormat"] = description_path.suffix[1:]

    db_key = str(Path("models") / Path(path).relative_to("models")) if path.startswith("models/") else path
    db_meta = model_repository.get_model_meta(db_key)

    if db_meta is not None:
        info["url"] = file_service.normalize_model_url(db_meta.url)
        info["nsfw"] = db_meta.nsfw
        info["rate"] = db_meta.rate
        info["favorite"] = db_meta.favorite
        info["trainedWords"] = db_meta.trained_words
    else:
        if civitai_meta_path.exists():
            try:
                civitai_meta_file = file_service._read_file(civitai_meta_path)
                # pyrefly: ignore [missing-attribute]
                metadata_dict = orjson.loads(civitai_meta_file.replace("ﾂ･", "\\"))
                id = metadata_dict.get("id", None)
                model_id = metadata_dict.get("modelId", None)
                if id is not None and model_id is not None and "downloadUrl" in metadata_dict:
                    download_url = metadata_dict["downloadUrl"]
                    parts = urlsplit(download_url)
                    site_url = urlunsplit((parts.scheme, parts.netloc, "", "", ""))
                    info["url"] = f"{site_url}/models/{model_id}/?modelVersionId={id}"

                info["nsfw"] = bool(metadata_dict.get("model", {}).get("nsfw", False))
                raw_words = metadata_dict.get("trainedWords") or metadata_dict.get("trainedWord") or []
                info["trainedWords"] = raw_words if isinstance(raw_words, list) else []
            except Exception as e:
                logger.error("Error processing file %s: %s", civitai_meta_path, e)

        info.setdefault("url", None)
        info.setdefault("nsfw", False)
        info.setdefault("rate", None)
        info.setdefault("favorite", False)
        info.setdefault("trainedWords", [])

    return JSONResponse(info)


@router.post("/model_info={path:path}")
async def save_model_info(request: Request, path: str, comfy_service: ComfyUIService = Depends(get_comfy_service)):
    models_directory = comfy_service.models_directory
    try:
        full_path = file_service.resolve_model_info_path(models_directory, path)
    except ValueError:
        return JSONResponse({"error": "Invalid path"}, status_code=400)

    try:
        data = await request.json()
        # Keep blocking file, database and network work off the event loop.
        return await asyncio.to_thread(_save_model_info, models_directory, full_path, path, data)
    except Exception as e:
        logger.error("Error saving model info: %s", e)
        return JSONResponse({"error": str(e)}, status_code=500)


def _save_model_info(models_directory: file_service.ModelPaths, full_path: Path, path: str, data: dict):
    db_key = str(Path("models") / Path(path).relative_to("models")) if path.startswith("models/") else path

    try:
        try:
            if "description" in data:
                description_path = file_service.resolve_description_path(full_path)
            if data.get("previewUrl"):
                preview_path = resolve_within(full_path.parent, full_path.with_suffix(".preview.png"))
        except ValueError:
            return JSONResponse({"error": "Invalid path"}, status_code=400)

        if "description" in data:
            description_path.write_text(data["description"], encoding="utf-8")

        upsert_kwargs: dict = {}
        if "url" in data:
            upsert_kwargs["url"] = file_service.normalize_model_url(data["url"])
        if "nsfw" in data:
            upsert_kwargs["nsfw"] = bool(data["nsfw"])
        if "rate" in data:
            upsert_kwargs["rate"] = data["rate"]
        if "favorite" in data:
            upsert_kwargs["favorite"] = bool(data["favorite"])
        if "trainedWords" in data:
            words = data["trainedWords"]
            upsert_kwargs["trained_words"] = words if isinstance(words, list) else []

        if upsert_kwargs:
            model_repository.upsert_model_meta(db_key, **upsert_kwargs)

        if "previewUrl" in data and data["previewUrl"]:
            try:
                req = urllib.request.Request(
                    data["previewUrl"],
                    headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'}
                )
                with urllib.request.urlopen(req, timeout=15.0) as response, open(preview_path, 'wb') as out_file:
                    out_file.write(response.read())
                delete_thumbnail_cache(str(preview_path.resolve()))
            except Exception as e:
                logger.error("Error downloading preview image: %s", e)

        file_service.clear_model_cache(models_directory)
        return {"message": "success"}
    except Exception as e:
        logger.error("Error saving model info: %s", e)
        return JSONResponse({"error": str(e)}, status_code=500)


@router.get("/gallery_media")
def gallery_media(filename: str, subfolder: str = "", type: str = "output", comfy_service: ComfyUIService = Depends(get_comfy_service)):
    """Serve completed local gallery media when the ComfyUI view endpoint is offline."""
    roots = {"output": comfy_service.output_directory, "temp": comfy_service.temp_directory}
    root = roots.get(type)
    missing = JSONResponse({"error": "Media not found"}, status_code=404)
    if (comfy_service.mode != "launch" or not root or ":" in filename + subfolder
            or Path(filename).anchor or Path(subfolder).anchor):
        return missing
    if not filename or Path(filename).name != filename:
        return missing
    try:
        path = resolve_within(Path(root), Path(subfolder) / filename)
        extensions = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp", ".mp4", ".webm", ".m4v", ".mkv", ".mov", ".ogv"}
        if path.suffix.lower() not in extensions or not path.is_file():
            return missing
    except (OSError, ValueError):
        return missing
    return FileResponse(path, headers={"X-Content-Type-Options": "nosniff"})


@router.get("/output={file_path:path}")
def get_output_file(file_path: str, comfy_service: ComfyUIService = Depends(get_comfy_service)):
    path = file_service.resolve_output_path(comfy_service.output_directory, comfy_service.temp_directory, file_path)
    if path is None:
        return JSONResponse({"error": "Invalid path"}, status_code=404)
    return FileResponse(path)


@router.get("/thumbnail={path:path}")
def get_thumbnail(path: str, comfy_service: ComfyUIService = Depends(get_comfy_service)):
    result, error, media_type = file_service.get_model_thumbnail(comfy_service.models_directory, path)
    if error is not None:
        status_code = 404 if error == "File not found" else 500
        return JSONResponse({"error": error}, status_code=status_code)
    return Response(content=result, media_type=media_type)


@router.post("/paint_data")
def prepare_paint_data(file: UploadFile = File(...)):
    try:
        return file_service.process_image_for_paint(file.file.read())
    except (OSError, ValueError, Image.DecompressionBombError) as e:
        logger.warning("Invalid paint image: %s", e)
        return JSONResponse({"error": "Invalid image"}, status_code=400)


@router.post("/apply_mask")
def apply_mask(
    file: UploadFile = File(...),
    mask: UploadFile = File(...),
    filename: str = Form(...),
    subfolder: str = Form(""),
    comfy_service: ComfyUIService = Depends(get_comfy_service),
):
    if filename is None or filename == "":
        return JSONResponse({"error": "Invalid file name"}, status_code=400)

    try:
        save_path = comfyui_input_service.resolve_input_path(comfy_service.input_directory, filename, subfolder)
    except ValueError:
        return JSONResponse({"error": "Invalid path"}, status_code=400)

    try:
        save_path.parent.mkdir(parents=True, exist_ok=True)
        file_service.apply_mask(file.file.read(), mask.file.read(), save_path)
        return {"message": "uploaded"}
    except (ValueError, Image.UnidentifiedImageError, Image.DecompressionBombError) as e:
        return JSONResponse({"error": str(e)}, status_code=400)
    except Exception as e:
        logger.error("Error in apply_mask: %s", e)
        return JSONResponse({"error": str(e)}, status_code=500)


@router.delete("/delete_image")
def delete_image(type: str, filename: str, subfolder: str | None = None, comfy_service: ComfyUIService = Depends(get_comfy_service)):
    target_path, error = file_service.resolve_image_delete_path(
        comfy_service.input_directory,
        comfy_service.output_directory,
        comfy_service.temp_directory,
        type,
        filename,
        subfolder,
    )
    if error == "Invalid type":
        return JSONResponse({"error": error}, status_code=400)
    if error:
        return JSONResponse({"error": error}, status_code=400)
    if target_path is None or not target_path.is_file():
        return JSONResponse({"error": "File not found"}, status_code=404)

    try:
        target_path.unlink()
        if type == "input":
            file_service.clear_model_cache(comfy_service.input_directory)
        return {"message": "deleted"}
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=500)


def _expand_huggingface_gallery(text: str, widget_data: list, resolve_link) -> str:
    if "<Gallery" not in text or not widget_data:
        return text

    gallery_html = '<div class="huggingface-gallery">\n'
    for w in widget_data:
        if isinstance(w, dict) and 'output' in w and 'url' in w['output']:
            img_url = w['output']['url']
            prompt_text = w.get('text', '')
            prompt_text = prompt_text.replace('<', '&lt;').replace('>', '&gt;')
            resolved_img_url = resolve_link(img_url, "resolve/main/") if not img_url.startswith("http") else img_url

            gallery_html += f'''
  <figure>
    <img loading="lazy" src="{resolved_img_url}" alt="Gallery image" />
    <figcaption>
      <dl>
        <dt>Prompt</dt>
        <dd>{prompt_text}</dd>
      </dl>
    </figcaption>
  </figure>
'''
    gallery_html += '</div>'
    return re.sub(r'<Gallery\s*/?>', gallery_html, text)


def _civitai_get(client: httpx.Client, endpoint: str) -> dict:
    try:
        response = client.get(endpoint)
    except httpx.TimeoutException as exc:
        logging.warning("fetch_info: %s on %s, retrying once", type(exc).__name__, urlsplit(endpoint).path)
        response = client.get(endpoint, timeout=httpx.Timeout(15.0, read=30.0))
    response.raise_for_status()
    return response.json()


@router.post("/fetch_info")
def fetch_info(request: FetchInfoRequest):
    url = request.url
    try:
        domain = urlsplit(url).netloc
        headers = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'}

        if "civitai" in domain:
            model_id_match = re.search(r'/models/(\d+)', url)
            version_match = re.search(r'modelVersionId=(\d+)', url)

            if not model_id_match and not version_match:
                return JSONResponse({"error": "Could not parse Model ID or Version ID from Civitai URL."}, status_code=400)

            with httpx.Client(follow_redirects=True, timeout=15.0, headers=headers) as client:
                base = f"https://{domain}/api/v1"
                model_json = {}
                if model_id_match:
                    try:
                        model_json = _civitai_get(client, f"{base}/models/{model_id_match.group(1)}")
                    except (httpx.HTTPError, ValueError) as exc:
                        if not version_match:
                            raise
                        logging.warning("fetch_info: Civitai model %s unavailable (%s)", model_id_match.group(1), type(exc).__name__)

                versions = model_json.get("modelVersions") or []
                if version_match:
                    version_id = version_match.group(1)
                    summary = next((v for v in versions if str(v.get("id")) == version_id), None)
                    try:
                        result = _civitai_get(client, f"{base}/model-versions/{version_id}")
                    except httpx.TimeoutException:
                        # The model endpoint may contain a summary of this exact version.
                        if not summary:
                            raise
                        logging.warning("fetch_info: using Civitai summary for version %s", version_id)
                        result = dict(summary)
                    else:
                        # The model endpoint can include previews beyond the version endpoint's limit.
                        if summary and summary.get("images"):
                            previews = {}
                            for image in (result.get("images") or []) + summary["images"]:
                                if image.get("url"):
                                    previews.setdefault(image["url"], image)
                            result["images"] = list(previews.values())
                elif versions:
                    result = dict(versions[0])
                else:
                    return JSONResponse({"error": "No model versions found in Civitai model info."}, status_code=404)
                if model_json:
                    result.setdefault("model", {"nsfw": model_json.get("nsfw", False)})
                    result["description"] = model_json.get("description") or result.get("description")
                return result

        elif "huggingface" in domain:
            match = re.search(r'huggingface\.co/([^/]+)/([^/]+)', url)
            if not match:
                return JSONResponse({"error": "Invalid HuggingFace URL format."}, status_code=400)
            repo_id = f"{match.group(1)}/{match.group(2)}"

            card = ModelCard.load(repo_id)
            text = card.text
            if text:
                base_url_repo = f"https://huggingface.co/{repo_id}/"
                base_url_root = "https://huggingface.co/"

                def resolve_link(link, append_path=""):
                    if link.startswith("../") or link.startswith("./"):
                        return base_url_repo + link[2:]
                    elif link.startswith("/"):
                        return base_url_root + link[1:]
                    elif link.startswith("docs/"):
                        return base_url_repo + "resolve/main/" + link
                    else:
                        return base_url_repo + append_path + link

                def repl_md(m):
                    return f"[{m.group(1)}]({resolve_link(m.group(2))})"

                text = re.sub(r"\[([^\]]*)\]\((?!http|https|#)([^)]+)\)", repl_md, text)

                def repl_src(m):
                    return f"{m.group(1)}=\"{resolve_link(m.group(2))}\""

                text = re.sub(r"(src|href)=['\"](?!http|https|#|data:|mailto:)([^'\"]+)['\"]", repl_src, text)

                widget_data = getattr(card.data, 'widget', None)
                # pyrefly: ignore [bad-argument-type]
                text = _expand_huggingface_gallery(text, widget_data, resolve_link)

            return {
                "description": text,
                "model": {"nsfw": False},
                "trainedWords": []
            }
        else:
            return JSONResponse({"error": "Unsupported URL domain."}, status_code=400)
    except httpx.TimeoutException as exc:
        logging.warning("fetch_info: %s on %s", type(exc).__name__, urlsplit(url).hostname)
        return JSONResponse({"error": "Model information request timed out. Please retry."}, status_code=504)
    except Exception as e:
        logging.error("fetch_info failed: %s", type(e).__name__)
        return JSONResponse({"error": str(e)}, status_code=500)
