"""Copy legacy models, pictures, and branding into the Vault assets directory."""

import argparse
import hashlib
import os
from pathlib import Path
import shutil
from tempfile import NamedTemporaryFile


MEDIA = {
    "storage/models": "models",
    "storage/random": "pictures",
    "static/images": "branding",
}


def digest(path):
    hasher = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.digest()


def inventory(legacy):
    files = {}
    for source, destination in MEDIA.items():
        root = legacy / source
        if root.is_symlink() or not root.is_dir():
            raise ValueError(f"Expected a media directory: {root}")
        for entry in sorted(root.rglob("*")):
            if entry.is_symlink():
                raise ValueError(f"Symbolic links are not supported in the media inventory: {entry}")
            if entry.is_file():
                files[Path(destination) / entry.relative_to(root)] = entry
    hero = legacy / "static/images/home-hero-dark.png"
    if not hero.is_file() or hero.is_symlink():
        raise ValueError(f"Expected the legacy home hero: {hero}")
    files.setdefault(Path("branding/home-hero.png"), hero)
    return files


def checked_destination(root, relative):
    target = root / relative
    for part in (target, *target.parents):
        if part.is_symlink():
            raise ValueError(f"Destination is a symbolic link: {part}")
        if part == root:
            break
    return target


def copy_media(legacy, assets, apply=False, owner=None):
    legacy = legacy.resolve(strict=True)
    assets = assets.absolute()
    if assets.resolve().is_relative_to(legacy):
        raise ValueError("The new assets directory must be outside the legacy project.")
    files = inventory(legacy)
    pending = []
    for relative, source in files.items():
        destination = checked_destination(assets, relative)
        if destination.exists():
            if not destination.is_file() or digest(source) != digest(destination):
                raise ValueError(f"Existing destination differs: {destination}")
        else:
            pending.append((source, destination))
    if apply:
        directories = {assets, *(parent for _, destination in pending for parent in destination.parents
                                  if parent.is_relative_to(assets))}
        for directory in sorted(directories, key=lambda path: len(path.parts)):
            if directory.exists():
                continue
            directory.mkdir(mode=0o750)
            if owner:
                os.chown(directory, *owner)
        for source, destination in pending:
            with NamedTemporaryFile(dir=destination.parent, delete=False) as output:
                temporary = Path(output.name)
                try:
                    with source.open("rb") as stream:
                        shutil.copyfileobj(stream, output, length=1024 * 1024)
                    output.close()
                    if digest(source) != digest(temporary):
                        raise ValueError(f"Source changed during copy: {source}")
                    temporary.chmod(0o640)
                    if owner:
                        os.chown(temporary, *owner)
                    os.link(temporary, destination)
                finally:
                    temporary.unlink(missing_ok=True)
    for group in MEDIA.values():
        print(f"{group}: {sum(path.parts[0] == group for path in files)} files")
    print(f"{'Copied' if apply else 'Would copy'} {len(pending)} files; {len(files) - len(pending)} already match.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("legacy", type=Path)
    parser.add_argument("assets", type=Path)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--owner", help="Set the numeric UID:GID on newly copied files and directories (Unix)")
    args = parser.parse_args()
    try:
        owner = tuple(map(int, args.owner.split(":"))) if args.owner else None
        if owner and (len(owner) != 2 or min(owner) < 0 or not hasattr(os, "chown")):
            raise ValueError("Use a numeric UID:GID on Unix.")
        copy_media(args.legacy, args.assets, args.apply, owner)
    except (OSError, ValueError) as error:
        parser.exit(1, f"Media copy failed: {error}\n")


if __name__ == "__main__":
    main()
