import plistlib
import time

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def desktop(tmp_path, monkeypatch):
    monkeypatch.setenv("LATSHIFT_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("LATSHIFT_DRIVER", "mock")
    monkeypatch.setenv("LATSHIFT_MODE", "desktop")
    monkeypatch.setenv("LATSHIFT_WEB_DIST", str(tmp_path / "nodist"))
    from latshift.config import get_settings
    from latshift.drivers import get_driver

    get_settings.cache_clear()
    get_driver.cache_clear()
    from latshift.app import create_app

    with TestClient(create_app()) as c:
        yield c
    get_settings.cache_clear()
    get_driver.cache_clear()


def test_desktop_usb_flow(desktop):
    c = desktop
    assert c.get("/api/meta").json()["mode"] == "desktop"
    assert c.get("/api/auth/me").status_code == 200  # no login on desktop

    devices = c.post("/api/desktop/scan").json()
    assert len(devices) == 1 and devices[0]["transport"] == "usb"
    dev = devices[0]
    assert dev["usb"]["paired"] is False

    # Export before pairing fails cleanly
    assert c.get(f"/api/desktop/devices/{dev['id']}/pairing-file").status_code == 409

    paired = c.post(f"/api/desktop/devices/{dev['id']}/pair").json()
    assert paired["usb"]["paired"] is True
    assert c.post(f"/api/desktop/devices/{dev['id']}/developer-mode").json() == {"enabled": True}

    r = c.get(f"/api/desktop/devices/{dev['id']}/pairing-file")
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
    assert "HostID" in plistlib.loads(r.content)

    # Control works over USB without a pairing upload
    c.post(f"/api/devices/{dev['id']}/location", json={"lat": 51.5, "lon": -0.12})
    end = time.time() + 5
    while time.time() < end and c.get("/api/devices").json()[0]["session"]["status"] != "active":
        time.sleep(0.1)
    assert c.get("/api/devices").json()[0]["session"]["location"] == {"lat": 51.5, "lon": -0.12}

