"""Latshift command line.

  latshift desktop    Run the desktop app: local server + window, talks to iPhones over USB.
  latshift dev        Run with a simulated iPhone, for UI development.
"""
from __future__ import annotations

import argparse
import logging
import os
import sys
import threading
import time
import webbrowser



def _run(host: str, port: int) -> None:
    import uvicorn

    from .app import create_app

    uvicorn.run(create_app(), host=host, port=port, log_level="info", proxy_headers=True, forwarded_allow_ips="*")




def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="latshift", description="Latshift: location changer for iPhone")
    sub = parser.add_subparsers(dest="cmd", required=True)
    commands = ["desktop", "dev"]
    for name in commands:
        p = sub.add_parser(name)
        p.add_argument("--host", default=None)
        p.add_argument("--port", type=int, default=None)
    d = sub.choices["desktop"]
    d.add_argument("--browser", action="store_true", help="open in your browser instead of an app window")
    d.add_argument("--headless", action="store_true", help="only run the local server (no window, no browser)")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


    if args.cmd == "dev":
        os.environ.setdefault("LATSHIFT_DRIVER", "mock")
        os.environ.setdefault("LATSHIFT_MODE", "desktop")
        os.environ.setdefault("LATSHIFT_DATA_DIR", os.path.abspath(".latshift-dev"))
    if args.cmd == "desktop":
        os.environ["LATSHIFT_MODE"] = "desktop"

    from .config import get_settings

    s = get_settings()
    host = args.host or s.host
    port = args.port or s.port

    if args.cmd != "desktop" or args.headless:
        _run("127.0.0.1" if args.cmd == "desktop" else host, port)
        return

    url = f"http://127.0.0.1:{port}/app"
    server = threading.Thread(target=_run, args=("127.0.0.1", port), daemon=True)
    server.start()
    time.sleep(1.2)
    if not args.browser:
        try:
            import webview  # pywebview

            webview.create_window("Latshift", url, width=1280, height=820, min_size=(900, 600), background_color="#09090b")
            webview.start()
            return
        except ImportError:
            print("pywebview isn't installed, opening in your browser instead (pip install pywebview).", file=sys.stderr)
    webbrowser.open(url)
    try:
        server.join()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
