"""Meter account usage and settle against the local simulator's wallet."""
from __future__ import annotations
from .database import connect as pooled_connect

import asyncio
import hashlib
import json
import logging
import re
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from decimal import Decimal, ROUND_CEILING
from typing import Annotated
from uuid import UUID, uuid4

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.routing import APIRoute
from .assistant import StepStream
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


CONSUMPTION_PATH = "/api/v2/account/consumption"
ACCOUNT_TOKEN_HEADER = "x-yhc-consumption-session"
PRICE_SOURCE = "https://api-docs.deepseek.com/zh-cn/quick_start/pricing/"
TOKEN = re.compile(r"[a-zA-Z0-9_-]{43}")
PRICE = Annotated[str, StringConstraints(pattern=r"^(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,6})?$")]
POINTS_PER_YUAN = 1000
LOW_SOURCE_POINTS = 1000
CLOUD_PROJECT_CALCULATION = "cloud-project-calculation"
SITE_VISUAL_OPERATIONS = {"site-recognize", "site-render"}
log = logging.getLogger(__name__)


class SiteVisualPrices(BaseModel):
    model_config = ConfigDict(extra="forbid")

    recognizeCacheHitCnyPerMillion: PRICE
    recognizeCacheMissCnyPerMillion: PRICE
    recognizeOutputCnyPerMillion: PRICE
    recognizeMaxPoints: int = Field(strict=True, ge=1, le=2_147_483_647)
    renderModel: str = Field(pattern=r"^[a-z0-9][a-z0-9.-]{1,79}$")
    renderProviderCny: PRICE


class BillingPrices(BaseModel):
    model_config = ConfigDict(extra="forbid")

    cacheHitCnyPerMillion: PRICE = "0.30"
    cacheMissCnyPerMillion: PRICE = "9.00"
    outputCnyPerMillion: PRICE = "27.00"
    multiplier: PRICE = "2"
    dataCnyPerGiB: PRICE | None = None
    includedDataMiB: Annotated[int, Field(ge=0, le=1_048_576, strict=True)] | None = None
    siteVisual: SiteVisualPrices | None = None

    @model_validator(mode="after")
    def valid_visual_price(self):
        if self.siteVisual is not None:
            prices = self.siteVisual
            if min(Decimal(prices.recognizeCacheMissCnyPerMillion),
                   Decimal(prices.recognizeOutputCnyPerMillion)) <= 0:
                raise ValueError("Recognition rates must be positive")
            points = cost_points(Decimal(prices.renderProviderCny) * Decimal(self.multiplier))
            if not 0 < points <= 2_147_483_647:
                raise ValueError("Image price must produce an amount supported by the wallet")
        return self


class BillingRule(BillingPrices):
    revision: int = Field(default=1, ge=1)


class RuleUpdate(BillingPrices):
    expectedRevision: int = Field(ge=1, le=2_147_483_646, strict=True)

    @model_validator(mode="after")
    def paired_data_rates(self):
        if (self.dataCnyPerGiB is None) != (self.includedDataMiB is None):
            raise ValueError("Data allowance and unit price must be configured together")
        return self


def normalized_usage(usage):
    if not isinstance(usage, dict):
        return None
    prompt, output = usage.get("prompt_tokens"), usage.get("completion_tokens")
    if any(type(value) is not int or value < 0 for value in (prompt, output)):
        return None
    cached = usage.get("prompt_cache_hit_tokens", usage.get("cached_tokens"))
    uncached = usage.get("prompt_cache_miss_tokens")
    if cached is None:
        if type(uncached) is int:
            cached = prompt - uncached
        elif prompt == 0:
            cached = 0
        else:
            return None
    if type(cached) is not int or not 0 <= cached <= prompt:
        return None
    if uncached is not None and (type(uncached) is not int or uncached != prompt - cached):
        return None
    return cached, prompt - cached, output


def cost_points(amount):
    return int((amount * POINTS_PER_YUAN).to_integral_value(rounding=ROUND_CEILING))


def site_visual_quote(rule: BillingRule):
    prices = rule.siteVisual
    if prices is None:
        return None
    return {"ruleRevision": rule.revision, "recognizeMaxPoints": prices.recognizeMaxPoints,
            "renderMaxPoints": cost_points(Decimal(prices.renderProviderCny) * Decimal(rule.multiplier))}


def assess_site(rule: BillingRule, calls, *, operation, delivered):
    prices = rule.siteVisual
    if prices is None or operation not in SITE_VISUAL_OPERATIONS:
        raise ValueError("A site operation requires a published site price")
    provider = None
    # Each site operation invokes one model with one input image.
    if len(calls) == 1 and operation == "site-recognize":
        quantities = normalized_usage(calls[0].get("usage"))
        if quantities is not None and sum(quantities) > 0:
            rates = (prices.recognizeCacheHitCnyPerMillion, prices.recognizeCacheMissCnyPerMillion,
                     prices.recognizeOutputCnyPerMillion)
            provider = sum(Decimal(rate) * count for rate, count in zip(rates, quantities, strict=True)) / 1_000_000
    if len(calls) == 1 and operation == "site-render" and calls[0].get("generatedImages") == 1:
        provider = Decimal(prices.renderProviderCny)
    model = provider * Decimal(rule.multiplier) if provider is not None else None
    return {
        "delivered": delivered, "modelCalls": calls, "platformDeliveries": [],
        "providerAmountCny": format(provider, "f") if provider is not None else None,
        "modelAmountCny": format(model, "f") if model is not None else None,
        "platformAmountCny": "0",
        "estimatedPoints": cost_points(model) if delivered and model is not None else None,
    }


def assess(rule: BillingRule, calls, deliveries, *, delivered: bool, operation: str | None = None) -> dict:
    prices = [Decimal(rule.cacheHitCnyPerMillion), Decimal(rule.cacheMissCnyPerMillion),
              Decimal(rule.outputCnyPerMillion)]
    model = Decimal(0)
    considered = [call for call in calls if not delivered or call.get("billable") is not False]
    for call in considered:
        quantities = normalized_usage(call.get("usage"))
        if quantities is None:
            model = None
            break
        model += sum(rate * quantity for rate, quantity in zip(prices, quantities, strict=True))
    if model is not None:
        model = model * Decimal(rule.multiplier) / 1_000_000
    platform = Decimal(0)
    platform_usage = {}
    if operation == CLOUD_PROJECT_CALCULATION:
        if any(type(item["bytes"]) is not int or item["bytes"] < 0 for item in deliveries):
            raise ValueError("Cloud calculation requires nonnegative transfer byte counts")
        transferred = sum(item["bytes"] for item in deliveries)
        priced = rule.includedDataMiB is not None and rule.dataCnyPerGiB is not None
        billable = max(0, transferred - rule.includedDataMiB * 1024**2) if priced else None
        if billable is not None and billable > 0 and delivered:
            platform = Decimal(rule.dataCnyPerGiB) * billable / 1024**3
        platform_usage = {"platformTransferredBytes": transferred, "platformBillableBytes": billable}
    points = None
    if delivered and model is not None:
        points = cost_points(model + platform)
    return {
        "delivered": delivered, "modelCalls": calls, "platformDeliveries": deliveries,
        "modelAmountCny": None if model is None else format(model, "f"),
        "platformAmountCny": format(platform, "f"),
        **platform_usage,
        "estimatedPoints": points,
        "totalAmountCny": None if points is None else format(Decimal(points) / POINTS_PER_YUAN, ".3f"),
        "deductedPoints": 0, "deductedAmountCny": "0.000",
    }


def desktop_record(record: dict) -> dict | None:
    if not record["delivered"]:
        return None
    public = {key: record[key] for key in ("id", "at", "operation", "estimatedPoints", "totalAmountCny",
                                          "deductedPoints", "deductedAmountCny")}
    if record.get("teamPoints"):   # The part that the person's team paid.
        public["teamPoints"] = record["teamPoints"]
    if record.get("settlementStatus") == "APPLIED":
        debit = "DEBITED" if record.get("settlementMode") == "LIVE" else "SIMULATED_DEBIT"
        public["settlementStatus"] = debit if record["deductedPoints"] else "INCLUDED"
    return public


async def available_wallet_points(connection: asyncpg.Connection, owners: list[UUID]) -> dict[UUID, int]:
    rows = await connection.fetch(
        """
        SELECT wallet.user_id, wallet.available_points + (
            SELECT coalesce(sum(hold.reserved_points), 0)
            FROM public.product_wallet_hold hold
            WHERE hold.user_id = wallet.user_id AND hold.released_at IS NULL AND hold.expires_at <= now()
        ) AS points
        FROM public.product_wallet wallet
        WHERE wallet.user_id = ANY($1::uuid[])
        """,
        owners,
    )
    return {row["user_id"]: int(row["points"]) for row in rows}


PREPAID_TOTAL_SQL = """
    (SELECT coalesce(sum(amount_fen), 0) FROM public.product_net_prepaid_credit
     WHERE user_id = wallet_owner.user_id)
    - (SELECT coalesce(sum(spend.amount_fen), 0) FROM public.product_prepaid_spend spend
       JOIN public.product_prepaid_credit credit ON credit.order_id = spend.credit_id
       WHERE credit.user_id = wallet_owner.user_id)
"""
PROMOTION_SPENT_SQL = """
    (SELECT coalesce(sum(spend.amount_fen), 0) FROM public.product_promotion_spend spend
     JOIN public.product_promotion_credit credit ON credit.order_id = spend.credit_id
     WHERE credit.referrer_id = wallet_owner.user_id)
    + (SELECT coalesce(sum(amount_fen), 0) FROM public.product_promotion_withdrawal
       WHERE user_id = wallet_owner.user_id AND state IN ('SUBMITTED', 'PAID'))
"""


async def available_wallet_fen(connection: asyncpg.Connection, owners: list[UUID]) -> dict[UUID, int]:
    rows = await connection.fetch(
        f"""
        SELECT wallet_owner.user_id, greatest(0, {PREPAID_TOTAL_SQL}) + greatest(0, (
            SELECT coalesce(sum(amount_fen), 0)
            FROM public.product_net_promotion_credit
            WHERE referrer_id = wallet_owner.user_id AND available_at <= now()
        ) - ({PROMOTION_SPENT_SQL})) AS available_fen
        FROM unnest($1::uuid[]) AS wallet_owner(user_id)
        """,
        owners,
    )
    return {row["user_id"]: int(row["available_fen"]) for row in rows}


class PostgresBillingRepository:
    def __init__(self, database_url: str | None, *, simulate_local: bool = False):
        self.database_url = database_url
        self.simulate_local = simulate_local
        self.live_wallet = None

    @asynccontextmanager
    async def connect(self):
        if self.database_url is None:
            raise HTTPException(503, "BILLING_UNAVAILABLE")
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=10)
            try:
                yield connection
            finally:
                await connection.close()
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "BILLING_UNAVAILABLE") from None

    async def account_id(self, token: str) -> UUID:
        if not TOKEN.fullmatch(token):
            raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
        # Use the identity owner's existing expiry, activation and revocation contract.
        body = json.dumps({"tokenHash": hashlib.sha256(token.encode("ascii")).hexdigest()})
        async with self.connect() as connection:
            user = await connection.fetchval("SELECT public.product_account_action('session', $1::jsonb)", body)
        if user is None:
            raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
        return UUID(json.loads(user)["userId"])

    async def rule(self) -> BillingRule:
        async with self.connect() as connection:
            row = await connection.fetchrow(
                "SELECT revision, prices FROM public.consumption_billing_rule ORDER BY revision DESC LIMIT 1")
        if row is None:
            raise HTTPException(503, "BILLING_UNAVAILABLE")
        return BillingRule(revision=row["revision"], **json.loads(row["prices"]))

    async def update(self, update: RuleUpdate, administrator: UUID) -> BillingRule:
        prices = update.model_dump(exclude={"expectedRevision"})
        if Decimal(update.multiplier) <= 0:
            raise HTTPException(422, "BILLING_MULTIPLIER_INVALID")
        async with self.connect() as connection:
            if "siteVisual" not in update.model_fields_set:
                previous = await connection.fetchval(
                    "SELECT prices FROM public.consumption_billing_rule WHERE revision=$1", update.expectedRevision,
                )
                if previous is not None:
                    prices["siteVisual"] = json.loads(previous).get("siteVisual")
            try:
                BillingRule(revision=update.expectedRevision + 1, **prices)
            except ValueError:
                raise HTTPException(422, "BILLING_SITE_PRICE_INVALID") from None
            revision = await connection.fetchval(
                """INSERT INTO public.consumption_billing_rule (revision, prices, updated_by)
                   SELECT $1::integer + 1, $2::jsonb, $3
                   WHERE $1 = (SELECT max(revision) FROM public.consumption_billing_rule)
                   ON CONFLICT DO NOTHING RETURNING revision""",
                update.expectedRevision, json.dumps(prices), administrator)
        if revision is None:
            raise HTTPException(409, "BILLING_RULE_CHANGED")
        return BillingRule(revision=revision, **prices)

    async def append(self, owner: UUID, record: dict):
        async with self.connect() as connection:
            if self.simulate_local:
                value = await connection.fetchval(
                    "SELECT wechat_acceptance.consume($1, $2::jsonb)", owner, json.dumps(record))
                return json.loads(value)
            await connection.execute(
                """INSERT INTO public.consumption_billing_record
                   (id, user_id, occurred_at, rule_revision, delivered, detail)
                   VALUES ($1, $2, $3, $4, $5, $6)
                   ON CONFLICT (id) DO NOTHING""",
                UUID(record["id"]), owner, datetime.fromisoformat(record["at"]),
                record["ruleRevision"], record["delivered"], json.dumps(record))

    async def list(self, owner: UUID, *, delivered_only: bool, limit: int, offset: int) -> list[dict]:
        async with self.connect() as connection:
            rows = await connection.fetch(
                """SELECT detail FROM public.consumption_billing_record
                   WHERE user_id = $1 AND (NOT $2 OR delivered)
                   ORDER BY occurred_at DESC, id DESC LIMIT $3 OFFSET $4""",
                owner, delivered_only, limit, offset)
        return [json.loads(row["detail"]) for row in rows]


def create_billing_router(repository, access):
    def no_store(response: Response):
        response.headers["Cache-Control"] = "no-store"

    router = APIRouter(dependencies=[Depends(no_store)])
    rule_path = "/api/v2/admin/system/consumption-billing"
    admin_records = "/api/v2/admin/product-accounts/consumption"

    async def rule_view(rule):
        wallet = getattr(repository, "live_wallet", None)
        mode = "LOCAL_SIMULATION" if getattr(repository, "simulate_local", False) else "TRIAL"
        if wallet is not None and (await wallet.settings.read()).aiDebitEnabled:
            mode = "LIVE"
        return {**rule.model_dump(), "priceSource": PRICE_SOURCE, "pointsPerYuan": POINTS_PER_YUAN,
                "settlementMode": mode}

    @router.get(rule_path)
    async def get_rule(request: Request):
        await access.require_platform_administrator(request)
        return await rule_view(await repository.rule())

    @router.put(rule_path)
    async def put_rule(request: Request, update: RuleUpdate):
        context = await access.require_platform_administrator(request)
        return await rule_view(await repository.update(update, UUID(context["subject"]["user"]["userId"])))

    @router.get(admin_records)
    async def admin_list(request: Request, userId: UUID,
                         limit: Annotated[int, Query(ge=1, le=50)] = 25,
                         offset: Annotated[int, Query(ge=0, le=1000000)] = 0):
        await access.require_platform_administrator(request)
        rows = await repository.list(userId, delivered_only=False, limit=limit + 1, offset=offset)
        return {"items": rows[:limit], "hasMore": len(rows) > limit}

    @router.get("/api/v2/admin/account-management/summary")
    async def account_summaries(
        request: Request,
        countryCode: Annotated[str, Query(pattern=r"^[A-Z]{2}$")],
        userId: Annotated[list[UUID], Query(min_length=1, max_length=50)],
    ):
        await access.require(request, "PRODUCT_CATALOG", "MAINTAIN", countryCode)
        await access.require_platform_administrator(request)
        simulate_local = getattr(repository, "simulate_local", False)
        async with repository.connect() as connection:
            result = await connection.fetchval(
                "SELECT public.account_management_summaries($1::uuid[], $2)",
                userId, simulate_local and countryCode == "CN",
            )
            items = json.loads(result)
            if items and not simulate_local:
                owners = [UUID(item["userId"]) for item in items]
                balances = await available_wallet_points(connection, owners)
                wallet_funds = await available_wallet_fen(connection, owners)
                for item, owner in zip(items, owners):
                    item["availablePoints"] = balances.get(owner, 0)
                    item["availableWalletFen"] = wallet_funds[owner]
        return {"items": items}

    @router.get("/api/v2/admin/account-management/referrals")
    async def account_referrals(
        request: Request,
        countryCode: Annotated[str, Query(pattern=r"^[A-Z]{2}$")],
        userId: UUID,
        offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
    ):
        await access.require(request, "PRODUCT_CATALOG", "MAINTAIN", countryCode)
        await access.require_platform_administrator(request)
        if countryCode != "CN":
            raise HTTPException(404, "ACCOUNT_REFERRALS_UNAVAILABLE")
        async with repository.connect() as connection:
            if getattr(repository, "simulate_local", False):
                result = await connection.fetchval(
                    "SELECT public.account_management_local_referrals($1, $2)", userId, offset)
                return json.loads(result)
            result = await connection.fetchval(
                "SELECT public.account_management_product_referrals($1, $2)", userId, offset)
        rows = json.loads(result)
        return {"items": rows[:50], "hasMore": len(rows) > 50}

    @router.get(CONSUMPTION_PATH)
    async def own_list(request: Request,
                       limit: Annotated[int, Query(ge=1, le=50)] = 25,
                       offset: Annotated[int, Query(ge=0, le=1000000)] = 0):
        auth = request.headers.getlist("authorization")
        if (request.cookies.get("__Host-yhcpower-session") or len(auth) != 1
                or not auth[0].startswith("Bearer ") or set(request.query_params) - {"limit", "offset"}
                or len(request.query_params.multi_items()) != len(request.query_params)):
            raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
        owner = await repository.account_id(auth[0][7:])
        rows = await repository.list(owner, delivered_only=True, limit=limit + 1, offset=offset)
        return {"items": [desktop_record(row) for row in rows[:limit]], "hasMore": len(rows) > limit}

    return router


def metering_token(request: Request) -> str | None:
    values = request.headers.getlist(ACCOUNT_TOKEN_HEADER)
    return values[0] if len(values) == 1 and TOKEN.fullmatch(values[0]) else None


async def record_trial(repository, token, operation, *, calls=(), deliveries=(), delivered=True,
                       require_settlement=False):
    try:
        async with asyncio.timeout(3):
            owner = await repository.account_id(token)
            rule = await repository.rule()
            return await repository.append(owner, {
                "id": str(uuid4()), "at": datetime.now(timezone.utc).isoformat(),
                "operation": operation, "ruleRevision": rule.revision,
                **assess(rule, list(calls), list(deliveries), delivered=delivered, operation=operation),
            })
    except HTTPException as error:
        if require_settlement:
            raise
        log.warning("Consumption preview was not recorded (%d)", error.status_code)
    except TimeoutError:
        if require_settlement:
            raise HTTPException(503, "BILLING_UNAVAILABLE") from None
        log.warning("Consumption preview recording timed out")


def metered_ai_route(repository):
    class MeteredAiRoute(APIRoute):
        def get_route_handler(self):
            handler = super().get_route_handler()

            async def run(request):
                token = getattr(request.state, "web_billing_token", None) or metering_token(request)
                operation = request.url.path.rsplit("/", 1)[-1]
                local = getattr(repository, "simulate_local", False) and operation in {
                    "chat", "bill", "bill-archive-review", "load"}
                wallet = getattr(repository, "live_wallet", None)
                if wallet is not None and operation in ("chat", "bill"):
                    hold = await wallet.begin_chat(token, operation)
                    if hold is not None:
                        calls = request.state.billing_model_calls = []
                        try:
                            response = await handler(request)
                        except (Exception, asyncio.CancelledError):
                            try:
                                await wallet.finish_chat(hold, calls, delivered=False)
                            except HTTPException:
                                log.warning("Could not release source points; expiry will release them")
                            raise
                        if isinstance(response, StepStream):
                            async def settle(delivered):
                                left = await wallet.finish_chat(hold, calls, delivered=delivered and bool(calls))
                                return left is not None and left < LOW_SOURCE_POINTS
                            response.settle = settle
                            return response
                        delivered = (bool(calls) and 200 <= response.status_code < 300
                                     and all(call.get("outcome") != "MISMATCH" for call in calls))
                        balance = await wallet.finish_chat(hold, calls, delivered=delivered)
                        if balance is not None and balance < LOW_SOURCE_POINTS:
                            response.headers["X-YHC-Source-Points-Low"] = "1"
                        return response
                if local:
                    if token is None:
                        raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
                    await repository.account_id(token)
                if token is None:
                    return await handler(request)
                calls = request.state.billing_model_calls = []
                try:
                    response = await handler(request)
                except Exception:
                    if calls and not getattr(request.state, "site_billing_handled", False):
                        await record_trial(repository, token, operation, calls=calls, delivered=False)
                    raise
                if isinstance(response, StepStream):
                    async def record(delivered):
                        receipt = await record_trial(repository, token, operation, calls=calls, delivered=delivered,
                                                     require_settlement=delivered and local)
                        if delivered and local:
                            status = receipt.get("settlementStatus") if receipt else None
                            if status not in ("APPLIED", "TRIAL"):
                                raise HTTPException(402 if status == "INSUFFICIENT" else 503, "SOURCE_POINTS_INSUFFICIENT"
                                                    if status == "INSUFFICIENT" else "BILLING_UNAVAILABLE")
                    response.settle = record
                    return response
                if calls and not getattr(request.state, "site_billing_handled", False):
                    delivered = (200 <= response.status_code < 300
                                 and all(call.get("outcome") != "MISMATCH" for call in calls))
                    require_settlement = delivered and local
                    receipt = await record_trial(repository, token, operation, calls=calls, delivered=delivered,
                                                 require_settlement=require_settlement)
                    if require_settlement:
                        status = receipt.get("settlementStatus") if receipt else None
                        if status == "INSUFFICIENT":
                            raise HTTPException(402, "SOURCE_POINTS_INSUFFICIENT")
                        if status not in ("APPLIED", "TRIAL"):
                            raise HTTPException(503, "BILLING_UNAVAILABLE")
                return response

            return run

    return MeteredAiRoute
