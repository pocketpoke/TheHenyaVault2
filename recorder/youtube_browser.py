"""Private, short-lived YouTube sign-in browser controlled over a Unix socket."""

import json
import os
import re
import socketserver
import time
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit

from playwright.sync_api import Error, sync_playwright


SOCKET = Path("/run/vault-youtube/browser.sock")
COOKIES = Path("/var/lib/vault-youtube/cookies.txt")
SIGN_IN = "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F"
WIDTH, HEIGHT = 960, 720
SESSION_SECONDS = 900
KEY = re.compile(r"(?:[A-Za-z0-9]|Enter|Tab|Shift\+Tab|Backspace|Delete|Escape|Home|End|Arrow(?:Left|Right|Up|Down)|Control\+a)\Z")


def is_youtube(domain):
    domain = domain.lstrip(".").lower()
    return domain == "youtube.com" or domain.endswith(".youtube.com")


def export_cookies(cookies, destination=COOKIES):
    rows = ["# Netscape HTTP Cookie File"]
    for item in cookies:
        domain = item["domain"]
        if not is_youtube(domain):
            continue
        name, value, path = item["name"], item["value"], item["path"]
        if any(re.search(r"[\r\n\t]", field) for field in (domain, name, value, path)):
            continue
        rows.append("\t".join([
            ("#HttpOnly_" if item.get("httpOnly") else "") + domain,
            "TRUE" if domain.startswith(".") else "FALSE", path,
            "TRUE" if item["secure"] else "FALSE", str(max(0, int(item["expires"]))), name, value,
        ]))
    with NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n", dir=destination.parent, delete=False) as temporary:
        filename = Path(temporary.name)
        temporary.write("\n".join(rows) + "\n")
    try:
        filename.replace(destination)
    finally:
        filename.unlink(missing_ok=True)


def restrict_request(route):
    url = urlsplit(route.request.url)
    host = url.hostname or ""
    endpoints = ("google.com", "gstatic.com", "googleapis.com", "googleusercontent.com", "ytimg.com", "youtube.com")
    permitted = url.scheme == "https" and any(host == domain or host.endswith("." + domain) for domain in endpoints)
    if route.request.is_navigation_request():
        permitted = permitted and host in {"accounts.google.com", "www.youtube.com", "youtube.com"}
    if permitted:
        route.continue_()
    else:
        route.abort()


class BrowserSession:
    def __init__(self, playwright):
        self.playwright = playwright
        self.browser = None
        self.page = None
        self.owner = None
        self.expires = 0

    def close(self):
        browser = self.browser
        self.browser = self.page = self.owner = None
        if browser:
            try:
                browser.close()
            except Error:
                pass

    def start(self, owner):
        self.browser = self.playwright.chromium.launch(executable_path="/usr/bin/chromium", headless=False)
        try:
            context = self.browser.new_context(viewport={"width": WIDTH, "height": HEIGHT},
                                               accept_downloads=False, service_workers="block")
            context.route("**/*", restrict_request)
            self.page = context.new_page()
            self.page.goto(SIGN_IN, wait_until="domcontentloaded", timeout=12_000)
            self.owner = owner
            self.expires = time.monotonic() + SESSION_SECONDS
        except Error:
            self.close()
            raise


class BrowserServer(socketserver.UnixStreamServer):
    def service_actions(self):
        if self.session.page and time.monotonic() >= self.session.expires:
            self.session.close()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def setup(self):
        self.request.settimeout(5)
        super().setup()

    def reply(self, data, status=200, content_type="application/json"):
        if content_type == "application/json":
            data = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        session = self.server.session
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 8192:
                raise ValueError
            data = json.loads(self.rfile.read(length))
            owner, action = data["owner"], data["action"]
            if not isinstance(owner, str) or not owner:
                raise ValueError
            if session.page and time.monotonic() >= session.expires:
                session.close()
            if action == "status":
                return self.reply({"open": session.owner == owner, "saved": COOKIES.is_file()})
            if session.owner and session.owner != owner:
                return self.reply({"error": "Another administrator is using the sign-in browser."}, 409)
            if action == "start":
                if not session.page:
                    session.start(owner)
            elif action == "clear":
                session.close()
                COOKIES.unlink(missing_ok=True)
            elif not session.page:
                return self.reply({"error": "Open the sign-in browser first."}, 409)
            elif action == "frame":
                return self.reply(session.page.screenshot(type="jpeg", quality=75, timeout=3000), content_type="image/jpeg")
            elif action == "click":
                x, y = data["x"], data["y"]
                if type(x) is not int or type(y) is not int or not (0 <= x < WIDTH and 0 <= y < HEIGHT):
                    raise ValueError
                session.page.mouse.click(x, y)
            elif action == "scroll":
                delta = data["delta"]
                if type(delta) is not int or abs(delta) > 720:
                    raise ValueError
                session.page.mouse.wheel(0, delta)
            elif action == "key":
                if not KEY.fullmatch(data["key"]):
                    raise ValueError
                session.page.keyboard.press(data["key"])
            elif action == "text":
                if not isinstance(data["text"], str) or not 0 < len(data["text"]) <= 256:
                    raise ValueError
                session.page.keyboard.insert_text(data["text"])
            elif action == "save":
                cookies = session.page.context.cookies("https://www.youtube.com/")
                if not any(is_youtube(item["domain"]) and item["name"] in {"SAPISID", "__Secure-3PAPISID"} for item in cookies):
                    return self.reply({"error": "Finish signing into YouTube in the browser before saving."}, 409)
                export_cookies(cookies)
                session.close()
            elif action == "close":
                session.close()
            else:
                raise ValueError
            if session.page:
                session.expires = time.monotonic() + SESSION_SECONDS
            self.reply({"open": session.owner == owner, "saved": COOKIES.is_file()})
        except (KeyError, TypeError, ValueError):
            self.reply({"error": "Invalid browser action."}, 400)
        except Error:
            self.reply({"error": "The sign-in browser could not complete that action."}, 502)


if __name__ == "__main__":
    os.umask(0o077)
    SOCKET.unlink(missing_ok=True)
    with sync_playwright() as playwright, BrowserServer(str(SOCKET), Handler) as server:
        server.session = BrowserSession(playwright)
        server.serve_forever()
