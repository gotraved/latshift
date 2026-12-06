"""Device sessions: keep the connection open and push the current position every tick.

One task per device: reconnect with backoff if needed, work out where the device should be for the
current mode (static / route / joystick), send it, sleep, repeat.
"""
from __future__ import annotations

import asyncio
import logging
import math
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable, Literal

from .drivers import Connection, DeviceTarget, Driver, DriverError

log = logging.getLogger("latshift.sessions")

Mode = Literal["idle", "static", "route", "joystick"]
Status = Literal["idle", "connecting", "active", "error"]

ROUTE_TICK = 1.0
JOYSTICK_TICK = 0.5
EARTH_R = 6371000.0


def haversine(a: tuple[float, float], b: tuple[float, float]) -> float:
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * EARTH_R * math.asin(math.sqrt(min(1.0, h)))


def move(p: tuple[float, float], heading_deg: float, meters: float) -> tuple[float, float]:
    """Destination point given start, bearing and distance (spherical earth)."""
    lat1, lon1, brg = math.radians(p[0]), math.radians(p[1]), math.radians(heading_deg)
    d = meters / EARTH_R
    lat2 = math.asin(math.sin(lat1) * math.cos(d) + math.cos(lat1) * math.sin(d) * math.cos(brg))
    lon2 = lon1 + math.atan2(math.sin(brg) * math.sin(d) * math.cos(lat1), math.cos(d) - math.sin(lat1) * math.sin(lat2))
    return (math.degrees(lat2), (math.degrees(lon2) + 540) % 360 - 180)


@dataclass
class Route:
    points: list[tuple[float, float]]
    speed_mps: float
    loop: bool
    cum: list[float] = field(default_factory=list)
    traveled: float = 0.0
    paused: bool = False

    def __post_init__(self) -> None:
        if self.loop and len(self.points) > 2 and self.points[0] != self.points[-1]:
            self.points = [*self.points, self.points[0]]
        self.cum = [0.0]
        for i in range(1, len(self.points)):
            self.cum.append(self.cum[-1] + haversine(self.points[i - 1], self.points[i]))

    @property
    def total(self) -> float:
        return self.cum[-1]

    @property
    def done(self) -> bool:
        return not self.loop and self.traveled >= self.total

    @property
    def progress(self) -> float:
        return 1.0 if self.total == 0 else min(1.0, (self.traveled % self.total if self.loop else self.traveled) / self.total)

    def advance(self, dt: float) -> tuple[float, float]:
        if not self.paused:
            self.traveled += self.speed_mps * dt
        d = self.traveled % self.total if (self.loop and self.total > 0) else min(self.traveled, self.total)
        for i in range(1, len(self.cum)):
            if d <= self.cum[i]:
                seg = self.cum[i] - self.cum[i - 1]
                t = 0.0 if seg == 0 else (d - self.cum[i - 1]) / seg
                a, b = self.points[i - 1], self.points[i]
                return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        return self.points[-1]


@dataclass
class Joystick:
    heading: float = 0.0
    speed_mps: float = 0.0
    active: bool = False


class DeviceSession:
    def __init__(self, manager: "SessionManager", device_id: str, user_id: str, target_factory: Callable[[], Awaitable[DeviceTarget]]) -> None:
        self.manager = manager
        self.device_id = device_id
        self.user_id = user_id
        self.target_factory = target_factory
        self.conn: Connection | None = None
        self.mode: Mode = "idle"
        self.status: Status = "idle"
        self.error: str | None = None
        self.error_code: str | None = None
        self.location: tuple[float, float] | None = None
        self.target_location: tuple[float, float] | None = None
        self.route: Route | None = None
        self.joystick = Joystick()
        self.connected_since: float | None = None
        self.device_info: dict[str, Any] | None = None
        self._dirty = False
        self._task: asyncio.Task | None = None
        self._wake = asyncio.Event()

    def set_static(self, lat: float, lon: float) -> None:
        self.mode = "static"
        self.route = None
        self.joystick.active = False
        self.target_location = (lat, lon)
        self._dirty = True
        self._ensure_running()

    def play_route(self, points: list[tuple[float, float]], speed_kmh: float, loop: bool) -> None:
        self.mode = "route"
        self.route = Route(points=points, speed_mps=speed_kmh / 3.6, loop=loop)
        self.joystick.active = False
        self._dirty = True
        self._ensure_running()

    def pause_route(self, paused: bool) -> None:
        if self.route:
            self.route.paused = paused
            self.manager.notify(self)

    def set_joystick(self, heading: float, speed_kmh: float, active: bool) -> None:
        if self.location is None and self.target_location is None:
            raise DriverError("Set a starting location first.", "no_location")
        if self.mode != "joystick":
            self.target_location = self.location or self.target_location
        self.mode = "joystick"
        self.route = None
        self.joystick = Joystick(heading=heading % 360, speed_mps=max(0.0, speed_kmh) / 3.6, active=active)
        self._ensure_running()

    async def stop(self) -> None:
        self.mode = "idle"
        self.route = None
        self.joystick.active = False
        task, self._task = self._task, None
        if task:
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        if self.conn:
            try:
                await self.conn.clear()
            except Exception:
                pass
            await self.conn.close()
            self.conn = None
        self.status = "idle"
        self.error = None
        self.error_code = None
        self.connected_since = None
        self.location = None
        self.manager.notify(self)

    def _ensure_running(self) -> None:
        self._wake.set()
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run(), name=f"session:{self.device_id}")
        self.manager.notify(self)

    async def _run(self) -> None:
        backoff = 1.0
        last = time.monotonic()
        while self.mode != "idle":
            try:
                if self.conn is None or not self.conn.alive:
                    if self.conn is not None:
                        await self.conn.close()
                    self.conn = None
                    self.status = "connecting"
                    self.manager.notify(self)
                    target = await self.target_factory()
                    self.conn = await self.manager.driver.connect(target)
                    self.device_info = {
                        "udid": self.conn.info.udid,
                        "name": self.conn.info.name,
                        "ios_version": self.conn.info.ios_version,
                        "model": self.conn.info.model,
                    }
                    self.connected_since = time.time()
                    self._dirty = True
                    await self.manager.on_connected(self)

                now = time.monotonic()
                dt, last = now - last, now
                pos = self._next_position(min(dt, 5.0))
                if pos is not None:
                    await self.conn.set_location(*pos)
                    self.location = pos
                    self._dirty = False
                    await self.manager.on_moved(self)
                if self.status != "active" or self.error:
                    self.status, self.error, self.error_code = "active", None, None
                self.manager.notify(self)
                backoff = 1.0

                if self.mode == "route" and self.route and self.route.done:
                    self.target_location = self.route.points[-1]
                    self.mode = "static"
                    self.route = None
                    self.manager.notify(self)

                tick = JOYSTICK_TICK if self.mode == "joystick" else ROUTE_TICK
                self._wake.clear()
                try:
                    await asyncio.wait_for(self._wake.wait(), tick)
                except asyncio.TimeoutError:
                    pass
            except asyncio.CancelledError:
                raise
            except DriverError as e:
                await self._fail(e.message, e.code)
                if e.code in ("no_pair_record", "not_paired", "ios_too_old", "developer_mode_off", "not_entitled"):
                    self.mode = "idle"  # needs user action; don't hammer the phone
                    self.manager.notify(self)
                    return
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, 30)
            except Exception as e:  # pragma: no cover - defensive
                log.exception("session %s crashed", self.device_id)
                await self._fail(f"Unexpected error: {type(e).__name__}", "internal")
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, 30)

    async def _fail(self, message: str, code: str) -> None:
        self.status, self.error, self.error_code = "error", message, code
        self.connected_since = None
        if self.conn:
            try:
                await self.conn.close()
            except Exception:
                pass
            self.conn = None
        self.manager.notify(self)

    def _next_position(self, dt: float) -> tuple[float, float] | None:
        if self.mode == "static":
            return self.target_location if self._dirty else None
        if self.mode == "route" and self.route:
            return self.route.advance(0 if self._dirty and self.route.traveled == 0 else dt)
        if self.mode == "joystick":
            base = self.location or self.target_location
            if base is None:
                return None
            if self.joystick.active and self.joystick.speed_mps > 0:
                return move(base, self.joystick.heading, self.joystick.speed_mps * dt)
            return base if self._dirty else None
        return None

    def snapshot(self) -> dict[str, Any]:
        r = self.route
        return {
            "status": self.status,
            "mode": self.mode,
            "error": self.error,
            "error_code": self.error_code,
            "location": {"lat": self.location[0], "lon": self.location[1]} if self.location else None,
            "connected_since": datetime.fromtimestamp(self.connected_since, timezone.utc).isoformat() if self.connected_since else None,
            "route": {
                "points": [list(p) for p in r.points],
                "progress": r.progress,
                "speed_kmh": r.speed_mps * 3.6,
                "loop": r.loop,
                "paused": r.paused,
                "total_m": r.total,
            }
            if r
            else None,
            "joystick": {
                "heading": self.joystick.heading,
                "speed_kmh": self.joystick.speed_mps * 3.6,
                "active": self.joystick.active,
            }
            if self.mode == "joystick"
            else None,
        }


class SessionManager:
    def __init__(self, driver: Driver) -> None:
        self.driver = driver
        self.sessions: dict[str, DeviceSession] = {}
        self.listeners: list[Callable[[DeviceSession], None]] = []
        self.connected_hooks: list[Callable[[DeviceSession], Awaitable[None]]] = []
        self.moved_hooks: list[Callable[[DeviceSession], Awaitable[None]]] = []

    def get(self, device_id: str) -> DeviceSession | None:
        return self.sessions.get(device_id)

    def get_or_create(self, device_id: str, user_id: str, target_factory: Callable[[], Awaitable[DeviceTarget]]) -> DeviceSession:
        s = self.sessions.get(device_id)
        if s is None:
            s = DeviceSession(self, device_id, user_id, target_factory)
            self.sessions[device_id] = s
        else:
            s.target_factory = target_factory
        return s

    def snapshot(self, device_id: str) -> dict[str, Any]:
        s = self.sessions.get(device_id)
        if s:
            return s.snapshot()
        return DeviceSession(self, device_id, "", _no_target).snapshot()

    def notify(self, s: DeviceSession) -> None:
        for fn in self.listeners:
            try:
                fn(s)
            except Exception:  # pragma: no cover
                log.exception("listener failed")

    async def on_connected(self, s: DeviceSession) -> None:
        for fn in self.connected_hooks:
            await fn(s)

    async def on_moved(self, s: DeviceSession) -> None:
        for fn in self.moved_hooks:
            await fn(s)

    async def stop(self, device_id: str) -> None:
        s = self.sessions.get(device_id)
        if s:
            await s.stop()

    async def shutdown(self) -> None:
        await asyncio.gather(*(s.stop() for s in list(self.sessions.values())), return_exceptions=True)


async def _no_target() -> DeviceTarget:  # pragma: no cover
    raise DriverError("no target")
