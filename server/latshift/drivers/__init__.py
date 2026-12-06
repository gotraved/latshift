from __future__ import annotations

from functools import lru_cache

from ..config import get_settings
from .base import Connection, DeviceInfo, DeviceTarget, Driver, DriverError, parse_pair_record

__all__ = ["Connection", "DeviceInfo", "DeviceTarget", "Driver", "DriverError", "get_driver", "parse_pair_record"]


@lru_cache
def get_driver() -> Driver:
    if get_settings().driver == "mock":
        from .mock import MockDriver

        return MockDriver()
    from .pmd3 import Pmd3Driver

    return Pmd3Driver()
