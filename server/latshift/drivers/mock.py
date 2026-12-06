"""Fake iPhone for development and tests."""
from __future__ import annotations

import asyncio
import logging
import plistlib

from .base import Connection, DeviceInfo, DeviceTarget, Driver, DriverError

log = logging.getLogger("latshift.mock")

MOCK_UDID = "00008130-000A1B2C3D4E5F60"


class MockConnection(Connection):
    def __init__(self, info: DeviceInfo) -> None:
        self.info = info
        self._alive = True
        self.location: tuple[float, float] | None = None

    @property
    def alive(self) -> bool:
        return self._alive

    async def set_location(self, lat: float, lon: float) -> None:
        if not self._alive:
            raise DriverError("Connection closed")
        self.location = (lat, lon)
        log.debug("mock %s -> %.5f, %.5f", self.info.udid, lat, lon)

    async def clear(self) -> None:
        self.location = None

    async def close(self) -> None:
        self._alive = False


class MockDriver(Driver):
    name = "mock"

    def __init__(self, connect_delay: float = 0.6) -> None:
        self.connect_delay = connect_delay
        self.paired = False

    async def connect(self, target: DeviceTarget) -> Connection:
        await asyncio.sleep(self.connect_delay)
        if target.transport == "wg" and not target.pair_record:
            raise DriverError("No pairing record uploaded for this device yet.", "no_pair_record")
        udid = target.udid or (target.pair_record or {}).get("UDID") or MOCK_UDID
        return MockConnection(DeviceInfo(udid=udid, name="Mock iPhone", ios_version="18.2", model="iPhone16,1"))

    async def list_usb(self) -> list[DeviceInfo]:
        return [
            DeviceInfo(
                udid=MOCK_UDID,
                name="Mock iPhone",
                ios_version="18.2",
                model="iPhone16,1",
                paired=self.paired,
                developer_mode=self.paired,
            )
        ]

    async def pair_usb(self, udid: str) -> DeviceInfo:
        await asyncio.sleep(1.0)
        self.paired = True
        return (await self.list_usb())[0]

    async def reveal_developer_mode(self, udid: str) -> bool:
        return True

    async def export_pair_record(self, udid: str) -> bytes:
        if not self.paired:
            raise DriverError("Pair the device first.", "not_paired")
        return plistlib.dumps(
            {
                "HostID": "MOCK-HOST",
                "HostCertificate": b"mock",
                "HostPrivateKey": b"mock",
                "DeviceCertificate": b"mock",
                "RootCertificate": b"mock",
                "SystemBUID": "MOCK",
                "UDID": udid,
            }
        )
