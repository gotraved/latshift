from __future__ import annotations

import plistlib
from abc import ABC, abstractmethod
from dataclasses import asdict, dataclass, field
from typing import Any, Literal


class DriverError(Exception):
    """Error whose message is meant for the user."""

    def __init__(self, message: str, code: str = "device_error") -> None:
        super().__init__(message)
        self.message = message
        self.code = code


@dataclass
class DeviceTarget:
    transport: Literal["wg", "usb"]
    host: str | None = None  # network address of the phone (transport=wg)
    udid: str | None = None
    pair_record: dict[str, Any] | None = field(default=None, repr=False)

    def to_json(self) -> dict[str, Any]:
        d = asdict(self)
        if self.pair_record is not None:
            d["pair_record"] = plistlib.dumps(self.pair_record).decode()
        return d

    @classmethod
    def from_json(cls, d: dict[str, Any]) -> "DeviceTarget":
        pr = d.get("pair_record")
        return cls(
            transport=d["transport"],
            host=d.get("host"),
            udid=d.get("udid"),
            pair_record=plistlib.loads(pr.encode()) if pr else None,
        )


@dataclass
class DeviceInfo:
    udid: str
    name: str | None = None
    ios_version: str | None = None
    model: str | None = None
    paired: bool | None = None
    developer_mode: bool | None = None


class Connection(ABC):
    info: DeviceInfo

    @property
    @abstractmethod
    def alive(self) -> bool: ...

    @abstractmethod
    async def set_location(self, lat: float, lon: float) -> None: ...

    @abstractmethod
    async def clear(self) -> None: ...

    @abstractmethod
    async def close(self) -> None: ...


class Driver(ABC):
    """Talks to iPhones. One Connection is one live location-simulation session."""

    name: str

    @abstractmethod
    async def connect(self, target: DeviceTarget) -> Connection: ...

    async def list_usb(self) -> list[DeviceInfo]:
        return []

    async def pair_usb(self, udid: str) -> DeviceInfo:
        raise DriverError("USB pairing is not supported by this driver")

    async def reveal_developer_mode(self, udid: str) -> bool:
        raise DriverError("Not supported by this driver")

    async def export_pair_record(self, udid: str) -> bytes:
        raise DriverError("Not supported by this driver")


def parse_pair_record(data: bytes) -> dict[str, Any]:
    """Load a pairing record (XML or binary plist)."""
    try:
        record = plistlib.loads(data)
    except Exception:
        raise DriverError("That file isn't a valid pairing record (.plist / .mobiledevicepairing).", "bad_pair_record")
    if not isinstance(record, dict) or not {"HostID", "HostCertificate", "HostPrivateKey"} <= set(record):
        raise DriverError(
            "Pairing record is missing HostID / HostCertificate / HostPrivateKey.", "bad_pair_record"
        )
    return record
