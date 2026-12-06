from __future__ import annotations

import time

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select

from ..config import get_settings
from ..db import Device, User, sessionmaker
from ..deps import CurrentUser, Db, audit, get_device, require_entitlement
from ..drivers import DeviceTarget, DriverError


router = APIRouter(prefix="/api/devices", tags=["devices"])

# Latest USB scan results (desktop mode), keyed by UDID.
usb_state: dict[str, dict] = {}


def manager(request: Request):
    return request.app.state.sessions


async def device_json(request: Request, d: Device) -> dict:
    link: dict = {"state": "online" if usb_state.get(d.udid or "") else "offline", "last_handshake_at": None}
    return {
        "id": d.id,
        "name": d.name,
        "transport": d.transport,
        "udid": d.udid,
        "ios_version": d.ios_version,
        "model": d.model,
        "wg_ip": d.wg_ip,
        "has_pairing": bool(d.pair_record_enc) or d.transport == "usb",
        "created_at": d.created_at.isoformat() if d.created_at else None,
        "link": link,
        "usb": usb_state.get(d.udid or "") if d.transport == "usb" else None,
        "session": manager(request).snapshot(d.id),
    }


def target_factory(device_id: str):
    async def load() -> DeviceTarget:
        async with sessionmaker()() as db:
            d = await db.get(Device, device_id)
            if d is None:
                raise DriverError("Device was deleted.", "no_pair_record")
            if d.transport == "usb":
                return DeviceTarget(transport="usb", udid=d.udid)
            raise DriverError("Unsupported device.", "no_pair_record")

    return load


class PatchDevice(BaseModel):
    name: str = Field(min_length=1, max_length=80)


@router.get("")
async def list_devices(request: Request, user: CurrentUser, db: Db) -> list[dict]:
    rows = (await db.execute(select(Device).where(Device.user_id == user.id).order_by(Device.created_at))).scalars()
    return [await device_json(request, d) for d in rows]


@router.patch("/{device_id}")
async def rename_device(device_id: str, body: PatchDevice, request: Request, user: CurrentUser, db: Db) -> dict:
    d = await get_device(db, user, device_id)
    d.name = body.name.strip()
    await db.commit()
    return await device_json(request, d)


@router.delete("/{device_id}")
async def delete_device(device_id: str, request: Request, user: CurrentUser, db: Db) -> dict:
    d = await get_device(db, user, device_id)
    await manager(request).stop(d.id)
    manager(request).sessions.pop(d.id, None)
    await audit(db, user.id, "device_deleted", d.id)
    await db.delete(d)
    await db.commit()
    return {"ok": True}


class LatLon(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class RouteBody(BaseModel):
    points: list[tuple[float, float]] = Field(min_length=2, max_length=5000)
    speed_kmh: float = Field(gt=0, le=300)
    loop: bool = False

    @field_validator("points")
    @classmethod
    def check_points(cls, v):
        for lat, lon in v:
            if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                raise ValueError("coordinate out of range")
        return v


class JoystickBody(BaseModel):
    heading: float
    speed_kmh: float = Field(ge=0, le=300)
    active: bool


class PauseBody(BaseModel):
    paused: bool


async def _session(request: Request, user: User, db, device_id: str):
    require_entitlement(user)
    d = await get_device(db, user, device_id)
    return d, manager(request).get_or_create(d.id, user.id, target_factory(d.id))


@router.post("/{device_id}/location")
async def set_location(device_id: str, body: LatLon, request: Request, user: CurrentUser, db: Db) -> dict:
    d, s = await _session(request, user, db, device_id)
    s.set_static(body.lat, body.lon)
    return s.snapshot()


@router.post("/{device_id}/route")
async def play_route(device_id: str, body: RouteBody, request: Request, user: CurrentUser, db: Db) -> dict:
    d, s = await _session(request, user, db, device_id)
    s.play_route([tuple(p) for p in body.points], body.speed_kmh, body.loop)
    return s.snapshot()


@router.post("/{device_id}/route/pause")
async def pause_route(device_id: str, body: PauseBody, request: Request, user: CurrentUser, db: Db) -> dict:
    d, s = await _session(request, user, db, device_id)
    s.pause_route(body.paused)
    return s.snapshot()


@router.post("/{device_id}/joystick")
async def joystick(device_id: str, body: JoystickBody, request: Request, user: CurrentUser, db: Db) -> dict:
    d, s = await _session(request, user, db, device_id)
    try:
        s.set_joystick(body.heading, body.speed_kmh, body.active)
    except DriverError as e:
        raise HTTPException(409, e.message)
    return s.snapshot()


@router.post("/{device_id}/stop")
async def stop(device_id: str, request: Request, user: CurrentUser, db: Db) -> dict:
    d = await get_device(db, user, device_id)
    s = manager(request).get(d.id)
    if s and (s.mode != "idle" or s.status != "idle"):
        await s.stop()
        await audit(db, user.id, "session_stopped", d.id)
        await db.commit()
    return manager(request).snapshot(d.id)
