"""Desktop payment orders and account-owned settlement."""
import asyncio
from calendar import monthrange
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import json
import logging
import re
from typing import Literal
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

import asyncpg
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from ..commerce_wallet import LiveCommerceWallet
from ..site_brand import OWN_LOGO, branded
from ..consumption_billing import POINTS_PER_YUAN, PREPAID_TOTAL_SQL, PROMOTION_SPENT_SQL, available_wallet_points
from ..request_guard import request_address
from ..teams import wallet as team_wallet
from .account_service import AccountError
from .alipay_web_pay import AlipayPayError
from .wechat_demo import qr
from .wechat_identity import WechatIdentityError
from .wechat_native_pay import MAX_NOTIFY_BYTES, WechatPayError
from .wechat_virtual_pay import goods


PREFIX = "/api/v2/account/payment"
NOTIFY_PATH = "/api/v2/payments/wechat/notify"
ALIPAY_NOTIFY_PATH = "/api/v2/payments/alipay/notify"
MINI_PAYMENT = "/api/v2/account/web-login/mini/payment"
VIRTUAL = "WECHAT_VIRTUAL"  # Paid inside the mini program.
GIFT = "GIFT"  # Given by the platform. The order holds what it would have cost; no money came in.
MONTHLY = "PERSONAL_MONTHLY"
PROJECT_INPUT_EXPORT_POINTS = 300
CASH_TOPUP = "CASH_TOPUP"
PROJECT_PACK = "PROJECT_PACK"
SPACE_PACK = "SPACE_PACK"
FUNDS_CONTRACT = "x-yhc-account-funds-contract"
MIN_RECHARGE_FEN = 100
MAX_RECHARGE_FEN = 300_000
LEGACY_MONTHLY_PRICE_FEN = 990
PAYMENT_CONTRACT = "x-yhc-payment-contract"
MINI_CONTRACT = "x-yhc-mini-payment"
GIFTS = "/api/v2/admin/product-accounts/gifts"
MINI_GOODS = "/api/v2/admin/system/site-config/virtualPay/goods"
Channel = Literal["WECHAT", "ALIPAY"]
PROVIDER_ERRORS = (WechatPayError, AlipayPayError)
ORDER_NOT_FOUND = {"WECHAT_PAY_ORDER_NOT_FOUND", "ALIPAY_ORDER_NOT_FOUND"}
OEM_PAYMENT_CONTRACT = "x-yhc-oem-contract"
PAYMENT_ZONE = timezone(timedelta(hours=8))
DESCRIPTIONS = {
    "PERSONAL": "源和储个人 OEM", "TEAM": "源和储团队 OEM",
    "POINTS": "源和储源力点充值", MONTHLY: "源和储个人 OEM 月费",
    CASH_TOPUP: "源和储账户资金充值", PROJECT_PACK: "源和储云端项目加购一年",
    SPACE_PACK: "源和储工程记录空间一年",
}
OEM_PERSONAL_BONUS_POINTS = 50_000
ORDER_FIELDS = (
    "order_id, sku, kind, amount_fen, points, oem_bonus_points, state, code_url, created_at, expires_at, paid_at, channel"
)
ORDER_LOCK = "SELECT pg_advisory_xact_lock(hashtextextended($1, 116))"
CHECKOUT_LOCK = "SELECT pg_advisory_xact_lock(hashtextextended($1, 117))"


class BalanceQuote(BaseModel):
    model_config = ConfigDict(extra="forbid")
    requestId: UUID
    amountFen: int = Field(strict=True, gt=0, le=2_147_483_647)
    points: int = Field(strict=True, ge=0, le=2_147_483_647)


class RefundReconciliation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    orderId: UUID
    refundNumber: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")


class WithdrawalRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    requestId: UUID
    amountFen: int = Field(strict=True, gt=0, le=2_147_483_647)


class WithdrawalReview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: Literal["PAID", "REJECTED"]
    note: str = Field(min_length=1, max_length=160)
    receipt: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{1,100}$")


WITHDRAWAL_FIELDS = 'request_id AS id, amount_fen AS "amountFen", state, created_at AS "createdAt", review_note AS note'


class Checkout(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sku: str = Field(pattern=r"^[A-Za-z0-9_-]{1,48}$")
    channel: Channel | Literal["BALANCE"] | None = None
    balance: BalanceQuote | None = None
    replaceOrderId: UUID | None = None


class MiniCheckout(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(pattern=r"^[A-Za-z0-9_-]{1,256}$")
    sku: str = Field(pattern=r"^[A-Za-z0-9_-]{1,48}$")


class MiniOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(pattern=r"^[A-Za-z0-9_-]{1,256}$")
    orderId: UUID


class GiftContent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    userId: UUID
    kind: Literal["PERSONAL", "TEAM", "PERSONAL_MONTHLY", "POINTS"]
    months: int | None = Field(default=None, strict=True, ge=1, le=36)  # None: for good.
    points: int = Field(default=0, strict=True, ge=0, le=10_000_000)


class GiftRequest(GiftContent):
    requestId: UUID
    amountFen: int = Field(strict=True, gt=0, le=2_147_483_647)  # The value that the giver saw.
    note: str = Field(min_length=1, max_length=160)


class GiftRevocation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: str = Field(min_length=1, max_length=160)


class ProjectExportQuote(BaseModel):
    model_config = ConfigDict(extra="forbid")
    maxPoints: int = Field(strict=True, ge=0, le=PROJECT_INPUT_EXPORT_POINTS)


def order_view(row, *, can_pay=False, legacy=False):
    shown_points = row["points"] + row["oem_bonus_points"]
    if legacy and row["kind"] == MONTHLY:
        shown_points = 0
    payable = can_pay and row["state"] == "WAITING" and row["expires_at"] > datetime.now(timezone.utc)
    return {
        "id": str(row["order_id"]), "sku": row["sku"], "kind": row["kind"], "amountFen": row["amount_fen"],
        "points": shown_points, "state": row["state"], "createdAt": row["created_at"],
        "expiresAt": row["expires_at"], "paidAt": row["paid_at"],
        # Desktop versions know one kind of WeChat payment.
        "channel": "WECHAT" if row["channel"] == VIRTUAL else row["channel"],
        "qrImage": qr(row["code_url"]) if payable and row["channel"] == "WECHAT" and row["code_url"] else None,
        "checkoutReady": payable and row["channel"] == "ALIPAY",
    }


def offers(settings):
    return {
        "PERSONAL": ("PERSONAL", settings.personalOemPriceFen, OEM_PERSONAL_BONUS_POINTS),
        MONTHLY: (MONTHLY, settings.personalOemMonthlyPriceFen, settings.personalOemMonthlyBonusPoints),
        "TEAM": ("TEAM", settings.teamOemPriceFen, OEM_PERSONAL_BONUS_POINTS),
        **{"POINTS-" + tier.code: ("POINTS", tier.amountFen, tier.points) for tier in settings.rechargeTiers},
    }


def project_pack_offers(state):
    """More cloud projects for a year. A renewal continues the one that ends first."""
    offer = state and state["offer"]
    if not offer:
        return {}
    sku, quote = f"PROJECTS-{offer['projects']}", (PROJECT_PACK, offer["yearlyPriceFen"], 0)
    renewable = any(not pack["renewed"] for pack in state["packs"])
    return {sku: quote, **({sku + "-RENEW": quote} if renewable else {})}


def space_pack_offers(state):
    """More room for the files of 工程记录 for a year; renewed in the same way."""
    offer = state and state["offer"]
    if not offer:
        return {}
    sku, quote = f"SPACE-{offer['gb']}", (SPACE_PACK, offer["yearlyPriceFen"], 0)
    return {sku: quote, **({sku + "-RENEW": quote} if any(not pack["renewed"] for pack in state["packs"]) else {})}


def cash_offer(sku):
    match = re.fullmatch(r"CASH-([1-9][0-9]{2,5})", sku)
    if match:
        amount = int(match[1])
        if MIN_RECHARGE_FEN <= amount <= MAX_RECHARGE_FEN:
            return CASH_TOPUP, amount, 0
    return None


def order_quote(row):
    return row["kind"], row["amount_fen"], row["points"] + row["oem_bonus_points"]


def points_value(points, tiers):
    """What so many points cost now: the price of the largest recharge tier that is not larger."""
    if not tiers:
        return max(1, points * 100 // POINTS_PER_YUAN)
    ordered = sorted(tiers, key=lambda tier: tier.points)
    tier = next((tier for tier in reversed(ordered) if tier.points <= points), ordered[0])
    return max(1, (points * tier.amountFen * 2 + tier.points) // (2 * tier.points))


def gift_quote(content, settings):
    """(article, value in fen, points) of a gift. An edition brings the points that come with its purchase."""
    if content.kind == "POINTS":
        if not content.points:
            raise HTTPException(422, "GIFT_INVALID")
        return "GIFT-POINTS", points_value(content.points, settings.rechargeTiers), content.points
    # The personal edition for some months is the monthly one, which has no form without an end.
    if content.points or (content.months is None) != (content.kind != MONTHLY) and content.kind != "TEAM":
        raise HTTPException(422, "GIFT_INVALID")
    _, amount, points = offers(settings)[content.kind]
    if content.months is None:
        return content.kind, amount, points
    if content.kind == MONTHLY:
        return content.kind, amount * content.months, points * content.months
    # Nobody can buy the team edition by the month: the monthly price is raised as the team price is over the personal one.
    whole, personal = settings.teamOemPriceFen, settings.personalOemPriceFen
    value = (settings.personalOemMonthlyPriceFen * content.months * whole * 2 + personal) // (2 * personal)
    return content.kind, max(1, min(whole, value)), min(points, settings.personalOemMonthlyBonusPoints * content.months)


def monthly_term(successful_at, previous):
    paid = successful_at.astimezone(PAYMENT_ZONE)
    start, base = paid, paid
    if previous and previous["monthly_expires_at"] > paid:
        start = previous["monthly_started_at"].astimezone(PAYMENT_ZONE)
        base = previous["monthly_expires_at"].astimezone(PAYMENT_ZONE)
    year = base.year + (base.month == 12)
    month = base.month % 12 + 1
    end = base.replace(year=year, month=month, day=min(start.day, monthrange(year, month)[1]))
    return start, end


def add_months(at, months):
    local = at.astimezone(PAYMENT_ZONE)
    year, month = divmod(local.year * 12 + local.month - 1 + months, 12)
    return local.replace(year=year, month=month + 1, day=min(local.day, monthrange(year, month + 1)[1]))


def term_start(start, end):
    """A start for a period with a new end. Renewals count their days from it, so both fall on the same day of the month."""
    end = end.astimezone(PAYMENT_ZONE)
    if start is not None:
        start = start.astimezone(PAYMENT_ZONE)
        if start < end and end.day == min(start.day, monthrange(end.year, end.month)[1]):
            return start
    return end.replace(year=end.year - 1, month=1)


class ProductCommerce:
    def __init__(self, billing, settings, provider, *, monthly_enabled=True, alipay=None, funds_enabled=False,
                 invite_root=None, wechat_wallet_recharge_enabled=False, project_packs=False, space_packs=False, virtual=None):
        self.billing = billing
        self.virtual = virtual
        self.settings = settings
        self.providers = {"WECHAT": provider, "ALIPAY": alipay}
        self.monthly_enabled = monthly_enabled
        self.funds_enabled = funds_enabled
        self.prepaid_enabled = funds_enabled or wechat_wallet_recharge_enabled
        self.invite_root = invite_root
        self.project_packs = project_packs
        self.space_packs = space_packs

    def available_offers(self, settings):
        result = offers(settings)
        if not self.monthly_enabled:
            del result[MONTHLY]
        return result

    async def mini_goods(self):
        """Every article that WeChat must know before the mini program can sell it, with its present price."""
        settings = await self.settings.read()
        prices = {sku: amount for sku, (_, amount, _) in self.available_offers(settings).items()}
        titles = {"POINTS-" + tier.code: f"{tier.points} 源力点" for tier in settings.rechargeTiers}
        if self.project_packs:
            async with self.billing.connect() as connection:
                pack = await connection.fetchrow(
                    "SELECT (r.content->'addOn'->>'projects')::integer AS projects, (r.content->'addOn'->>'yearlyPriceFen')::integer AS price "
                    "FROM public.calculation_rule_state s JOIN public.calculation_rule_release r USING(country_code,rule_key,published_revision) "
                    "WHERE s.country_code='CN' AND s.rule_key='ACCOUNT_ACCESS'")
            # The same terms as cloud_project_pack_state when nothing was published yet.
            projects, price = (pack["projects"] or 100, pack["price"] or 9900) if pack else (100, 9900)
            prices[f"PROJECTS-{projects}"] = price
            titles[f"PROJECTS-{projects}"] = f"云端项目加购 {projects} 个"
        if self.space_packs and self.space_can_grow():
            async with self.billing.connect() as connection:
                pack = await self.space_state(connection, None)
            for sku, (_, amount, _) in space_pack_offers(pack).items():
                prices[sku] = amount
                titles[sku] = f"工程记录空间 {pack['offer']['gb']} GB"
        result = [{"id": goods(sku, amount)[0], "name": titles.get(sku) or branded(DESCRIPTIONS[sku]), "amountFen": amount}
                  for sku, amount in prices.items()]
        if self.prepaid_enabled:
            result.append({"id": "CASH", "name": "账户充值 1 元", "amountFen": 100})
        return result

    async def project_state(self, connection, owner):
        if not self.project_packs:
            return None
        return json.loads(await connection.fetchval("SELECT public.cloud_project_pack_state($1)", owner))

    @staticmethod
    def space_can_grow():
        """The disk of the server is shared by the whole site and small: more room is sold only when files go to a bucket."""
        from ..build_records import storage
        return storage.place_now() != storage.DISK

    async def space_state(self, connection, owner):
        if not self.space_packs:
            return None
        state = json.loads(await connection.fetchval("SELECT public.build_space_state($1)", owner))
        return state if self.space_can_grow() else {**state, "offer": None}

    async def current_offer(self, connection, owner, settings, sku):
        if sku.startswith("PROJECTS-"):
            return project_pack_offers(await self.project_state(connection, owner)).get(sku)
        if sku.startswith("SPACE-"):
            return space_pack_offers(await self.space_state(connection, owner)).get(sku)
        return self.available_offers(settings).get(sku)

    async def overview(self, owner, *, include_monthly=True, modern=True, web_checkout=True, include_funds=False,
                       mini=False, include_gifts=False):
        include_funds = include_funds and (self.prepaid_enabled or self.invite_root is not None)
        settings = await self.settings.read()
        async with self.billing.connect() as connection:
            orders = await connection.fetch(
                f"SELECT {ORDER_FIELDS} FROM public.product_payment_order WHERE user_id = $1 "
                "AND ($2 OR kind <> $3) AND ($4 OR channel IN ('WECHAT','WECHAT_VIRTUAL')) AND NOT (channel='WECHAT_VIRTUAL' AND state='WAITING') "
                "AND ($5 OR (kind<>$6 AND channel <> 'BALANCE')) AND ($7 OR channel<>'GIFT') "
                "ORDER BY created_at DESC LIMIT 20",
                owner, include_monthly, MONTHLY, web_checkout, include_funds and self.prepaid_enabled, CASH_TOPUP, include_gifts,
            )
            grants = await connection.fetch(
                'SELECT grant_row.organization_id AS "organizationId", grant_row.edition, '
                'grant_row.monthly_expires_at AS "expiresAt", active.organization_id IS NOT NULL AS active '
                'FROM public.product_oem_entitlement grant_row LEFT JOIN public.product_oem_active_entitlement active '
                'USING (organization_id) WHERE grant_row.administrator_id=$1 AND ($2 OR grant_row.edition<>$3) '
                'ORDER BY grant_row.edition', owner, include_monthly, MONTHLY,
            )
            balances = await available_wallet_points(connection, [owner])
            ledger = await connection.fetch(
                """SELECT event_id AS id, delta, recorded_at AS "recordedAt", order_id AS "orderId",
                CASE WHEN gift_order_id IS NOT NULL THEN 'GIFT_END'
                     WHEN referral_referred_id IS NOT NULL THEN 'REFERRAL'
                     WHEN EXISTS(SELECT 1 FROM public.product_payment_order gift
                                 WHERE gift.order_id=product_wallet_ledger.order_id AND gift.channel='GIFT') THEN 'GIFT'
                     WHEN order_id IS NOT NULL THEN 'PURCHASE'
                     WHEN delta > 0 THEN 'WELCOME' ELSE 'CONSUMPTION' END AS kind
                """
                'FROM public.product_wallet_ledger WHERE user_id=$1 ORDER BY recorded_at DESC LIMIT 20', owner,
            )
            funds = await self.funds_view(connection, owner, settings) if include_funds else None
            member, part = await self.oem_member_at(connection, owner), await team_wallet.share(connection, owner)
            projects, space = await self.project_state(connection, owner), await self.space_state(connection, owner)
        channels = {
            name: bool(provider) and settings.paymentEnabled and (web_checkout or name == "WECHAT")
            for name, provider in self.providers.items()
        }
        mini_payment = mini and self.virtual is not None and settings.paymentEnabled
        return {
            **({"miniPayment": mini_payment} if mini else {}),
            "enabled": any(channels.values()), "channels": channels, "balance": balances.get(owner, 0),
            # The person has the benefits of a member, bought or through the team; and the team's points they may use now.
            "member": member, "teamPoints": part.usable if part else None,
            **({"funds": {
                **funds, "rechargeEnabled": self.prepaid_enabled and (channels["WECHAT"] or mini_payment),
                "balanceEnabled": self.prepaid_enabled and settings.paymentEnabled and web_checkout,
            }} if funds is not None else {}),
            "offers": [
                {"sku": sku, "kind": kind, "amountFen": amount,
                 "points": 0 if kind == MONTHLY and not modern else points,
                 **({"teamPoints": settings.teamOemTeamPoints} if kind == "TEAM" else {})}
                for sku, (kind, amount, points) in {**self.available_offers(settings), **project_pack_offers(projects), **space_pack_offers(space)}.items()
                if kind != MONTHLY or (include_monthly and (modern or amount == LEGACY_MONTHLY_PRICE_FEN))
            ],
            **({"projects": {key: projects[key] for key in ("limit", "added", "used", "keepDays", "packs")}} if projects else {}),
            **({"buildSpace": {key: space[key] for key in ("usedBytes", "mostBytes", "addedBytes", "keepDays", "packs")}} if space else {}),
            "grants": [dict(grant) for grant in grants], "ledger": [dict(entry) for entry in ledger],
            "orders": [order_view(row, legacy=not modern) for row in orders],
        }

    async def member_access_until(self, owner):
        async with self.billing.connect() as connection:
            deadline = await connection.fetchval(
                "SELECT CASE WHEN count(*)=0 THEN NULL WHEN bool_or(monthly_expires_at IS NULL) "
                "THEN now()+interval '60 seconds' ELSE least(max(monthly_expires_at),now()+interval '60 seconds') END "
                "FROM public.product_held_edition WHERE user_id=$1", owner)
            return int(deadline.timestamp()) if deadline is not None else None

    async def oem_member(self, owner):
        async with self.billing.connect() as connection:
            return await self.oem_member_at(connection, owner)

    @staticmethod
    async def oem_member_at(connection, owner):
        """Someone with any OEM edition now: monthly, personal or team, also the one of the team the person is in.
        All of them have the personal benefits."""
        return bool(await connection.fetchval(
            "SELECT EXISTS(SELECT 1 FROM public.product_held_edition WHERE user_id=$1)", owner))

    async def project_input_export(self, owner, request_id, action, *, max_points=None):
        return await self.file_export(owner, request_id, action, max_points=max_points)

    async def file_export(self, owner, request_id, action, *, max_points=None, knowledge=None, authorize=None):
        operation = "knowledge-article-export" if knowledge is not None else "project-input-export"
        free_table = "product_knowledge_export_free_receipt" if knowledge is not None else "product_project_input_export_free_receipt"
        identity = uuid5(NAMESPACE_URL, f"yhcpower.com/{operation}/{owner}/{request_id}")
        async with self.billing.connect() as connection, connection.transaction():
            await LiveCommerceWallet.lock_balance(connection, owner)
            if knowledge is not None:
                bound = await connection.fetchrow(
                    "SELECT article_id, article_version, source_sha256 FROM public.product_knowledge_export_receipt "
                    "WHERE receipt_id=$1 AND user_id=$2", identity, owner,
                )
                expected = (knowledge["articleId"], knowledge["version"], knowledge["sourceSha256"])
                if bound is not None and tuple(bound.values()) != expected:
                    raise HTTPException(409, "KNOWLEDGE_EXPORT_SOURCE_CHANGED")
                if bound is None:
                    if action != "reserve":
                        raise HTTPException(409, "PROJECT_EXPORT_RESERVATION_EXPIRED")
                    await authorize(await self.oem_member_at(connection, owner))
                    await connection.execute(
                        "INSERT INTO public.product_knowledge_export_receipt "
                        "(receipt_id,user_id,article_id,article_version,source_sha256) VALUES($1,$2,$3,$4,$5)",
                        identity, owner, *expected,
                    )
            charged = await LiveCommerceWallet.paid(connection, owner, identity)
            if charged is not None:
                return {"points": charged, "status": "APPLIED"}
            if action != "cancel" and await connection.fetchval(
                f"SELECT 1 FROM public.{free_table} WHERE receipt_id=$1 AND user_id=$2",
                identity, owner,
            ):
                return {"points": 0, "status": "FREE"}
            hold = await connection.fetchrow(
                "SELECT h.reserved_points+coalesce(t.points,0) AS reserved_points, h.released_at IS NULL AS held, h.expires_at>now() AS current "
                "FROM public.product_wallet_hold h LEFT JOIN public.team_wallet_hold t USING(receipt_id) WHERE h.receipt_id=$1 AND h.user_id=$2", identity, owner,
            )
            if action == "reserve":
                if hold is not None:
                    if not (hold["held"] and hold["current"]):
                        raise HTTPException(409, "PROJECT_EXPORT_RESERVATION_EXPIRED")
                    if max_points is None or hold["reserved_points"] > max_points:
                        raise HTTPException(409, "PROJECT_EXPORT_PRICE_CHANGED")
                    return {"points": hold["reserved_points"], "status": "RESERVED"}
                member = await self.oem_member_at(connection, owner)
                if member:
                    await connection.execute(
                        f"INSERT INTO public.{free_table}(receipt_id,user_id) VALUES($1,$2)",
                        identity, owner,
                    )
                    return {"points": 0, "status": "FREE"}
                if max_points is None or PROJECT_INPUT_EXPORT_POINTS > max_points:
                    raise HTTPException(409, "PROJECT_EXPORT_PRICE_CHANGED")
                if not await LiveCommerceWallet.set_aside(connection, owner, identity, PROJECT_INPUT_EXPORT_POINTS):
                    raise HTTPException(402, "SOURCE_POINTS_INSUFFICIENT")
                return {"points": PROJECT_INPUT_EXPORT_POINTS, "status": "RESERVED"}
            if knowledge is not None and action == "settle" and hold and hold["held"] and hold["current"]:
                if max_points is None or hold["reserved_points"] > max_points:
                    raise HTTPException(409, "PROJECT_EXPORT_PRICE_CHANGED")
            if action == "settle" and not (hold and hold["held"] and hold["current"]):
                raise HTTPException(409, "PROJECT_EXPORT_RESERVATION_EXPIRED")
            if hold and hold["held"]:
                funds = await LiveCommerceWallet.release(connection, owner, identity)
                if action == "settle" and not funds.current:
                    raise HTTPException(409, "PROJECT_EXPORT_RESERVATION_EXPIRED")
                points = hold["reserved_points"] if action == "settle" else 0
                team = await LiveCommerceWallet.pay(connection, owner, identity, operation, funds, points)
                if points:
                    await self.record_project_export_charge(connection, owner, identity, points, operation=operation, team=team)
                    return {"points": points, "status": "APPLIED"}
            return {"points": 0, "status": "CANCELED"}

    @staticmethod
    async def record_project_export_charge(connection, owner, identity, points, *, operation="project-input-export", team=0):
        at = datetime.now(timezone.utc)
        amount = format(Decimal(points) / POINTS_PER_YUAN, ".3f")
        revision = await connection.fetchval("SELECT max(revision) FROM public.consumption_billing_rule")
        detail = {
            "id": str(identity), "at": at.isoformat(), "operation": operation, "ruleRevision": revision,
            "delivered": True, "settlementMode": "LIVE", "settlementStatus": "APPLIED",
            "modelCalls": [], "platformDeliveries": [], "modelAmountCny": "0.000", "platformAmountCny": amount,
            "estimatedPoints": points, "totalAmountCny": amount, "deductedPoints": points, "deductedAmountCny": amount,
            **({"teamPoints": team} if team else {}),
        }
        await connection.execute(
            "INSERT INTO public.consumption_billing_record(id,user_id,occurred_at,rule_revision,delivered,detail) "
            "VALUES($1,$2,$3,$4,true,$5::jsonb)", identity, owner, at, revision, json.dumps(detail),
        )

    async def funds_view(self, connection, owner, settings):
        funds = {
            "prepaidFen": max(0, await self.prepaid_total(connection, owner)) if self.prepaid_enabled else 0,
            "promotionEnabled": self.funds_enabled,
        }
        if not self.funds_enabled and not self.invite_root:
            return funds
        verification = await connection.fetchval("SELECT public.product_phone_verified($1)", owner)
        code = await connection.fetchval(
            "SELECT code FROM public.product_referral_invite WHERE referrer_id=$1", owner,
        ) if verification else None
        funds.update(
            phoneVerified=verification,
            inviteEnabled=bool(self.invite_root),
            inviteUrl=f"{self.invite_root}/{code}" if code and self.invite_root else None,
        )
        if self.invite_root:
            funds["inviteRewardPoints"] = settings.referralRewardPoints
        if not self.funds_enabled:
            return funds
        promoter = await connection.fetchrow(
            """SELECT coalesce(sum(amount_fen) FILTER (WHERE available_at>now()),0) AS pending,
                      coalesce(sum(amount_fen) FILTER (WHERE available_at<=now()),0) AS available
               FROM public.product_net_promotion_credit WHERE referrer_id=$1""",
            owner,
        )
        net_promotion = promoter["available"] - await self.promotion_spent(connection, owner)
        return {
            **funds,
            "promotionPendingFen": promoter["pending"],
            "promotionAvailableFen": max(0, net_promotion), "promotionRecoveryFen": max(0, -net_promotion),
            "withdrawals": [dict(row) for row in await connection.fetch(
                f"SELECT {WITHDRAWAL_FIELDS} FROM public.product_promotion_withdrawal "
                "WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20", owner,
            )],
        }

    async def create_promotion_link(self, owner):
        if not self.invite_root:
            raise HTTPException(503, "PROMOTION_UNAVAILABLE")
        async with self.billing.connect() as connection:
            if not await connection.fetchval("SELECT public.product_phone_verified($1)", owner):
                raise HTTPException(403, "PROMOTION_PHONE_REQUIRED")
            await connection.execute(
                "INSERT INTO public.product_referral_invite(referrer_id) VALUES($1) ON CONFLICT DO NOTHING", owner,
            )
            code = await connection.fetchval("SELECT code FROM public.product_referral_invite WHERE referrer_id=$1", owner)
        return {"inviteUrl": f"{self.invite_root}/{code}"}

    @staticmethod
    async def accrue_promotion(connection, identity, owner, basis, paid_at, settings):
        rate = settings.promotionRateBps
        reward = basis * rate // 10_000
        if not reward:
            return
        await connection.execute(
            """INSERT INTO public.product_promotion_credit(order_id,referrer_id,basis_fen,rate_bps,amount_fen,available_at)
               SELECT $1, referrer_id, $3, $4, $5, coalesce($6::timestamptz,now()) + $7::integer * interval '24 hours'
               FROM public.product_referral_binding
               WHERE referred_id=$2 AND public.product_phone_verified(referrer_id)""",
            identity, owner, basis, rate, reward, paid_at, settings.promotionWaitDays,
        )

    @staticmethod
    async def prepaid_total(connection, owner):
        return await connection.fetchval(
            f"SELECT {PREPAID_TOTAL_SQL} FROM (VALUES ($1::uuid)) AS wallet_owner(user_id)",
            owner,
        )

    @staticmethod
    async def promotion_spent(connection, owner):
        return await connection.fetchval(
            f"SELECT {PROMOTION_SPENT_SQL} FROM (VALUES ($1::uuid)) AS wallet_owner(user_id)",
            owner,
        )

    async def reconcile_refund(self, body, reviewer):
        if not self.prepaid_enabled:
            raise HTTPException(503, "PAYMENT_CHANNEL_UNAVAILABLE")
        order_id, number = body.orderId, body.refundNumber
        async with self.billing.connect() as connection, connection.transaction():
            await connection.execute(ORDER_LOCK, str(order_id))
            order = await connection.fetchrow(
                "SELECT user_id, channel, kind, amount_fen, transaction_id, payer_open_id FROM public.product_payment_order "
                "WHERE order_id=$1 AND state='FULFILLED'", order_id,
            )
            if not order or order["channel"] in ("BALANCE", GIFT):
                raise HTTPException(404, "PAYMENT_REFUND_ORDER_NOT_FOUND")
            wechat_topup = order["kind"] == CASH_TOPUP and order["channel"] in ("WECHAT", VIRTUAL)
            if not (self.funds_enabled or wechat_topup):
                raise HTTPException(404, "PAYMENT_REFUND_ORDER_NOT_FOUND")
            recorded = await connection.fetchval(
                "SELECT amount_fen FROM public.product_verified_refund WHERE order_id=$1 AND refund_number=$2", order_id, number,
            )
            if recorded is not None:
                return {"amountFen": recorded}
            total = await connection.fetchval(
                "SELECT coalesce(sum(amount_fen),0) FROM public.product_verified_refund WHERE order_id=$1", order_id,
            )
            provider = self.virtual if order["channel"] == VIRTUAL else self.providers.get(order["channel"])
            if provider is None:
                raise HTTPException(503, "PAYMENT_CHANNEL_UNAVAILABLE")
            if order["channel"] == VIRTUAL:
                # WeChat tells what an order has given back in all, not each refund by its number.
                refunded = await provider.refunded(order_id.hex, order["payer_open_id"]) - total or None
            else:
                verification = {"require_original": True} if wechat_topup else {}
                refunded = await provider.confirmed_refund_amount(
                    number, order_id.hex, order["transaction_id"], order["amount_fen"], **verification,
                )
            if refunded is None:
                raise HTTPException(409, "PAYMENT_REFUND_NOT_CONFIRMED")
            if not 0 < refunded <= order["amount_fen"] - total:
                raise HTTPException(409, "PAYMENT_REFUND_AMOUNT_MISMATCH")
            locked_account = order["user_id"] if order["kind"] == CASH_TOPUP else await connection.fetchval(
                "SELECT referrer_id FROM public.product_promotion_credit WHERE order_id=$1", order_id,
            )
            if locked_account is not None:
                await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended($1, 115))", str(locked_account))
            await connection.execute(
                "INSERT INTO public.product_verified_refund(order_id,refund_number,amount_fen,recorded_by) VALUES($1,$2,$3,$4)",
                order_id, number, refunded, reviewer,
            )
            return {"amountFen": refunded}

    async def submit_withdrawal(self, owner, request):
        if not self.funds_enabled:
            raise HTTPException(503, "PROMOTION_UNAVAILABLE")
        async with self.billing.connect() as connection, connection.transaction():
            await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended($1, 115))", str(owner))
            existing = await connection.fetchrow(
                f"SELECT {WITHDRAWAL_FIELDS} FROM public.product_promotion_withdrawal WHERE user_id=$1 AND request_id=$2",
                owner, request.requestId,
            )
            if existing:
                if existing["amountFen"] != request.amountFen:
                    raise HTTPException(409, "PAYMENT_ORDER_CHANGED")
                return dict(existing)
            if not await connection.fetchval("SELECT public.product_phone_verified($1)", owner):
                raise HTTPException(403, "PROMOTION_PHONE_REQUIRED")
            available = await connection.fetchval(
                "SELECT coalesce(sum(amount_fen),0) FROM public.product_net_promotion_credit "
                "WHERE referrer_id=$1 AND available_at<=now()", owner,
            )
            if available - await self.promotion_spent(connection, owner) < request.amountFen:
                raise HTTPException(409, "PAYMENT_BALANCE_INSUFFICIENT")
            try:
                row = await connection.fetchrow(
                    "INSERT INTO public.product_promotion_withdrawal(request_id,user_id,amount_fen) "
                    f"VALUES($1,$2,$3) RETURNING {WITHDRAWAL_FIELDS}", request.requestId, owner, request.amountFen,
                )
            except asyncpg.UniqueViolationError:
                raise HTTPException(409, "PAYMENT_ORDER_CHANGED") from None
            return dict(row)

    async def list_withdrawals(self):
        async with self.billing.connect() as connection:
            rows = await connection.fetch(
                f'SELECT {WITHDRAWAL_FIELDS}, user_id AS "userId", receipt FROM public.product_promotion_withdrawal '
                "ORDER BY (state='SUBMITTED') DESC, created_at DESC LIMIT 100",
            )
            people = await connection.fetch(
                'SELECT user_id AS "userId", display_name AS "displayName", login_name AS "loginName" '
                "FROM public.product_account_names($1::uuid[])", [row["userId"] for row in rows],
            )
        names = {person["userId"]: dict(person) for person in people}
        return [{**row, **names.get(row["userId"], {})} for row in map(dict, rows)]

    async def review_withdrawal(self, request_id, reviewer, review):
        if not self.funds_enabled:
            raise HTTPException(503, "PROMOTION_UNAVAILABLE")
        if (review.state == "PAID") != bool(review.receipt) or not review.note.strip():
            raise HTTPException(422, "PROMOTION_WITHDRAWAL_REVIEW_INVALID")
        async with self.billing.connect() as connection:
            try:
                row = await connection.fetchrow(
                    "UPDATE public.product_promotion_withdrawal SET state=$2,reviewed_by=$3,reviewed_at=now(),"
                    f"review_note=$4,receipt=$5 WHERE request_id=$1 AND state='SUBMITTED' RETURNING {WITHDRAWAL_FIELDS}",
                    request_id, review.state, reviewer, review.note.strip(), review.receipt,
                )
            except asyncpg.UniqueViolationError:
                raise HTTPException(409, "PROMOTION_WITHDRAWAL_RECEIPT_USED") from None
            if not row:
                raise HTTPException(409, "PROMOTION_WITHDRAWAL_CHANGED")
            return dict(row)

    async def quote_gift(self, content):
        """What a gift would be worth and until when it would last. Nothing is changed."""
        settings = await self.settings.read()
        _, amount, points = gift_quote(content, settings)
        async with self.billing.connect() as connection:
            await self.check_gift(connection, content)
            _, expires = await self.gift_term(connection, content, datetime.now(timezone.utc))
        return {"amountFen": amount, "points": points, "expiresAt": expires}

    async def check_gift(self, connection, content):
        if not await connection.fetchval("SELECT EXISTS(SELECT 1 FROM public.product_account_names($1::uuid[]))", [content.userId]):
            raise HTTPException(404, "GIFT_USER_NOT_FOUND")
        await self.check_purchase_entitlement(connection, content.userId, content.kind)
        # Nobody should pay for what was just given for good.
        if content.kind in ("PERSONAL", "TEAM") and content.months is None and await connection.fetchval(
            "SELECT 1 FROM public.product_payment_order WHERE user_id=$1 AND kind=$2 AND state='WAITING' "
            "AND expires_at>now() - interval '1 minute'", content.userId, content.kind,
        ):
            raise HTTPException(409, "GIFT_PAYMENT_PENDING")

    async def gift_term(self, connection, content, at):
        """When a gift runs. More months of an edition follow the time that the user already has."""
        if content.months is None:
            return at, None
        if content.kind == "POINTS":
            return at, add_months(at, content.months)
        current = await connection.fetchval(
            "SELECT monthly_expires_at FROM public.product_oem_entitlement WHERE administrator_id=$1 AND edition=$2",
            content.userId, content.kind)
        _, end = await self.monthly_period(connection, content.userId, at, content.months, edition=content.kind)
        return max(at, current or at), end

    async def give(self, gift, giver, giver_name):
        """Opens the same rights as a purchase. No money came in, so nobody earns a promotion fee."""
        note = gift.note.strip()
        if not note:
            raise HTTPException(422, "GIFT_INVALID")
        async with self.billing.connect() as connection, connection.transaction():
            await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended($1, 115))", str(gift.userId))
            sku, amount, points = gift_quote(gift, await self.settings.read())
            known = await connection.fetchrow(
                f"SELECT user_id, {ORDER_FIELDS}, (SELECT months FROM public.product_gift given "
                "WHERE given.order_id=bought.order_id) AS months FROM public.product_payment_order bought "
                "WHERE order_id=$1 AND channel='GIFT'", gift.requestId)
            if known is not None:  # Sent twice, for example after the connection broke.
                if (known["user_id"], known["kind"], known["months"], known["amount_fen"]) != (
                        gift.userId, gift.kind, gift.months, gift.amountFen):
                    raise HTTPException(409, "GIFT_CHANGED")
                return order_view(known)
            await self.check_gift(connection, gift)
            if amount != gift.amountFen:
                raise HTTPException(409, "GIFT_VALUE_CHANGED")
            at = datetime.now(timezone.utc)
            try:
                order = await connection.fetchrow(
                    "INSERT INTO public.product_payment_order "
                    "(order_id,user_id,sku,kind,amount_fen,points,oem_bonus_points,expires_at,channel,state,transaction_id,paid_at) "
                    f"VALUES($1,$2,$3,$4,$5,$6,$7,$8,'GIFT','FULFILLED',$9,$8) RETURNING {ORDER_FIELDS}",
                    gift.requestId, gift.userId, sku, gift.kind, amount, points if gift.kind == "POINTS" else 0,
                    points if gift.kind != "POINTS" else 0, at, gift.requestId.hex)
            except asyncpg.UniqueViolationError:
                raise HTTPException(409, "GIFT_CHANGED") from None
            starts, ends = await self.gift_term(connection, gift, at)
            await connection.execute(
                "INSERT INTO public.product_gift(order_id,months,note,granted_by,granted_by_name,starts_at,ends_at,points_left) "
                "VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
                gift.requestId, gift.months, note, giver, giver_name, starts, ends, points)
            await self.fulfill(connection, gift.userId, gift.requestId, gift.kind, points, at, months=gift.months)
            return order_view(order)

    async def revoke_gift(self, identity, revoker=None, revoker_name="", note=None):
        """Takes back what a gift still holds: time that has not passed and points that were not used. Without a note
        nothing is changed and the answer says what would happen."""
        note = note and note.strip()
        async with self.billing.connect() as connection:
            work = connection.transaction()
            await work.start()
            try:
                result = await self.take_back(connection, identity)
                if note:
                    await connection.execute(
                        "UPDATE public.product_gift SET revoked_at=now(),revoked_by=$2,revoked_by_name=$3,revoke_note=$4,returned_fen=$5 "
                        "WHERE order_id=$1", identity, revoker, revoker_name, note, result["returnedFen"])
            except BaseException:
                await work.rollback()
                raise
            await (work.commit() if note else work.rollback())
            return result

    async def take_back(self, connection, identity):
        owner = await connection.fetchval(
            "SELECT user_id FROM public.product_payment_order WHERE order_id=$1 AND channel='GIFT'", identity)
        if owner is None:
            raise HTTPException(404, "GIFT_NOT_FOUND")
        await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended($1, 115))", str(owner))
        gift = await connection.fetchrow(
            "SELECT o.kind, o.amount_fen, o.points, gift.starts_at, gift.ends_at, gift.revoked_at, clock_timestamp() AS at "
            "FROM public.product_gift gift JOIN public.product_payment_order o USING(order_id) WHERE order_id=$1", identity)
        kind, at, ends = gift["kind"], gift["at"], gift["ends_at"]
        if gift["revoked_at"] is not None:
            raise HTTPException(409, "GIFT_ALREADY_REVOKED")
        if ends is not None and ends <= at or ends is None and kind == MONTHLY:
            raise HTTPException(409, "GIFT_NOTHING_LEFT")
        taken = await connection.fetchval("SELECT public.product_gift_take($1)", identity)
        if taken is None:
            raise HTTPException(409, "GIFT_POINTS_IN_USE")
        if kind == "POINTS":
            if not taken:
                raise HTTPException(409, "GIFT_NOTHING_LEFT")
            returned = (gift["amount_fen"] * taken * 2 + gift["points"]) // (2 * gift["points"])
            return {"kind": kind, "points": taken, "returnedFen": returned, "edition": None, "expiresAt": None}
        held = await connection.fetchrow(
            "SELECT order_id, monthly_started_at, monthly_expires_at FROM public.product_oem_entitlement "
            "WHERE administrator_id=$1 AND edition=$2", owner, kind)
        returned, end = gift["amount_fen"], None
        if ends is not None:
            unused = ends - max(gift["starts_at"], at)
            returned = round(returned * (unused / (ends - gift["starts_at"])))
            await connection.execute(
                "UPDATE public.product_gift SET starts_at=starts_at-$4::interval, ends_at=ends_at-$4::interval WHERE starts_at>=$3 "
                "AND revoked_at IS NULL AND order_id IN (SELECT order_id FROM public.product_payment_order WHERE user_id=$1 AND kind=$2)",
                owner, kind, ends, unused)
            if held["monthly_expires_at"] is not None:
                end = max(at, held["monthly_expires_at"] - unused)
        elif held["order_id"] == identity and held["monthly_expires_at"] is None:
            # Months given before it still count.
            end = max(at, await connection.fetchval(
                "SELECT max(ends_at) FROM public.product_gift JOIN public.product_payment_order USING(order_id) "
                "WHERE user_id=$1 AND kind=$2 AND revoked_at IS NULL", owner, kind) or at)
        if end is not None:
            await connection.execute(
                "UPDATE public.product_oem_entitlement SET monthly_started_at=$3, monthly_expires_at=$4 "
                "WHERE administrator_id=$1 AND edition=$2", owner, kind, term_start(held["monthly_started_at"], end), end)
        state = "KEPT" if end is None else "ENDED" if end <= at else "SHORTENED"
        return {"kind": kind, "points": taken, "returnedFen": returned, "edition": state, "expiresAt": end if state == "SHORTENED" else None}

    async def expire_gifts(self):
        """An edition ends by its date alone; the unused points of an ended gift have to be taken out of the account."""
        async with self.billing.connect() as connection:
            for row in await connection.fetch(
                    "SELECT order_id FROM public.product_gift WHERE points_left>0 AND ends_at<=now() ORDER BY ends_at LIMIT 500"):
                await connection.execute("SELECT public.product_gift_take($1)", row["order_id"])

    async def watch_gifts(self):
        while True:
            try:
                await self.expire_gifts()
            except (OSError, TimeoutError, asyncpg.PostgresError, HTTPException):
                logging.getLogger(__name__).warning("Ended gifts could not be read")
            await asyncio.sleep(60)

    async def list_gifts(self, offset):
        async with self.billing.connect() as connection:
            total = await connection.fetchrow(
                'SELECT count(*) AS total, coalesce(sum(amount_fen-returned_fen),0)::bigint AS "totalFen", '
                "coalesce(sum(amount_fen-returned_fen) FILTER (WHERE paid_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Shanghai') "
                "AT TIME ZONE 'Asia/Shanghai'),0)::bigint AS \"monthFen\" "
                "FROM public.product_gift JOIN public.product_payment_order USING(order_id)")
            rows = await connection.fetch(
                'SELECT gift.order_id AS id, o.user_id AS "userId", o.kind, gift.months, o.points+o.oem_bonus_points AS points, '
                'o.amount_fen AS "amountFen", gift.note, gift.granted_by_name AS "givenBy", gift.created_at AS "createdAt", '
                'gift.ends_at AS "endsAt", gift.points_left AS "pointsLeft", gift.returned_fen AS "returnedFen", '
                'gift.points_returned AS "pointsReturned", gift.revoked_at AS "revokedAt", '
                'gift.revoked_by_name AS "revokedBy", gift.revoke_note AS "revokeNote", '
                "CASE WHEN gift.revoked_at IS NOT NULL THEN 'REVOKED' WHEN gift.ends_at<=now() THEN 'ENDED' "
                "WHEN o.kind='POINTS' AND gift.points_left=0 THEN 'USED' ELSE 'ACTIVE' END AS state "
                "FROM public.product_gift gift JOIN public.product_payment_order o USING(order_id) "
                "ORDER BY gift.created_at DESC, gift.order_id LIMIT 20 OFFSET $1", offset)
            people = await connection.fetch(
                'SELECT user_id AS "userId", display_name AS "displayName", login_name AS "loginName" '
                "FROM public.product_account_names($1::uuid[])", list({row["userId"] for row in rows}))
        names = {person["userId"]: dict(person) for person in people}
        return {**dict(total), "items": [{**row, **names.get(row["userId"], {})} for row in map(dict, rows)]}

    async def purchase_balance(self, owner, sku, expected, *, replace_order_id=None):
        if not self.prepaid_enabled:
            raise HTTPException(503, "PAYMENT_CHANNEL_UNAVAILABLE")
        async with self.billing.connect() as connection, connection.transaction():
            await connection.execute(CHECKOUT_LOCK, f"{owner}:{sku}")
            replay = await connection.fetchrow(
                f"SELECT {ORDER_FIELDS} FROM public.product_payment_order WHERE order_id=$1 AND user_id=$2",
                expected.requestId, owner,
            )
            if replay:
                if (replay["channel"], replay["sku"], replay["amount_fen"], order_quote(replay)[2]) != (
                        "BALANCE", sku, expected.amountFen, expected.points):
                    raise HTTPException(409, "PAYMENT_ORDER_CHANGED")
                return replay
            settings = await self.settings.read()
            quote = await self.current_offer(connection, owner, settings, sku)
            if not settings.paymentEnabled or quote is None:
                raise HTTPException(503, "PAYMENT_OFFER_UNAVAILABLE")
            kind, amount, points = quote
            if (amount, points) != (expected.amountFen, expected.points):
                raise HTTPException(409, "PAYMENT_OFFER_CHANGED")
            pending = await connection.fetchrow(
                f"SELECT {ORDER_FIELDS} FROM public.product_payment_order "
                "WHERE user_id=$1 AND sku=$2 AND state='WAITING'", owner, sku,
            )
            if replace_order_id:
                previous = await self.order(owner, replace_order_id)
                if previous["sku"] != sku or order_quote(previous) != quote:
                    raise HTTPException(409, "PAYMENT_ORDER_CHANGED")
                if previous["state"] == "FULFILLED":
                    return previous
                if pending and pending["order_id"] != replace_order_id:
                    raise HTTPException(409, "PAYMENT_ORDER_CHANGED")
            if pending:
                if not replace_order_id and pending["channel"] != VIRTUAL:
                    raise HTTPException(409, "PAYMENT_SWITCH_PENDING")
                reconciled = await self.refresh(owner, pending["order_id"], replace_unpaid=True)
                if reconciled["state"] == "FULFILLED":
                    return reconciled
                if reconciled["state"] != "CLOSED":
                    raise HTTPException(409, "PAYMENT_SWITCH_PENDING")

            await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended($1, 115))", str(owner))
            await self.check_purchase_entitlement(connection, owner, kind)
            prepaid = min(max(0, await self.prepaid_total(connection, owner)), amount)
            promotion = amount - prepaid
            if promotion:
                if not self.funds_enabled:
                    raise HTTPException(409, "PAYMENT_BALANCE_INSUFFICIENT")
                available = await connection.fetchval(
                    "SELECT coalesce(sum(amount_fen),0) FROM public.product_net_promotion_credit "
                    "WHERE referrer_id=$1 AND available_at<=now()", owner,
                )
                if available - await self.promotion_spent(connection, owner) < promotion:
                    raise HTTPException(409, "PAYMENT_BALANCE_INSUFFICIENT")
            identity = expected.requestId
            paid_at = datetime.now(timezone.utc)
            try:
                order = await connection.fetchrow(
                    "INSERT INTO public.product_payment_order "
                    "(order_id,user_id,sku,kind,amount_fen,points,oem_bonus_points,expires_at,channel,state,transaction_id,paid_at) "
                    f"VALUES($1,$2,$3,$4,$5,$6,$7,$8,'BALANCE','FULFILLED',$9,$8) RETURNING {ORDER_FIELDS}",
                    identity, owner, sku, kind, amount, points if kind == "POINTS" else 0,
                    points if kind != "POINTS" else 0, paid_at, identity.hex,
                )
            except asyncpg.UniqueViolationError:
                raise HTTPException(409, "PAYMENT_ORDER_CHANGED") from None
            if prepaid:
                await connection.execute(
                    """WITH credits AS (
                         SELECT credit.order_id, credit.created_at, credit.amount_fen - coalesce(sum(spend.amount_fen),0) AS available
                         FROM public.product_net_prepaid_credit credit
                         LEFT JOIN public.product_prepaid_spend spend ON spend.credit_id=credit.order_id
                         WHERE credit.user_id=$1 GROUP BY credit.order_id, credit.created_at, credit.amount_fen
                       ), ordered AS (
                         SELECT order_id, available, sum(available) OVER (
                             ORDER BY created_at,order_id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                         ) - available AS previous
                         FROM credits WHERE available > 0
                       )
                       INSERT INTO public.product_prepaid_spend(purchase_id,credit_id,amount_fen)
                       SELECT $2,order_id,least(available,$3::integer-previous)::integer FROM ordered WHERE previous < $3""",
                    owner, identity, prepaid,
                )
            if promotion:
                await connection.execute(
                    """WITH credits AS (
                         SELECT credit.order_id, credit.available_at, credit.amount_fen - coalesce(sum(spend.amount_fen),0) AS available
                         FROM public.product_net_promotion_credit credit
                         LEFT JOIN public.product_promotion_spend spend ON spend.credit_id=credit.order_id
                         WHERE credit.referrer_id=$1 AND credit.available_at<=now() GROUP BY credit.order_id, credit.available_at, credit.amount_fen
                       ), ordered AS (
                         SELECT order_id, available, sum(available) OVER (
                             ORDER BY available_at,order_id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                         ) - available AS previous
                         FROM credits WHERE available > 0
                       )
                       INSERT INTO public.product_promotion_spend(purchase_id,credit_id,amount_fen)
                       SELECT $2,order_id,least(available,$3::integer-previous)::integer FROM ordered WHERE previous < $3""",
                    owner, identity, promotion,
                )
            await self.fulfill(connection, owner, identity, kind, points, paid_at)
            await self.team_points(connection, owner, identity, kind, settings)
            if self.funds_enabled:
                await self.accrue_promotion(connection, identity, owner, prepaid, paid_at, settings)
            return order

    async def order(self, owner, identity):
        async with self.billing.connect() as connection:
            row = await connection.fetchrow(
                f"SELECT {ORDER_FIELDS} FROM public.product_payment_order WHERE order_id=$1 AND user_id=$2",
                identity, owner,
            )
        if row is None:
            raise HTTPException(404, "PAYMENT_ORDER_NOT_FOUND")
        return row

    async def create(self, owner, sku, *, channel: Channel | None = None, replace_order_id=None,
                     legacy=False, include_funds=False):
        cash = cash_offer(sku) if include_funds and self.prepaid_enabled else None
        if cash is not None:
            if channel not in (None, "WECHAT"):
                raise HTTPException(422, "PAYMENT_CHANNEL_UNAVAILABLE")
            channel = "WECHAT"
        # A confirmed close and its replacement form one checkout decision. Settlement uses a
        # different lock because querying inside this operation can discover a successful payment.
        async with self.billing.connect() as connection, connection.transaction():
            await connection.execute(CHECKOUT_LOCK, f"{owner}:{sku}")
            return await self.create_locked(owner, sku, channel, replace_order_id, legacy, cash)

    async def create_locked(self, owner, sku, channel, replace_order_id, legacy, cash):
        if channel is None:
            channel = next((name for name, provider in self.providers.items() if provider is not None), "WECHAT")
        if self.providers.get(channel) is None:
            raise HTTPException(503, "PAYMENT_CHANNEL_UNAVAILABLE")
        if replace_order_id is not None:
            previous = await self.order(owner, replace_order_id)
            if previous["sku"] != sku or (previous["kind"] == CASH_TOPUP and cash is None):
                raise HTTPException(409, "PAYMENT_ORDER_CHANGED")
            if previous["state"] == "FULFILLED":
                return previous
            if previous["state"] != "WAITING" or previous["channel"] == channel:
                raise HTTPException(409, "PAYMENT_ORDER_CHANGED")
            if not (await self.settings.read()).paymentEnabled:
                raise HTTPException(503, "PAYMENT_DISABLED")
            reconciled = await self.refresh(owner, replace_order_id, replace_unpaid=True)
            if reconciled["state"] == "FULFILLED":
                return reconciled
            if reconciled["state"] != "CLOSED":
                raise HTTPException(409, "PAYMENT_SWITCH_PENDING")
            row, quote = await self.prepare_order(owner, sku, channel, frozen_quote=order_quote(previous))
            if row["channel"] != channel or order_quote(row) != quote:
                raise HTTPException(409, "PAYMENT_ORDER_CHANGED")
        else:
            row, quote = await self.prepare_order(owner, sku, channel, legacy=legacy, cash=cash)
            if row["channel"] == VIRTUAL:
                # An attempt left behind in the mini program never blocks another way to pay.
                row = await self.refresh(owner, row["order_id"], replace_unpaid=True)
                if row["state"] == "FULFILLED":
                    return row
                row, quote = await self.prepare_order(owner, sku, channel, legacy=legacy, cash=cash)
            if row["channel"] != channel:
                return row  # The caller must explicitly request a channel switch for this order.
            repriced = order_quote(row) != quote
            if repriced or row["expires_at"] <= datetime.now(timezone.utc):
                row = await self.refresh(owner, row["order_id"], replace_unpaid=repriced)
                if row["state"] == "CLOSED":
                    row, quote = await self.prepare_order(owner, sku, channel, legacy=legacy, cash=cash)
                if row["channel"] != channel:
                    return row
            if row["state"] == "WAITING" and order_quote(row) != quote:
                raise HTTPException(409, "PAYMENT_OFFER_CHANGED")
        if channel == "ALIPAY" or row["state"] != "WAITING" or row["code_url"] or row["expires_at"] <= datetime.now(timezone.utc):
            return row
        order_id = row["order_id"]
        async with self.billing.connect() as connection, connection.transaction():
            # The same lock covers QR issuance, querying, and definitive closure.
            await connection.execute(ORDER_LOCK, str(order_id))
            row = await connection.fetchrow(f"SELECT {ORDER_FIELDS} FROM public.product_payment_order WHERE order_id=$1", order_id)
            if row["state"] != "WAITING" or row["code_url"] or row["expires_at"] <= datetime.now(timezone.utc):
                return row
            code_url = await self.providers[channel].create(
                order_id.hex, row["amount_fen"], branded(DESCRIPTIONS[row["kind"]]), expires_at=row["expires_at"],
            )
            await connection.execute(
                "UPDATE public.product_payment_order SET code_url=$2 WHERE order_id=$1 AND state='WAITING'",
                order_id, code_url,
            )
        return await self.order(owner, order_id)

    async def prepare_order(self, owner, sku, channel, *, frozen_quote=None, legacy=False, cash=None):
        async with self.billing.connect() as connection, connection.transaction():
            await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended($1, 115))", str(owner))
            settings = await self.settings.read()
            if not settings.paymentEnabled:
                raise HTTPException(503, "PAYMENT_DISABLED")
            quote = frozen_quote or cash or await self.current_offer(connection, owner, settings, sku)
            if quote is None:
                raise HTTPException(422, "PAYMENT_OFFER_UNAVAILABLE")
            kind, amount, points = quote
            if legacy and kind == MONTHLY and amount != LEGACY_MONTHLY_PRICE_FEN:
                raise HTTPException(409, "PAYMENT_OFFER_CHANGED")
            existing = await connection.fetchrow(
                f"SELECT {ORDER_FIELDS} FROM public.product_payment_order WHERE user_id=$1 AND sku=$2 AND state='WAITING'",
                owner, sku,
            )
            if existing is not None:
                return existing, quote
            await self.check_purchase_entitlement(connection, owner, kind)
            order = await connection.fetchrow(
                "INSERT INTO public.product_payment_order"
                "(order_id,user_id,sku,kind,amount_fen,points,oem_bonus_points,expires_at,channel) "
                f"VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '15 minutes',$8) RETURNING {ORDER_FIELDS}",
                uuid4(), owner, sku, kind, amount, points if kind == "POINTS" else 0,
                points if kind != "POINTS" else 0, channel,
            )
            return order, quote

    @staticmethod
    async def check_purchase_entitlement(connection, owner, kind):
        editions = ["PERSONAL", "TEAM"] if kind == MONTHLY else [kind]
        if kind not in ("POINTS", CASH_TOPUP) and await connection.fetchval(
            # An edition that was only given for some months can still be bought for good.
            "SELECT 1 FROM public.product_oem_active_entitlement WHERE administrator_id=$1 AND edition=ANY($2::text[]) "
            "AND ($3 OR monthly_expires_at IS NULL)", owner, editions, kind == MONTHLY,
        ):
            raise HTTPException(409, "OEM_EDITION_ALREADY_OWNED")

    async def open_alipay_checkout(self, owner, identity):
        async with self.billing.connect() as connection, connection.transaction():
            await connection.execute(ORDER_LOCK, str(identity))
            row = await self.order(owner, identity)
            if row["kind"] == CASH_TOPUP:
                raise HTTPException(404, "PAYMENT_ORDER_NOT_FOUND")
            if (row["channel"] != "ALIPAY" or row["state"] != "WAITING"
                    or row["expires_at"] <= datetime.now(timezone.utc)):
                raise HTTPException(409, "PAYMENT_CHECKOUT_UNAVAILABLE")
            provider = self.providers["ALIPAY"]
            if provider is None or not (await self.settings.read()).paymentEnabled:
                raise HTTPException(503, "PAYMENT_CHANNEL_UNAVAILABLE")
            url = await provider.create(
                identity.hex, row["amount_fen"], branded(DESCRIPTIONS[row["kind"]]), expires_at=row["expires_at"],
            )
            if await connection.execute(
                "UPDATE public.product_payment_order SET code_url=$2 WHERE order_id=$1 AND state='WAITING'",
                identity, url,
            ) != "UPDATE 1":
                raise HTTPException(409, "PAYMENT_CHECKOUT_UNAVAILABLE")
            return url

    async def refresh(self, owner, identity, *, replace_unpaid=False):
        async with self.billing.connect() as connection, connection.transaction():
            # A replacement must not race an in-flight QR issuance for the old order.
            await connection.execute(ORDER_LOCK, str(identity))
            row = await self.order(owner, identity)
            if row["channel"] == VIRTUAL:
                await self.refresh_virtual(connection, row, replace_unpaid)
                return await self.order(owner, identity)
            provider = self.providers.get(row["channel"])
            if row["state"] != "WAITING" or provider is None:
                return row
            expired = row["expires_at"] <= datetime.now(timezone.utc)
            close_pending = expired or replace_unpaid
            # Website checkout cannot reach Alipay until its signed URL has been issued.
            unopened_checkout = row["channel"] == "ALIPAY" and not row["code_url"]
            payment = None if unopened_checkout else await self.query_provider(provider, identity)
            unissued = payment is None and not row["code_url"]
            closed = close_pending and unissued
            may_close = payment is None or payment.state == "NOTPAY"
            if close_pending and may_close and not unissued:
                try:
                    await provider.close(identity.hex)
                except PROVIDER_ERRORS:
                    # An issued checkout can exist before Alipay makes the trade queryable.
                    # Neither an absent trade nor the local expiry proves it is closed.
                    payment = await self.query_provider(provider, identity)
                    if payment is not None and payment.state not in ("SUCCESS", "CLOSED"):
                        raise
                else:
                    closed = True
                    payment = None
            if payment is not None:
                if payment.state == "SUCCESS":
                    await self.settle(payment, channel=row["channel"])
                closed = payment.state == "CLOSED"
            if closed:
                await connection.execute(
                    "UPDATE public.product_payment_order SET state='CLOSED', code_url=NULL WHERE order_id=$1 AND state='WAITING'",
                    identity,
                )
        return await self.order(owner, identity)

    async def refresh_virtual(self, connection, row, replace_unpaid=False):
        """WeChat offers no way to close an order, so one closed here is still delivered if it turns out paid."""
        identity = row["order_id"]
        known = await connection.fetchrow(
            "SELECT payer_open_id, provided_at FROM public.product_payment_order WHERE order_id=$1", identity)
        if self.virtual is None or known["provided_at"] is not None:
            return
        payment = await self.virtual.query(identity.hex, known["payer_open_id"]) if known["payer_open_id"] else None
        if payment is not None and payment.state == "SUCCESS":
            await self.settle(payment, channel=VIRTUAL)
            if not payment.delivered:
                try:
                    await self.virtual.deliver(identity.hex)
                except WechatPayError:
                    return  # The purchase has arrived; the next round tells WeChat again.
            await connection.execute(
                "UPDATE public.product_payment_order SET provided_at=now() WHERE order_id=$1", identity)
        elif row["state"] == "WAITING" and (replace_unpaid or row["expires_at"] <= datetime.now(timezone.utc)):
            await connection.execute(
                "UPDATE public.product_payment_order SET state='CLOSED' WHERE order_id=$1 AND state='WAITING'", identity)

    async def virtual_checkout(self, owner, sku, payer, session_key):
        """A new order for every attempt, because WeChat refuses to see a trade number twice."""
        if self.virtual is None:
            raise HTTPException(503, "PAYMENT_CHANNEL_UNAVAILABLE")
        cash = cash_offer(sku) if self.prepaid_enabled else None
        async with self.billing.connect() as connection, connection.transaction():
            await connection.execute(CHECKOUT_LOCK, f"{owner}:{sku}")
            waiting = await connection.fetchval(
                "SELECT order_id FROM public.product_payment_order WHERE user_id=$1 AND sku=$2 AND state='WAITING'", owner, sku)
            if waiting is not None:
                previous = await self.refresh(owner, waiting, replace_unpaid=True)
                if previous["state"] == "FULFILLED":
                    return previous, None
            row, _ = await self.prepare_order(owner, sku, VIRTUAL, cash=cash)
            if row["order_id"] == waiting:
                raise HTTPException(409, "PAYMENT_SWITCH_PENDING")
            payment = self.virtual.checkout(row["order_id"].hex, sku, row["amount_fen"], session_key)
            await connection.execute(
                "UPDATE public.product_payment_order SET payer_open_id=$2 WHERE order_id=$1", row["order_id"], payer)
        return row, payment

    async def check_virtual_orders(self, *, older=False):
        """People close the mini program right after paying, so WeChat is also asked without them."""
        async with self.billing.connect() as connection:
            rows = await connection.fetch(
                "SELECT order_id, user_id FROM public.product_payment_order WHERE payer_open_id IS NOT NULL "
                "AND provided_at IS NULL AND created_at > now() - $1::interval ORDER BY created_at",
                timedelta(days=3) if older else timedelta(minutes=30))
        for row in rows:
            try:
                await self.refresh(row["user_id"], row["order_id"])
            except Exception as error:  # One order must not hold up the others.
                logging.getLogger(__name__).error(
                    "Mini program order %s could not be checked: %s", row["order_id"], getattr(error, "detail", type(error).__name__))

    async def watch_virtual_orders(self):
        turn = 0
        while True:
            try:
                await self.check_virtual_orders(older=turn % 30 == 0)
            except (OSError, TimeoutError, asyncpg.PostgresError):
                logging.getLogger(__name__).warning("Mini program orders could not be read")
            turn += 1
            await asyncio.sleep(30)

    @staticmethod
    async def query_provider(provider, identity):
        try:
            return await provider.query(identity.hex)
        except PROVIDER_ERRORS as error:
            if error.code not in ORDER_NOT_FOUND:
                raise
            return None

    async def settle(self, payment, *, channel: Channel | Literal["WECHAT_VIRTUAL"] = "WECHAT"):
        try:
            identity = UUID(hex=payment.trade_no)
        except ValueError:
            raise HTTPException(422, "PAYMENT_ORDER_MISMATCH") from None
        if identity.hex != payment.trade_no or payment.state != "SUCCESS" or not payment.transaction_id:
            raise HTTPException(422, "PAYMENT_ORDER_MISMATCH")
        async with self.billing.connect() as connection, connection.transaction():
            owner = await connection.fetchval("SELECT user_id FROM public.product_payment_order WHERE order_id=$1", identity)
            if owner is None:
                raise HTTPException(422, "PAYMENT_ORDER_MISMATCH")
            await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended($1, 115))", str(owner))
            row = await connection.fetchrow(
                "SELECT kind, amount_fen, points, oem_bonus_points, state, transaction_id, channel "
                "FROM public.product_payment_order "
                "WHERE order_id=$1 FOR UPDATE", identity,
            )
            if row is None or row["channel"] != channel or row["amount_fen"] != payment.amount_fen:
                raise HTTPException(422, "PAYMENT_ORDER_MISMATCH")
            if row["state"] == "FULFILLED":
                if row["transaction_id"] != payment.transaction_id:
                    raise HTTPException(422, "PAYMENT_ORDER_MISMATCH")
                return
            if row["state"] != "WAITING" and channel != VIRTUAL:
                raise HTTPException(409, "PAYMENT_ORDER_CLOSED")
            if row["kind"] == MONTHLY and payment.successful_at is None:
                raise HTTPException(422, "PAYMENT_TIME_MISSING")
            try:
                await connection.execute(
                    "UPDATE public.product_payment_order SET state='FULFILLED', transaction_id=$2, "
                    "paid_at=coalesce($3,now()), code_url=NULL WHERE order_id=$1",
                    identity, payment.transaction_id, payment.successful_at,
                )
            except asyncpg.UniqueViolationError:
                raise HTTPException(422, "PAYMENT_ORDER_MISMATCH") from None
            if row["kind"] == CASH_TOPUP:
                await connection.execute(
                    "INSERT INTO public.product_prepaid_credit(order_id,user_id,amount_fen) VALUES($1,$2,$3)",
                    identity, owner, row["amount_fen"],
                )
                return
            points = row["points"] + row["oem_bonus_points"]
            await self.fulfill(connection, owner, identity, row["kind"], points, payment.successful_at)
            await self.team_points(connection, owner, identity, row["kind"], await self.settings.read())
            if self.funds_enabled:
                await self.accrue_promotion(connection, identity, owner, row["amount_fen"],
                                            payment.successful_at, await self.settings.read())

    @staticmethod
    async def monthly_period(connection, owner, paid_at, months=1, *, edition=MONTHLY):
        """Start and end of an edition after so many more months. Time that is left is kept."""
        term = await connection.fetchrow(
            "SELECT monthly_started_at,monthly_expires_at FROM public.product_oem_entitlement "
            "WHERE administrator_id=$1 AND edition=$2", owner, edition,
        )
        for _ in range(months):
            start, end = monthly_term(paid_at, term)
            term = {"monthly_started_at": start, "monthly_expires_at": end}
        return start, end

    @staticmethod
    async def team_points(connection, owner, identity, kind, settings):
        """What comes with a bought team edition for the wallet of the team, not for the buyer. A gift brings none."""
        if kind == "TEAM" and settings.teamOemTeamPoints:
            await team_wallet.purchased(connection, owner, identity, settings.teamOemTeamPoints)

    @classmethod
    async def fulfill(cls, connection, owner, identity, kind, points, paid_at, *, months=None):
        if points:
            await connection.execute(
                "INSERT INTO public.product_wallet(user_id,available_points) VALUES($1,$2) ON CONFLICT(user_id) "
                "DO UPDATE SET available_points=product_wallet.available_points+EXCLUDED.available_points",
                owner, points,
            )
            await connection.execute(
                "INSERT INTO public.product_wallet_ledger(event_id,user_id,delta,order_id) VALUES($1,$2,$3,$1)",
                identity, owner, points,
            )
        if kind == MONTHLY or months and kind != "POINTS":
            start, end = await cls.monthly_period(connection, owner, paid_at, months or 1, edition=kind)
            await connection.execute(
                "INSERT INTO public.product_oem_entitlement(organization_id,administrator_id,edition,order_id,"
                "monthly_started_at,monthly_expires_at) VALUES($1,$2,$3,$4,$5,$6) "
                "ON CONFLICT(administrator_id,edition) DO UPDATE SET monthly_started_at=EXCLUDED.monthly_started_at,"
                "monthly_expires_at=EXCLUDED.monthly_expires_at", uuid4(), owner, kind, identity, start, end,
            )
        elif kind == PROJECT_PACK:
            await connection.execute("SELECT public.cloud_project_pack_add($1)", identity)
        elif kind == SPACE_PACK:
            await connection.execute("SELECT public.build_space_pack_add($1)", identity)
        elif kind != "POINTS" and not await connection.fetchval(
            # An edition with an end was a gift. What is held for good is held once.
            "INSERT INTO public.product_oem_entitlement AS held(organization_id,administrator_id,edition,order_id) "
            "VALUES($1,$2,$3,$4) ON CONFLICT(administrator_id,edition) DO UPDATE SET order_id=EXCLUDED.order_id,"
            "monthly_started_at=NULL,monthly_expires_at=NULL WHERE held.monthly_expires_at IS NOT NULL RETURNING true",
            uuid4(), owner, kind, identity,
        ):
            raise HTTPException(409, "OEM_EDITION_ALREADY_OWNED")


def create_commerce_router(commerce, accounts, access, web_login=None):
    router = APIRouter()

    async def owner(request, *, allow_web=False):
        if allow_web and web_login is not None and web_login.is_payment_request(request):
            return UUID((await web_login.current_user(request))["userId"])
        try:
            return UUID((await accounts.authenticate(request))["userId"])
        except AccountError as error:
            raise HTTPException(error.status, error.code) from None

    def funds_client(request):
        return request.headers.get(FUNDS_CONTRACT) == "1"

    def view_for(request, row):
        if (row["kind"] == CASH_TOPUP or row["channel"] == "BALANCE") and not funds_client(request):
            raise HTTPException(404, "PAYMENT_ORDER_NOT_FOUND")
        provider = commerce.providers.get(row["channel"])  # None for an order of the mini program: it has no QR code.
        if row["kind"] == CASH_TOPUP and (not commerce.prepaid_enabled or row["channel"] != "WECHAT"):
            provider = None
        return order_view(row, can_pay=provider is not None, legacy=request.headers.get(PAYMENT_CONTRACT) not in ("2", "3"))

    @router.get(PREFIX)
    async def overview(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Vary"] = f"{OEM_PAYMENT_CONTRACT}, {PAYMENT_CONTRACT}, {FUNDS_CONTRACT}, {MINI_CONTRACT}"
        contract = request.headers.get(PAYMENT_CONTRACT)
        return await commerce.overview(
            await owner(request, allow_web=True),
            include_monthly=request.headers.get(OEM_PAYMENT_CONTRACT) == "2",
            modern=contract in ("2", "3"), web_checkout=contract == "3", include_funds=funds_client(request),
            **({"mini": True} if request.headers.get(MINI_CONTRACT) == "1" else {}),
        )

    @router.post(PREFIX + "/project-input-export/{request_id}/{action}")
    async def project_input_export(
        request: Request, response: Response, request_id: UUID, action: Literal["reserve", "settle", "cancel"],
        quote: ProjectExportQuote | None = None,
    ):
        response.headers["Cache-Control"] = "no-store"
        return await commerce.project_input_export(
            await owner(request), request_id, action, max_points=quote.maxPoints if quote is not None else None,
        )

    @router.post(PREFIX + "/promotion-link")
    async def create_promotion_link(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return await commerce.create_promotion_link(await owner(request))

    @router.post(PREFIX + "/withdrawals")
    async def submit_withdrawal(request: Request, response: Response, body: WithdrawalRequest):
        response.headers["Cache-Control"] = "no-store"
        return await commerce.submit_withdrawal(await owner(request), body)

    @router.get("/api/v2/admin/product-accounts/withdrawals")
    async def list_withdrawals(request: Request, response: Response):
        await access.require_platform_administrator(request)
        response.headers["Cache-Control"] = "no-store"
        return {"items": await commerce.list_withdrawals()}

    @router.post("/api/v2/admin/product-accounts/withdrawals/{request_id}")
    async def review_withdrawal(request: Request, response: Response, request_id: UUID, body: WithdrawalReview):
        actor = await access.require_platform_administrator(request)
        response.headers["Cache-Control"] = "no-store"
        return await commerce.review_withdrawal(request_id, UUID(actor["subject"]["user"]["userId"]), body)

    @router.post("/api/v2/admin/product-accounts/refunds/reconcile")
    async def reconcile_refund(request: Request, response: Response, body: RefundReconciliation):
        actor = await access.require_platform_administrator(request)
        response.headers["Cache-Control"] = "no-store"
        try:
            return await commerce.reconcile_refund(body, UUID(actor["subject"]["user"]["userId"]))
        except PROVIDER_ERRORS as error:
            raise HTTPException(502, error.code) from None

    def mini_shop():
        if commerce.virtual is None:
            raise HTTPException(503, "PAYMENT_CHANNEL_UNAVAILABLE")
        return commerce.virtual

    @router.get(MINI_GOODS)
    async def mini_goods(request: Request, response: Response):
        await access.require_platform_administrator(request)
        response.headers["Cache-Control"] = "no-store"
        return {"sandbox": mini_shop().sandbox, "items": await commerce.mini_goods()}

    @router.post(MINI_GOODS + "/{article}")
    async def set_up_mini_goods(request: Request, response: Response, article: str):
        """One article a call: WeChat takes some seconds for each."""
        await access.require_platform_administrator(request)
        response.headers["Cache-Control"] = "no-store"
        shop = mini_shop()
        item = next((row for row in await commerce.mini_goods() if row["id"] == article), None)
        if item is None or web_login is None:
            raise HTTPException(404, "PAYMENT_OFFER_UNAVAILABLE")
        return {"result": await shop.set_up(article, item["name"], item["amountFen"], web_login.origin + OWN_LOGO)}

    @router.get("/api/v2/admin/product-accounts/payment")
    async def admin_overview(request: Request, response: Response, userId: UUID):
        await access.require_platform_administrator(request)
        response.headers["Cache-Control"] = "no-store"
        return await commerce.overview(userId, include_gifts=True)

    @router.get(GIFTS)
    async def list_gifts(request: Request, response: Response, offset: int = Query(0, ge=0, le=1_000_000)):
        await access.require_platform_administrator(request)
        response.headers["Cache-Control"] = "no-store"
        return await commerce.list_gifts(offset)

    @router.post(GIFTS + "/preview")
    async def quote_gift(request: Request, response: Response, body: GiftContent):
        await access.require_platform_administrator(request)
        response.headers["Cache-Control"] = "no-store"
        return await commerce.quote_gift(body)

    @router.post(GIFTS)
    async def give(request: Request, response: Response, body: GiftRequest):
        actor = (await access.require_platform_administrator(request))["subject"]["user"]
        response.headers["Cache-Control"] = "no-store"
        return await commerce.give(body, UUID(actor["userId"]), actor.get("displayName") or "")

    @router.post(GIFTS + "/{identity}/revoke/preview")
    async def quote_revocation(request: Request, response: Response, identity: UUID):
        await access.require_platform_administrator(request)
        response.headers["Cache-Control"] = "no-store"
        return await commerce.revoke_gift(identity)

    @router.post(GIFTS + "/{identity}/revoke")
    async def revoke(request: Request, response: Response, identity: UUID, body: GiftRevocation):
        actor = (await access.require_platform_administrator(request))["subject"]["user"]
        response.headers["Cache-Control"] = "no-store"
        if not body.note.strip():
            raise HTTPException(422, "GIFT_INVALID")
        return await commerce.revoke_gift(identity, UUID(actor["userId"]), actor.get("displayName") or "", body.note)

    @router.post(PREFIX + "/orders")
    async def create(request: Request, response: Response, body: Checkout):
        response.headers["Cache-Control"] = "no-store"
        user_id = await owner(request, allow_web=True)
        if body.sku == MONTHLY and request.headers.get(OEM_PAYMENT_CONTRACT) != "2":
            raise HTTPException(422, "PAYMENT_OFFER_UNAVAILABLE")
        try:
            contract = request.headers.get(PAYMENT_CONTRACT)
            modern = contract in ("2", "3")
            if body.channel == "BALANCE":
                if contract != "3" or not funds_client(request) or body.balance is None:
                    raise HTTPException(422, "PAYMENT_CHANNEL_UNAVAILABLE")
                row = await commerce.purchase_balance(user_id, body.sku, body.balance, replace_order_id=body.replaceOrderId)
                return view_for(request, row)
            if body.balance is not None or (not modern and (body.channel is not None or body.replaceOrderId is not None)):
                raise HTTPException(422, "PAYMENT_CHANNEL_UNAVAILABLE")
            if (body.channel == "ALIPAY" and contract != "3") or (body.replaceOrderId is not None and body.channel is None):
                raise HTTPException(422, "PAYMENT_CHANNEL_UNAVAILABLE")
            row = await commerce.create(
                user_id, body.sku, channel=body.channel or ("WECHAT" if contract != "3" else None),
                replace_order_id=body.replaceOrderId, legacy=not modern, include_funds=funds_client(request),
            )
            if contract != "3" and row["channel"] not in ("WECHAT", VIRTUAL):
                raise HTTPException(409, "PAYMENT_ORDER_CHANGED")
            return view_for(request, row)
        except PROVIDER_ERRORS as error:
            raise HTTPException(502, error.code) from None

    @router.post(PREFIX + "/orders/{identity}/check")
    async def refresh(request: Request, response: Response, identity: UUID):
        response.headers["Cache-Control"] = "no-store"
        user_id = await owner(request, allow_web=True)
        try:
            row = await commerce.refresh(user_id, identity)
            if request.headers.get(PAYMENT_CONTRACT) != "3" and row["channel"] not in ("WECHAT", VIRTUAL):
                raise HTTPException(409, "PAYMENT_ORDER_CHANGED")
            return view_for(request, row)
        except PROVIDER_ERRORS as error:
            raise HTTPException(502, error.code) from None

    @router.post(PREFIX + "/orders/{identity}/open")
    async def open_checkout(request: Request, response: Response, identity: UUID):
        response.headers["Cache-Control"] = "no-store"
        user_id = await owner(request)
        if request.headers.get(PAYMENT_CONTRACT) != "3":
            raise HTTPException(422, "PAYMENT_CHANNEL_UNAVAILABLE")
        try:
            return {"checkoutUrl": await commerce.open_alipay_checkout(user_id, identity)}
        except PROVIDER_ERRORS as error:
            raise HTTPException(502, error.code) from None

    async def mini_payer(request, response, code):
        """The mini program has no web session. The one-time code from WeChat says who is paying."""
        if web_login is None or not web_login.mini_product or commerce.virtual is None:
            raise HTTPException(503, "PAYMENT_CHANNEL_UNAVAILABLE")
        web_login.check(request)
        response.headers["Cache-Control"] = "no-store"
        try:
            accounts.throttle("mini-payment:" + request_address(request))
            identity, session_key = await commerce.virtual.sign_in(code)
        except AccountError as error:
            raise HTTPException(error.status, error.code) from None
        except WechatIdentityError:
            raise HTTPException(401, "MINI_LOGIN_REJECTED") from None
        return await web_login.call(web_login.official.mini_owner, web_login.mini_member(identity)), identity.open_id, session_key

    def mini_view(row, payment=None):
        view = order_view(row)
        title = f"{view['points']} 源力点" if row["kind"] == "POINTS" else branded(DESCRIPTIONS[row["kind"]])
        return {**{key: view[key] for key in ("id", "state", "amountFen")}, "title": title,
                **({"payment": payment, "sandbox": commerce.virtual.sandbox} if payment else {})}

    @router.post(MINI_PAYMENT)
    async def mini_checkout(request: Request, response: Response, body: MiniCheckout):
        user_id, payer, session_key = await mini_payer(request, response, body.code)
        try:
            return mini_view(*await commerce.virtual_checkout(user_id, body.sku, payer, session_key))
        except PROVIDER_ERRORS as error:
            raise HTTPException(502, error.code) from None

    @router.post(MINI_PAYMENT + "/check")
    async def mini_check(request: Request, response: Response, body: MiniOrder):
        user_id, _, _ = await mini_payer(request, response, body.code)
        try:
            return mini_view(await commerce.refresh(user_id, body.orderId))
        except PROVIDER_ERRORS as error:
            raise HTTPException(502, error.code) from None

    async def receive(request: Request, channel: Channel):
        provider = commerce.providers[channel]
        if provider is None:
            raise HTTPException(503, "PAYMENT_PROVIDER_UNAVAILABLE")
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_NOTIFY_BYTES:
                raise HTTPException(413, "PAYMENT_NOTIFICATION_TOO_LARGE")
            body.extend(chunk)
        try:
            payment = provider.decode_notification(request.headers, bytes(body))
        except PROVIDER_ERRORS as error:
            raise HTTPException(400, error.code) from None
        if payment.state == "SUCCESS":
            if channel == "WECHAT":   # Not an order of a user: for example a bill of the technical service fee.
                for other in getattr(commerce, "other_orders", ()):
                    if await other(payment):
                        return
            await commerce.settle(payment, channel=channel)

    @router.post(NOTIFY_PATH, status_code=204)
    async def wechat_notify(request: Request):
        await receive(request, "WECHAT")
        return Response(status_code=204)

    @router.post(ALIPAY_NOTIFY_PATH)
    async def alipay_notify(request: Request):
        await receive(request, "ALIPAY")
        return Response("success", media_type="text/plain")

    return router
