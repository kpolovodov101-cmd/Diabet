"""WSGI entry point for the TLS reverse proxy. Keep this port private."""
import io
import os
import re
import threading
from email.message import Message
from http import HTTPStatus
from types import SimpleNamespace

from waitress import serve
import level_accounts
from start_level import ACCOUNT_DB, LevelRoutes, purge_periodically


def site_host():
    value = os.environ.get("LEVEL_DOMAIN", "").strip().lower()
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    if len(value) > 253 or not re.fullmatch(rf"localhost|(?:{label}\.)+[a-z]{{2,63}}", value):
        raise SystemExit("Set LEVEL_DOMAIN to a plain domain name, e.g. diary.example.org")
    return value


settings = SimpleNamespace(public=True, trusted_host=site_host(),
                           model_enabled=bool(os.environ.get("LEVEL_OLLAMA_URL")))


class Request(LevelRoutes):
    """Reuse the local application's routing, authentication and response policies."""
    def __init__(self, environ):
        self.server = settings
        self.command = environ["REQUEST_METHOD"]
        self.path = environ["PATH_INFO"]
        self.headers = Message()
        for key, value in environ.items():
            if key.startswith("HTTP_"):
                self.headers[key[5:].replace("_", "-")] = value
        self.headers["Content-Length"] = environ.get("CONTENT_LENGTH") or "0"
        self.headers["Content-Type"] = environ.get("CONTENT_TYPE", "")
        self.rfile = environ["wsgi.input"]
        self.wfile = io.BytesIO()
        self.status = 500
        self.response_headers = []

    def send_response(self, code):
        self.status = code

    def send_header(self, name, value):
        if name.lower() != "connection":
            self.response_headers.append((name, value))

    def end_headers(self):
        pass


def app(environ, start_response):
    request = Request(environ)
    if request.command in ("HEAD", "GET"):
        request.do_GET()
    elif request.command == "POST":
        request.do_POST()
    else:
        request.reply(405, {"error": "Method not allowed"}, headers={"Allow": "GET, HEAD, POST"})
    status = HTTPStatus(request.status)
    start_response(f"{status.value} {status.phrase}", request.response_headers)
    return [request.wfile.getvalue()]


if __name__ == "__main__":
    os.umask(0o077)
    level_accounts.initialize(ACCOUNT_DB)
    from backup_level import schedule
    schedule(ACCOUNT_DB)
    if settings.model_enabled:
        threading.Thread(target=purge_periodically, daemon=True).start()
    # Only Caddy can reach this port on the private Compose network.
    serve(app, host="0.0.0.0", port=8000, threads=6, ident="Level",
          channel_timeout=45, connection_limit=160, max_request_header_size=16384,
          max_request_body_size=4_000_001, trusted_proxy="*", trusted_proxy_count=1,
          trusted_proxy_headers={"x-forwarded-for", "x-forwarded-proto"})
