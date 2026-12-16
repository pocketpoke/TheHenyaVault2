"""Admin-operated Chrome desktop and a persistent, private YouTube profile."""
import json
import os
import re
import socketserver
import subprocess
import time
from http.server import BaseHTTPRequestHandler
from pathlib import Path

SOCKET = Path("/run/vault-youtube/browser.sock")
PROFILE = Path("/var/lib/vault-youtube/chrome")
COOKIE_FILES = (PROFILE / "Default/Cookies", PROFILE / "Default/Network/Cookies")
KEY = re.compile(r"(?:Enter|Tab|Shift\+Tab|Backspace|Delete|Escape|Home|End|Arrow(?:Left|Right|Up|Down)|Control\+a)\Z")
KEY_NAMES = {"Enter": "Return", "Backspace": "BackSpace", "Shift+Tab": "shift+Tab", "Control+a": "ctrl+a"}


class Desktop:
    owner = None
    process = None
    expires = 0

    def close(self):
        process = self.process
        self.owner = self.process = None
        if process and process.poll() is None:
            process.terminate()
            try:
                process.wait(5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()

    def refresh(self):
        if self.process and (self.process.poll() is not None or time.monotonic() >= self.expires):
            self.close()

    def start(self, owner):
        self.process = subprocess.Popen([
            "google-chrome-stable", "--user-data-dir=" + str(PROFILE), "--no-first-run",
            "--no-default-browser-check", "--password-store=basic", "--no-sandbox",
            "--kiosk", "https://www.youtube.com/",
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.owner = owner
        self.expires = time.monotonic() + 900


desktop = Desktop()


class Server(socketserver.UnixStreamServer):
    def service_actions(self):
        desktop.refresh()


def input_command(*args, text=None):
    subprocess.run(["xdotool", *args], input=text, text=True, check=True, timeout=3,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def setup(self):
        self.request.settimeout(5)
        super().setup()

    def reply(self, payload, status=200, content_type="application/json"):
        if content_type == "application/json":
            payload = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 8192:
                raise ValueError
            data = json.loads(self.rfile.read(length))
            owner, action = data["owner"], data["action"]
            if not isinstance(owner, str) or not owner:
                raise ValueError
            desktop.refresh()
            if action == "status":
                return self.reply({"open": desktop.owner == owner, "saved": any(path.is_file() for path in COOKIE_FILES)})
            if desktop.owner and desktop.owner != owner:
                return self.reply({"error": "Another administrator is using Chrome."}, 409)
            if action == "start":
                if not desktop.process:
                    desktop.start(owner)
            elif not desktop.process:
                return self.reply({"error": "Open Chrome first."}, 409)
            elif action == "frame":
                image = subprocess.check_output(["import", "-window", "root", "-quality", "75", "jpeg:-"],
                                                stderr=subprocess.DEVNULL, timeout=4)
                return self.reply(image, content_type="image/jpeg")
            elif action == "click":
                x, y = data["x"], data["y"]
                if type(x) is not int or type(y) is not int or not (0 <= x < 960 and 0 <= y < 720):
                    raise ValueError
                input_command("mousemove", str(x), str(y), "click", "1")
            elif action == "scroll":
                delta = data["delta"]
                if type(delta) is not int or abs(delta) > 720:
                    raise ValueError
                if delta:
                    input_command("click", "--repeat", str(min(8, max(1, abs(delta) // 40))), "5" if delta > 0 else "4")
            elif action == "key":
                key = data["key"]
                if not KEY.fullmatch(key):
                    raise ValueError
                input_command("key", KEY_NAMES.get(key, key.removeprefix("Arrow")))
            elif action == "text":
                value = data["text"]
                if not isinstance(value, str) or not 0 < len(value) <= 256 or "\x00" in value:
                    raise ValueError
                input_command("type", "--clearmodifiers", "--file", "-", text=value)
            elif action in {"save", "close"}:
                desktop.close()
            else:
                raise ValueError
            if desktop.process:
                desktop.expires = time.monotonic() + 900
            self.reply({"open": desktop.owner == owner, "saved": any(path.is_file() for path in COOKIE_FILES)})
        except (KeyError, TypeError, ValueError):
            self.reply({"error": "Invalid browser action."}, 400)
        except (OSError, subprocess.SubprocessError):
            self.reply({"error": "Chrome could not complete that action."}, 502)


if __name__ == "__main__":
    os.umask(0o077)
    SOCKET.unlink(missing_ok=True)
    with Server(str(SOCKET), Handler) as server:
        server.serve_forever()
