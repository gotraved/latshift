"""Real devices. Each connection is a latshift.worker subprocess."""
from __future__ import annotations

import asyncio
import json
import logging
import sys

from .base import Connection, DeviceInfo, DeviceTarget, Driver, DriverError

log = logging.getLogger("latshift.pmd3")

CONNECT_TIMEOUT = 120  # first connect may download + personalize the Developer Disk Image
CALL_TIMEOUT = 20


class WorkerConnection(Connection):
    def __init__(self, proc: asyncio.subprocess.Process) -> None:
        self.proc = proc
        self.info = DeviceInfo(udid="")
        self._lock = asyncio.Lock()

    @property
    def alive(self) -> bool:
        return self.proc.returncode is None

    async def call(self, msg: dict, timeout: float = CALL_TIMEOUT) -> dict:
        async with self._lock:
            if not self.alive or self.proc.stdin is None or self.proc.stdout is None:
                raise DriverError("Device session ended.", "session_closed")
            try:
                self.proc.stdin.write((json.dumps(msg) + "\n").encode())
                await self.proc.stdin.drain()
                line = await asyncio.wait_for(self.proc.stdout.readline(), timeout)
            except (asyncio.TimeoutError, ConnectionError, BrokenPipeError) as e:
                await self._kill()
                raise DriverError("The iPhone stopped responding.", "timeout") from e
            if not line:
                await self._kill()
                raise DriverError("Device session ended unexpectedly.", "session_closed")
            resp = json.loads(line)
            if not resp.get("ok"):
                raise DriverError(resp.get("error", "Unknown device error"), resp.get("code", "device_error"))
            return resp

    async def set_location(self, lat: float, lon: float) -> None:
        await self.call({"op": "set", "lat": lat, "lon": lon})

    async def clear(self) -> None:
        await self.call({"op": "clear"})

    async def close(self) -> None:
        if self.alive:
            try:
                await asyncio.wait_for(self.call({"op": "close"}), 5)
            except Exception:
                pass
        await self._kill()

    async def _kill(self) -> None:
        if self.proc.returncode is None:
            self.proc.kill()
            try:
                await asyncio.wait_for(self.proc.wait(), 5)
            except asyncio.TimeoutError:
                pass


class Pmd3Driver(Driver):
    name = "pmd3"

    async def connect(self, target: DeviceTarget) -> Connection:
        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            "-m",
            "latshift.worker",
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
        )
        conn = WorkerConnection(proc)
        try:
            resp = await conn.call({"op": "connect", "target": target.to_json()}, timeout=CONNECT_TIMEOUT)
        except BaseException:
            await conn._kill()
            raise
        conn.info = DeviceInfo(**resp["info"])
        return conn

    async def list_usb(self) -> list[DeviceInfo]:
        from . import pmd3_session

        return await pmd3_session.list_usb()

    async def pair_usb(self, udid: str) -> DeviceInfo:
        from . import pmd3_session

        return await pmd3_session.pair_usb(udid)

    async def reveal_developer_mode(self, udid: str) -> bool:
        from . import pmd3_session

        return await pmd3_session.reveal_developer_mode(udid)

    async def export_pair_record(self, udid: str) -> bytes:
        from . import pmd3_session

        return await pmd3_session.export_pair_record(udid)
