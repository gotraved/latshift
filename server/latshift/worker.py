"""One worker process per device (see drivers/pmd3_session.py for why).

Talks JSON lines over stdin/stdout. Ops: connect, set, clear, close. Every reply has "ok", plus
"error"/"code" on failure. Logs go to stderr; EOF on stdin closes the session.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
from dataclasses import asdict


def main() -> None:
    # Keep the protocol channel clean: anything a library prints goes to stderr.
    proto = os.fdopen(os.dup(sys.stdout.fileno()), "w", buffering=1, encoding="utf-8")
    sys.stdout = sys.stderr
    logging.basicConfig(level=os.environ.get("LATSHIFT_WORKER_LOG", "WARNING"), stream=sys.stderr)
    asyncio.run(_serve(proto))


async def _serve(proto) -> None:
    from .drivers.base import DeviceTarget, DriverError
    from .drivers.pmd3_session import Pmd3Session

    session: Pmd3Session | None = None

    def reply(obj: dict) -> None:
        proto.write(json.dumps(obj) + "\n")
        proto.flush()

    try:
        while True:
            line = await asyncio.to_thread(sys.stdin.readline)
            if not line:
                break
            msg: dict = {}
            try:
                msg = json.loads(line)
                op = msg.get("op")
                if op == "connect":
                    session = Pmd3Session(DeviceTarget.from_json(msg["target"]))
                    info = await session.open()
                    reply({"ok": True, "info": asdict(info)})
                elif op == "set":
                    assert session
                    await session.set(float(msg["lat"]), float(msg["lon"]))
                    reply({"ok": True})
                elif op == "clear":
                    if session:
                        await session.clear()
                    reply({"ok": True})
                elif op == "close":
                    reply({"ok": True})
                    break
                else:
                    reply({"ok": False, "error": f"unknown op {op!r}", "code": "bad_request"})
            except DriverError as e:
                reply({"ok": False, "error": e.message, "code": e.code})
                if msg.get("op") == "connect":
                    break
            except Exception as e:
                logging.exception("worker error")
                reply({"ok": False, "error": f"{type(e).__name__}: {e}", "code": "device_error"})
                if msg.get("op") in ("connect", "set"):
                    break  # the session is probably dead; let the manager reconnect
    finally:
        if session:
            await session.close()


if __name__ == "__main__":
    main()
