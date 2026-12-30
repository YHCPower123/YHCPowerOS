"""Local preview-only administrator gate for irreversible catalog deletion."""

from __future__ import annotations

import base64
import binascii
from pathlib import Path
import secrets

from fastapi import Header, HTTPException
from typing import Annotated


class LocalCatalogDeleteGate:
    def __init__(self, environment: str, secret_file: Path | None) -> None:
        self.environment = environment
        self.secret_file = secret_file

    def __call__(self, authorization: Annotated[str | None, Header()] = None) -> None:
        if self.environment != "dev" or self.secret_file is None:
            raise HTTPException(status_code=404, detail="Local catalog deletion is unavailable.")
        try:
            expected = self.secret_file.read_text(encoding="utf-8").strip()
        except OSError:
            raise HTTPException(status_code=404, detail="Local catalog deletion is unavailable.") from None
        if len(expected) < 24:
            raise HTTPException(status_code=404, detail="Local catalog deletion is unavailable.")
        try:
            scheme, encoded = (authorization or "").split(" ", 1)
            if scheme.lower() != "basic":
                raise ValueError("Invalid authentication scheme")
            decoded = base64.b64decode(encoded, validate=True).decode("utf-8")
            username, password = decoded.split(":", 1)
        except (ValueError, UnicodeDecodeError, binascii.Error):
            raise HTTPException(status_code=401, detail="Local administrator unlock required.") from None
        if not (secrets.compare_digest(username, "local-admin")
                and secrets.compare_digest(password, expected)):
            raise HTTPException(status_code=401, detail="Local administrator unlock required.")
