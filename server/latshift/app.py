from __future__ import annotations

import asyncio
import logging
import mimetypes
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select

from . import __version__
from .api import data, desktop, devices, me

from .config import get_settings
from .db import Device, dispose_db, init_db, sessionmaker
from .deps import audit, ensure_local_user, websocket_user
from .drivers import get_driver
from .hub import hub
from .sessions import DeviceSession, SessionManager

log = logging.getLogger("latshift")

# Windows registries often lack these; module workers require a JS MIME type.
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/manifest+json", ".webmanifest")


def _session_message(s: DeviceSession) -> dict:
    return {"type": "session", "device_id": s.device_id, "session": s.snapshot()}


async def _on_connected(s: DeviceSession) -> None:
    async with sessionmaker()() as db:
        d = await db.get(Device, s.device_id)
        if d and s.device_info:
            d.udid = s.device_info.get("udid") or d.udid
            d.ios_version = s.device_info.get("ios_version") or d.ios_version
            d.model = s.device_info.get("model") or d.model
        await audit(db, s.user_id, "session_started", s.device_id)
        await db.commit()


@asynccontextmanager
async def lifespan(app: FastAPI):
    s = get_settings()
    await init_db()
    manager = SessionManager(get_driver())
    manager.listeners.append(lambda sess: hub.publish(sess.user_id, _session_message(sess)))
    manager.connected_hooks.append(_on_connected)
    app.state.sessions = manager
    background: list[asyncio.Task] = []

    if s.mode == "desktop":
        await ensure_local_user()
        background.append(asyncio.create_task(desktop.usb_poller()))

    log.info("Latshift %s ready (mode=%s, driver=%s)", __version__, s.mode, s.driver)
    try:
        yield
    finally:
        for t in background:
            t.cancel()
            with suppress(asyncio.CancelledError, Exception):
                await t
        await manager.shutdown()
        await dispose_db()


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(title="Latshift", version=__version__, lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/openapi.json")

    @app.exception_handler(RequestValidationError)
    async def validation_handler(_: Request, exc: RequestValidationError):
        first = exc.errors()[0] if exc.errors() else {}
        field = ".".join(str(x) for x in first.get("loc", [])[1:])
        msg = first.get("msg", "Invalid request")
        return JSONResponse({"detail": f"{field}: {msg}" if field else msg}, status_code=422)

    for r in (me.router, devices.router, data.router, desktop.router):
        app.include_router(r)

    @app.get("/api/meta")
    async def meta() -> dict:
        info = {
            "name": "Latshift",
            "version": __version__,
            "mode": s.mode,
            "driver": s.driver,
            "signup_allowed": False,
        }
        return info

    @app.get("/api/health")
    async def health() -> dict:
        return {"ok": True}

    @app.websocket("/api/ws")
    async def ws(socket: WebSocket) -> None:
        user_id = await websocket_user(socket)
        if not user_id:
            await socket.close(code=4401)
            return
        await socket.accept()
        q = hub.subscribe(user_id)
        manager: SessionManager = app.state.sessions
        for sess in list(manager.sessions.values()):
            if sess.user_id == user_id:
                await socket.send_json(_session_message(sess))

        async def drain_client() -> None:
            with suppress(WebSocketDisconnect, Exception):
                while True:
                    await socket.receive_text()  # we only use it to detect disconnects / pings

        reader = asyncio.create_task(drain_client())
        try:
            while not reader.done():
                get = asyncio.create_task(q.get())
                done, _ = await asyncio.wait({get, reader}, return_when=asyncio.FIRST_COMPLETED)
                if get in done:
                    await socket.send_json(get.result())
                else:
                    get.cancel()
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            reader.cancel()
            hub.unsubscribe(user_id, q)

    dist = s.dist_dir
    if (dist / "index.html").exists():
        if (dist / "assets").exists():
            app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        async def spa(path: str):
            if path.startswith("api/"):
                raise HTTPException(404)
            f = (dist / path).resolve()
            if path and f.is_file() and dist.resolve() in f.parents:
                return FileResponse(f)
            return FileResponse(dist / "index.html", headers={"Cache-Control": "no-cache"})
    else:
        @app.get("/", include_in_schema=False)
        async def no_ui() -> dict:
            return {"message": "Latshift API is running. Build the web app (cd web && npm run build) to serve the UI here."}

    return app
