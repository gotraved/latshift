from __future__ import annotations

import base64
import os
import secrets
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

Mode = Literal["cloud", "selfhost", "desktop"]


class Settings(BaseSettings):
    """Read from LATSHIFT_* environment variables (or a .env file)."""

    model_config = SettingsConfigDict(env_prefix="LATSHIFT_", env_file=".env", extra="ignore")

    # desktop  = local app for USB devices, no login
    mode: Mode = "desktop"
    host: str = "127.0.0.1"
    port: int = 8787
    public_url: str = "http://localhost:8787"
    data_dir: Path = Path.home() / ".latshift"
    database_url: str = ""  # default: sqlite in data_dir
    web_dist: Path | None = None  # built web app; default: ../web/dist next to the package

    # Secrets. Generated and persisted to data_dir on first run if not provided.
    secret_key: str = ""  # signs session tokens
    master_key: str = ""  # base64 32 bytes; wraps per-record encryption keys

    # Device driver: "pmd3" talks to real iPhones, "mock" simulates one (for development/tests).
    driver: Literal["pmd3", "mock"] = "pmd3"


    @property
    def db_url(self) -> str:
        return self.database_url or f"sqlite+aiosqlite:///{(self.data_dir / 'latshift.db').as_posix()}"

    @property
    def dist_dir(self) -> Path:
        if self.web_dist:
            return self.web_dist
        return Path(__file__).resolve().parent.parent.parent / "web" / "dist"


def _load_or_create_secret(path: Path, factory) -> str:
    if path.exists():
        return path.read_text().strip()
    value = factory()
    path.write_text(value)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return value


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.data_dir.mkdir(parents=True, exist_ok=True)
    if not s.secret_key:
        s.secret_key = _load_or_create_secret(s.data_dir / "secret.key", lambda: secrets.token_urlsafe(48))
    if not s.master_key:
        s.master_key = _load_or_create_secret(
            s.data_dir / "master.key", lambda: base64.b64encode(secrets.token_bytes(32)).decode()
        )
    return s
