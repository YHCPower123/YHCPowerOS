"""The team's own 源力点.

Whoever is in a team spends the team's points first, up to the monthly limit, and the own points after that. All paid
functions go through commerce_wallet, which asks here for the team's part; nothing else may change a team's balance
except the purchase of a team edition and an entry of the admin. Who also locks a personal wallet locks that one first."""
from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

# What one question sets aside at most. A dearer answer takes the rest from the wallet when it is settled, so one
# member's long question never keeps the others from the team's points.
QUESTION_HOLD = 500
LINES = 50
MONTH = "date_trunc('month',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai'"
# Used in this calendar month, with what is set aside at the moment.
USED = (f"((SELECT coalesce(-sum(l.delta),0) FROM public.team_ledger l WHERE l.team_id=m.team_id AND l.user_id=m.user_id AND l.kind='SPEND' AND l.at>={MONTH})"
        "+(SELECT coalesce(sum(h.points),0) FROM public.team_wallet_hold h WHERE h.team_id=m.team_id AND h.user_id=m.user_id AND h.released_at IS NULL AND h.expires_at>now()))::bigint")
# The owner of the team has no limit.
LIMIT = "CASE WHEN m.role='OWNER' THEN NULL WHEN m.own_limit THEN m.month_limit ELSE w.month_limit END"


@dataclass(frozen=True)
class Share:
    """What one person may use of a team's points now."""
    team: UUID
    balance: int
    limit: int | None
    used: int

    @property
    def left(self) -> int | None:
        return None if self.limit is None else max(0, self.limit - self.used)

    @property
    def usable(self) -> int:
        return self.balance if self.left is None else min(self.balance, self.left)


async def lock(connection, team: UUID) -> int:
    """The balance, locked, with what was set aside and never settled given back."""
    points = await connection.fetchval("SELECT points FROM public.team_wallet WHERE team_id=$1 FOR UPDATE", team)
    late = await connection.fetchval("WITH late AS (UPDATE public.team_wallet_hold SET released_at=now() WHERE team_id=$1 AND released_at IS NULL AND expires_at<=now() RETURNING points) "
                                     "SELECT coalesce(sum(points),0)::bigint FROM late", team)
    return await change(connection, team, late) if late else points


async def change(connection, team: UUID, delta: int) -> int:
    return await connection.fetchval("UPDATE public.team_wallet SET points=points+$2 WHERE team_id=$1 RETURNING points", team, delta)


async def share(connection, user: UUID, *, locked=False) -> Share | None:
    """None without a team, or while the team edition of its owner has ended: then the points wait."""
    if locked:
        team = await connection.fetchval("SELECT team_id FROM public.team_member WHERE user_id=$1", user)
        if team is None:
            return None
        await lock(connection, team)
    row = await connection.fetchrow(
        f"SELECT w.team_id,w.points,{LIMIT} AS most,{USED} AS used FROM public.team_member m JOIN public.team t USING(team_id) JOIN public.team_wallet w USING(team_id) "
        "WHERE m.user_id=$1 AND EXISTS(SELECT 1 FROM public.product_held_edition e WHERE e.user_id=t.owner_user_id AND e.edition='TEAM' AND NOT e.through_team)", user)
    return Share(row["team_id"], row["points"], row["most"], row["used"]) if row else None


async def hold(connection, receipt: UUID, part: Share, user: UUID, points: int) -> None:
    await change(connection, part.team, -points)
    await connection.execute("INSERT INTO public.team_wallet_hold(receipt_id,team_id,user_id,points,expires_at) "
                             "SELECT receipt_id,$2,$3,$4,expires_at FROM public.product_wallet_hold WHERE receipt_id=$1", receipt, part.team, user, points)


async def release(connection, receipt: UUID) -> tuple[UUID, int] | None:
    """Gives back what a request had set aside of the team's points; the wallet is locked afterwards."""
    team = await connection.fetchval("SELECT team_id FROM public.team_wallet_hold WHERE receipt_id=$1", receipt)
    if team is None:
        return None
    await connection.fetchval("SELECT points FROM public.team_wallet WHERE team_id=$1 FOR UPDATE", team)
    points = await connection.fetchval("UPDATE public.team_wallet_hold SET released_at=now() WHERE receipt_id=$1 AND released_at IS NULL RETURNING points", receipt)
    if points:
        await change(connection, team, points)
    return team, points or 0


async def spend(connection, receipt: UUID, team: UUID, user: UUID, operation: str, points: int) -> None:
    balance = await change(connection, team, -points)
    await connection.execute("INSERT INTO public.team_ledger(team_id,kind,delta,balance,user_id,user_name,operation,receipt_id) "
                             "VALUES($1,'SPEND',$2,$3,$4,(SELECT display_name FROM public.team_person WHERE user_id=$4),$5,$6)", team, -points, balance, user, operation, receipt)


async def purchased(connection, user: UUID, order: UUID, points: int) -> None:
    """The team points of a new team edition. They wait until its buyer has a team."""
    await connection.execute("SELECT pg_advisory_xact_lock(190,hashtext($1))", str(user))   # As opening a team does.
    await connection.execute("INSERT INTO public.team_points_waiting(order_id,user_id,points) VALUES($1,$2,$3)", order, user, points)
    await arrive(connection, user)


async def arrive(connection, user: UUID) -> None:
    team = await connection.fetchval("SELECT team_id FROM public.team WHERE owner_user_id=$1", user)
    if team is None:
        return
    for row in await connection.fetch("UPDATE public.team_points_waiting SET arrived_at=now() WHERE user_id=$1 AND arrived_at IS NULL RETURNING order_id,points", user):
        await lock(connection, team)
        balance = await change(connection, team, row["points"])
        await connection.execute("INSERT INTO public.team_ledger(team_id,kind,delta,balance,order_id) VALUES($1,'PURCHASE',$2,$3,$4)", team, row["points"], balance, row["order_id"])


async def entered(connection, team: UUID, line: UUID, points: int, note: str, staff: str) -> str | None:
    """An entry of the admin, once per number. Gives the reason when it is not possible."""
    if await connection.fetchval("SELECT 1 FROM public.team WHERE team_id=$1", team) is None:
        return "TEAM_UNKNOWN"
    balance = await lock(connection, team)
    before = await connection.fetchrow("SELECT team_id,delta FROM public.team_ledger WHERE line_id=$1", line)
    if before is not None:
        return None if (before["team_id"], before["delta"]) == (team, points) else "TEAM_POINTS_CHANGED"
    if balance + points < 0:
        return "TEAM_POINTS_TOO_FEW"
    balance = await change(connection, team, points)
    await connection.execute("INSERT INTO public.team_ledger(line_id,team_id,kind,delta,balance,note,staff) VALUES($1,$2,'ADMIN',$3,$4,$5,$6)", line, team, points, balance, note, staff)
    return None


async def lines(connection, team: UUID, user: UUID | None = None, *, staff=False) -> list[dict]:
    return [{**({"staff": row["staff"]} if staff else {}), "id": str(row["line_id"]), "kind": row["kind"], "points": row["delta"], "balance": row["balance"], "member": row["user_name"], "operation": row["operation"],
             "note": row["note"], "at": row["at"].isoformat()} for row in await connection.fetch(
        "SELECT * FROM public.team_ledger WHERE team_id=$1 AND ($2::uuid IS NULL OR user_id=$2 AND kind='SPEND') ORDER BY at DESC,line_id LIMIT $3", team, user, LINES)]


async def balance_of(connection, team: UUID) -> int:
    """With what was set aside and never settled."""
    return await connection.fetchval("SELECT points+(SELECT coalesce(sum(points),0) FROM public.team_wallet_hold h WHERE h.team_id=w.team_id AND released_at IS NULL AND expires_at<=now())::bigint "
                                     "FROM public.team_wallet w WHERE team_id=$1", team)


async def view(connection, user: UUID, role: str, team: UUID) -> dict:
    """Who manages the team sees everyone's use; a member the balance and the own use."""
    rows = await connection.fetch(f"SELECT m.user_id,m.role,m.own_limit,a.display_name,w.month_limit AS usual,{LIMIT} AS most,{USED} AS used FROM public.team_member m "
                                  "JOIN public.team_wallet w USING(team_id) JOIN public.team_person a USING(user_id) WHERE m.team_id=$1 "
                                  "ORDER BY array_position(ARRAY['OWNER','ADMIN','MEMBER'],m.role),m.joined_at", team)

    def one(row):
        return {"id": str(row["user_id"]), "name": row["display_name"], "role": row["role"], "used": row["used"], "limit": row["most"], "ownLimit": row["own_limit"],
                "left": None if row["most"] is None else max(0, row["most"] - row["used"])}
    me = next(row for row in rows if row["user_id"] == user)
    manages = role in ("OWNER", "ADMIN")
    return {"balance": await balance_of(connection, team), "me": {key: one(me)[key] for key in ("used", "limit", "left")},
            "lines": await lines(connection, team, None if manages else user),
            **({"defaultLimit": me["usual"], "members": [one(row) for row in rows]} if manages else {})}
