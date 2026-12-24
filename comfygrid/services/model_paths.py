"""Map stable Grid model IDs to the ordered search paths reported by ComfyUI."""
import hashlib
import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class ModelPaths:
    root: Path
    folders: tuple[tuple[str, Path, Path], ...]

    @classmethod
    def from_hook(cls, root: Path, folders: dict):
        entries = []
        for category, paths in folders.items():
            if not category or Path(category).name != category or category in (".", ".."):
                continue
            for raw in paths:
                path = Path(raw)
                if not path.is_absolute():
                    raise ValueError("Expected absolute model paths")
                if path.parent == root:
                    prefix = Path(path.name)
                else:
                    # The ID must survive changes to extra_model_paths.yaml order.
                    key = hashlib.sha256(os.path.normcase(str(path)).encode()).hexdigest()[:24]
                    prefix = Path("@extra", key, category)
                entries.append((category, path, prefix))
        return cls(root, tuple(entries))

    def scan_roots(self):
        # Custom nodes can register aliases (e.g. unet_gguf) for an existing
        # root. Keep the first category so duplicate full_path keys cannot
        # overwrite it in the frontend when worker threads finish out of order.
        registered = set()
        for category, path, prefix in self.folders:
            if path in registered:
                continue
            registered.add(path)
            yield category, path, prefix
        # Preserve folders used only by Grid, including unregistered model types.
        if self.root.is_dir():
            for path in self.root.iterdir():
                if path not in registered and path.is_dir() and path.name != "@extra":
                    yield path.name, path, Path(path.name)

    def resolve(self, relative: Path) -> Path:
        if not relative.parts or relative.anchor or ".." in relative.parts or ":" in str(relative):
            raise ValueError("Invalid model path")
        if relative.parts[0] == "@extra":
            for _, path, prefix in self.folders:
                if relative.is_relative_to(prefix) and relative != prefix:
                    return path / relative.relative_to(prefix)
            raise ValueError("Unknown model directory")
        return self.root / relative
