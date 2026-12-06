"""Favorites, saved routes, audit log, account deletion."""
from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field
from sqlalchemy import delete, select

from ..crypto import new_id
from ..db import AuditEvent, Device, Favorite, SavedRoute
from ..deps import CurrentUser, Db

router = APIRouter(prefix="/api", tags=["data"])


class FavoriteBody(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class RouteBody(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    points: list[tuple[float, float]] = Field(min_length=2, max_length=5000)
    speed_kmh: float = Field(gt=0, le=300)
    loop: bool = False


def fav_json(f: Favorite) -> dict:
    return {"id": f.id, "name": f.name, "lat": f.lat, "lon": f.lon, "created_at": f.created_at.isoformat()}


def route_json(r: SavedRoute) -> dict:
    return {
        "id": r.id,
        "name": r.name,
        "points": r.points,
        "speed_kmh": r.speed_kmh,
        "loop": r.loop,
        "created_at": r.created_at.isoformat(),
    }


@router.get("/favorites")
async def list_favorites(user: CurrentUser, db: Db) -> list[dict]:
    rows = (await db.execute(select(Favorite).where(Favorite.user_id == user.id).order_by(Favorite.created_at.desc()))).scalars()
    return [fav_json(f) for f in rows]


@router.post("/favorites")
async def add_favorite(body: FavoriteBody, user: CurrentUser, db: Db) -> dict:
    f = Favorite(id=new_id("fav"), user_id=user.id, name=body.name.strip(), lat=body.lat, lon=body.lon)
    db.add(f)
    await db.commit()
    return fav_json(f)


@router.delete("/favorites/{fav_id}")
async def delete_favorite(fav_id: str, user: CurrentUser, db: Db) -> dict:
    await db.execute(delete(Favorite).where(Favorite.id == fav_id, Favorite.user_id == user.id))
    await db.commit()
    return {"ok": True}


@router.get("/routes")
async def list_routes(user: CurrentUser, db: Db) -> list[dict]:
    rows = (await db.execute(select(SavedRoute).where(SavedRoute.user_id == user.id).order_by(SavedRoute.created_at.desc()))).scalars()
    return [route_json(r) for r in rows]


@router.post("/routes")
async def add_route(body: RouteBody, user: CurrentUser, db: Db) -> dict:
    r = SavedRoute(
        id=new_id("rte"),
        user_id=user.id,
        name=body.name.strip(),
        points=[list(p) for p in body.points],
        speed_kmh=body.speed_kmh,
        loop=body.loop,
    )
    db.add(r)
    await db.commit()
    return route_json(r)


@router.delete("/routes/{route_id}")
async def delete_route(route_id: str, user: CurrentUser, db: Db) -> dict:
    await db.execute(delete(SavedRoute).where(SavedRoute.id == route_id, SavedRoute.user_id == user.id))
    await db.commit()
    return {"ok": True}


@router.get("/audit")
async def audit_log(user: CurrentUser, db: Db) -> list[dict]:
    rows = (
        await db.execute(
            select(AuditEvent).where(AuditEvent.user_id == user.id).order_by(AuditEvent.created_at.desc()).limit(100)
        )
    ).scalars()
    names = {d.id: d.name for d in (await db.execute(select(Device).where(Device.user_id == user.id))).scalars()}
    return [
        {
            "id": e.id,
            "action": e.action,
            "device_id": e.device_id,
            "device_name": names.get(e.device_id or ""),
            "created_at": e.created_at.isoformat(),
        }
        for e in rows
    ]
