"""The admin page "系统更新". It shows what the updater on the host reports and leaves it a request.

This program cannot control the host. deploy/site/updater.py decides from the release signature what may be installed.
"""
from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import tempfile
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from .admin_staff.routes import person_of
from .stable_publish import StablePublisher

PREFIX = "/api/v2/admin/system-update"
SILENT_AFTER = 90  # seconds without a sign of life


class Route(BaseModel):
    model_config = ConfigDict(extra="forbid")
    route: Literal["auto", "github", "gitee"]


class Choice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    release: Annotated[str, Field(pattern=r"^[0-9a-f]{7,40}$")]


class Keep(BaseModel):
    model_config = ConfigDict(extra="forbid")
    count: Annotated[int, Field(strict=True, ge=1, le=100)]


class Updater:
    """The helper on the host, as seen from here: a status file to read and a request file to leave."""

    def __init__(self, folder: str | None):
        self.base = Path(folder) if folder else None

    def read(self) -> dict:
        try:
            status = json.loads((self.base / "status.json").read_text(encoding="utf-8")) if self.base else None
            seen = datetime.fromisoformat(status["agentAt"].replace("Z", "+00:00"))
        except (OSError, ValueError, KeyError, TypeError):
            return {"state": "MISSING"}
        # Unpacking may keep the updater busy for minutes.
        silent = (datetime.now(timezone.utc) - seen).total_seconds() > (600 if self.busy(status) else SILENT_AFTER)
        return {**status, "state": "SILENT" if silent else "READY", "waiting": (self.base / "requests" / "request.json").exists()}

    @staticmethod
    def busy(status: dict) -> bool:
        return any((job or {}).get("state") == "RUNNING" for job in (status.get("job"), (status.get("desktop") or {}).get("job")))

    def ask(self, person, action: str, release: str | None = None, route: str | None = None, count: int | None = None) -> dict:
        status = self.read()
        if status["state"] != "READY":
            raise HTTPException(503, "UPDATER_NOT_RUNNING")
        if status["waiting"] or self.busy(status):
            raise HTTPException(409, "UPDATE_IN_PROGRESS")
        offered = {"update": [status.get("available")], "desktop": [(status.get("desktop") or {}).get("available")],
                   "rollback": [status.get("previous"), *(row for row in status.get("versions") or [] if row["safe"])]}.get(action, [])
        if release and release not in [row["release"] for row in offered if row]:
            raise HTTPException(409, "UPDATE_CHOICE_CHANGED")
        value = {"id": str(uuid4()), "action": action, "release": release, "by": person.name[:80], **({"route": route} if route else {}), **({"count": count} if count else {})}
        temporary = None
        try:
            with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=self.base / "requests", delete=False) as file:
                temporary = file.name
                json.dump(value, file, ensure_ascii=False)
            os.replace(temporary, self.base / "requests" / "request.json")
        except OSError:
            if temporary:
                Path(temporary).unlink(missing_ok=True)
            raise HTTPException(503, "UPDATER_NOT_RUNNING") from None
        return {**status, "waiting": True, "requestId": value["id"]}

    def halt(self, request: str) -> None:
        """Ends the download of the desktop program that `request` began. A helper that is too old for this goes on."""
        try:
            (self.base / "requests" / "stop").write_text(request, encoding="ascii")
        except OSError:
            raise HTTPException(503, "UPDATER_NOT_RUNNING") from None


def create_system_update_router(folder: str | None, environment: Mapping[str, str] = os.environ, transport=None) -> APIRouter:
    router, updater = APIRouter(prefix=PREFIX), Updater(folder)
    publisher = StablePublisher(environment, updater, transport)

    @router.get("")
    def view(request: Request, response: Response):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        return updater.read()

    @router.post("/check")
    def check(request: Request):
        return updater.ask(person_of(request), "check")

    @router.post("/route")
    def route(request: Request, body: Route):
        return updater.ask(person_of(request), "route", route=body.route)

    @router.post("/keep")
    def keep(request: Request, body: Keep):
        return updater.ask(person_of(request), "keep", count=body.count)

    @router.post("/update")
    def update(request: Request, body: Choice):
        return updater.ask(person_of(request), "update", body.release)

    @router.post("/rollback")
    def rollback(request: Request, body: Choice):
        return updater.ask(person_of(request), "rollback", body.release)

    @router.get("/stable")
    def stable(request: Request, response: Response):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        return publisher.view()

    @router.post("/stable")
    def publish(request: Request, body: Choice):
        person_of(request)
        return publisher.start(body.release)

    return router
