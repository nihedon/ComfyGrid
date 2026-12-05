import io
import os
from dataclasses import dataclass
from pathlib import Path
from stat import FILE_ATTRIBUTE_REPARSE_POINT, S_ISDIR
from threading import Lock

from fastapi import (APIRouter, File, Form, HTTPException, Request, Response,
                     UploadFile)
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from PIL import Image

from comfygrid.core.paths import resolve_within

from comfygrid.services import image_service

router = APIRouter()

_IMAGE_TYPES = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".jxl", ".bmp"}


def _created(path: Path) -> float:
    stat = path.stat()
    return getattr(stat, "st_birthtime", stat.st_ctime)


@dataclass(frozen=True)
class _DirectoryContents:
    signature: tuple[int, int, int, int]
    children: list[Path]
    has_images: bool


_directory_cache: dict[Path, _DirectoryContents] = {}
_directory_cache_lock = Lock()


def _scan_directory(folder: Path, signature: tuple[int, int, int, int]) -> _DirectoryContents:
    children = []
    has_images = False
    with os.scandir(folder) as entries:
        for entry in entries:
            if entry.is_dir(follow_symlinks=False):
                children.append(Path(entry.path))
            elif not has_images and os.path.splitext(entry.name)[1].lower() in _IMAGE_TYPES:
                has_images = entry.is_file(follow_symlinks=False)
    return _DirectoryContents(signature, children, has_images)


def _list_saved_directories(root: Path) -> list[dict]:
    groups = []
    pending = [root]
    with _directory_cache_lock:
        scanned = {}
        while pending:
            folder = pending.pop()
            try:
                stat = folder.lstat()
                if os.name == "nt" and stat.st_file_attributes & FILE_ATTRIBUTE_REPARSE_POINT:
                    if folder.resolve() != folder:
                        continue
                if not S_ISDIR(stat.st_mode):
                    continue
                signature = (stat.st_dev, stat.st_ino, stat.st_ctime_ns, stat.st_mtime_ns)
                contents = _directory_cache.get(folder)
                if contents is None or contents.signature != signature:
                    contents = _scan_directory(folder, signature)
            except OSError:
                continue
            scanned[folder] = contents
            # A descendant can change without updating its ancestors' timestamps.
            pending.extend(contents.children)
            groups.append({
                "folder": folder.relative_to(root).as_posix(),
                "created": getattr(stat, "st_birthtime", stat.st_ctime),
                "hasImages": contents.has_images,
            })
        _directory_cache.clear()
        _directory_cache.update(scanned)
    return sorted(groups, key=lambda group: group["folder"].casefold())


@router.get("/saved-images")
def list_saved_images(tree: bool = False, directories_only: bool = False):
    root = image_service.saved_image_root(Path.cwd()).resolve()
    if directories_only:
        return _list_saved_directories(root)
    groups = []
    for directory, children, files in os.walk(root):
        folder = Path(directory)
        children[:] = [child for child in children if (folder / child).resolve() == folder / child]
        names = sorted((name for name in files if Path(name).suffix.lower() in _IMAGE_TYPES
                        and not (folder / name).is_symlink()), key=str.casefold)
        if tree:
            try:
                timestamp = _created(folder)
            except FileNotFoundError:
                continue
            entries = []
            for name in names:
                try:
                    entries.append({"name": name, "created": _created(folder / name)})
                except FileNotFoundError:
                    continue
            groups.append({"folder": folder.relative_to(root).as_posix(), "created": timestamp, "files": entries})
        elif names:
            groups.append({"folder": folder.relative_to(root).as_posix(), "files": names})
    return sorted(groups, key=lambda group: group["folder"].casefold())


def _image_entry(entry):
    if os.path.splitext(entry.name)[1].lower() in _IMAGE_TYPES and entry.is_file(follow_symlinks=False):
        stat = entry.stat(follow_symlinks=False)
        return {"name": entry.name, "created": getattr(stat, "st_birthtime", stat.st_ctime),
                "version": str(stat.st_mtime_ns)}


@router.get("/saved-images/directories")
def list_child_directories(path: str = "."):
    root = image_service.saved_image_root(Path.cwd()).resolve()
    try:
        folder = resolve_within(root, path)
        directories = []
        with os.scandir(folder) as entries:
            for entry in entries:
                try:
                    if not entry.is_dir(follow_symlinks=False):
                        continue
                    stat = entry.stat(follow_symlinks=False)
                    if os.name == "nt" and stat.st_file_attributes & FILE_ATTRIBUTE_REPARSE_POINT:
                        continue
                    directories.append({
                        "folder": Path(entry.path).relative_to(root).as_posix(),
                        "created": getattr(stat, "st_birthtime", stat.st_ctime),
                    })
                except FileNotFoundError:
                    continue
        return directories
    except (FileNotFoundError, NotADirectoryError):
        if folder == root:
            return []
        raise HTTPException(404)
    except ValueError:
        raise HTTPException(404)


@router.get("/saved-images/initial")
def initial_saved_images():
    root = image_service.saved_image_root(Path.cwd()).resolve()
    pending = [root]
    while pending:
        folder = pending.pop()
        children = []
        files = []
        try:
            with os.scandir(folder) as entries:
                for entry in entries:
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            stat = entry.stat(follow_symlinks=False)
                            if os.name == "nt" and stat.st_file_attributes & FILE_ATTRIBUTE_REPARSE_POINT:
                                continue
                            children.append((getattr(stat, "st_birthtime", stat.st_ctime), entry.name))
                        elif image := _image_entry(entry):
                            files.append(image)
                    except OSError:
                        continue
        except OSError:
            continue
        if files:
            return {"path": folder.relative_to(root).as_posix(), "files": files}
        children.sort(key=lambda child: (-child[0], child[1].casefold()))
        pending.extend(folder / name for _, name in reversed(children))
    return {"path": "." if root.is_dir() else "", "files": []}


@router.get("/saved-images/folder")
def list_folder_images(path: str):
    try:
        folder = resolve_within(image_service.saved_image_root(Path.cwd()), path)
    except ValueError:
        raise HTTPException(404)
    if not folder.is_dir():
        raise HTTPException(404)
    entries = []
    with os.scandir(folder) as children:
        for child in children:
            try:
                if image := _image_entry(child):
                    entries.append(image)
            except FileNotFoundError:
                continue
    return entries


@router.get("/saved-images/file")
def saved_image(path: str, metadata: bool = False, thumbnail: bool = False):
    try:
        target = resolve_within(image_service.saved_image_root(Path.cwd()), path)
    except ValueError:
        raise HTTPException(404)
    if target.suffix.lower() not in _IMAGE_TYPES or not target.is_file():
        raise HTTPException(404)
    if metadata:
        with target.open("rb") as stream:
            info = image_service.get_metadata(UploadFile(stream, filename=target.name)) or {}
        return {key: value for key, value in info.items() if not isinstance(value, bytes)} if isinstance(info, dict) else info
    if thumbnail:
        with Image.open(target) as img:
            img.thumbnail((240, 240))
            buffer = io.BytesIO()
            img.convert("RGBA").save(buffer, format="WEBP", quality=78)
        return Response(buffer.getvalue(), media_type="image/webp")
    if target.suffix.lower() == ".jxl":
        with Image.open(target) as img:
            buffer = io.BytesIO()
            img.save(buffer, format="PNG")
        return Response(buffer.getvalue(), media_type="image/png")
    return FileResponse(target)


@router.post("/download_image")
def download_image(request: Request, form: str | None = Form(None)):
    data = image_service.parse_form_json(form)
    bin_data, out_filename = image_service.build_download_media(data["url"], data.get("image_info", {}))

    if bin_data is None or out_filename is None:
        return JSONResponse({"error": "Failed to read media"}, status_code=500)

    return StreamingResponse(
        iter([bin_data]),
        media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{out_filename}"'},
    )


@router.post("/save_image")
def save_image(request: Request, data: dict):
    if not image_service.save_media(data["url"], data.get("image_info", {}), Path.cwd()):
        return JSONResponse({"error": "Failed to read media"}, status_code=500)
    return {"success": True}


@router.post("/image_info")
def image_info(file: UploadFile = File(...)):
    if file.filename is None or file.filename == "":
        return JSONResponse({"error": "Invalid file name"}, status_code=400)
    return image_service.read_uploaded_media_metadata(file.filename, file)


@router.get("/resize")
def resize(request: Request, url: str, size: int):
    result_bytes = image_service.resize_image_from_url(url, size)
    if result_bytes is None:
        raise HTTPException(status_code=500, detail="Failed to resize image")
    return Response(content=result_bytes, media_type="image/jpeg")


@router.get("/video_thumbnail")
def video_thumbnail(request: Request, url: str, size: int = 120):
    result_bytes = image_service.video_thumbnail_from_url(url, size)
    if result_bytes is None:
        raise HTTPException(status_code=500, detail="Failed to generate video thumbnail")
    return Response(content=result_bytes, media_type="image/jpeg")
