"""Checks a 3D model or its small picture before it is kept. Files arrive already made small by the page that sends them."""
from __future__ import annotations

from hashlib import sha256
import json
import struct
import zlib

MAX_MODEL = 6 * 1024 * 1024
MAX_UNPACKED = 32 * 1024 * 1024
MAX_THUMB = 120 * 1024


class ModelFileError(Exception):
    def __init__(self, code: str, status: int = 422):
        super().__init__(code)
        self.code, self.status = code, status


def file_id(data: bytes) -> str:
    return sha256(data).hexdigest()[:32]


def _unpack(data: bytes) -> bytes:
    reader = zlib.decompressobj(wbits=31)
    try:
        raw = reader.decompress(data, MAX_UNPACKED + 1)
    except zlib.error:
        raise ModelFileError("MODEL_3D_FILE_INVALID") from None
    if len(raw) > MAX_UNPACKED:
        raise ModelFileError("MODEL_3D_FILE_TOO_LARGE", 413)
    if not reader.eof or reader.unused_data:
        raise ModelFileError("MODEL_3D_FILE_INVALID")
    return raw


def check_model(data: bytes) -> bytes:
    """A gzip-packed GLB that carries everything it needs: nothing in it may point to an address."""
    if len(data) > MAX_MODEL:
        raise ModelFileError("MODEL_3D_FILE_TOO_LARGE", 413)
    raw = _unpack(data)
    try:
        magic, version, length, header, kind = struct.unpack_from("<4sIII4s", raw)
        if (magic, version, length, kind) != (b"glTF", 2, len(raw), b"JSON"):
            raise ValueError
        document = json.loads(raw[20:20 + header])
        linked = [item for name in ("buffers", "images") for item in document.get(name, []) if "uri" in item]
        if linked or not document.get("meshes"):
            raise ValueError
    except (struct.error, ValueError, AttributeError, TypeError, RecursionError):
        raise ModelFileError("MODEL_3D_FILE_INVALID") from None
    return data


def check_thumb(data: bytes) -> bytes:
    if len(data) > MAX_THUMB:
        raise ModelFileError("MODEL_3D_PICTURE_TOO_LARGE", 413)
    if data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        raise ModelFileError("MODEL_3D_PICTURE_INVALID")
    return data


def check(data: bytes) -> bytes:
    return check_model(data) if data[:2] == b"\x1f\x8b" else check_thumb(data)
