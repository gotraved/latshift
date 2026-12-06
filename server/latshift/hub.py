"""Pushes session updates to open browser tabs over the WebSocket."""
from __future__ import annotations

import asyncio
from collections import defaultdict
from typing import Any


class Hub:
    def __init__(self) -> None:
        self._subs: dict[str, set[asyncio.Queue]] = defaultdict(set)

    def subscribe(self, user_id: str) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=256)
        self._subs[user_id].add(q)
        return q

    def unsubscribe(self, user_id: str, q: asyncio.Queue) -> None:
        self._subs[user_id].discard(q)
        if not self._subs[user_id]:
            self._subs.pop(user_id, None)

    def publish(self, user_id: str, message: dict[str, Any]) -> None:
        for q in list(self._subs.get(user_id, ())):
            if q.full():
                try:
                    q.get_nowait()  # drop oldest; clients only care about the latest state
                except asyncio.QueueEmpty:
                    pass
            q.put_nowait(message)


hub = Hub()
