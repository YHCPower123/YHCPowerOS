from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from .policy import SAFE_METHODS, Person, admin_path, change, refusal
from .repository import StaffError

PREFIX = "/api/v2/admin"
Role = Literal["DATA", "RULES", "PRODUCTS", "CONTENT", "OPERATIONS", "CUSTOMERS", "FINANCE"]


class SaveStaff(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    displayName: Annotated[str, Field(min_length=1, max_length=40)]
    roles: Annotated[list[Role], Field(min_length=1, max_length=6)]
    active: StrictBool = True


async def call(action, *args):
    try:
        return await action(*args)
    except StaffError as error:
        raise HTTPException(error.status, error.code) from None


def person_of(request: Request) -> Person:
    person = getattr(request.state, "admin_person", None)
    if person is None:
        raise HTTPException(401, "ADMIN_SESSION_REQUIRED")
    return person


def admit(request: Request, person: Person) -> None:
    """The one place that decides what a signed-in person may do."""
    reason = refusal(person, request.method, request.url.path)
    if reason:
        raise HTTPException(403, reason)
    request.state.admin_person = person


async def recorded(request: Request, call_next, repository):
    """Every admin change leaves a line in the log, refused ones included."""
    response = await call_next(request)
    person = getattr(request.state, "admin_person", None)
    entry = change(request.method, request.url.path) if person else None
    if entry:
        try:
            await repository.record("CHANGE", person, *entry, response.status_code < 400)
        except StaffError:
            pass  # The change itself has already been answered.
    return response


def create_admin_staff_router(repository):
    router = APIRouter(prefix=PREFIX)

    @router.get("/me")
    async def me(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return person_of(request).view()

    @router.get("/overview")
    async def overview(request: Request):
        person = person_of(request)
        value = await call(repository.overview)
        recent = (await call(repository.logs, "CHANGE", "", None, 8))["items"] if person.owner else []
        return {**value, "recent": recent}

    @router.get("/business-summary")
    async def business_summary(request: Request, response: Response):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        return await call(repository.business)

    @router.get("/system-health")
    async def system_health(request: Request, response: Response):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        return await call(repository.health)

    @router.get("/staff")
    async def people(request: Request):
        person_of(request)
        return {"items": await call(repository.people)}

    @router.put("/staff/{user_id}")
    async def save(request: Request, user_id: UUID, body: SaveStaff):
        person = person_of(request)
        if str(user_id) == person.user_id:
            raise HTTPException(409, "ADMIN_STAFF_IS_OWNER")
        await call(repository.save, user_id, body.displayName, sorted(set(body.roles)), body.active, person.user_id)
        return {"items": await call(repository.people)}

    @router.get("/operation-logs")
    async def logs(request: Request, kind: Literal["CHANGE", "LOGIN"] = "CHANGE", search: str = Query("", max_length=40),
                   before: int | None = Query(None, ge=1), limit: int = Query(50, ge=1, le=200)):
        person_of(request)
        return await call(repository.logs, kind, search.strip(), before, limit)

    return router
