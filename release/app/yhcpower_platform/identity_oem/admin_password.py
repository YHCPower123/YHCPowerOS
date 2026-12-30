"""The owner's password for the admin, beside the WeChat scan.

A new site has neither. Whoever installed it reads the setup code on the server (site.sh setup-code) and sets the
first password with it. The same way leads back in when the password is forgotten. Each code works once.
"""
import asyncio
from base64 import b64decode, b64encode
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import os
from pathlib import Path
import re
import secrets
import time
from typing import Annotated

import asyncpg
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from ..database import connect

OWNER_ID = "00000000-0000-4000-8000-000000000001"  # The owner of a site that was set up without WeChat.
OWNER_NAME = "负责人"
PASSWORD_TOKEN = "pw-"  # Marks these sessions, so a WeChat session needs no second look-up.
KEPT = timedelta(hours=8)
WINDOW, PER_ADDRESS, ALTOGETHER = 900, 5, 60
COST = {"n": 1 << 15, "r": 8, "p": 1}
Password = Annotated[str, Field(min_length=1, max_length=128)]


class SignIn(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    password: Password


class SetUp(SignIn):
    code: str = Field(min_length=1, max_length=64)


class Change(SignIn):
    current: Password | None = None


def derive(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, maxmem=80 * 1024 * 1024, dklen=32, **COST)


def hashed(password: str) -> str:
    salt = os.urandom(16)
    return "scrypt$%d$%d$%d$%s$%s" % (*COST.values(), b64encode(salt).decode(), b64encode(derive(password, salt)).decode())


def matches(password: str, stored: str) -> bool:
    _, n, r, p, salt, key = stored.split("$")
    if {"n": int(n), "r": int(r), "p": int(p)} != COST:
        raise ValueError("unknown cost")
    return hmac.compare_digest(derive(password, b64decode(salt)), b64decode(key))


def digest(kind: str, value: str) -> str:
    return hashlib.sha256(f"{kind}:{value}".encode()).hexdigest()


def strong(password: str) -> bool:
    return len(password) >= 10 and not password.isdigit() and len(set(password)) >= 5


class AdminPassword:
    def __init__(self, database_url: str, code_file: str | None = None):
        self.database_url = database_url
        self.code_file = Path(code_file) if code_file else None
        self.failures: dict[str, list[float]] = {}
        self.slots = asyncio.Semaphore(2)  # Each check takes 32 MB for a moment.

    async def run(self, action):
        try:
            connection = await connect(self.database_url, timeout=5, command_timeout=10)
            try:
                return await action(connection)
            finally:
                await connection.close()
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "ADMIN_PASSWORD_STORAGE_UNAVAILABLE") from None

    async def row(self):
        return await self.run(lambda c: c.fetchrow("SELECT user_id,display_name,password_hash,used_code FROM public.admin_password"))

    def code(self) -> str | None:
        try:
            value = re.sub(r"[^a-z0-9]", "", self.code_file.read_text(encoding="ascii").lower()) if self.code_file else ""
        except (OSError, ValueError):
            return None
        return digest("admin-setup", value) if len(value) >= 16 else None

    async def options(self) -> dict[str, bool]:
        try:
            row = await self.row()
        except HTTPException:  # The page still opens; signing in then says what is wrong.
            return {"password": False, "setup": False}
        code = self.code()
        return {"password": row is not None, "setup": code is not None and (row is None or row["used_code"] != code)}

    def admit(self, address: str) -> None:
        now = time.monotonic()
        self.failures = {key: kept for key, stamps in self.failures.items() if (kept := [stamp for stamp in stamps if now - stamp < WINDOW])}
        if len(self.failures.get(address, ())) >= PER_ADDRESS or sum(map(len, self.failures.values())) >= ALTOGETHER:
            raise HTTPException(429, "ADMIN_PASSWORD_LOCKED")

    def missed(self, address: str, code: str) -> HTTPException:
        self.failures.setdefault(address, []).append(time.monotonic())
        return HTTPException(401, code)

    async def verify(self, password: str, stored: str) -> bool:
        async with self.slots:
            return await asyncio.to_thread(matches, password, stored)

    async def sign_in(self, password: str, address: str) -> str:
        self.admit(address)
        row = await self.row()
        if row is None or not await self.verify(password, row["password_hash"]):
            raise self.missed(address, "ADMIN_PASSWORD_WRONG")
        self.failures.pop(address, None)
        return await self.open_session()

    async def set_up(self, code: str, password: str, address: str) -> str:
        self.admit(address)
        row, expected = await self.row(), self.code()
        given = digest("admin-setup", re.sub(r"[^a-z0-9]", "", code.lower()))
        if expected is None or row is not None and row["used_code"] == expected or not hmac.compare_digest(given, expected):
            raise self.missed(address, "ADMIN_SETUP_CODE_WRONG")
        await self.save(password, str(row["user_id"]) if row else OWNER_ID, row["display_name"] if row else OWNER_NAME, expected)
        return await self.open_session()

    async def change(self, body: Change, user_id: str, name: str, address: str) -> None:
        """By the signed-in owner. A password that exists has to be named, so an open screen is not enough."""
        self.admit(address)
        row = await self.row()
        if row is not None and not (body.current and await self.verify(body.current, row["password_hash"])):
            raise self.missed(address, "ADMIN_PASSWORD_WRONG")
        await self.save(body.password, str(row["user_id"]) if row else user_id, row["display_name"] if row else name, None)

    async def save(self, password, user_id, name, code) -> None:
        if not strong(password):
            raise HTTPException(422, "ADMIN_PASSWORD_WEAK")
        async with self.slots:
            value = await asyncio.to_thread(hashed, password)

        async def write(connection):
            async with connection.transaction():
                await connection.execute(
                    "INSERT INTO public.admin_password(user_id,display_name,password_hash,used_code) VALUES($1::uuid,$2,$3,$4) ON CONFLICT(only_row) "
                    "DO UPDATE SET password_hash=$3,used_code=coalesce($4,admin_password.used_code),changed_at=now()", user_id, name[:40], value, code)
                await connection.execute("DELETE FROM public.admin_password_session")  # Signed in with the old one.
        await self.run(write)

    async def open_session(self) -> str:
        token = PASSWORD_TOKEN + secrets.token_urlsafe(30)  # As long as every other session token.

        async def write(connection):
            await connection.execute("DELETE FROM public.admin_password_session WHERE expires_at<now()")
            await connection.execute("INSERT INTO public.admin_password_session(token_hash,expires_at) VALUES($1,$2)",
                                     digest("admin-session", token), datetime.now(timezone.utc) + KEPT)
        await self.run(write)
        return token

    async def session(self, token: str) -> dict | None:
        row = await self.run(lambda c: c.fetchrow(
            "SELECT p.user_id,p.display_name,s.expires_at FROM public.admin_password_session s CROSS JOIN public.admin_password p "
            "WHERE s.token_hash=$1 AND s.expires_at>now()", digest("admin-session", token)))
        return {"userId": str(row["user_id"]), "displayName": row["display_name"], "expiresAt": row["expires_at"].isoformat()} if row else None

    async def close_session(self, token: str) -> bool:
        return await self.run(lambda c: c.fetchval(
            "DELETE FROM public.admin_password_session WHERE token_hash=$1 RETURNING TRUE", digest("admin-session", token))) is True
