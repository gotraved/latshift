from __future__ import annotations

from fastapi import APIRouter

from ..db import User
from ..deps import CurrentUser, entitled

router = APIRouter(prefix="/api/auth", tags=["auth"])


def user_json(u: User) -> dict:
    return {
        "id": u.id,
        "email": u.email,
        "plan": u.plan,
        "entitled": entitled(u),
        "created_at": u.created_at.isoformat() if u.created_at else None,
    }


@router.get("/me")
async def me(user: CurrentUser) -> dict:
    return user_json(user)
