"""Teams of the team edition.

The account that holds the team edition opens one team, gives out invitation codes and decides who helps to manage.
A person is in one team at most and uses what the team edition gives while being in it (account_access reads that).
Seats: 20 come with the edition, every step adds 10; the steps are set in the admin."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import logging
import secrets
from typing import Annotated, Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictInt, model_validator

from ..account_access.routes import signed_in
from ..admin_staff.routes import person_of
from ..database import connect
from . import library, wallet

LOG = logging.getLogger(__name__)
PATH, ADMIN = "/api/v2/team", "/api/v2/admin/teams"
MINI_PATH = "/api/v2/account/web-login/mini/team"
SEATS, STEP = 20, 10
INVITE_DAYS, MOST_INVITES = 7, 10
LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # Nothing that is read wrongly from a screenshot.
OWNER, MANAGER, MEMBER = "OWNER", "ADMIN", "MEMBER"
PAGE = 50


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


Name = Annotated[str, Field(min_length=2, max_length=40, pattern=r"^\S(.*\S)?$")]


class TeamBody(Strict):
    name: Name


class JoinBody(Strict):
    code: Annotated[str, Field(min_length=8, max_length=20)]


class RoleBody(Strict):
    role: Literal["ADMIN", "MEMBER"]


class SeatsBody(Strict):
    extraSteps: Annotated[StrictInt, Field(ge=0, le=100)]


# Points of a month: empty for no limit, 0 for none.
MonthLimit = Annotated[StrictInt, Field(ge=0, le=100_000_000)] | None


class LimitBody(Strict):
    limit: MonthLimit


class MemberLimitBody(Strict):
    """`own` false: the member follows the default of the team."""
    own: bool
    limit: MonthLimit = None

    @model_validator(mode="after")
    def one_or_the_other(self):
        if not self.own and self.limit is not None:
            raise ValueError("A limit needs `own`")
        return self


class PointsBody(Strict):
    """An entry of the admin; the number makes sure that it counts once."""
    entryId: UUID
    points: Annotated[StrictInt, Field(ge=-100_000_000, le=100_000_000)]
    note: Annotated[str, Field(min_length=1, max_length=200, pattern=r"\S")]

    @model_validator(mode="after")
    def something(self):
        if not self.points:
            raise ValueError("Points are needed")
        return self


def seats(steps: int) -> int:
    return SEATS + STEP * steps


def new_code() -> str:
    return "".join(secrets.choice(LETTERS) for _ in range(10))


def digest(code: str) -> str:
    return hashlib.sha256(code.strip().upper().replace("-", "").encode()).hexdigest()


def refuse(status: int, reason: str):
    raise HTTPException(status, reason, headers={"Cache-Control": "no-store"})


async def with_connection(url: str, action):
    connection = None
    try:
        connection = await connect(url, timeout=5, command_timeout=30)
        async with connection.transaction():
            return await action(connection)
    except (asyncpg.PostgresError, OSError, TimeoutError) as error:
        LOG.warning("team storage: %s", type(error).__name__)
        raise HTTPException(503, "TEAM_UNAVAILABLE", headers={"Cache-Control": "no-store"}) from None
    finally:
        if connection is not None:
            await connection.close()


async def holds_team_edition(connection, user: UUID) -> bool:
    """Bought or given to this person: being in someone else's team does not count."""
    return await connection.fetchval("SELECT EXISTS(SELECT 1 FROM public.product_held_edition WHERE user_id=$1 AND edition='TEAM' AND NOT through_team)", user)


async def team_view(connection, user: UUID) -> dict:
    mine = await connection.fetchrow("SELECT t.*,m.role FROM public.team_member m JOIN public.team t USING(team_id) WHERE m.user_id=$1", user)
    if mine is None:
        return {"team": None, "canCreate": await holds_team_edition(connection, user)}
    manages = mine["role"] in (OWNER, MANAGER)
    members = await connection.fetch("SELECT m.user_id,m.role,m.joined_at,a.display_name FROM public.team_member m JOIN public.team_person a USING(user_id) "
                                     "WHERE m.team_id=$1 ORDER BY array_position(ARRAY['OWNER','ADMIN','MEMBER'],m.role),m.joined_at", mine["team_id"])
    invites = await connection.fetch("SELECT invite_id,made_at,expires_at,used FROM public.team_invite WHERE team_id=$1 AND expires_at>now() ORDER BY made_at DESC", mine["team_id"]) if manages else []
    return {"team": {"id": str(mine["team_id"]), "name": mine["name"], "role": mine["role"], "seats": seats(mine["extra_steps"]),
                     # Without the team edition of its owner the team stays together but gives nothing.
                     "active": await holds_team_edition(connection, mine["owner_user_id"]),
                     "members": [{"id": str(row["user_id"]), "name": row["display_name"], "role": row["role"], "joinedAt": row["joined_at"].isoformat(), "me": row["user_id"] == user} for row in members],
                     "invites": [{"id": str(row["invite_id"]), "madeAt": row["made_at"].isoformat(), "expiresAt": row["expires_at"].isoformat(), "used": row["used"]} for row in invites]},
            "canCreate": False}


async def managed(connection, user: UUID, *, owner_only=False):
    row = await connection.fetchrow("SELECT t.*,m.role FROM public.team_member m JOIN public.team t USING(team_id) WHERE m.user_id=$1 FOR UPDATE OF t", user)
    if row is None:
        refuse(404, "TEAM_NONE")
    if row["role"] != OWNER and (owner_only or row["role"] != MANAGER):
        refuse(403, "TEAM_NOT_ALLOWED")
    return row


async def make_invite(connection, user: UUID) -> dict:
    """A new code for the team that this person manages. It is shown this once; only its fingerprint is kept."""
    team = await managed(connection, user)
    if await connection.fetchval("SELECT count(*) FROM public.team_invite WHERE team_id=$1 AND expires_at>now()", team["team_id"]) >= MOST_INVITES:
        refuse(409, "TEAM_TOO_MANY_INVITES")
    code, until = new_code(), datetime.now(timezone.utc) + timedelta(days=INVITE_DAYS)
    await connection.execute("INSERT INTO public.team_invite(team_id,code_sha256,made_by,expires_at) VALUES($1,$2,$3,$4)", team["team_id"], digest(code), user, until)
    return {"invite": {"code": code, "expiresAt": until.isoformat(), "team": team["name"]}}


async def invited_to(connection, code: str):
    return await connection.fetchrow("SELECT i.invite_id,t.team_id,t.name,t.extra_steps FROM public.team_invite i JOIN public.team t USING(team_id) "
                                     "WHERE i.code_sha256=$1 AND i.expires_at>now() FOR UPDATE OF t", digest(code))


async def join_team(connection, user: UUID, code: str) -> None:
    if await connection.fetchval("SELECT 1 FROM public.team_member WHERE user_id=$1", user):
        refuse(409, "TEAM_ALREADY_IN_ONE")
    row = await invited_to(connection, code)
    if row is None:
        refuse(404, "TEAM_INVITE_UNKNOWN")
    if await connection.fetchval("SELECT count(*) FROM public.team_member WHERE team_id=$1", row["team_id"]) >= seats(row["extra_steps"]):
        refuse(409, "TEAM_FULL")
    await connection.execute("INSERT INTO public.team_member(user_id,team_id,role) VALUES($1,$2,'MEMBER')", user, row["team_id"])
    await connection.execute("UPDATE public.team_invite SET used=used+1 WHERE invite_id=$1", row["invite_id"])


async def hand_over(connection, team: UUID, member: UUID):
    """What a member shared is the team's work: it stays, with the team's owner. What was not shared stays the member's."""
    await connection.execute("UPDATE public.platform_project p SET owner_user_id=t.owner_user_id,updated_at=now() FROM public.team t "
                             "WHERE t.team_id=$1 AND p.team_id=t.team_id AND p.owner_user_id=$2", team, member)


async def perform(url: str, user: UUID, action=None) -> dict:
    """One step of one person, and the team as it is afterwards."""
    async def work(connection):
        # One at a time per person: joining, leaving and opening a team cannot cross.
        await connection.execute("SELECT pg_advisory_xact_lock(190,hashtext($1))", str(user))
        more = await action(connection, user) if action else None
        return {**await team_view(connection, user), **(more or {})}
    return await with_connection(url, work)


def create_team_router(url: str, accounts, web=None) -> APIRouter:
    router, owner = APIRouter(), signed_in(accounts, web)

    async def run(request: Request, response: Response, action=None, extra=None):
        user = await owner(request)
        if user is None:
            refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
        response.headers["Cache-Control"] = "private, no-store"

        return await perform(url, user, action)

    @router.get(PATH)
    async def read(request: Request, response: Response):
        return await run(request, response)

    @router.post(PATH)
    async def create(body: TeamBody, request: Request, response: Response):
        async def action(connection, user):
            if await connection.fetchval("SELECT 1 FROM public.team_member WHERE user_id=$1", user):
                refuse(409, "TEAM_ALREADY_IN_ONE")
            if not await holds_team_edition(connection, user):
                refuse(403, "TEAM_EDITION_REQUIRED")
            team = await connection.fetchval("INSERT INTO public.team(name,owner_user_id) VALUES($1,$2) RETURNING team_id", body.name, user)
            await connection.execute("INSERT INTO public.team_member(user_id,team_id,role) VALUES($1,$2,'OWNER')", user, team)
            await wallet.arrive(connection, user)
        return await run(request, response, action)

    @router.put(PATH)
    async def rename(body: TeamBody, request: Request, response: Response):
        async def action(connection, user):
            team = await managed(connection, user)
            await connection.execute("UPDATE public.team SET name=$2,updated_at=now() WHERE team_id=$1", team["team_id"], body.name)
        return await run(request, response, action)

    @router.post(PATH + "/invites")
    async def invite(request: Request, response: Response):
        """The code is shown this once; only its fingerprint is kept."""
        action = make_invite
        return await run(request, response, action)

    @router.delete(PATH + "/invites/{key}")
    async def no_invite(key: UUID, request: Request, response: Response):
        async def action(connection, user):
            team = await managed(connection, user)
            await connection.execute("DELETE FROM public.team_invite WHERE invite_id=$1 AND team_id=$2", key, team["team_id"])
        return await run(request, response, action)

    @router.post(PATH + "/join")
    async def join(body: JoinBody, request: Request, response: Response):
        async def action(connection, user):
            await join_team(connection, user, body.code)
        return await run(request, response, action)

    @router.put(PATH + "/members/{member}")
    async def role(member: UUID, body: RoleBody, request: Request, response: Response):
        async def action(connection, user):
            team = await managed(connection, user, owner_only=True)
            if await connection.fetchval("UPDATE public.team_member SET role=$3 WHERE user_id=$1 AND team_id=$2 AND role<>'OWNER' RETURNING 1", member, team["team_id"], body.role) is None:
                refuse(404, "TEAM_MEMBER_UNKNOWN")
        return await run(request, response, action)

    @router.delete(PATH + "/members/{member}")
    async def remove(member: UUID, request: Request, response: Response):
        """Leaving (oneself) or taking someone out. The owner stays: the team is theirs."""
        async def action(connection, user):
            if member == user:
                left = await connection.fetchval("DELETE FROM public.team_member WHERE user_id=$1 AND role<>'OWNER' RETURNING team_id", user)
                if left is None:
                    refuse(409, "TEAM_OWNER_STAYS")
                await hand_over(connection, left, user)
                return
            team = await managed(connection, user)
            # A manager takes out members; only the owner takes out a manager.
            allowed = ["MEMBER", "ADMIN"] if team["role"] == OWNER else ["MEMBER"]
            if await connection.fetchval("DELETE FROM public.team_member WHERE user_id=$1 AND team_id=$2 AND role=ANY($3) RETURNING 1", member, team["team_id"], allowed) is None:
                refuse(404, "TEAM_MEMBER_UNKNOWN")
            await hand_over(connection, team["team_id"], member)
        return await run(request, response, action)

    @router.delete(PATH)
    async def close(request: Request, response: Response):
        """Only an empty team can be closed, so nobody loses a team without knowing."""
        async def action(connection, user):
            team = await managed(connection, user, owner_only=True)
            if await connection.fetchval("SELECT count(*) FROM public.team_member WHERE team_id=$1", team["team_id"]) > 1:
                refuse(409, "TEAM_NOT_EMPTY")
            # The wallet stays in the records with what is left in it; the library ends with the team.
            await connection.execute("UPDATE public.team_wallet SET closed_at=now() WHERE team_id=$1", team["team_id"])
            await library.close(connection, team["team_id"])
            await connection.execute("DELETE FROM public.team WHERE team_id=$1", team["team_id"])
        return await run(request, response, action)

    @router.get(PATH + "/wallet")
    async def read_wallet(request: Request, response: Response):
        return await run_wallet(request, response)

    async def run_wallet(request: Request, response: Response, action=None):
        async def work(connection, user):
            if action:
                await action(connection, user)
            mine = await connection.fetchrow("SELECT team_id,role FROM public.team_member WHERE user_id=$1", user)
            if mine is None:
                refuse(404, "TEAM_NONE")
            return {"wallet": await wallet.view(connection, user, mine["role"], mine["team_id"])}
        return await run(request, response, work)

    @router.put(PATH + "/wallet")
    async def usual_limit(body: LimitBody, request: Request, response: Response):
        async def action(connection, user):
            team = await managed(connection, user)
            await connection.execute("UPDATE public.team_wallet SET month_limit=$2 WHERE team_id=$1", team["team_id"], body.limit)
        return await run_wallet(request, response, action)

    @router.put(PATH + "/wallet/members/{member}")
    async def member_limit(member: UUID, body: MemberLimitBody, request: Request, response: Response):
        async def action(connection, user):
            team = await managed(connection, user)
            # As with taking out: a manager decides about members, only the owner about managers.
            allowed = ["MEMBER", "ADMIN"] if team["role"] == OWNER else ["MEMBER"]
            if await connection.fetchval("UPDATE public.team_member SET own_limit=$4,month_limit=$5 WHERE user_id=$1 AND team_id=$2 AND role=ANY($3) RETURNING 1",
                                         member, team["team_id"], allowed, body.own, body.limit) is None:
                refuse(404, "TEAM_MEMBER_UNKNOWN")
        return await run_wallet(request, response, action)

    return router


def create_team_admin_router(url: str) -> APIRouter:
    router = APIRouter(prefix=ADMIN)

    async def listing(connection, search: str, page: int) -> dict:
        like = f"%{search.strip()}%"
        rows = await connection.fetch(
            "SELECT t.team_id,t.name,t.extra_steps,t.created_at,a.display_name AS owner,(SELECT count(*) FROM public.team_member m WHERE m.team_id=t.team_id) AS members,"
            "EXISTS(SELECT 1 FROM public.product_held_edition e WHERE e.user_id=t.owner_user_id AND e.edition='TEAM' AND NOT e.through_team) AS active,"
            "w.points+(SELECT coalesce(sum(h.points),0) FROM public.team_wallet_hold h WHERE h.team_id=t.team_id AND h.released_at IS NULL AND h.expires_at<=now())::bigint AS points "
            "FROM public.team t JOIN public.team_wallet w USING(team_id) JOIN public.team_person a ON a.user_id=t.owner_user_id WHERE t.name ILIKE $1 OR a.display_name ILIKE $1 "
            "ORDER BY t.created_at DESC,t.team_id LIMIT $2 OFFSET $3", like, PAGE + 1, (page - 1) * PAGE)
        return {"teams": [{"id": str(row["team_id"]), "name": row["name"], "owner": row["owner"], "members": row["members"], "seats": seats(row["extra_steps"]),
                           "extraSteps": row["extra_steps"], "active": row["active"], "points": row["points"], "createdAt": row["created_at"].isoformat()} for row in rows[:PAGE]],
                "more": len(rows) > PAGE, "page": page, "included": SEATS, "step": STEP}

    @router.get("")
    async def read(request: Request, response: Response, search: str = Query("", max_length=40), page: int = Query(1, ge=1, le=10000)):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        return await with_connection(url, lambda connection: listing(connection, search, page))

    @router.put("/{team}")
    async def set_seats(team: UUID, body: SeatsBody, request: Request, response: Response):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"

        async def action(connection):
            row = await connection.fetchrow("SELECT (SELECT count(*) FROM public.team_member m WHERE m.team_id=t.team_id) AS members FROM public.team t WHERE team_id=$1 FOR UPDATE", team)
            if row is None:
                refuse(404, "TEAM_UNKNOWN")
            if row["members"] > seats(body.extraSteps):
                refuse(409, "TEAM_SEATS_IN_USE")
            await connection.execute("UPDATE public.team SET extra_steps=$2,updated_at=now() WHERE team_id=$1", team, body.extraSteps)
            return await listing(connection, "", 1)
        return await with_connection(url, action)

    async def points_of(connection, team: UUID) -> dict:
        balance = await wallet.balance_of(connection, team)
        if balance is None:
            refuse(404, "TEAM_UNKNOWN")
        return {"balance": balance, "lines": await wallet.lines(connection, team, staff=True)}

    @router.get("/{team}/points")
    async def read_points(team: UUID, request: Request, response: Response):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        return await with_connection(url, lambda connection: points_of(connection, team))

    @router.post("/{team}/points")
    async def enter_points(team: UUID, body: PointsBody, request: Request, response: Response):
        """Adds points to a team or takes back what was wrong. Only the owner of the admin (admin_staff.policy)."""
        person = person_of(request)
        response.headers["Cache-Control"] = "no-store"

        async def action(connection):
            reason = await wallet.entered(connection, team, body.entryId, body.points, body.note.strip(), person.name)
            if reason:
                refuse(404 if reason == "TEAM_UNKNOWN" else 409, reason)
            return await points_of(connection, team)
        return await with_connection(url, action)

    return router


class MiniTeam(Strict):
    """What the mini program sends: who (the one-time code of WeChat), what, and the invitation it was opened with."""
    code: Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,256}$")]
    action: Literal["read", "invite", "join"]
    invite: Annotated[str, Field(min_length=8, max_length=20)] | None = None


def create_team_mini_router(url: str, owner_of) -> APIRouter:
    """The team in the mini program: reading it, an invitation to share into WeChat, and joining from a shared card.
    `owner_of(request, code)` gives the account of whoever holds the phone, or refuses."""
    router = APIRouter()

    @router.post(MINI_PATH)
    async def team(body: MiniTeam, request: Request, response: Response):
        user = await owner_of(request, body.code)
        response.headers["Cache-Control"] = "no-store"

        async def action(connection, user):
            if body.action == "invite":
                return await make_invite(connection, user)
            if body.action == "join":
                await join_team(connection, user, body.invite or "")
            elif body.invite:   # Opened from a card: which team asks, before anything is joined.
                row = await invited_to(connection, body.invite)
                return {"invitedTo": row["name"] if row else None}
            mine = await connection.fetchrow("SELECT team_id,role FROM public.team_member WHERE user_id=$1", user)
            if mine is not None:
                points = await wallet.view(connection, user, MEMBER, mine["team_id"])
                return {"points": {"balance": points["balance"], "left": points["me"]["left"]}}
        return await perform(url, user, action)

    return router
