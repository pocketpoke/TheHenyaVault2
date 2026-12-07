"""Update an existing Vault web deployment from a stable GitHub release."""

import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile
import time
from urllib.request import HTTPRedirectHandler, Request, build_opener


SEMVER = re.compile(r"v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)")
LIMIT = 64 * 1024 * 1024
CHECK_HEALTH = (
    "fetch('http://127.0.0.1:5000/api/health',{signal:AbortSignal.timeout(3000)})"
    ".then(async r=>{if(!r.ok||(await r.json()).version!==process.argv[1])process.exit(1)})"
    ".catch(()=>process.exit(1))"
)


def version(tag):
    match = SEMVER.fullmatch(tag)
    if not match:
        raise ValueError(f"Expected a stable release tag, got {tag!r}.")
    return tuple(map(int, match.groups()))


class HttpsRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not newurl.startswith("https://"):
            raise ValueError("GitHub redirected to a non-HTTPS URL.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class GitHub:
    def __init__(self, repository, token):
        if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
            raise ValueError("Repository must be in owner/name form.")
        self.base = f"https://api.github.com/repos/{repository}/releases"
        self.token = token

    def open(self, suffix, accept):
        request = Request(self.base + suffix, headers={"Accept": accept, "User-Agent": "henya-vault-updater"})
        if self.token:
            request.add_unredirected_header("Authorization", f"Bearer {self.token}")
        return build_opener(HttpsRedirects()).open(request, timeout=45)

    def latest(self):
        with self.open("/latest", "application/vnd.github+json") as response:
            release = json.load(response)
        if release["draft"] or release["prerelease"]:
            raise ValueError("The latest release is not a published stable release.")
        version(release["tag_name"])
        return release

    def download(self, asset, target, limit):
        size = asset["size"]
        if not isinstance(size, int) or not 0 < size <= limit or not isinstance(asset["id"], int):
            raise ValueError("Invalid release asset metadata.")
        digest = hashlib.sha256()
        count = 0
        with self.open(f"/assets/{asset['id']}", "application/octet-stream") as response, target.open("xb") as file:
            for chunk in iter(lambda: response.read(1024 * 1024), b""):
                count += len(chunk)
                if count > size:
                    raise ValueError("Download exceeded the published asset size.")
                digest.update(chunk)
                file.write(chunk)
        if count != size:
            raise ValueError("Download did not match the published asset size.")
        return digest.hexdigest()


def release_source(github, release, directory):
    tag = release["tag_name"]
    name = f"henya-vault-{tag}.tar.gz"
    assets = {asset["name"]: asset for asset in release["assets"]}
    checksum, archive = directory / (name + ".sha256"), directory / name
    github.download(assets[checksum.name], checksum, 1024)
    expected = re.fullmatch(r"([a-f0-9]{64}) [ *]" + re.escape(name) + r"\n?", checksum.read_text("ascii"))
    if not expected or github.download(assets[name], archive, LIMIT) != expected[1]:
        raise ValueError("Release checksum did not match.")
    prefix = f"henya-vault-{tag}"
    with tarfile.open(archive, "r:gz") as bundle:
        members = bundle.getmembers()
        if not members or sum(member.size for member in members) > LIMIT:
            raise ValueError("Invalid release archive size.")
        for member in members:
            parts = member.name.split("/")
            if (parts[0] != prefix or any(part in {"..", "."} for part in parts)
                    or not (member.isfile() or member.isdir())):
                raise ValueError("Invalid path or file type in release archive.")
        bundle.extractall(directory, members=members, filter="data")
    release_path = directory / prefix
    # tarfile creates explicit directory entries with restrictive modes when
    # using the data filter. The surrounding staging directory remains private.
    for child in (release_path, *release_path.rglob("*")):
        if child.is_dir():
            child.chmod(0o755)
    if package_tag(release_path) != tag or not (release_path / "compose.production.yml").is_file():
        raise ValueError("Release contents do not match the published version.")
    return release_path, expected[1]


def package_tag(directory):
    return "v" + json.loads((directory / "frontend/package.json").read_text("utf-8"))["version"]


def docker(*args, env=None, capture=False):
    return subprocess.run(["docker", *args], env=env, check=True, text=True,
                          stdout=subprocess.PIPE if capture else None).stdout


def verify(container, tag):
    if not container:
        raise RuntimeError("The Compose web container does not exist.")
    for _ in range(30):
        try:
            docker("exec", container, "node", "-e", CHECK_HEALTH, tag[1:], capture=True)
            return
        except subprocess.CalledProcessError:
            running = docker("inspect", "--format", "{{.State.Running}}", container, capture=True).strip()
            if running != "true":
                docker("logs", "--tail", "20", container)
                break
            time.sleep(2)
    raise RuntimeError(f"Container did not report a healthy {tag}.")


def compose(args, release, *command):
    env = {**os.environ, "VAULT_IMAGE": release["image"]}
    return docker("compose", "--project-name", args.project, "--env-file", str(args.compose_env),
                  "-f", str(Path(release["directory"]) / "compose.production.yml"), *command, env=env, capture=True).strip()


def activate(args, release):
    compose(args, release, "up", "-d", "--no-deps", "--no-build", "--pull", "never", "web")
    verify(compose(args, release, "ps", "-q", "web"), release["tag"])


def save_state(file, value):
    temp = file.with_suffix(".tmp")
    with temp.open("w", encoding="utf-8") as stream:
        json.dump(value, stream)
        stream.flush()
        os.fsync(stream.fileno())
    temp.replace(file)


def run_update(args, github):
    current_file = args.root / "current.json"
    pending = args.root / "pending.json"
    if args.adopt:
        if current_file.exists():
            raise ValueError("An active release is already registered.")
        directory = args.adopt.resolve(strict=True)
        tag = package_tag(directory)
        version(tag)
        release = {"tag": tag, "directory": str(directory), "image": f"henya-vault:{tag}"}
        container = compose(args, release, "ps", "-q", "web")
        verify(container, tag)
        image = docker("inspect", "--format", "{{.Image}}", container, capture=True).strip()
        docker("image", "tag", image, release["image"])
        save_state(current_file, release)
        print(f"Adopted {tag}.")
        return
    current = json.loads(current_file.read_text("utf-8"))
    if pending.exists() and not args.check:
        journal = json.loads(pending.read_text("utf-8"))
        if current != journal["new"]:
            activate(args, current)
        pending.unlink()
    release = github.latest()
    tag = release["tag_name"]
    if version(tag) <= version(current["tag"]):
        print(f"No newer stable release ({current['tag']}).")
        return
    if args.check:
        print(f"{tag} is available.")
        return

    releases = args.root / "releases"
    releases.mkdir(exist_ok=True)
    image = f"henya-vault:{tag}"
    with tempfile.TemporaryDirectory(dir=releases) as temporary:
        source, checksum = release_source(github, release, Path(temporary))
        directory = releases / tag
        if directory.exists() and (directory / ".release-checksum").read_text("ascii") != checksum:
            raise ValueError(f"Release {tag} was republished with different contents.")
        docker("build", "--tag", image, str(source))
        candidate = docker("run", "--detach", image, capture=True).strip()
        try:
            verify(candidate, tag)
        finally:
            docker("rm", "--force", candidate)
        if not directory.exists():
            (source / ".release-checksum").write_text(checksum, encoding="ascii")
            source.rename(directory)
    next_release = {"tag": tag, "directory": str(directory), "image": image}
    save_state(pending, {"new": next_release})
    try:
        activate(args, next_release)
        save_state(current_file, next_release)
    except (Exception, KeyboardInterrupt):
        activate(args, current)
        pending.unlink()
        raise
    pending.unlink()
    print(f"Updated web to {tag}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repository", default="pocketpoke/TheHenyaVault2")
    parser.add_argument("--root", required=True, type=Path, help="Private updater state and release directory")
    parser.add_argument("--project", required=True, help="Existing, stable Docker Compose project name")
    parser.add_argument("--compose-env", required=True, type=Path, help="Existing private Compose environment file")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--check", action="store_true")
    modes.add_argument("--adopt", type=Path, help="Register the release used by the currently running web service")
    args = parser.parse_args()
    args.root = args.root.resolve()
    args.compose_env = args.compose_env.resolve(strict=True)
    args.root.mkdir(mode=0o700, parents=True, exist_ok=True)
    token = os.environ.pop("VAULT_GITHUB_TOKEN", "")
    try:
        with (args.root / "update.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            run_update(args, GitHub(args.repository, token))
    except (OSError, ValueError, RuntimeError, KeyError, tarfile.TarError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Update failed: {error}\n")


if __name__ == "__main__":
    main()
