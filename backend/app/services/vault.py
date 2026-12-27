"""Per-user Windows credential storage for the local single-user app."""

import ctypes
import os
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

from app.config import Settings
from app.errors import Problem


class Blob(ctypes.Structure):
    _fields_ = [("size", ctypes.c_uint32), ("data", ctypes.c_void_p)]


def crypt(data: bytes, decrypt: bool) -> bytes:
    if sys.platform != "win32":
        raise OSError("Windows credential storage unavailable")
    api = ctypes.WinDLL("crypt32", use_last_error=True)
    function = api.CryptUnprotectData if decrypt else api.CryptProtectData
    storage = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.addressof(storage))
    result = Blob()
    try:
        # CRYPTPROTECT_UI_FORBIDDEN. No machine-wide decryption flag.
        if not function(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(result)):
            raise OSError("Credential storage unavailable")
        return ctypes.string_at(result.data, result.size)
    finally:
        ctypes.memset(ctypes.addressof(storage), 0, len(data))
        if result.data:
            ctypes.memset(result.data, 0, result.size)
            ctypes.WinDLL("kernel32").LocalFree(ctypes.c_void_p(result.data))


def location(cfg: Settings) -> Path | None:
    if cfg.env != "local" or os.name != "nt":
        return None
    private = os.getenv("YUKIVIEW_PRIVATE_DIR")
    root = Path(private) if private else Path(os.environ["LOCALAPPDATA"]) / "YukiView"
    return root / f"deepseek-{cfg.owner_id}.dpapi"


def restore(cfg: Settings) -> str:
    path = location(cfg)
    if path:
        try:
            if path.exists():
                return crypt(path.read_bytes(), True).decode("ascii")
        except (OSError, ValueError):
            return ""
    return ""


def save(cfg: Settings, key: str) -> None:
    path = location(cfg)
    if not path:
        return
    try:
        if not key:
            path.unlink(missing_ok=True)
            return
        path.parent.mkdir(parents=True, exist_ok=True)
        sealed = crypt(key.encode("ascii"), False)
        with NamedTemporaryFile(dir=path.parent, delete=False) as handle:
            handle.write(sealed)
        temp = Path(handle.name)
        try:
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)
    except OSError:
        raise Problem(503, "credential_storage") from None
