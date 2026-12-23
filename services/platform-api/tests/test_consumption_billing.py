import asyncio
from decimal import Decimal
from uuid import UUID

import httpx
from fastapi import APIRouter, FastAPI, HTTPException, Request

from yhcpower_platform.consumption_billing import (
    ACCOUNT_TOKEN_HEADER, CONSUMPTION_PATH, BillingRule, assess, create_billing_router, desktop_record,
    metered_ai_route,
)


def test_site_visual_prices_meter_token_usage_and_delivered_images():
    from yhcpower_platform.consumption_billing import SiteVisualPrices, assess_site, site_visual_quote

    rule = BillingRule(revision=3, multiplier="2", siteVisual=SiteVisualPrices(
        recognizeCacheHitCnyPerMillion="0.04", recognizeCacheMissCnyPerMillion="2",
        recognizeOutputCnyPerMillion="8", recognizeMaxPoints=80,
        renderModel="doubao-seedream-5-0-flash-260915", renderProviderCny="0.12",
    ))
    assert site_visual_quote(rule) == {"ruleRevision": 3, "recognizeMaxPoints": 80, "renderMaxPoints": 240}
    calls = [{"usage": {"prompt_tokens": 1340, "prompt_cache_hit_tokens": 340, "completion_tokens": 500}}]
    recognized = assess_site(rule, calls, operation="site-recognize", delivered=True)
    assert recognized["estimatedPoints"] == 13
    assert recognized["providerAmountCny"] == "0.0060136"
    rendered = assess_site(rule, [{"generatedImages": 1}], operation="site-render", delivered=True)
    assert rendered["estimatedPoints"] == 240
    failed = assess_site(rule, [{"generatedImages": 1}], operation="site-render", delivered=False)
    assert failed["estimatedPoints"] is None and failed["providerAmountCny"] == "0.12"
    assert assess_site(rule, [{"usage": None}], operation="site-recognize", delivered=True)["estimatedPoints"] is None
from yhcpower_platform.catalog_distribution.routes import create_distribution_router


def test_cloud_project_data_fee_uses_only_excess_transfer_bytes():
    rule = BillingRule(dataCnyPerGiB="2.00", includedDataMiB=16)
    deliveries = [
        {"category": "tariff", "bytes": 20 * 1024**2, "included": True},
        {"category": "weather", "bytes": 48 * 1024**2, "included": True},
    ]
    for operation in ("catalog-data", "desktop-project-calculation"):
        assert Decimal(assess(rule, [], deliveries, delivered=True, operation=operation)["platformAmountCny"]) == 0
    result = assess(rule, [], deliveries, delivered=True, operation="cloud-project-calculation")
    assert result["platformBillableBytes"] == 52 * 1024**2
    assert Decimal(result["platformAmountCny"]) == Decimal("0.1015625")
    assert result["estimatedPoints"] == 102
    public = desktop_record({**result, "id": "synthetic", "at": "test", "operation": "cloud-project-calculation"})
    assert public["totalAmountCny"] == "0.102"
    assert not {"modelAmountCny", "platformAmountCny", "platformTransferredBytes", "platformBillableBytes"} & public.keys()
    assert assess(rule, [], deliveries, delivered=False, operation="cloud-project-calculation")["estimatedPoints"] is None
    assert assess(BillingRule(), [], deliveries, delivered=True, operation="cloud-project-calculation")["estimatedPoints"] == 0


def test_same_task_rounds_once_and_standard_mobile_data_is_included():
    calls = [
        {"usage": {"prompt_tokens": 10, "prompt_cache_hit_tokens": 10, "completion_tokens": 10}},
        {"usage": {"prompt_tokens": 10, "prompt_cache_miss_tokens": 10, "completion_tokens": 10}},
    ]
    result = assess(BillingRule(), calls, [{"bytes": 1024, "included": True}], delivered=True)
    assert Decimal(result["modelAmountCny"]) == Decimal("0.001266")
    assert result["platformAmountCny"] == "0"
    assert result["estimatedPoints"] == 2
    assert result["totalAmountCny"] == "0.002"


def test_local_settlement_returns_receipt_and_withholds_unpaid_result():
    """Catches swallowing settlement failures and delivering an unpaid AI result."""
    writes = []
    class Repository:
        simulate_local = True
        insufficient = False
        unavailable = False
        async def account_id(self, token):
            return UUID(int=1)
        async def rule(self):
            return BillingRule(revision=2, multiplier="10")
        async def append(self, owner, record):
            if self.unavailable:
                raise HTTPException(503, "BILLING_UNAVAILABLE")
            saved = {**record, "settlementMode": "LOCAL_SIMULATION",
                     "settlementStatus": "NOT_DELIVERED" if not record["delivered"] else
                         "INSUFFICIENT" if self.insufficient else "APPLIED",
                     "deductedPoints": 0 if self.insufficient or not record["delivered"] else record["estimatedPoints"],
                     "deductedAmountCny": "0.000" if self.insufficient or not record["delivered"] else record["totalAmountCny"]}
            writes.append(saved)
            return saved
    repository = Repository()
    app = FastAPI()
    ai = APIRouter(route_class=metered_ai_route(repository))
    @ai.post("/ai/chat")
    async def chat(request: Request, fail: bool = False):
        request.state.billing_model_calls.append({"usage": {
            "prompt_tokens": 913, "prompt_cache_hit_tokens": 768, "completion_tokens": 219}})
        if fail:
            raise HTTPException(502, "PROVIDER_FAILED")
        return {"text": "delivered only after settlement"}
    app.include_router(ai)
    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            headers = {ACCOUNT_TOKEN_HEADER: "a"*43}
            assert (await client.post("/ai/chat")).status_code == 401
            assert not writes
            assert (await client.post("/ai/chat", headers=headers)).status_code == 200
            assert writes[-1]["deductedPoints"] == 75
            repository.insufficient = True
            rejected = await client.post("/ai/chat", headers=headers)
            assert rejected.status_code == 402
            assert rejected.json()["detail"] == "SOURCE_POINTS_INSUFFICIENT"
            assert writes[-1]["deductedPoints"] == 0
            assert (await client.post("/ai/chat?fail=true", headers=headers)).status_code == 502
            assert writes[-1]["settlementStatus"] == "NOT_DELIVERED"
            repository.unavailable = True
            assert (await client.post("/ai/chat", headers=headers)).status_code == 503
    asyncio.run(run())


def test_missing_model_usage_has_no_estimate_and_unconfigured_data_has_no_fee():
    assert assess(BillingRule(), [{"usage": None}], [], delivered=True)["estimatedPoints"] is None
    result = assess(BillingRule(), [], [{"bytes": 1024}], delivered=True, operation="cloud-project-calculation")
    assert result["platformTransferredBytes"] == 1024
    assert result["platformBillableBytes"] is None
    assert result["estimatedPoints"] == 0


def test_failed_operations_never_expose_a_customer_charge():
    record = {"id": "test", "at": "2026-11-11T00:00:00+00:00", "operation": "chat", "ruleRevision": 1,
              **assess(BillingRule(), [{"usage": {"prompt_tokens": 0, "completion_tokens": 10}}], [],
                       delivered=False)}
    assert Decimal(record["modelAmountCny"]) > 0
    assert desktop_record(record) is None
    public = desktop_record({**record, "delivered": True})
    assert set(public) == {"id", "at", "operation", "estimatedPoints", "totalAmountCny",
                           "deductedPoints", "deductedAmountCny"}
    assert public["deductedPoints"] == 0 and public["deductedAmountCny"] == "0.000"


def test_live_chat_warns_below_the_recharge_threshold():
    from fastapi import APIRouter

    class Wallet:
        balance = 1000

        async def begin_chat(self, token):
            return object()

        async def finish_chat(self, hold, calls, *, delivered):
            assert delivered and len(calls) == 1
            return self.balance

    wallet = Wallet()
    repository = type("Repository", (), {"live_wallet": wallet})()
    app = FastAPI()
    router = APIRouter(route_class=metered_ai_route(repository))

    @router.post("/chat")
    async def chat(request: Request):
        request.state.billing_model_calls.append({"usage": {}})
        return {"text": "Answer"}

    app.include_router(router)

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver") as client:
            normal = await client.post("/chat")
            assert normal.status_code == 200
            assert "X-YHC-Source-Points-Low" not in normal.headers
            wallet.balance = 999
            low = await client.post("/chat")
            assert low.json() == {"text": "Answer"}
            assert low.headers["X-YHC-Source-Points-Low"] == "1"

    asyncio.run(run())


def test_trial_metering_and_account_bound_projections():
    owner = UUID("10000000-0000-0000-0000-000000000001")
    other = UUID("10000000-0000-0000-0000-000000000002")
    first_token, second_token = "a" * 43, "b" * 43
    writes = []

    class Repository:
        async def account_id(self, token):
            accounts = {first_token: owner, second_token: other}
            if token not in accounts:
                raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
            return accounts[token]

        async def rule(self):
            return BillingRule(revision=2)

        async def append(self, account, record):
            writes.append((account, record))

        async def list(self, account, *, delivered_only, limit, offset):
            return [record for user, record in writes if user == account and (record["delivered"] or not delivered_only)][offset:offset+limit]

    class Access:
        async def require_platform_administrator(self, request):
            if request.headers.get("authorization") != "Bearer test-admin":
                raise HTTPException(403, "DENIED_OPERATION")

    repository = Repository()
    app = FastAPI()
    app.include_router(create_billing_router(repository, Access()))
    ai = APIRouter(route_class=metered_ai_route(repository))

    @ai.post("/ai/chat")
    async def chat(request: Request, fail: bool = False):
        if (calls := getattr(request.state, "billing_model_calls", None)) is not None:
            calls.append({"provider": "deepseek", "requestedModel": "deepseek-flash",
                          "usage": {"prompt_tokens": 1000, "prompt_cache_hit_tokens": 0, "completion_tokens": 100}})
        if fail:
            raise HTTPException(502, "TEST_PROVIDER_ERROR")
        return {"text": "synthetic"}

    app.include_router(ai)
    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.post("/ai/chat")).status_code == 200
            assert (await client.post("/ai/chat", headers={ACCOUNT_TOKEN_HEADER: "c" * 43})).status_code == 200
            assert (await client.post("/ai/chat", headers={ACCOUNT_TOKEN_HEADER: first_token})).status_code == 200
            assert (await client.post("/ai/chat?fail=true", headers={ACCOUNT_TOKEN_HEADER: first_token})).status_code == 502
            assert (await client.get(CONSUMPTION_PATH)).status_code == 401
            response = await client.get(CONSUMPTION_PATH, headers={"Authorization": "Bearer " + first_token})
            own = response.json()["items"]
            assert len(own) == 1 and own[0]["estimatedPoints"] == 24 and "modelCalls" not in own[0]
            response = await client.get(CONSUMPTION_PATH, headers={"Authorization": "Bearer " + second_token})
            assert response.json()["items"] == []
            response = await client.get(CONSUMPTION_PATH, params={"userId": str(owner)},
                                        headers={"Authorization": "Bearer " + second_token})
            assert response.status_code == 401
            detail_path = "/api/v2/admin/product-accounts/consumption"
            assert (await client.get(detail_path, params={"userId": str(owner)})).status_code == 403
            response = await client.get(detail_path, params={"userId": str(owner)},
                                        headers={"Authorization": "Bearer test-admin"})
            records = response.json()["items"]
            assert len(records) == 2 and records[0]["modelCalls"][0]["provider"] == "deepseek"
            assert records[0]["ruleRevision"] == 2 and not records[1]["delivered"]

    asyncio.run(run())


def test_catalog_chunk_records_served_bytes_and_zero_trial_charge():
    package = "a" * 64
    body = b'{"catalogType":"tou-plans"}'
    writes = []

    class Store:
        def for_projection(self, projection):
            return self

        def scoped(self, scope):
            return self

        def status(self, revision):
            return {"packageId": package, "status": "READY"}

        def chunk(self, package_id, chunk_id):
            return body

    class Gate:
        async def require(self, *args):
            pass

    class Repository:
        async def account_id(self, token):
            return UUID(int=1)

        async def rule(self):
            return BillingRule()

        async def append(self, account, record):
            writes.append(record)

    app = FastAPI()
    app.include_router(create_distribution_router(Store(), lambda: 1, production=False,
                                                   access_gate=Gate(), billing=Repository()))

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            url = f"/api/v1/catalog-data/packages/{package}/chunks/tou-plans.json?countryCode=CN"
            assert (await client.get(url)).content == body
            assert writes == []
            reply = await client.get(url, headers={ACCOUNT_TOKEN_HEADER: "a" * 43})
            assert reply.content == body
            assert writes[0]["platformDeliveries"] == [
                {"category": "tou-plans", "version": package, "bytes": len(body), "included": True},
            ]
            assert writes[0]["estimatedPoints"] == writes[0]["deductedPoints"] == 0

    asyncio.run(run())
