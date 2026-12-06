"""USB endpoints for the desktop app: discovery, pairing, Developer Mode, pairing file export."""
from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, HTTPException, Request, Response
from sqlalchemy import select

from ..config import get_settings
from ..crypto import new_id
from ..db import Device, sessionmaker
from ..deps import LOCAL_USER_ID, CurrentUser, Db, audit, get_device
from ..drivers import DriverError, get_driver
from .devices import device_json, usb_state

router = APIRouter(prefix="/api/desktop", tags=["desktop"])
log = logging.getLogger("latshift.desktop")
_scan_lock = asyncio.Lock()


def _require_desktop() -> None:
    if get_settings().mode != "desktop":
        raise HTTPException(404, "Only available in the desktop app.")


async def scan_usb() -> None:
    """Rescan USB and add a Device row for any new iPhone."""
    async with _scan_lock:
        try:
            infos = await get_driver().list_usb()
        except DriverError as e:
            usb_state.clear()
            usb_state["__error__"] = {"error": e.message}
            return
        usb_state.clear()
        async with sessionmaker()() as db:
            known = {d.udid: d for d in (await db.execute(select(Device).where(Device.user_id == LOCAL_USER_ID))).scalars()}
            for info in infos:
                usb_state[info.udid] = {"paired": info.paired, "developer_mode": info.developer_mode}
                d = known.get(info.udid)
                if d is None:
                    d = Device(
                        id=new_id("dev"),
                        user_id=LOCAL_USER_ID,
                        name=info.name or "iPhone",
                        transport="usb",
                        udid=info.udid,
                    )
                    db.add(d)
                if info.ios_version:
                    d.ios_version, d.model = info.ios_version, info.model
                    if info.name and d.name == "iPhone":
                        d.name = info.name
            await db.commit()


async def usb_poller() -> None:
    while True:
        try:
            await scan_usb()
        except Exception:  # pragma: no cover
            log.exception("usb scan failed")
        await asyncio.sleep(3)


@router.get("/status")
async def status(user: CurrentUser) -> dict:
    _require_desktop()
    return {"usb_error": usb_state.get("__error__", {}).get("error")}


@router.post("/scan")
async def scan(request: Request, user: CurrentUser, db: Db) -> list[dict]:
    _require_desktop()
    await scan_usb()
    rows = (await db.execute(select(Device).where(Device.user_id == user.id))).scalars()
    return [await device_json(request, d) for d in rows]


@router.post("/devices/{device_id}/pair")
async def pair(device_id: str, request: Request, user: CurrentUser, db: Db) -> dict:
    _require_desktop()
    d = await get_device(db, user, device_id)
    try:
        info = await get_driver().pair_usb(d.udid or "")
    except DriverError as e:
        raise HTTPException(409, e.message)
    d.ios_version, d.model = info.ios_version, info.model
    if info.name:
        d.name = info.name
    await audit(db, user.id, "device_paired", d.id)
    await db.commit()
    await scan_usb()
    return await device_json(request, d)


@router.post("/devices/{device_id}/developer-mode")
async def developer_mode(device_id: str, user: CurrentUser, db: Db) -> dict:
    _require_desktop()
    d = await get_device(db, user, device_id)
    try:
        enabled = await get_driver().reveal_developer_mode(d.udid or "")
    except DriverError as e:
        raise HTTPException(409, e.message)
    except Exception as e:
        raise HTTPException(409, f"Couldn't reach the iPhone ({type(e).__name__}). Is it unlocked and trusted?")
    return {"enabled": enabled}


@router.get("/devices/{device_id}/pairing-file")
async def pairing_file(device_id: str, user: CurrentUser, db: Db) -> Response:
    _require_desktop()
    d = await get_device(db, user, device_id)
    try:
        data = await get_driver().export_pair_record(d.udid or "")
    except DriverError as e:
        raise HTTPException(409, e.message)
    await audit(db, user.id, "pairing_exported", d.id)
    await db.commit()
    return Response(
        data,
        media_type="application/x-plist",
        headers={"Content-Disposition": f'attachment; filename="{(d.name or "iphone").replace(chr(34), "")}.mobiledevicepairing"'},
    )

