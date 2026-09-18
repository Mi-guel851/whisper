#!/usr/bin/env python3
"""
Serves the design preview — and only the design preview.

`python3 -m http.server` would list the whole repository at "/", which is not a
useful thing to open in a browser tab. This maps the root onto the review page
and keeps every other path relative to the repo root, so the preview can link
the app's real stylesheet (`/app/globals.css`) while remaining a dead end for
anything else that happens to be in the tree.

    python3 design/serve.py            # http://localhost:4173
    python3 design/serve.py 8080       # another port
"""

from __future__ import annotations

import http.server
import os
import socketserver
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PREVIEW = "/design/friends-hub-preview.html"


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

    def log_message(self, fmt: str, *args) -> None:  # noqa: D102
        sys.stderr.write("preview %s\n" % (fmt % args))


def main() -> None:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 4173
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(("0.0.0.0", port), PreviewHandler) as httpd:
        print(f"Friends hub preview on http://0.0.0.0:{port}{PREVIEW}")
        httpd.serve_forever()


if __name__ == "__main__":
    main()
