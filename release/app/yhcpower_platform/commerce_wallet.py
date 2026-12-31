"""Reserve and settle source points against the existing AI usage receipt.

The one place where points are spent. What the person's team pays comes first (teams.wallet), the own points after it."""
import hashlib
import json
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from fastapi import HTTPException

from .consumption_billing import POINTS_PER_YUAN, BillingRule, assess, assess_site, site_visual_quote
from .teams import wallet as team_wallet


@dataclass(frozen=True)
class SiteHold:
    receipt_id: UUID
    owner: UUID
    rule: BillingRule
    operation: str


@dataclass
class Funds:
    """What a finished request can be paid with, both wallets locked."""
    reserved: int          # What was set aside in both wallets together.
    current: bool          # The time for the request is not over.
    own: int               # The person's points, with what was set aside.
    team: UUID | None
    team_most: int         # What the team pays at most.
    left: int = 0          # What the person may still spend afterwards, own points and the team's.


class LiveCommerceWallet:
    def __init__(self, billing, settings):
        self.billing = billing
        self.settings = settings

    @staticmethod
    async def reclaim(connection, owner):
        return await connection.fetchval(
            "WITH expired AS (UPDATE public.product_wallet_hold SET released_at=now() WHERE user_id=$1 "
            "AND released_at IS NULL AND expires_at<=now() RETURNING reserved_points) "
            "SELECT coalesce(sum(reserved_points), 0) FROM expired", owner,
        )

    @staticmethod
    async def lock_balance(connection, owner):
        await connection.execute(
            "INSERT INTO public.product_wallet(user_id) VALUES($1) ON CONFLICT DO NOTHING", owner,
        )
        return await connection.fetchval(
            "SELECT available_points FROM public.product_wallet WHERE user_id=$1 FOR UPDATE", owner,
        )

    @staticmethod
    async def reserve(connection, owner, identity, available, reserved):
        await connection.execute(
            "UPDATE public.product_wallet SET available_points=$2 WHERE user_id=$1", owner, available - reserved,
        )
        await connection.execute(
            "INSERT INTO public.product_wallet_hold(receipt_id,user_id,reserved_points,expires_at) "
            "VALUES($1,$2,$3,now()+interval '10 minutes')", identity, owner, reserved,
        )

    @classmethod
    async def set_aside(cls, connection, owner, identity, price=None):
        """Sets aside a known price, or for an answer whose price is known only afterwards all own points and a part
        of the team's. False when both wallets together do not have it."""
        available = await cls.lock_balance(connection, owner) + await cls.reclaim(connection, owner)
        part = await team_wallet.share(connection, owner, locked=True)
        team = min(part.usable, team_wallet.QUESTION_HOLD if price is None else price) if part else 0
        own = available if price is None else price - team
        if own > available or own + team <= 0:
            return False
        await cls.reserve(connection, owner, identity, available, own)
        if team:
            await team_wallet.hold(connection, identity, part, owner, team)
        return True

    @classmethod
    async def release(cls, connection, owner, identity, *, measured=False) -> Funds | None:
        """Ends what was set aside; `pay` must follow. None when it was ended before. `measured`: the price was not known."""
        available = await cls.lock_balance(connection, owner)
        row = await connection.fetchrow(
            "UPDATE public.product_wallet_hold SET released_at=now() WHERE receipt_id=$1 AND user_id=$2 "
            "AND released_at IS NULL RETURNING reserved_points, expires_at>now() AS current",
            identity, owner,
        )
        if row is None:
            return None
        team, held = await team_wallet.release(connection, identity) or (None, 0)
        most = held
        if held and measured and (part := await team_wallet.share(connection, owner)) and part.team == team:
            most = max(held, part.usable)
        # Someone else's request may have taken back a part whose time was over.
        return Funds(row["reserved_points"] + held, row["current"] and (team is None or held > 0),
                     available + row["reserved_points"], team, most)

    @classmethod
    async def pay(cls, connection, owner, identity, operation, funds: Funds, points: int) -> int:
        """Takes the points, the team's first. Gives what the team paid."""
        team = min(points, funds.team_most)
        await connection.execute(
            "UPDATE public.product_wallet SET available_points=$2 WHERE user_id=$1", owner, funds.own - (points - team),
        )
        if team:
            await team_wallet.spend(connection, identity, funds.team, owner, operation, team)
        if points > team:
            await connection.execute(
                "INSERT INTO public.product_wallet_ledger(event_id,user_id,delta) VALUES($1,$2,$3)", identity, owner, team - points,
            )
        part = await team_wallet.share(connection, owner)
        funds.left = funds.own - (points - team) + (part.usable if part else 0)
        return team

    @staticmethod
    async def paid(connection, owner, identity) -> int | None:
        """What this request cost, from both wallets."""
        return await connection.fetchval(
            "SELECT -sum(delta)::bigint FROM (SELECT delta FROM public.product_wallet_ledger WHERE event_id=$1 AND user_id=$2 "
            "UNION ALL SELECT delta FROM public.team_ledger WHERE receipt_id=$1 AND user_id=$2) lines", identity, owner,
        )

    async def site_rule(self):
        if not (await self.settings.read()).aiDebitEnabled:
            return None
        rule = await self.billing.rule()
        return rule if rule.siteVisual is not None else None

    async def begin_site(self, token, operation, consent, input_data, rule, *, model=None):
        if token is None:
            raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
        owner = await self.billing.account_id(token)
        identity = uuid5(NAMESPACE_URL, f"yhcpower.com/site-visual/{owner}/{consent.requestId}")
        fingerprint = hashlib.sha256(input_data.encode("ascii")).hexdigest()
        async with self.billing.connect() as connection, connection.transaction():
            await self.lock_balance(connection, owner)
            existing = await connection.fetchrow(
                "SELECT q.operation,q.input_sha256,"
                "CASE WHEN q.result_expires_at>now() THEN q.result END AS result,"
                "h.released_at IS NULL AND h.expires_at>now() AS pending "
                "FROM public.site_visual_consumption_request q "
                "JOIN public.product_wallet_hold h USING(receipt_id) WHERE q.receipt_id=$1 AND h.user_id=$2",
                identity, owner,
            )
            if existing is not None:
                if existing["operation"] != operation or existing["input_sha256"] != fingerprint:
                    raise HTTPException(409, "AI_SITE_REQUEST_MISMATCH")
                if existing["result"] is not None:
                    return json.loads(existing["result"])
                code = "AI_SITE_REQUEST_PENDING" if existing["pending"] else "AI_SITE_REQUEST_CLOSED"
                raise HTTPException(409, code)
            if rule is None or consent.ruleRevision != rule.revision:
                raise HTTPException(409, "AI_SITE_PRICE_CHANGED")
            if operation == "site-render" and rule.siteVisual.renderModel != model:
                raise HTTPException(409, "AI_SITE_PRICE_CHANGED")
            quote = site_visual_quote(rule)
            limit = quote["recognizeMaxPoints"] if operation == "site-recognize" else quote["renderMaxPoints"]
            if not await self.set_aside(connection, owner, identity, limit):
                raise HTTPException(402, "SOURCE_POINTS_INSUFFICIENT")
            await connection.execute(
                "INSERT INTO public.site_visual_consumption_request(receipt_id,operation,input_sha256) VALUES($1,$2,$3)",
                identity, operation, fingerprint,
            )
            await connection.execute(
                "UPDATE public.site_visual_consumption_request SET result=NULL WHERE receipt_id IN ("
                "SELECT receipt_id FROM public.site_visual_consumption_request "
                "WHERE result IS NOT NULL AND result_expires_at<=now() "
                "ORDER BY result_expires_at LIMIT 16 FOR UPDATE SKIP LOCKED)"
            )
        return SiteHold(identity, owner, rule, operation)

    async def finish_site(self, hold, calls, result):
        identity, owner, rule, operation = hold.receipt_id, hold.owner, hold.rule, hold.operation
        delivered = result is not None and result.get("status") != "no_detection"
        detail = assess_site(rule, calls, operation=operation, delivered=delivered)
        estimated = detail["estimatedPoints"]
        async with self.billing.connect() as connection, connection.transaction():
            funds = await self.release(connection, owner, identity)
            if funds is None:
                if result is not None:
                    raise HTTPException(409, "AI_SITE_REQUEST_CLOSED")
                return None
            reserved = funds.reserved
            billable = delivered and estimated is not None and funds.current
            charged = min(reserved, estimated) if billable else 0
            team_paid = await self.pay(connection, owner, identity, operation, funds, charged)
            now = datetime.now(timezone.utc)
            receipt = {
                **detail, "id": str(identity), "at": now.isoformat(), "operation": operation,
                "ruleRevision": rule.revision, "delivered": billable, "quotedMaxPoints": reserved,
                "settlementMode": "LIVE", "settlementStatus": "APPLIED" if billable else "NOT_DELIVERED",
                "totalAmountCny": format(Decimal(estimated) / POINTS_PER_YUAN, ".3f") if estimated is not None else None,
                "deductedPoints": charged, "deductedAmountCny": format(Decimal(charged) / POINTS_PER_YUAN, ".3f"),
                **({"teamPoints": team_paid} if team_paid else {}),
            }
            await connection.execute(
                "INSERT INTO public.consumption_billing_record(id,user_id,occurred_at,rule_revision,delivered,detail) "
                "VALUES($1,$2,$3,$4,$5,$6::jsonb)",
                identity, owner, now, rule.revision, billable, json.dumps(receipt, ensure_ascii=False),
            )
            if billable or result is not None and not delivered and funds.current:
                result = {**result, "deductedPoints": charged}
                await connection.execute(
                    "UPDATE public.site_visual_consumption_request SET result=$2::jsonb,"
                    "result_expires_at=now()+interval '24 hours' WHERE receipt_id=$1",
                    identity, json.dumps(result, ensure_ascii=False),
                )
        if delivered and not billable:
            raise HTTPException(503, "BILLING_UNAVAILABLE")
        return result

    async def begin_chat(self, token, operation="chat"):
        """Chat and electricity bills are charged by the same rule."""
        settings = await self.settings.read()
        if not settings.aiDebitEnabled:
            return None
        if token is None:
            raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
        owner = await self.billing.account_id(token)
        rule = await self.billing.rule()
        identity = uuid4()
        async with self.billing.connect() as connection, connection.transaction():
            enough = await self.set_aside(connection, owner, identity)
        if not enough:
            raise HTTPException(402, "SOURCE_POINTS_INSUFFICIENT")
        return (identity, owner, rule, operation)

    async def finish_chat(self, hold, calls, *, delivered):
        identity, owner, rule, operation = hold
        detail = assess(rule, calls, [], delivered=delivered, operation=operation)
        estimated = detail["estimatedPoints"]
        async with self.billing.connect() as connection, connection.transaction():
            # Both reclaim and settlement lock the wallet before changing its holds.
            funds = await self.release(connection, owner, identity, measured=True)
            if funds is None:
                if delivered and not await connection.fetchval(
                    "SELECT delivered FROM public.consumption_billing_record WHERE id=$1 AND user_id=$2", identity, owner,
                ):
                    raise HTTPException(503, "BILLING_UNAVAILABLE")
                return
            measured = delivered and estimated is not None and funds.current
            insufficient = measured and estimated > funds.own + funds.team_most
            billable = measured and not insufficient
            charged = estimated if billable else 0
            team_paid = await self.pay(connection, owner, identity, operation, funds, charged)
            if calls:
                now = datetime.now(timezone.utc)
                receipt = {
                    **detail, "id": str(identity), "at": now.isoformat(),
                    "operation": operation, "ruleRevision": rule.revision, "delivered": billable,
                    "settlementMode": "LIVE", "settlementStatus": "APPLIED" if billable else "NOT_DELIVERED",
                    "deductedPoints": charged, "deductedAmountCny": format(Decimal(charged) / POINTS_PER_YUAN, ".3f"),
                    **({"teamPoints": team_paid} if team_paid else {}),
                }
                await connection.execute(
                    "INSERT INTO public.consumption_billing_record(id,user_id,occurred_at,rule_revision,delivered,detail) "
                    "VALUES($1,$2,$3,$4,$5,$6::jsonb)",
                    identity, owner, now, rule.revision, billable, json.dumps(receipt, ensure_ascii=False),
                )
        if insufficient:
            raise HTTPException(402, "SOURCE_POINTS_INSUFFICIENT")
        if delivered and not billable:
            raise HTTPException(503, "BILLING_UNAVAILABLE")
        return funds.left if billable else None
