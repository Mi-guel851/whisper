#!/usr/bin/env python3
"""
Serves the dashboard premium visual review — and only that review.

Same contract as `serve.py`: the root maps to the review page, every other
path stays relative to the repo root so the shell can link the app's
compiled stylesheet (/.next/static/chunks/*.css) and /public assets.

    python3 design/serve-dashboard-preview.py            # http://localhost:4174
    python3 design/serve-dashboard-preview.py 8080       # another port
"""

from __future__ import annotations

import http.server
import os
import socketserver
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PREVIEW = "/design/dashboard-premium-preview.html"


class PreviewHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def do_GET(self) -> None:  # noqa: N802 — the stdlib's spelling
        if self.path in ("/", "/index.html"):
            self.path = PREVIEW
        super().do_GET()

    def list_directory(self, path):  # noqa: D102
        # Never render a directory listing: this server exists to show one page.
        self.send_error(404, "Not found")
        return None

    def log_message(self, fmt, *args):  # noqa: D102
        sys.stderr.write("preview %s\n" % (fmt % args))


def main() -> None:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 4174
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(("0.0.0.0", port), PreviewHandler) as httpd:
        print(f"Dashboard preview on http://0.0.0.0:{port}{PREVIEW}")
        httpd.serve_forever()


if __name__ == "__main__":
    main()
