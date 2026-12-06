"""Location simulation on a real iPhone (pymobiledevice3). Runs inside latshift.worker.

pymobiledevice3's no-root tunnel uses a process-wide TCP stack, so one process can only hold one
iOS 17+ tunnel. That's why each device gets its own worker.

iOS 17.4+: lockdown -> CoreDeviceProxy tunnel -> mount the DDI -> DVT LocationSimulation, kept open
(closing the channel ends the simulation). Older iOS uses the legacy simulatelocation service.
"""
from __future__ import annotations

import logging
from contextlib import AsyncExitStack
from typing import Any

from .base import DeviceInfo, DeviceTarget, DriverError

log = logging.getLogger("latshift.pmd3")


def _major(version: str | None) -> int:
    try:
        return int((version or "0").split(".")[0])
    except ValueError:
        return 0


async def _open_lockdown(target: DeviceTarget):
    from pymobiledevice3.lockdown import create_using_tcp, create_using_usbmux

    try:
        if target.transport == "usb":
            return await create_using_usbmux(serial=target.udid, autopair=False)
        if not target.host or not target.pair_record:
            raise DriverError("This device has no pairing record yet.", "no_pair_record")
        return await create_using_tcp(
            hostname=target.host,
            identifier=target.udid,
            autopair=False,
            pair_record=target.pair_record,
        )
    except DriverError:
        raise
    except (ConnectionRefusedError, TimeoutError, OSError) as e:
        raise DriverError(
            "Can't reach the iPhone over the network. Make sure it's connected and was unlocked once since restart.",
            "unreachable",
        ) from e
    except Exception as e:
        name = type(e).__name__
        if "Usbmux" in name:
            raise DriverError(
                "Can't talk to Apple's USB service. Install Apple Devices (Windows) or iTunes, then replug the iPhone.",
                "usbmux_unavailable",
            ) from e
        if "NoDevice" in name or "DeviceNotFound" in name:
            raise DriverError("iPhone not found. Plug it in and unlock it.", "not_found") from e
        if "NotPaired" in name or "Pairing" in name or "InvalidHostID" in name:
            raise DriverError(
                "The iPhone no longer trusts this pairing. Pair it again with the Latshift desktop app.",
                "not_paired",
            ) from e
        if "PasswordRequired" in name:
            raise DriverError("Unlock your iPhone and try again.", "locked") from e
        raise DriverError(f"Couldn't connect to the iPhone ({name}).") from e


async def _device_info(lockdown: Any) -> DeviceInfo:
    return DeviceInfo(
        udid=lockdown.udid,
        name=lockdown.display_name or lockdown.all_values.get("DeviceName"),
        ios_version=lockdown.product_version,
        model=lockdown.product_type,
    )


class Pmd3Session:
    def __init__(self, target: DeviceTarget) -> None:
        self.target = target
        self.info: DeviceInfo | None = None
        self._stack = AsyncExitStack()
        self._legacy = None
        self._location = None

    async def open(self) -> DeviceInfo:
        try:
            await self._open()
        except BaseException:
            await self.close()
            raise
        assert self.info
        return self.info

    async def _open(self) -> None:
        from pymobiledevice3.exceptions import AlreadyMountedError

        lockdown = await _open_lockdown(self.target)
        self.info = await _device_info(lockdown)
        major = _major(self.info.ios_version)

        if major and major < 17:
            from pymobiledevice3.services.mobile_image_mounter import auto_mount
            from pymobiledevice3.services.simulate_location import DtSimulateLocation

            self._stack.push_async_callback(lockdown.close)
            try:
                await auto_mount(lockdown)
            except AlreadyMountedError:
                pass
            self._legacy = DtSimulateLocation(lockdown)
            return

        # iOS 17+: tunnel first (newer DDIs can only be mounted over RSD), then mount, then DVT.
        await lockdown.close()
        from pymobiledevice3.remote import tunnel_service
        from pymobiledevice3.remote.userspace_tunnel import TunnelProvider, UserspaceRsdTunnel
        from pymobiledevice3.services.dvt.instruments.dvt_provider import DvtProvider
        from pymobiledevice3.services.dvt.instruments.location_simulation import LocationSimulation
        from pymobiledevice3.services.mobile_image_mounter import auto_mount

        target = self.target

        async def provider() -> TunnelProvider:
            ld = await _open_lockdown(target)
            try:
                return TunnelProvider(await tunnel_service.CoreDeviceTunnelProxy.create(ld), ld)
            except Exception as e:
                await ld.close()
                if "InvalidService" in type(e).__name__:
                    raise DriverError("Latshift needs iOS 17.4 or newer for wireless control.", "ios_too_old") from e
                raise

        tunnel = UserspaceRsdTunnel(provider_factory=provider)
        try:
            rsd = await tunnel.aopen()
        except DriverError:
            raise
        except Exception as e:
            if "DeveloperMode" in type(e).__name__:
                raise DriverError(
                    "Developer Mode is off. Turn it on in Settings → Privacy & Security → Developer Mode.",
                    "developer_mode_off",
                ) from e
            raise DriverError(f"Couldn't open the developer tunnel ({type(e).__name__}).", "tunnel_failed") from e
        self._stack.push_async_callback(tunnel.aclose)

        try:
            await auto_mount(rsd)
        except AlreadyMountedError:
            pass
        except Exception as e:
            raise DriverError(
                f"Couldn't mount the Developer Disk Image ({type(e).__name__}). Check your internet connection.",
                "ddi_failed",
            ) from e

        dvt = await self._stack.enter_async_context(DvtProvider(rsd))
        self._location = await self._stack.enter_async_context(LocationSimulation(dvt))

    async def set(self, lat: float, lon: float) -> None:
        if self._legacy is not None:
            await self._legacy.set(lat, lon)
        elif self._location is not None:
            await self._location.set(lat, lon)
        else:
            raise DriverError("Session is not open")

    async def clear(self) -> None:
        if self._legacy is not None:
            await self._legacy.clear()
        elif self._location is not None:
            await self._location.clear()

    async def close(self) -> None:
        try:
            await self._stack.aclose()
        except Exception as e:  # pragma: no cover
            log.debug("close error: %s", e)
        self._location = None
        self._legacy = None


async def list_usb() -> list[DeviceInfo]:
    from pymobiledevice3 import usbmux
    from pymobiledevice3.lockdown import create_using_usbmux

    out: list[DeviceInfo] = []
    try:
        devices = await usbmux.list_devices()
    except Exception as e:
        raise DriverError(
            "Can't talk to Apple's USB service. Install the Apple Devices app (Windows) or iTunes, then replug the phone.",
            "usbmux_unavailable",
        ) from e
    seen: set[str] = set()
    for d in devices:
        if d.serial in seen or getattr(d, "connection_type", "USB") != "USB":
            continue
        seen.add(d.serial)
        info = DeviceInfo(udid=d.serial, paired=False)
        try:
            ld = await create_using_usbmux(serial=d.serial, autopair=False)
            try:
                info = await _device_info(ld)
                info.paired = bool(getattr(ld, "paired", False))
                if info.paired:
                    status = await ld.get_value("com.apple.security.mac.amfi", "DeveloperModeStatus")
                    info.developer_mode = bool(status) if status is not None else None
            finally:
                await ld.close()
        except Exception:
            pass
        out.append(info)
    return out


async def pair_usb(udid: str) -> DeviceInfo:
    from pymobiledevice3.lockdown import create_using_usbmux

    try:
        ld = await create_using_usbmux(serial=udid, autopair=True, pair_timeout=90)
    except Exception as e:
        raise DriverError(
            f"Pairing didn't finish ({type(e).__name__}). Unlock the phone and tap “Trust”, then try again.",
            "pair_failed",
        ) from e
    try:
        info = await _device_info(ld)
        info.paired = True
        # Lets lockdownd accept connections over the network, not just USB.
        try:
            await ld.set_value(True, "com.apple.mobile.wireless_lockdown", "EnableWifiConnections")
        except Exception as e:
            log.warning("could not enable wifi connections: %s", e)
        return info
    finally:
        await ld.close()


async def reveal_developer_mode(udid: str) -> bool:
    from pymobiledevice3.lockdown import create_using_usbmux
    from pymobiledevice3.services.amfi import AmfiService

    ld = await create_using_usbmux(serial=udid, autopair=False)
    try:
        status = await ld.get_value("com.apple.security.mac.amfi", "DeveloperModeStatus")
        if status:
            return True
        await AmfiService(ld).reveal_developer_mode_option_in_ui()
        return False
    finally:
        await ld.close()


async def export_pair_record(udid: str) -> bytes:
    import plistlib

    from pymobiledevice3.lockdown import create_using_usbmux

    ld = await create_using_usbmux(serial=udid, autopair=False)
    try:
        if not ld.pair_record:
            raise DriverError("This iPhone isn't paired yet.", "not_paired")
        record = dict(ld.pair_record)
        record.setdefault("UDID", ld.udid)
        return plistlib.dumps(record)
    finally:
        await ld.close()
