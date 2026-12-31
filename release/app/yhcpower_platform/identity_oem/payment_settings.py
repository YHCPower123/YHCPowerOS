"""Revisioned commercial configuration for the platform administrator."""

import json
from collections.abc import Callable
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator

from ..consumption_billing import PostgresBillingRepository

PATH = "/api/v2/admin/system/payment"
MAX_INTEGER = 2_147_483_647
PositiveInteger = Annotated[int, Field(strict=True, ge=1, le=MAX_INTEGER)]
WelcomeLoginPoints = Annotated[int, Field(strict=True, ge=0, le=MAX_INTEGER)]
HEADERS = {"Cache-Control": "no-store"}
WELCOME_POINTS_SQL = """COALESCE((SELECT welcome_login_points FROM public.payment_settings
    WHERE welcome_login_points IS NOT NULL ORDER BY revision DESC LIMIT 1), 3000)"""
REFERRAL_POINTS_SQL = """COALESCE((SELECT referral_reward_points FROM public.payment_settings
    WHERE referral_reward_points IS NOT NULL ORDER BY revision DESC LIMIT 1), 2000)"""
MONTHLY_PRICE_SQL = """COALESCE((SELECT monthly_price_fen FROM public.payment_settings
    WHERE monthly_price_fen IS NOT NULL ORDER BY revision DESC LIMIT 1), 990)"""
MONTHLY_POINTS_SQL = """COALESCE((SELECT monthly_bonus_points FROM public.payment_settings
    WHERE monthly_bonus_points IS NOT NULL ORDER BY revision DESC LIMIT 1), 8000)"""



PROMOTION_RATE_SQL = """COALESCE((SELECT promotion_rate_bps FROM public.payment_settings
    WHERE promotion_rate_bps IS NOT NULL ORDER BY revision DESC LIMIT 1), 3000)"""
PROMOTION_WAIT_SQL = """COALESCE((SELECT promotion_wait_days FROM public.payment_settings
    WHERE promotion_wait_days IS NOT NULL ORDER BY revision DESC LIMIT 1), 7)"""

TEAM_POINTS_SQL = """COALESCE((SELECT team_points FROM public.payment_settings
    WHERE team_points IS NOT NULL ORDER BY revision DESC LIMIT 1), 0)"""


class PaymentRechargeTier(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    code: str = Field(pattern=r"^[A-Z0-9][A-Z0-9_-]{0,31}$")
    amountFen: PositiveInteger
    points: PositiveInteger


class PaymentSettingsValues(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    paymentEnabled: StrictBool = False
    aiDebitEnabled: StrictBool = False
    rechargeTiers: list[PaymentRechargeTier] = Field(default_factory=list, max_length=50)
    maxAiPoints: PositiveInteger | None = None
    welcomeLoginPoints: WelcomeLoginPoints = 3000
    referralRewardPoints: WelcomeLoginPoints = 2000
    personalOemPriceFen: PositiveInteger = 98_000
    teamOemPriceFen: PositiveInteger = 298_000
    personalOemMonthlyPriceFen: PositiveInteger = 990
    personalOemMonthlyBonusPoints: WelcomeLoginPoints = 8_000
    # What a new team edition brings for the wallet of the team; 0: nothing, and the pages do not mention it.
    teamOemTeamPoints: WelcomeLoginPoints = 0
    promotionRateBps: Annotated[int, Field(strict=True, ge=0, le=10_000)] = 3000
    promotionWaitDays: Annotated[int, Field(strict=True, ge=0, le=365)] = 7

    @model_validator(mode="after")
    def validate_settings(self):
        codes = {tier.code for tier in self.rechargeTiers}
        if len(codes) != len(self.rechargeTiers):
            raise ValueError("Duplicate recharge tier codes")
        if self.paymentEnabled and not self.rechargeTiers:
            raise ValueError("A recharge tier is required to enable payments")
        return self


class PaymentSettings(PaymentSettingsValues):
    revision: PositiveInteger


class PaymentSettingsUpdate(PaymentSettingsValues):
    expectedRevision: Annotated[int, Field(strict=True, ge=1, lt=MAX_INTEGER)]
    paymentEnabled: StrictBool
    aiDebitEnabled: StrictBool
    rechargeTiers: list[PaymentRechargeTier] = Field(max_length=50)
    personalOemPriceFen: PositiveInteger
    teamOemPriceFen: PositiveInteger


class PaymentSettingsRepository(PostgresBillingRepository):
    async def read(self) -> PaymentSettings:
        async with self.connect() as connection:
            row = await connection.fetchrow(
                f"SELECT revision, settings, {WELCOME_POINTS_SQL} AS welcome_login_points, "
                f"{REFERRAL_POINTS_SQL} AS referral_reward_points, "
                f"{MONTHLY_PRICE_SQL} AS monthly_price_fen, {MONTHLY_POINTS_SQL} AS monthly_bonus_points, "
                f"{PROMOTION_RATE_SQL} AS promotion_rate_bps, {PROMOTION_WAIT_SQL} AS promotion_wait_days, {TEAM_POINTS_SQL} AS team_points "
                "FROM public.payment_settings ORDER BY revision DESC LIMIT 1"
            )
        if row is None:
            raise HTTPException(503, "PAYMENT_SETTINGS_UNAVAILABLE", headers=HEADERS)
        return self.from_row(row, json.loads(row["settings"]))

    @staticmethod
    def from_row(row, values) -> PaymentSettings:
        return PaymentSettings(
            revision=row["revision"], welcomeLoginPoints=row["welcome_login_points"],
            referralRewardPoints=row["referral_reward_points"],
            personalOemMonthlyPriceFen=row["monthly_price_fen"],
            personalOemMonthlyBonusPoints=row["monthly_bonus_points"],
            promotionRateBps=row["promotion_rate_bps"], promotionWaitDays=row["promotion_wait_days"],
            teamOemTeamPoints=row["team_points"], **values,
        )

    async def update(self, update: PaymentSettingsUpdate, administrator: UUID) -> PaymentSettings | None:
        # Columns keep the JSON payload compatible with older administration services.
        values = update.model_dump(exclude={
            "expectedRevision", "welcomeLoginPoints", "referralRewardPoints", "personalOemMonthlyPriceFen", "personalOemMonthlyBonusPoints",
            "promotionRateBps", "promotionWaitDays", "teamOemTeamPoints",
        })
        changed = update.model_dump(include=update.model_fields_set)
        welcome_points = changed.get("welcomeLoginPoints")
        monthly_price = changed.get("personalOemMonthlyPriceFen")
        monthly_points = changed.get("personalOemMonthlyBonusPoints")
        async with self.connect() as connection:
            row = await connection.fetchrow(
                f"""INSERT INTO public.payment_settings
                       (revision, settings, updated_by, welcome_login_points, monthly_price_fen, monthly_bonus_points,
                        promotion_rate_bps, promotion_wait_days, referral_reward_points, team_points)
                   SELECT $1::integer + 1, $2::jsonb, $3, COALESCE($4, {WELCOME_POINTS_SQL}),
                          COALESCE($5, {MONTHLY_PRICE_SQL}), COALESCE($6, {MONTHLY_POINTS_SQL}),
                          COALESCE($7, {PROMOTION_RATE_SQL}), COALESCE($8, {PROMOTION_WAIT_SQL}), COALESCE($9, {REFERRAL_POINTS_SQL}), COALESCE($10, {TEAM_POINTS_SQL})
                   WHERE $1 = (SELECT max(revision) FROM public.payment_settings)
                   ON CONFLICT DO NOTHING RETURNING revision, welcome_login_points, monthly_price_fen, monthly_bonus_points,
                                                     promotion_rate_bps, promotion_wait_days, referral_reward_points, team_points""",
                update.expectedRevision, json.dumps(values), administrator, welcome_points, monthly_price, monthly_points,
                changed.get("promotionRateBps"), changed.get("promotionWaitDays"), changed.get("referralRewardPoints"), changed.get("teamOemTeamPoints"),
            )
        return self.from_row(row, values) if row is not None else None


def create_payment_settings_router(
    repository, access, credentials_ready: Callable[[], bool], alipay_ready: Callable[[], bool] = lambda: False,
):
    def no_store(response: Response):
        response.headers.update(HEADERS)

    router = APIRouter(dependencies=[Depends(no_store)])

    @router.get(PATH)
    async def get_settings(request: Request):
        await access.require_platform_administrator(request)
        settings = await repository.read()
        return {**settings.model_dump(), "wechatConfigured": credentials_ready(), "alipayConfigured": alipay_ready()}

    @router.put(PATH)
    async def put_settings(request: Request, body: PaymentSettingsUpdate):
        context = await access.require_platform_administrator(request)
        configured = credentials_ready()
        alipay_configured = alipay_ready()
        if (body.paymentEnabled or body.aiDebitEnabled) and not (configured or alipay_configured):
            raise HTTPException(422, "WECHAT_PAY_CREDENTIALS_NOT_CONFIGURED", headers=HEADERS)
        settings = await repository.update(body, UUID(context["subject"]["user"]["userId"]))
        if settings is None:
            raise HTTPException(409, "PAYMENT_SETTINGS_CHANGED", headers=HEADERS)
        return {**settings.model_dump(), "wechatConfigured": configured, "alipayConfigured": alipay_configured}

    return router
