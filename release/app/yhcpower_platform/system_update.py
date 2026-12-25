"""The admin page "系统更新". It shows what the updater on the host reports and leaves it a request.

This program cannot control the host. deploy/site/updater.py decides from the release signature what may be installed.
"""
from __future__ import annotations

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

PREFIX = "/api/v2/admin/system-update"
SILENT_AFTER = 90  # seconds without a sign of life


class Route(BaseModel):
    model_config = ConfigDict(extra="forbid")
    route: Literal["auto", "github", "gitee"]


class Choice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    release: Annotated[str, Field(pattern=r"^[0-9a-f]{7,40}$")]


def create_system_update_router(folder: str | None) -> APIRouter:
    router = APIRouter(prefix=PREFIX)
    base = Path(folder) if folder else None

    def read() -> dict:
        try:
            status = json.loads((base / "status.json").read_text(encoding="utf-8")) if base else None
            seen = datetime.fromisoformat(status["agentAt"].replace("Z", "+00:00"))
        except (OSError, ValueError, KeyError, TypeError):
            return {"state": "MISSING"}
        job = status.get("job") or {}
        # Unpacking may keep the updater busy for minutes.
        silent = (datetime.now(timezone.utc) - seen).total_seconds() > (600 if job.get("state") == "RUNNING" else SILENT_AFTER)
        return {**status, "state": "SILENT" if silent else "READY", "waiting": (base / "requests" / "request.json").exists()}

    def ask(request: Request, action: str, release: str | None = None, route: str | None = None) -> dict:
        person, status = person_of(request), read()
        if status["state"] != "READY":
            raise HTTPException(503, "UPDATER_NOT_RUNNING")
        if status["waiting"] or (status.get("job") or {}).get("state") == "RUNNING":
            raise HTTPException(409, "UPDATE_IN_PROGRESS")
        offered = status.get("available" if action == "update" else "previous") or {}
        if release and offered.get("release") != release:
            raise HTTPException(409, "UPDATE_CHOICE_CHANGED")
        value = {"id": str(uuid4()), "action": action, "release": release, "by": person.name[:80], **({"route": route} if route else {})}
        temporary = None
        try:
            with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=base / "requests", delete=False) as file:
                temporary = file.name
                json.dump(value, file, ensure_ascii=False)
            os.replace(temporary, base / "requests" / "request.json")
        except OSError:
            if temporary:
                Path(temporary).unlink(missing_ok=True)
            raise HTTPException(503, "UPDATER_NOT_RUNNING") from None
        return {**status, "waiting": True, "requestId": value["id"]}

    @router.get("")
    def view(request: Request, response: Response):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        return read()

    @router.post("/check")
    def check(request: Request):
        return ask(request, "check")

    @router.post("/route")
    def route(request: Request, body: Route):
        return ask(request, "route", route=body.route)

    @router.post("/update")
    def update(request: Request, body: Choice):
        return ask(request, "update", body.release)

    @router.post("/rollback")
    def rollback(request: Request, body: Choice):
        return ask(request, "rollback", body.release)

    return router
