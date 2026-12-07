import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile


def read_json_file(path, default):
    try:
        with open(path, encoding="utf-8") as handle:
            return json.load(handle)
    except FileNotFoundError:
        return default


def write_json_file(path, data, *, indent=None, ensure_ascii=False):
    parent = Path(path).parent
    parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=parent, delete=False) as handle:
        temporary = Path(handle.name)
        try:
            json.dump(data, handle, indent=indent, ensure_ascii=ensure_ascii)
            handle.close()
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)
