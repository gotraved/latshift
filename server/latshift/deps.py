from __future__ import annotations

from typing import Annotated

from fastapi import Depends, HTTPException, Request, WebSocket
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .config import get_settings
from .crypto import new_id, read_session_token
from .db import AuditEvent, Device, User, get_db, sessionmaker

COOKIE = "ls_session"
LOCAL_USER_ID = "local"

Db = Annotated[AsyncSession, Depends(get_db)]


async def ensure_local_user() -> None:
    async with sessionmaker()() as db:
        if await db.get(User, LOCAL_USER_ID) is None:
            db.add(User(id=LOCAL_USER_ID, email="you@this-computer", password_hash="!", plan="cloud"))
            await db.commit()


async def _user_from_token(db: AsyncSession, token: str | None) -> User | None:
    if get_settings().mode == "desktop":
        return await db.get(User, LOCAL_USER_ID)
    if not token:
        return None
    uid = read_session_token(token)
    return await db.get(User, uid) if uid else None


async def current_user(request: Request, db: Db) -> User:
    user = await _user_from_token(db, request.cookies.get(COOKIE))
    if user is None:
        raise HTTPException(401, "Not signed in")
    return user


async def websocket_user(ws: WebSocket) -> str | None:
    async with sessionmaker()() as db:
        user = await _user_from_token(db, ws.cookies.get(COOKIE))
        return user.id if user else None


CurrentUser = Annotated[User, Depends(current_user)]


def entitled(user: User) -> bool:
    """Whether this user can control devices."""
    return True


def require_entitlement(user: User) -> None:
    if not entitled(user):
        raise HTTPException(402, "Your plan doesn't include device control.")


async def get_device(db: AsyncSession, user: User, device_id: str) -> Device:
    d = await db.get(Device, device_id)
    if d is None or d.user_id != user.id:
        raise HTTPException(404, "Device not found")
    return d


async def audit(db: AsyncSession, user_id: str, action: str, device_id: str | None = None) -> None:
    db.add(AuditEvent(id=new_id("ev"), user_id=user_id, device_id=device_id, action=action))


async def count_users(db: AsyncSession) -> int:
    return len((await db.execute(select(User.id).where(User.id != LOCAL_USER_ID))).all())
