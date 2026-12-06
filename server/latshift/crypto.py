"""Password hashing, session tokens, and envelope encryption for pairing records."""
from __future__ import annotations

import base64
import json
import secrets
import time

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .config import get_settings

_hasher = PasswordHasher()
SESSION_TTL = 60 * 60 * 24 * 30


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(hashed: str, password: str) -> bool:
    try:
        return _hasher.verify(hashed, password)
    except VerifyMismatchError:
        return False
    except Exception:
        return False


def make_session_token(user_id: str) -> str:
    now = int(time.time())
    return jwt.encode(
        {"sub": user_id, "iat": now, "exp": now + SESSION_TTL}, get_settings().secret_key, algorithm="HS256"
    )


def read_session_token(token: str) -> str | None:
    try:
        return jwt.decode(token, get_settings().secret_key, algorithms=["HS256"])["sub"]
    except jwt.PyJWTError:
        return None


# Each secret gets its own random data key (DEK). The DEK is wrapped with the master key (KEK).
# Stored format (JSON, base64 fields): {"v":1,"dek":<wrapped dek>,"n":<nonce>,"ct":<ciphertext>}
# Rotating the master key only requires re-wrapping DEKs, not re-encrypting every record.


def _kek() -> AESGCM:
    key = base64.b64decode(get_settings().master_key)
    if len(key) != 32:
        raise ValueError("LATSHIFT_MASTER_KEY must be 32 bytes, base64-encoded")
    return AESGCM(key)


def seal(plaintext: bytes, context: str) -> str:
    dek = AESGCM.generate_key(bit_length=256)
    wrap_nonce = secrets.token_bytes(12)
    wrapped = wrap_nonce + _kek().encrypt(wrap_nonce, dek, b"latshift-dek")
    nonce = secrets.token_bytes(12)
    ct = AESGCM(dek).encrypt(nonce, plaintext, context.encode())
    b = lambda x: base64.b64encode(x).decode()  # noqa: E731
    return json.dumps({"v": 1, "dek": b(wrapped), "n": b(nonce), "ct": b(ct)})


def unseal(blob: str, context: str) -> bytes:
    d = json.loads(blob)
    wrapped = base64.b64decode(d["dek"])
    dek = _kek().decrypt(wrapped[:12], wrapped[12:], b"latshift-dek")
    return AESGCM(dek).decrypt(base64.b64decode(d["n"]), base64.b64decode(d["ct"]), context.encode())


def new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_urlsafe(9).replace('-', 'x').replace('_', 'y')}"
