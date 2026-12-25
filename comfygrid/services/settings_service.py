import os
from pathlib import Path
from tempfile import TemporaryDirectory

import toml

from comfygrid.domain import state

OPTIONS_PATH = Path("config", "options.toml")
SETTINGS_PATH = Path("config", "settings.toml")


def flatten_dict(d: dict, parent_key: str = '', sep: str = '.') -> dict:
    items = []
    for k, v in d.items():
        new_key = f"{parent_key}{sep}{k}" if parent_key else k
        if isinstance(v, dict) and "type" not in v and not (len(v) == 2 and "name" in v and "forms" in v):
            items.extend(flatten_dict(v, new_key, sep=sep).items())
        else:
            items.append((new_key, v))
    return dict(items)


def load_saved_options() -> None:
    if SETTINGS_PATH.is_file():
        state.opts.data.update(flatten_dict(toml.load(SETTINGS_PATH)))


def get_options_payload() -> dict:
    options = flatten_dict(toml.load(OPTIONS_PATH))
    load_saved_options()
    return {
        "opts": state.opts.data,
        "forms": options,
        "ext_forms": {
            id: {
                "name": name,
                "forms": {key: opt_forms.form for key, opt_forms in ext_forms.items()},
            }
            for (id, name), ext_forms in state.ext_forms.items()
        },
    }


def save_options(settings: dict) -> None:
    updated = {**state.opts.data, **settings}
    contents = toml.dumps(updated).encode("utf-8")
    try:
        previous = SETTINGS_PATH.read_bytes()
    except FileNotFoundError:
        previous = None

    if contents != previous:
        backup_path = SETTINGS_PATH.with_suffix(".toml.bak")
        with TemporaryDirectory(dir=SETTINGS_PATH.parent, prefix=".settings-") as directory:
            temporary = Path(directory) / SETTINGS_PATH.name
            _write_synced(temporary, contents)
            if previous is not None:
                backup = Path(directory) / backup_path.name
                _write_synced(backup, previous)
                backup.replace(backup_path)
            temporary.replace(SETTINGS_PATH)

    state.opts.data.update(settings)


def _write_synced(path: Path, contents: bytes) -> None:
    with path.open("wb") as stream:
        stream.write(contents)
        stream.flush()
        os.fsync(stream.fileno())
