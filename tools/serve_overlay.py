"""
TikTok AI Bridge — Static File Server for OBS Overlay
=====================================================
Serve obs-overlay/index.html + assets via HTTP
สำหรับ OBS Browser Source (สะดวกกว่า file://)

Usage:
  python3 tools/serve_overlay.py [--port 8888]
  → http://localhost:8888/
"""

import os, sys, logging
from http.server import HTTPServer, SimpleHTTPRequestHandler

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("serve-overlay")

port = int(os.getenv("OVERLAY_PORT", sys.argv[1] if len(sys.argv) > 1 else "8888"))
base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=base_dir, **kwargs)

    def log_message(self, fmt, *args):
        logger.info(f"{self.client_address[0]} - {fmt % args}")


def main():
    os.chdir(base_dir)
    server = HTTPServer(("0.0.0.0", port), Handler)
    logger.info(f"📂 Serving OBS Overlay at http://0.0.0.0:{port}")
    logger.info(f"   OBS Browser Source → http://localhost:{port}/obs-overlay/")
    logger.info("")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        logger.info("⏹ Server stopped")
        server.server_close()


if __name__ == "__main__":
    main()
