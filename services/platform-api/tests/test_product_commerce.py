"""Exercise commercial state changes with synthetic accounts in an owned PostgreSQL."""

import asyncio
from base64 import b64decode, b64encode
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4
import struct
import zlib

import asyncpg
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ed25519, padding, rsa
from fastapi import FastAPI, HTTPException
import httpx
import pytest

from yhcpower_platform.acceptance.policy import PROFILES
from yhcpower_platform.commerce_wallet import LiveCommerceWallet
from team_tables import team_tables
from yhcpower_platform.consumption_billing import PostgresBillingRepository, RuleUpdate, SiteVisualPrices, create_billing_router
from yhcpower_platform.identity_oem.account_repository import PostgresAccountRepository
from yhcpower_platform.identity_oem.account_service import AccountService
from yhcpower_platform.identity_oem.payment_settings import PaymentSettingsRepository, PaymentSettingsUpdate
from yhcpower_platform.identity_oem.product_commerce import ALIPAY_NOTIFY_PATH, NOTIFY_PATH, BalanceQuote, ProductCommerce, RefundReconciliation, WithdrawalRequest, WithdrawalReview, create_commerce_router
from yhcpower_platform.identity_oem.staging_wechat_login import StagingWechatLoginRepository
from yhcpower_platform.identity_oem.product_oem_brand import PackageSigner, create_oem_brand_router
from yhcpower_platform.identity_oem.wechat_native_pay import WechatPayError, WechatPayment
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings
from yhcpower_platform.site_visual_ai import BillingConsent


pytestmark = pytest.mark.skipif(os.environ.get("YHC_PRODUCT_COMMERCE_PG") != "1", reason="disposable PostgreSQL opt-in")
MIGRATIONS = Path(__file__).resolve().parents[3] / "database" / "postgres" / "migrations"
TOKEN = "w" * 43
LEGACY_USER = UUID("10000000-0000-4000-8000-000000000001")


@pytest.fixture(scope="module")
def owned_database():
    def docker(*args, data=None):
        run = subprocess.run(["docker", *args], input=data, capture_output=True, check=True)
        return run.stdout.decode("utf-8").strip()

    if any(os.environ.get(name) for name in ("DOCKER_HOST", "DOCKER_CONTEXT")):
        pytest.fail("Unset Docker transport overrides for the isolated database test")
    host = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
    assert host.startswith(("unix:///", "npipe:////./pipe/"))
    image = os.environ.get("YHC_PRODUCT_COMMERCE_PG_IMAGE", "postgres:17-alpine")
    container = docker(
        "run", "-d", "--rm", "--pull", "never", "--name", "yhc-product-commerce-test-" + uuid4().hex[:12],
        "--tmpfs", "/var/lib/postgresql/data:rw", "-e", "POSTGRES_HOST_AUTH_METHOD=trust",
        "-p", "127.0.0.1::5432", image,
    )
    try:
        for _ in range(100):
            ready = subprocess.run(
                ["docker", "exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"],
                capture_output=True,
            )
            if ready.returncode == 0:
                break
            time.sleep(0.1)
        else:
            pytest.fail("Disposable PostgreSQL failed to start")

        def apply(data):
            docker("exec", "-i", container, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-q", data=data)

        apply(b"CREATE ROLE yhcpower_app; CREATE ROLE yhcpower_runtime LOGIN;"
              b"CREATE TABLE public.schema_migration(version text PRIMARY KEY);")
        for prefix in ("000059", "000103", "000106", "000107_", "000107a", "000108", "000109", "000110", "000112", "000114", "000115", "000116"):
            (migration,) = MIGRATIONS.glob(prefix + "*.up.sql")
            apply(migration.read_bytes())
        apply(f"INSERT INTO public.product_user_account (user_id, login_name, display_name, status, password_hash) "
              f"VALUES ('{LEGACY_USER}', 'legacy-user', 'Legacy', 'ACTIVE', 'fixture');".encode())
        apply((MIGRATIONS / "000117_product_welcome_login.up.sql").read_bytes())
        apply((MIGRATIONS / "000120_oem_plan_entitlements.up.sql").read_bytes())
        apply((MIGRATIONS / "000121_personal_oem_monthly.up.sql").read_bytes())
        apply((MIGRATIONS / "000122_dual_payment_channels.up.sql").read_bytes())
        (funds_migration,) = MIGRATIONS.glob("000123*.up.sql")
        apply(funds_migration.read_bytes())
        (promotion_migration,) = MIGRATIONS.glob("000124*.up.sql")
        apply(promotion_migration.read_bytes())
        (refund_migration,) = MIGRATIONS.glob("000125*.up.sql")
        apply(refund_migration.read_bytes())
        apply((MIGRATIONS / "000128_site_visual_consumption.up.sql").read_bytes())
        apply((MIGRATIONS / "000131_registration_source_points.up.sql").read_bytes())
        apply((MIGRATIONS / "000133_project_input_export_free_receipt.up.sql").read_bytes())
        apply((MIGRATIONS / "000157_mini_program_payment.up.sql").read_bytes())
        # Only parts of the replaced report functions have their tables in this small database.
        for name in ("000178_product_gifts", "000180_gift_terms"):
            apply(b"SET check_function_bodies=off;" + (MIGRATIONS / f"{name}.up.sql").read_bytes())
        apply(team_tables())
        port = docker("port", container, "5432/tcp").split(":")[-1]
        yield f"postgresql://postgres@127.0.0.1:{port}/postgres"
    finally:
        docker("stop", container)


class Provider:
    def __init__(self):
        self.created = []
        self.orders = {}
        self.closed = []
        self.refunded = {}
        self.interrupt_create = False

    async def create(self, trade_no, amount_fen, description, *, expires_at):
        self.created.append((trade_no, amount_fen))
        if self.interrupt_create:
            self.interrupt_create = False
            raise WechatPayError("WECHAT_PAY_UNAVAILABLE")
        self.orders[trade_no] = WechatPayment(trade_no, "NOTPAY", None, None)
        return "weixin://wxpay/bizpayurl?pr=fake"

    async def query(self, trade_no):
        if trade_no not in self.orders:
            raise WechatPayError("WECHAT_PAY_ORDER_NOT_FOUND")
        return self.orders[trade_no]

    async def close(self, trade_no):
        self.closed.append(trade_no)
        self.orders[trade_no] = WechatPayment(trade_no, "CLOSED", None, None)

    async def confirmed_refund_amount(self, number, trade_no, transaction_id, total_fen, *, require_original=False):
        return self.refunded.get((number, trade_no))

    def decode_notification(self, headers, body):
        assert headers["X-Synthetic-Callback"] == "1"
        return WechatPayment(**json.loads(body))


class WebPayProvider(Provider):
    url = "https://openapi-sandbox.dl.alipaydev.com/gateway.do?method=alipay.trade.page.pay"

    async def create(self, trade_no, amount_fen, description, *, expires_at):
        self.created.append((trade_no, amount_fen))
        return self.url


async def seed_account(admin, *, issue_session=False, welcome=False, session_token=TOKEN):
    user = uuid4()
    await admin.execute(
        "INSERT INTO public.product_user_account (user_id, login_name, display_name, status, password_hash)"
        " VALUES($1,$2,'Synthetic purchaser','ACTIVE','fixture')", user, "synthetic-" + user.hex,
    )
    if not welcome:
        await admin.execute("DELETE FROM public.product_welcome_login WHERE user_id=$1", user)
    if issue_session:
        await admin.execute(
            "INSERT INTO public.product_user_session VALUES($1,$2,now()+interval '1 hour')",
            hashlib.sha256(session_token.encode()).hexdigest(), user,
        )
    return user


def repositories(database):
    runtime = database.replace("postgresql://postgres@", "postgresql://yhcpower_runtime@", 1)
    return PostgresBillingRepository(runtime), PaymentSettingsRepository(runtime)

@pytest.fixture
def without_project_packs(monkeypatch):
    """The whole server also reads bought cloud projects and room for files; this small database has neither (test_cloud_project_packs.py, test_build_space_packs.py)."""
    async def none(*_):
        return None
    monkeypatch.setattr(ProductCommerce, "project_state", none)
    monkeypatch.setattr(ProductCommerce, "space_state", none)


def test_oem_brand_is_owned_and_signed_for_the_current_installer(owned_database, tmp_path):
    def chunk(kind, data):
        payload = kind + data
        return struct.pack(">I", len(data)) + payload + struct.pack(">I", zlib.crc32(payload))

    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(b"\x00\x44\x44\x44\xff")) + chunk(b"IEND", b"")
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    key_path, program_key_path = tmp_path / "key.pem", tmp_path / "software-key.pub"
    key_path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                           serialization.NoEncryption()))
    key_path.chmod(0o600)
    setup, program_key = b"synthetic signed setup" * 60, ed25519.Ed25519PrivateKey.generate()

    def minisign(file, signer=program_key, identity=b"12345678"):
        raw = b"ED" + identity + signer.sign(hashlib.blake2b(file).digest())
        return b"untrusted comment: test\n" + b64encode(raw) + b"\ntrusted comment: test\n" + b64encode(bytes(64)) + b"\n"

    def package_body(file, signature):
        return {"installer": b64encode(file).decode(), "installerSignature": b64encode(signature).decode()}

    program_key_path.write_bytes(b"untrusted comment: test\n" + b64encode(b"Ed12345678" + program_key.public_key().public_bytes(
        serialization.Encoding.Raw, serialization.PublicFormat.Raw)) + b"\n")
    signature = minisign(setup)
    ours = package_body(setup, signature)
    installer = PackageSigner("staging", key_path, program_key_path)

    async def run():
        billing, settings = repositories(owned_database)
        commerce = ProductCommerce(billing, settings, Provider())
        own_token, other_token = "o" * 43, "u" * 43
        async with fixture_admin(owned_database) as admin:
            owner, other = await seed_account(admin), await seed_account(admin)
            for account, token in ((owner, own_token), (other, other_token)):
                await admin.execute(
                    "INSERT INTO public.product_user_session VALUES($1,$2,now()+interval '1 hour')",
                    hashlib.sha256(token.encode()).hexdigest(), account,
                )
            await configure(settings, owner)
            monthly_order = await commerce.create(owner, "PERSONAL_MONTHLY")
            await commerce.settle(WechatPayment(monthly_order["order_id"].hex, "SUCCESS", 990, "90000", datetime.now(timezone.utc)))
            order = await commerce.create(owner, "PERSONAL")
            await commerce.settle(WechatPayment(order["order_id"].hex, "SUCCESS", 98_000, "90001"))
            grants = {row["edition"]: row["organizationId"] for row in (await commerce.overview(owner))["grants"]}
            grant, monthly = grants["PERSONAL"], grants["PERSONAL_MONTHLY"]
        app = FastAPI()
        app.include_router(create_oem_brand_router(
            billing, AccountService(PostgresAccountRepository(billing.database_url)), installer
        ))
        base = f"/api/v2/account/oem/{grant}"
        own, outsider = ({"Authorization": "Bearer " + token} for token in (own_token, other_token))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.get(base + "/package-access")).status_code == 401
            assert (await client.get(base + "/package-access", headers=outsider)).status_code == 404
            allowed = await client.get(base + "/package-access", headers=own)
            assert allowed.status_code == 200
            assert allowed.json() == {"authorized": True}
            assert allowed.headers["cache-control"] == "no-store"
            brand = {"displayName": "衡阳测试品牌", "logoBase64": b64encode(png).decode("ascii")}
            assert (await client.put(base + "/brand", headers=outsider, json=brand)).status_code == 404
            assert (await client.post(base + "/package", headers=own, json=ours)).json() == {"detail": "OEM_BRAND_REQUIRED"}
            assert (await client.put(base + "/brand", headers=own,
                                     json={**brand, "logoBase64": "AAAA"})).status_code == 422
            saved = await client.put(base + "/brand", headers=own, json=brand)
            assert saved.json() == {**brand, "installerAvailable": True}
            assert (await client.get(base + "/brand", headers=own)).json() == saved.json()
            runtime = "/api/v2/account/oem/current-brand"
            assert (await client.get(runtime, headers=outsider)).json() is None
            grant_envelope = (await client.get(runtime, headers=own)).json()
            signed = b64decode(grant_envelope["descriptor"])
            key.public_key().verify(b64decode(grant_envelope["signature"]), signed, padding.PKCS1v15(), hashes.SHA256())
            fields = json.loads(signed)
            assert fields["purpose"] == "DESKTOP_OEM_BRAND" and fields["userId"] == str(owner)
            assert fields["environment"] == "staging" and fields["organizationId"] == str(grant)
            assert fields["edition"] == "PERSONAL" and fields["validUntil"] is None
            assert (await client.post(base + "/package", json=ours)).status_code == 401
            assert (await client.post(base + "/package", headers=outsider, json=ours)).status_code == 404
            # Only an installer that we signed gets a brand description.
            stranger = ed25519.Ed25519PrivateKey.generate()
            for refused in (package_body(setup + b"x", signature), package_body(setup, minisign(setup, stranger)),
                            package_body(setup, minisign(setup, identity=b"87654321")), package_body(setup, b"no signature")):
                answer = await client.post(base + "/package", headers=own, json=refused)
                assert (answer.status_code, answer.json()) == (409, {"detail": "OEM_INSTALLER_REFUSED"})
            assert (await client.post(base + "/package", headers=own,
                                      json=package_body(bytes(2 * 1024 * 1024 + 1), signature))).status_code == 422
            # Desktops up to 0.1.91 ask in the old way and get a code that they can explain at once.
            old = await client.get(base + "/package", headers=own)
            assert (old.status_code, old.json()) == (503, {"detail": "OEM_INSTALLER_UNAVAILABLE"})
            assert (await client.get(base + "/program", headers=own)).status_code == 404
            envelope = (await client.post(base + "/package", headers=own, json=ours)).json()
            descriptor = b64decode(envelope["descriptor"])
            key.public_key().verify(b64decode(envelope["signature"]), descriptor, padding.PKCS1v15(), hashes.SHA256())
            assert json.loads(descriptor) == {
                "schemaVersion": 1, "organizationId": str(grant), "environment": "staging", "displayName": "衡阳测试品牌",
                "logoSha256": hashlib.sha256(png).hexdigest(),
                "installerSha256": hashlib.sha256(setup).hexdigest(),
                "installerSignatureSha256": hashlib.sha256(signature).hexdigest(),
            }

            team_order = await commerce.create(owner, "TEAM")
            await commerce.settle(WechatPayment(team_order["order_id"].hex, "SUCCESS", 398_000, "90002"))
            team = next(g["organizationId"] for g in (await commerce.overview(owner))["grants"] if g["edition"] == "TEAM")
            team_base = f"/api/v2/account/oem/{team}"
            assert (await client.get(team_base + "/brand", headers=own)).json() == saved.json()
            replacement = {**brand, "displayName": "更新后的专属品牌"}
            assert (await client.put(team_base + "/brand", headers=own, json=replacement)).status_code == 200
            assert (await client.get(base + "/brand", headers=own)).json() == {**replacement, "installerAvailable": True}
            package = (await client.post(base + "/package", headers=own, json=ours)).json()
            assert json.loads(b64decode(package["descriptor"]))["displayName"] == replacement["displayName"]
            assert json.loads(descriptor)["displayName"] == brand["displayName"]
            fields = json.loads(b64decode((await client.get(runtime, headers=own)).json()["descriptor"]))
            assert fields["displayName"] == replacement["displayName"] and fields["organizationId"] == str(team)
            assert (await client.get(team_base + "/brand", headers=outsider)).status_code == 404

            month_base = f"/api/v2/account/oem/{monthly}"
            final_brand = {**brand, "displayName": "同一品牌保留至永久版"}
            assert (await client.put(month_base + "/brand", headers=own, json=final_brand)).status_code == 200
            async with fixture_admin(owned_database) as admin:
                await admin.execute(
                    "UPDATE public.product_oem_entitlement "
                    "SET monthly_started_at=now()-interval '32 days', monthly_expires_at=now()-interval '1 day' "
                    "WHERE organization_id=$1", monthly,
                )
            assert (await client.get(month_base + "/brand", headers=own)).status_code == 404
            fields = json.loads(b64decode((await client.get(runtime, headers=own)).json()["descriptor"]))
            assert fields["displayName"] == final_brand["displayName"] and fields["organizationId"] == str(team)

            # A user who came from the OEM user sees that brand, and nothing else of the benefit.
            async def shown():
                envelope = (await client.get(runtime, headers=outsider)).json()
                return envelope and json.loads(b64decode(envelope["descriptor"]))

            async with fixture_admin(owned_database) as admin:
                await admin.execute("INSERT INTO public.product_referral_invite(referrer_id) VALUES($1) ON CONFLICT DO NOTHING", owner)
                await admin.execute("INSERT INTO public.product_referral_binding(referred_id,referrer_id) VALUES($1,$2)", other, owner)
            fields = await shown()
            assert fields["displayName"] == final_brand["displayName"] and fields["userId"] == str(other)
            assert (await client.get(team_base + "/brand", headers=outsider)).status_code == 404
            assert not await commerce.oem_member(other)
            async with fixture_admin(owned_database) as admin:
                await admin.execute("CREATE TEMP TABLE paused AS SELECT * FROM public.product_oem_entitlement WHERE administrator_id=$1 "
                                    "AND edition<>'PERSONAL_MONTHLY'", owner)
                await admin.execute("ALTER TABLE public.product_oem_entitlement DISABLE TRIGGER ALL")
                await admin.execute("DELETE FROM public.product_oem_entitlement WHERE organization_id IN (SELECT organization_id FROM paused)")
                assert await shown() is None
                await admin.execute("INSERT INTO public.product_oem_entitlement SELECT * FROM paused")
                await admin.execute("ALTER TABLE public.product_oem_entitlement ENABLE TRIGGER ALL")
                assert (await shown())["displayName"] == final_brand["displayName"]
            # An OEM benefit of one's own comes first.
            mine = await commerce.create(other, "PERSONAL")
            await commerce.settle(WechatPayment(mine["order_id"].hex, "SUCCESS", 98_000, "90003"))
            (own_grant,) = [row["organizationId"] for row in (await commerce.overview(other))["grants"]]
            assert (await client.put(f"/api/v2/account/oem/{own_grant}/brand", headers=outsider,
                                     json={**brand, "displayName": "自己的品牌"})).status_code == 200
            assert (await shown())["displayName"] == "自己的品牌"

    asyncio.run(run())


def test_package_status_needs_no_account_and_says_only_active_or_not(owned_database, monkeypatch):
    async def run():
        billing, settings = repositories(owned_database)
        commerce = ProductCommerce(billing, settings, Provider())
        app = FastAPI()
        accounts = AccountService(PostgresAccountRepository(billing.database_url))
        app.include_router(create_oem_brand_router(billing, accounts, None))
        async with fixture_admin(owned_database) as admin, httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            owner = await seed_account(admin)
            await configure(settings, owner)

            async def buy(sku, amount, number):
                order = await commerce.create(owner, sku)
                await commerce.settle(WechatPayment(order["order_id"].hex, "SUCCESS", amount, number, datetime.now(timezone.utc)))

            async def status(organization):
                reply = await client.get(f"/api/v2/account/oem/{organization}/status")
                assert reply.status_code == 200 and reply.headers["cache-control"] == "no-store"
                assert list(reply.json()) == ["active"]
                return reply.json()["active"]

            await buy("PERSONAL_MONTHLY", 990, "91000")
            packaged = (await commerce.overview(owner))["grants"][0]["organizationId"]
            assert await status(packaged) is True
            expire = ("UPDATE public.product_oem_entitlement SET monthly_started_at=now()-interval '32 days', "
                      "monthly_expires_at=now()-interval '1 day' WHERE organization_id=$1")
            await admin.execute(expire, packaged)
            assert await status(packaged) is False
            assert await status(uuid4()) is False
            await buy("PERSONAL_MONTHLY", 990, "91001")
            assert await status(packaged) is True
            # Another edition of the same user keeps packages made earlier.
            await buy("PERSONAL", 98_000, "91002")
            await admin.execute(expire, packaged)
            assert await status(packaged) is True

            async def ask(address, times):
                headers = {"X-Forwarded-For": address}
                return [(await client.get(f"/api/v2/account/oem/{uuid4()}/status", headers=headers)).status_code
                        for _ in range(times)]

            # Behind the gateway every caller has a share of its own.
            monkeypatch.setenv("YHCPOWER_TRUSTED_PROXY", "1")
            accounts.attempts.clear()
            assert await ask("1.1.1.1, 10.0.0.1", 61) == [200] * 60 + [429]
            assert await ask("2.2.2.2", 1) == [200]
            assert await ask("1.1.1.1", 1) == [429]
            # Without the gateway the header is only what the caller claims.
            monkeypatch.setenv("YHCPOWER_TRUSTED_PROXY", "0")
            accounts.attempts.clear()
            assert await ask("1.1.1.1", 60) == [200] * 60
            assert await ask("2.2.2.2", 1) == [429]

    asyncio.run(run())


@asynccontextmanager
async def fixture_admin(database):
    connection = await asyncpg.connect(database)
    try:
        yield connection
    finally:
        await connection.close()


async def configure(settings, actor, *, amount=200, points=300, cap=200,
                    personal_price=98_000, team_price=398_000):
    revision = (await settings.read()).revision
    return await settings.update(PaymentSettingsUpdate(
        expectedRevision=revision, paymentEnabled=True, aiDebitEnabled=True,
        rechargeTiers=[{"code": "SMALL", "amountFen": amount, "points": points}], maxAiPoints=cap,
        personalOemPriceFen=personal_price, teamOemPriceFen=team_price,
    ), actor)


def test_recharge_retries_frozen_quote_and_settles_callback_and_query_once(owned_database):
    async def run():
        billing, settings = repositories(owned_database)
        provider = Provider()
        commerce = ProductCommerce(billing, settings, provider)
        async with fixture_admin(owned_database) as admin:
            owner = await seed_account(admin)
            other = await seed_account(admin)
            await configure(settings, owner)
            provider.interrupt_create = True
            with pytest.raises(WechatPayError, match="WECHAT_PAY_UNAVAILABLE"):
                await commerce.create(owner, "POINTS-SMALL")
            first_number, first_amount = provider.created[0]
            order, concurrent = await asyncio.gather(*(commerce.create(owner, "POINTS-SMALL") for _ in range(2)))
            assert concurrent["order_id"] == order["order_id"]
            assert provider.created == [(first_number, first_amount)] * 2
            assert (order["order_id"].hex, order["amount_fen"], order["points"]) == (first_number, 200, 300)
            with pytest.raises(HTTPException, match="PAYMENT_ORDER_NOT_FOUND"):
                await commerce.refresh(other, order["order_id"])
            with pytest.raises(HTTPException, match="PAYMENT_ORDER_MISMATCH"):
                await commerce.settle(WechatPayment(first_number, "SUCCESS", 201, "1001"))
            assert (await commerce.overview(owner))["balance"] == 0
            assert (await commerce.order(owner, order["order_id"]))["state"] == "WAITING"
            provider.orders[first_number] = WechatPayment(first_number, "SUCCESS", 200, "1001")
            app = FastAPI()
            app.include_router(create_commerce_router(commerce, None, None))
            payload = {"trade_no": first_number, "state": "SUCCESS", "amount_fen": 200, "transaction_id": "1001"}
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                def notify():
                    return client.post(NOTIFY_PATH, headers={"X-Synthetic-Callback": "1"}, json=payload)

                queried, first, duplicate = await asyncio.gather(commerce.refresh(owner, order["order_id"]), notify(), notify())
            assert queried["state"] == "FULFILLED"
            assert first.status_code == duplicate.status_code == 204
            result = await commerce.overview(owner)
            assert result["balance"] == 300
            assert [entry["delta"] for entry in result["ledger"]] == [300]
            await configure(settings, owner, amount=500, points=700)
            next_order = await commerce.create(owner, "POINTS-SMALL")
            assert (next_order["amount_fen"], next_order["points"]) == (500, 700)
            with pytest.raises(HTTPException, match="PAYMENT_ORDER_MISMATCH"):
                await commerce.settle(WechatPayment(next_order["order_id"].hex, "SUCCESS", 500, "1001"))
            assert (await commerce.order(owner, next_order["order_id"]))["state"] == "WAITING"

    asyncio.run(run())


@pytest.mark.parametrize("state", ["UNPAID", "PAID", "PAID_WHILE_CLOSING", "POINTS_CHANGED"])
def test_repriced_checkout_reconciles_old_order_before_issuing_another(owned_database, state):
    async def run():
        billing, settings = repositories(owned_database)
        provider = Provider()
        commerce = ProductCommerce(billing, settings, provider)
        async with fixture_admin(owned_database) as admin:
            owner = await seed_account(admin)
            await configure(settings, owner, amount=990, points=10_000)
            old = await commerce.create(owner, "POINTS-SMALL")
            old_id = old["order_id"]
            if state == "PAID":
                provider.orders[old_id.hex] = WechatPayment(old_id.hex, "SUCCESS", 990, "4991")
            if state == "PAID_WHILE_CLOSING":
                async def close_after_payment(trade_no):
                    provider.orders[trade_no] = WechatPayment(trade_no, "SUCCESS", 990, "4992")
                    raise WechatPayError("WECHAT_PAY_REJECTED")

                provider.close = close_after_payment

            amount = 990 if state == "POINTS_CHANGED" else 90
            await configure(settings, owner, amount=amount, points=12_000)
            if state in ("PAID", "PAID_WHILE_CLOSING"):
                result = await commerce.create(owner, "POINTS-SMALL")
                assert result["order_id"] == old_id and result["state"] == "FULFILLED"
                assert not provider.closed and provider.created == [(old_id.hex, 990)]
                assert (await commerce.overview(owner))["balance"] == 10_000
            else:
                new, concurrent = await asyncio.gather(*(commerce.create(owner, "POINTS-SMALL") for _ in range(2)))
                assert new["order_id"] != old_id and concurrent["order_id"] == new["order_id"]
                assert (new["amount_fen"], new["points"]) == (amount, 12_000)
                assert provider.closed == [old_id.hex]
                assert provider.created == [(old_id.hex, 990), (new["order_id"].hex, amount)]
                previous = await commerce.order(owner, old_id)
                assert (previous["state"], previous["amount_fen"], previous["points"], previous["code_url"]) == (
                    "CLOSED", 990, 10_000, None,
                )

    asyncio.run(run())


def test_both_oem_editions_and_expired_waiting_orders(owned_database):
    async def run():
        billing, settings = repositories(owned_database)
        provider = Provider()
        commerce = ProductCommerce(billing, settings, provider)
        async with fixture_admin(owned_database) as admin:
            owner = await seed_account(admin)
            await configure(settings, owner)
            old_order = await commerce.create(owner, "PERSONAL")
            preserved = await commerce.create(owner, "PERSONAL")
            assert preserved["order_id"] == old_order["order_id"]
            assert preserved["amount_fen"] == 98_000
            await admin.execute("UPDATE public.product_payment_order SET expires_at=now() WHERE order_id=$1",
                                old_order["order_id"])
            await configure(settings, owner, personal_price=98_123, team_price=398_234)
            personal = await commerce.create(owner, "PERSONAL")
            assert personal["order_id"] != old_order["order_id"]
            assert provider.closed == [old_order["order_id"].hex]
            assert (await commerce.order(owner, old_order["order_id"]))["state"] == "CLOSED"
            team = await commerce.create(owner, "TEAM")
            await admin.execute("UPDATE public.product_payment_order SET expires_at=now() WHERE order_id=$1",
                                team["order_id"])
            for order, amount, transaction in ((personal, 98_123, "2001"), (team, 398_234, "2002")):
                assert order["amount_fen"] == amount and order["oem_bonus_points"] == 50_000
                number = order["order_id"].hex
                provider.orders[number] = WechatPayment(number, "SUCCESS", amount, transaction)
                paid, competing = await asyncio.gather(
                    commerce.refresh(owner, order["order_id"]), commerce.create(owner, order["sku"]),
                    return_exceptions=True,
                )
                assert not isinstance(paid, Exception)
                assert paid["state"] == "FULFILLED"
                if isinstance(competing, HTTPException):
                    assert competing.detail == "OEM_EDITION_ALREADY_OWNED"
                else:
                    assert competing["order_id"] == order["order_id"]
            result = await commerce.overview(owner)
            assert {grant["edition"] for grant in result["grants"]} == {"PERSONAL", "TEAM"}
            assert len({grant["organizationId"] for grant in result["grants"]}) == 2
            assert result["balance"] == 100_000
            assert [entry["delta"] for entry in result["ledger"]] == [50_000, 50_000]
            assert provider.closed == [old_order["order_id"].hex]
            for edition in ("PERSONAL", "TEAM"):
                with pytest.raises(HTTPException, match="OEM_EDITION_ALREADY_OWNED"):
                    await commerce.create(owner, edition)

    asyncio.run(run())


def test_admin_summary_reports_points_and_cash_for_live_wallets(owned_database):
    async def run():
        billing, settings = repositories(owned_database)
        commerce = ProductCommerce(billing, settings, Provider(), funds_enabled=True)
        access = SimpleNamespace(require=AsyncMock(), require_platform_administrator=AsyncMock())
        app = FastAPI()
        app.include_router(create_billing_router(billing, access))
        async with fixture_admin(owned_database) as admin:
            funded = await seed_account(admin)
            empty = await seed_account(admin)
            await admin.execute("INSERT INTO public.product_wallet VALUES ($1, 1750)", funded)
            await admin.execute(
                """
                INSERT INTO public.product_wallet_hold(receipt_id, user_id, reserved_points, expires_at, released_at)
                VALUES ($1, $4, 50, now() - interval '1 hour', NULL),
                       ($2, $4, 20, now() + interval '1 hour', NULL),
                       ($3, $4, 10, now() - interval '1 hour', now())
                """, uuid4(), uuid4(), uuid4(), funded,
            )
            prepaid, settled, pending = uuid4(), uuid4(), uuid4()
            await admin.executemany(
                """
                INSERT INTO public.product_payment_order
                    (order_id, user_id, sku, kind, amount_fen, points, state, transaction_id, expires_at, paid_at)
                VALUES ($1, $2, $3, $4, $5, $6, 'FULFILLED', $7, now(), now())
                """,
                [(prepaid, funded, "CASH_TOPUP", "CASH_TOPUP", 1300, 0, prepaid.hex),
                 (settled, empty, "POINTS", "POINTS", 3000, 1, settled.hex),
                 (pending, empty, "POINTS", "POINTS", 4000, 1, pending.hex)],
            )
            await admin.execute("INSERT INTO public.product_prepaid_credit(order_id,user_id,amount_fen) VALUES ($1,$2,1300)",
                                prepaid, funded)
            await admin.execute(
                "INSERT INTO public.product_verified_refund(order_id,refund_number,amount_fen,recorded_by) VALUES ($1,'fixture',66,$2)",
                prepaid, funded,
            )
            await admin.execute("INSERT INTO public.product_referral_invite(referrer_id) VALUES ($1)", funded)
            await admin.execute(
                """
                INSERT INTO public.product_promotion_credit(order_id,referrer_id,basis_fen,rate_bps,amount_fen,available_at)
                VALUES ($1,$3,3000,1000,300,now()), ($2,$3,4000,1000,400,now() + interval '1 day')
                """, settled, pending, funded,
            )
            await admin.execute(
                "INSERT INTO public.product_promotion_withdrawal(request_id,user_id,amount_fen) VALUES ($1,$2,50)",
                uuid4(), funded,
            )
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                response = await client.get(
                    "/api/v2/admin/account-management/summary",
                    params={"countryCode": "CN", "userId": [str(funded), str(empty), str(uuid4())]},
                )
            assert response.status_code == 200
            assert {row["userId"]: (row["availablePoints"], row["availableWalletFen"])
                    for row in response.json()["items"]} == {
                str(funded): (1800, 1484), str(empty): (0, 0),
            }
            overview = await commerce.overview(funded, include_funds=True)
            assert overview["balance"] == 1800
            assert overview["funds"]["prepaidFen"] + overview["funds"]["promotionAvailableFen"] == 1484

    asyncio.run(run())


def test_project_input_bundle_permission_and_exactly_once_debit(owned_database):
    async def run():
        billing, settings = repositories(owned_database)
        commerce = ProductCommerce(billing, settings, Provider())
        tokens = {kind: str(i) * 43 for i, kind in enumerate(
            ("registered", "insufficient", "monthly", "lifetime", "expired"), start=1,
        )}
        async with fixture_admin(owned_database) as admin:
            owners = {kind: await seed_account(admin, issue_session=True, session_token=token)
                      for kind, token in tokens.items()}
            await configure(settings, owners["registered"])
            for kind, sku, amount in (("monthly", "PERSONAL_MONTHLY", 990), ("lifetime", "PERSONAL", 98_000),
                                       ("expired", "PERSONAL_MONTHLY", 990)):
                order = await commerce.create(owners[kind], sku)
                await commerce.settle(WechatPayment(order["order_id"].hex, "SUCCESS", amount, uuid4().hex, datetime.now(timezone.utc)))
            await admin.execute(
                "UPDATE public.product_oem_entitlement SET monthly_started_at=now()-interval '40 days',"
                "monthly_expires_at=now()-interval '1 day' WHERE administrator_id=$1", owners["expired"],
            )
            for kind, points in (("registered", 600), ("insufficient", 299), ("expired", 300)):
                await admin.execute(
                    "INSERT INTO public.product_wallet VALUES ($1,$2) ON CONFLICT (user_id)"
                    " DO UPDATE SET available_points=EXCLUDED.available_points", owners[kind], points,
                )
        app = FastAPI()
        app.include_router(create_commerce_router(commerce, AccountService(PostgresAccountRepository(billing.database_url)), None))
        app.include_router(create_billing_router(billing, None))
        base = "/api/v2/account/payment/project-input-export"
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            async def send(kind, request_id, action, max_points=300):
                return await client.post(f"{base}/{request_id}/{action}", headers={
                    "Authorization": "Bearer " + tokens[kind],
                } if kind else {}, **({"json": {"maxPoints": max_points}}
                                      if action == "reserve" and max_points is not None else {}))

            assert (await send(None, uuid4(), "reserve")).status_code == 401
            for maximum in (None, 0):
                changed = await send("registered", uuid4(), "reserve", maximum)
                assert (changed.status_code, changed.json().get("detail")) == (409, "PROJECT_EXPORT_PRICE_CHANGED")
            assert (await commerce.overview(owners["registered"]))["balance"] == 600
            insufficient = await send("insufficient", uuid4(), "reserve")
            assert (insufficient.status_code, insufficient.json()["detail"]) == (402, "SOURCE_POINTS_INSUFFICIENT")
            free_receipt = uuid4()
            for kind, maximum in (("monthly", 0), ("lifetime", 300)):
                before = await commerce.overview(owners[kind])
                free = await send(kind, free_receipt, "reserve", maximum)
                assert free.json() == {"points": 0, "status": "FREE"}
                assert (await commerce.overview(owners[kind]))["balance"] == before["balance"]
            async with fixture_admin(owned_database) as admin:
                await admin.execute(
                    "UPDATE public.product_oem_entitlement SET monthly_started_at=now()-interval '40 days',"
                    "monthly_expires_at=now()-interval '1 day' WHERE administrator_id=$1", owners["monthly"],
                )
            assert (await send("monthly", free_receipt, "reserve", 0)).json() == {"points": 0, "status": "FREE"}
            assert (await send("monthly", free_receipt, "settle")).json() == {"points": 0, "status": "FREE"}
            assert (await send("monthly", uuid4(), "reserve", 0)).status_code == 409
            expired = uuid4()
            assert (await send("expired", expired, "reserve")).json() == {"points": 300, "status": "RESERVED"}
            assert (await send("expired", expired, "cancel")).json()["status"] == "CANCELED"
            assert (await commerce.overview(owners["expired"]))["balance"] == 300

            canceled = uuid4()
            assert (await send("registered", canceled, "reserve")).json()["status"] == "RESERVED"
            assert (await send("registered", canceled, "cancel")).json()["status"] == "CANCELED"
            assert (await send("registered", canceled, "settle")).status_code == 409
            assert (await commerce.overview(owners["registered"]))["balance"] == 600

            receipt = uuid4()
            reserved = await asyncio.gather(*(send("registered", receipt, "reserve") for _ in range(2)))
            assert [item.json() for item in reserved] == [{"points": 300, "status": "RESERVED"}] * 2
            reduced_quote = await send("registered", receipt, "reserve", 0)
            assert (reduced_quote.status_code, reduced_quote.json()["detail"]) == (409, "PROJECT_EXPORT_PRICE_CHANGED")
            assert (await send("insufficient", receipt, "settle")).status_code == 409
            settled = await asyncio.gather(*(send("registered", receipt, "settle") for _ in range(2)))
            assert [item.json() for item in settled] == [{"points": 300, "status": "APPLIED"}] * 2
            assert (await send("registered", receipt, "reserve", 0)).json() == {"points": 300, "status": "APPLIED"}
            overview = await commerce.overview(owners["registered"])
            assert overview["balance"] == 300
            assert [entry["delta"] for entry in overview["ledger"]] == [-300]
            assert (await commerce.overview(owners["insufficient"]))["balance"] == 299
            history = await client.get("/api/v2/account/consumption", headers={
                "Authorization": "Bearer " + tokens["registered"],
            })
            assert history.status_code == 200
            [entry] = history.json()["items"]
            assert (entry["operation"], entry["deductedPoints"], entry["deductedAmountCny"], entry["settlementStatus"]) == (
                "project-input-export", 300, "0.300", "DEBITED",
            )

    asyncio.run(run())


def test_loopback_account_can_use_only_the_explicit_checkout_routes(
    owned_database, tmp_path, monkeypatch, without_project_packs,
):
    async def run():
        billing, settings = repositories(owned_database)
        provider = Provider()
        monkeypatch.setattr(
            "yhcpower_platform.identity_oem.product_commerce.ProductCommerce",
            lambda api_billing, payment_settings, _configured_provider, **options: ProductCommerce(
                api_billing, payment_settings, provider, **options,
            ),
        )
        async with fixture_admin(owned_database) as admin:
            owner = await seed_account(admin, issue_session=True, session_token="c" * 43)
            await configure(settings, owner)
        profile = PROFILES["local"]
        app = create_app(settings=Settings(
            environment="dev", version_manifest_path=tmp_path / "manifest.json", database_url=billing.database_url,
            acceptance_profile="local", acceptance_registry_file=tmp_path / "registry.json",
        ))
        transport = httpx.ASGITransport(app=app, client=(profile.proxy_peer, 54321))
        base = "/api/v2/account/payment/orders"
        headers = {"Authorization": "Bearer " + "c" * 43, "x-yhc-payment-contract": "3"}
        sku = {"sku": "POINTS-SMALL", "channel": "WECHAT"}
        async with httpx.AsyncClient(transport=transport, base_url=profile.origin) as client:
            created = await client.post(base, headers=headers, json=sku)
            assert created.status_code == 200, created.json()
            assert (await client.post(base, json=sku)).status_code == 401
            rejected = await client.post(base, headers={**headers, "Origin": "http://another-host"}, json=sku)
            assert (rejected.status_code, rejected.json()["detail"]) == (403, "ACCOUNT_ORIGIN_REJECTED")
            order = created.json()
            assert order["state"] == "WAITING" and order["qrImage"]
            route = base + "/" + order["id"]
            trade_number = UUID(order["id"]).hex
            provider.orders[trade_number] = WechatPayment(trade_number, "SUCCESS", 200, "synthetic-checkout-1")
            for _ in range(2):
                checked = await client.post(route + "/check", headers=headers)
                assert checked.json()["state"] == "FULFILLED"
            overview = await client.get("/api/v2/account/payment", headers=headers)
            assert overview.json()["balance"] == 300
            blocked = await client.post(route + "/unknown", headers=headers)
            assert (blocked.status_code, blocked.json()["detail"]) == (401, "ACCOUNT_SESSION_REQUIRED")
            export = f"/api/v2/account/payment/project-input-export/{uuid4()}"
            assert (await client.post(export + "/reserve", headers=headers, json={"maxPoints": 300})).json() == {
                "points": 300, "status": "RESERVED",
            }
            assert (await client.post(export + "/settle", headers=headers)).json() == {"points": 300, "status": "APPLIED"}
            assert (await client.get("/api/v2/account/payment", headers=headers)).json()["balance"] == 0

        profile = PROFILES["staging"]
        staging = create_app(settings=Settings(
            environment="staging", version_manifest_path=tmp_path / "manifest.json", database_url=billing.database_url,
            acceptance_profile="staging", acceptance_registry_file=tmp_path / "registry.json",
        ))
        transport = httpx.ASGITransport(app=staging, client=(profile.proxy_peer, 54321))
        async with httpx.AsyncClient(transport=transport, base_url=profile.origin) as client:
            blocked = await client.post(base, headers=headers, json=sku)
            assert (blocked.status_code, blocked.json()["detail"]) == (503, "ACCEPTANCE_REGISTRY_UNAVAILABLE")

    asyncio.run(run())


def test_wallet_reservations_debit_once_release_failure_and_reclaim_expiry(owned_database):
    async def run():
        billing, settings = repositories(owned_database)
        commerce = ProductCommerce(billing, settings, Provider())
        wallet = LiveCommerceWallet(billing, settings)
        async with fixture_admin(owned_database) as admin:
            owner = await seed_account(admin, issue_session=True)
            await configure(settings, owner)
            top_up = await commerce.create(owner, "POINTS-SMALL")
            await commerce.settle(WechatPayment(top_up["order_id"].hex, "SUCCESS", 200, "3001"))
            hold = await wallet.begin_chat(TOKEN)
            assert (await commerce.overview(owner))["balance"] == 0
            with pytest.raises(HTTPException, match="SOURCE_POINTS_INSUFFICIENT") as blocked:
                await wallet.begin_chat(TOKEN)
            assert blocked.value.status_code == 402
            usage = [{"usage": {"prompt_tokens": 1000, "prompt_cache_hit_tokens": 200, "completion_tokens": 400}}]
            await asyncio.gather(*(wallet.finish_chat(hold, usage, delivered=True) for _ in range(2)))
            debited = await commerce.overview(owner)
            assert debited["balance"] == 263
            assert sorted(entry["delta"] for entry in debited["ledger"]) == [-37, 300]
            receipt = await billing.list(owner, delivered_only=True, limit=10, offset=0)
            assert len(receipt) == 1 and receipt[0]["deductedPoints"] == 37
            failed = await wallet.begin_chat(TOKEN)
            await wallet.finish_chat(failed, usage, delivered=False)
            assert (await commerce.overview(owner))["balance"] == 263
            too_expensive = [{"usage": {"prompt_tokens": 0, "completion_tokens": 5000}}]
            rejected = await wallet.begin_chat(TOKEN)
            with pytest.raises(HTTPException, match="SOURCE_POINTS_INSUFFICIENT") as insufficient:
                await wallet.finish_chat(rejected, too_expensive, delivered=True)
            assert insufficient.value.status_code == 402
            assert (await commerce.overview(owner))["balance"] == 263
            overdue = await wallet.begin_chat(TOKEN)
            await admin.execute("UPDATE public.product_wallet_hold SET expires_at=now() WHERE receipt_id=$1", overdue[0])
            # An electricity bill is charged by the same rule and named in the list of charges.
            reopened = await wallet.begin_chat(TOKEN, "bill")
            assert (await commerce.overview(owner))["balance"] == 0
            with pytest.raises(HTTPException, match="BILLING_UNAVAILABLE"):
                await wallet.finish_chat(overdue, usage, delivered=True)
            above_old_limit = [{"usage": {"prompt_tokens": 0, "completion_tokens": 4000}}]
            assert await wallet.finish_chat(reopened, above_old_limit, delivered=True) == 47
            final = await commerce.overview(owner)
            assert final["balance"] == 47
            listed = await billing.list(owner, delivered_only=True, limit=10, offset=0)
            assert sorted(row["operation"] for row in listed) == ["bill", "chat"]
            assert sorted(entry["delta"] for entry in final["ledger"]) == [-216, -37, 300]

    asyncio.run(run())


def test_site_visual_charge_uses_one_reservation_and_replays_a_delivered_result(owned_database):
    async def run():
        billing, settings = repositories(owned_database)
        wallet = LiveCommerceWallet(billing, settings)
        token = uuid4().hex + "s" * 11
        async with fixture_admin(owned_database) as admin:
            owner = await seed_account(admin, issue_session=True, session_token=token)
            await configure(settings, owner)
            old_rule = await billing.rule()
            prices = SiteVisualPrices(
                recognizeCacheHitCnyPerMillion="0.04", recognizeCacheMissCnyPerMillion="2",
                recognizeOutputCnyPerMillion="8", recognizeMaxPoints=80,
                renderModel="doubao-seedream-5-0-flash-260915", renderProviderCny="0.12",
            )
            rule = await billing.update(RuleUpdate(expectedRevision=old_rule.revision, siteVisual=prices), owner)
            assert (await wallet.site_rule()) == rule
            await admin.execute(
                "INSERT INTO public.product_wallet(user_id,available_points) VALUES($1,400) "
                "ON CONFLICT (user_id) DO UPDATE SET available_points=400", owner,
            )

            async def balance():
                return await admin.fetchval("SELECT available_points FROM public.product_wallet WHERE user_id=$1", owner)

            consent = BillingConsent(requestId=str(uuid4()), ruleRevision=rule.revision)
            with pytest.raises(HTTPException, match="AI_SITE_PRICE_CHANGED"):
                await wallet.begin_site(token, "site-render", consent, "render-fixture", rule, model="qwen-image-2.0-pro")
            held = await asyncio.gather(*(
                wallet.begin_site(token, "site-render", consent, "render-fixture", rule, model=prices.renderModel)
                for _ in range(2)
            ), return_exceptions=True)
            hold, = [item for item in held if not isinstance(item, Exception)]
            pending, = [item for item in held if isinstance(item, HTTPException)]
            assert pending.detail == "AI_SITE_REQUEST_PENDING" and await balance() == 160
            output = await wallet.finish_site(hold, [{"generatedImages": 1}], {"image": "render-fixture-output"})
            assert output == {"image": "render-fixture-output", "deductedPoints": 240}
            assert await wallet.begin_site(token, "site-render", consent, "render-fixture", None) == output
            assert await balance() == 160
            with pytest.raises(HTTPException, match="AI_SITE_REQUEST_MISMATCH"):
                await wallet.begin_site(token, "site-render", consent, "different-image", rule)

            recognition = BillingConsent(requestId=str(uuid4()), ruleRevision=rule.revision)
            hold = await wallet.begin_site(token, "site-recognize", recognition, "recognition-fixture", rule)
            assert await balance() == 80
            usage = [{"usage": {"prompt_tokens": 1340, "prompt_cache_hit_tokens": 340, "completion_tokens": 500}}]
            result = await wallet.finish_site(hold, usage, {"status": "no_detection"})
            assert result["deductedPoints"] == 0 and await balance() == 160
            next_request = recognition.model_copy(update={"requestId": str(uuid4())})
            hold = await wallet.begin_site(token, "site-recognize", next_request, "recognition-fixture", rule)
            result = await wallet.finish_site(hold, usage, {"status": "candidate"})
            assert result["deductedPoints"] == 13 and await balance() == 147

            with pytest.raises(HTTPException, match="SOURCE_POINTS_INSUFFICIENT"):
                await wallet.begin_site(token, "site-render", recognition.model_copy(update={"requestId": str(uuid4())}),
                                        "another-image", rule, model=prices.renderModel)
            rows = await billing.list(owner, delivered_only=True, limit=10, offset=0)
            assert {(row["operation"], row["deductedPoints"]) for row in rows} == {
                ("site-render", 240), ("site-recognize", 13),
            }
            updated = await billing.update(RuleUpdate(expectedRevision=rule.revision, multiplier="3"), owner)
            assert updated.siteVisual == prices
    asyncio.run(run())


def test_new_account_receives_one_welcome_credit_after_successful_login(owned_database):
    async def run():
        async with fixture_admin(owned_database) as admin:
            transaction = admin.transaction()
            await transaction.start()
            try:
                new_user = await seed_account(admin, welcome=True)

                async def login(user, password="fixture"):
                    return await admin.fetchval(
                        "SELECT public.product_account_action('login', $1::jsonb)",
                        json.dumps({"userId": str(user), "passwordHash": password, "tokenHash": uuid4().hex * 2}),
                    )

                async def balance(user):
                    return await admin.fetchval(
                        "SELECT available_points FROM public.product_wallet WHERE user_id=$1", user,
                    )

                assert await balance(new_user) is None
                with pytest.raises(asyncpg.RaiseError, match="ACCOUNT_CREDENTIAL_INVALID"):
                    async with admin.transaction():
                        await login(new_user, "wrong")
                assert await balance(new_user) is None
                async with admin.transaction():
                    await admin.execute("SET LOCAL ROLE yhcpower_runtime")
                    assert json.loads(await login(LEGACY_USER))["userId"] == str(LEGACY_USER)
                    assert json.loads(await login(new_user))["userId"] == str(new_user)
                    assert json.loads(await login(new_user))["userId"] == str(new_user)
                    await admin.execute("RESET ROLE")
                assert await balance(LEGACY_USER) is None
                assert await balance(new_user) == 3000
                ledger = await admin.fetch("SELECT delta, order_id FROM public.product_wallet_ledger WHERE user_id=$1", new_user)
                assert [tuple(entry) for entry in ledger] == [(3000, None)]
                assert await admin.fetchval("SELECT count(*) FROM public.product_payment_order WHERE user_id=$1", new_user) == 0
                await admin.execute("INSERT INTO public.payment_settings (revision, settings, welcome_login_points) "
                                    "SELECT max(revision)+1, '{}'::jsonb, 2300 FROM public.payment_settings")
                next_user = await seed_account(admin, welcome=True)
                await login(next_user)
                assert await balance(next_user) == 2300
                assert await balance(new_user) == 3000
            finally:
                await transaction.rollback()

    asyncio.run(run())


@pytest.mark.parametrize(("sku", "price"), [("PERSONAL", 98_000), ("TEAM", 298_000)])
def test_oem_order_funds_the_personal_wallet_once_and_expands_cloud_quota(owned_database, sku, price):
    async def run():
        billing, settings = repositories(owned_database)
        provider = Provider()
        commerce = ProductCommerce(billing, settings, provider)
        async with fixture_admin(owned_database) as admin:
            owner = await seed_account(admin)
            await configure(settings, owner, team_price=298_000)
            await admin.execute("UPDATE public.payment_settings SET team_points=700")
            projects = [uuid4() for _ in range(11)]
            for project in projects[:10]:
                await admin.fetchval(
                    "SELECT public.cloud_project_register_upload($1,$2,$3,100,'H5',NULL)",
                    owner, project, "a" * 64,
                )
            await admin.execute(
                "INSERT INTO public.cloud_project(owner_user_id,local_project_id,source) VALUES($1,$2,'H5')",
                owner, projects[10],
            )
            used, limit = await admin.fetchrow(
                "SELECT state->>'used', state->>'limit' FROM public.cloud_project_upload_state($1) state", owner,
            )
            assert (used, limit) == ("11", "10")
            await admin.fetchval(
                "SELECT public.cloud_project_register_upload($1,$2,$3,100,'H5',$4)",
                owner, projects[0], "b" * 64, "a" * 64,
            )
            with pytest.raises(asyncpg.RaiseError, match="CLOUD_PROJECT_QUOTA_REACHED"):
                await admin.fetchval(
                    "SELECT public.cloud_project_register_upload($1,$2,$3,100,'H5',NULL)",
                    owner, uuid4(), "a" * 64,
                )
            order = await commerce.create(owner, sku)
            assert (order["amount_fen"], order["oem_bonus_points"]) == (price, 50_000)
            assert (await commerce.overview(owner))["balance"] == 0
            payment = WechatPayment(order["order_id"].hex, "SUCCESS", price, "bonus-" + sku)
            await asyncio.gather(commerce.settle(payment), commerce.settle(payment))
            view = await commerce.overview(owner)
            assert view["balance"] == 50_000
            assert [entry["delta"] for entry in view["ledger"]] == [50_000]
            assert [entry["edition"] for entry in view["grants"]] == [sku]
            # What comes with the team edition for the team is kept for it, once, and is not the buyer's own.
            waiting = await admin.fetch("SELECT points,arrived_at FROM public.team_points_waiting WHERE user_id=$1", owner)
            assert [tuple(row) for row in waiting] == ([(700, None)] if sku == "TEAM" else [])
            await admin.execute("UPDATE public.payment_settings SET team_points=0")
            quota = await admin.fetchval("SELECT public.cloud_project_upload_state($1)->>'limit'", owner)
            assert quota == "100"
            assert await admin.fetchval("SELECT count(*) FROM public.cloud_project WHERE owner_user_id=$1", owner) == 11

    asyncio.run(run())


def test_monthly_oem_renews_once_keeps_its_brand_and_expires_cloud_quota(owned_database):
    async def run():
        billing, settings = repositories(owned_database)
        commerce = ProductCommerce(billing, settings, Provider())
        async with fixture_admin(owned_database) as admin:
            owner = await seed_account(admin)
            await configure(settings, owner)

            async def settle(transaction_id, successful_at):
                order = await commerce.create(owner, "PERSONAL_MONTHLY")
                assert order["amount_fen"] == 990 and order["oem_bonus_points"] == 8_000
                payment = WechatPayment(order["order_id"].hex, "SUCCESS", 990, transaction_id, successful_at)
                await asyncio.gather(commerce.settle(payment), commerce.settle(payment))
                return (await commerce.overview(owner))["grants"][0]

            jan = datetime(2031, 1, 31, 7, 30, tzinfo=timezone.utc)
            feb = datetime(2031, 2, 28, 7, 30, tzinfo=timezone.utc)
            first = await settle("93201", jan)
            assert first["expiresAt"] == feb
            assert first["active"]

            assert (await commerce.overview(owner, include_monthly=False))["grants"] == []
            app = FastAPI()
            account_service = AccountService(PostgresAccountRepository(billing.database_url))
            app.include_router(create_oem_brand_router(billing, account_service, None))
            token = "v" * 43
            await admin.execute(
                "INSERT INTO public.product_user_session VALUES($1,$2,now()+interval '1 hour')",
                hashlib.sha256(token.encode()).hexdigest(), owner,
            )
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                authorized = {"Authorization": "Bearer " + token}
                route = f"/api/v2/account/oem/{first['organizationId']}"
                assert (await client.get(route + "/package-access", headers=authorized)).status_code == 404
                assert (await client.get(route + "/brand", headers=authorized)).status_code == 200
            renew = await settle("93202", feb.replace(day=15))
            assert renew["organizationId"] == first["organizationId"]
            assert renew["expiresAt"] == datetime(2031, 3, 31, 7, 30, tzinfo=timezone.utc)
            assert (await commerce.overview(owner))["balance"] == 16_000
            assert await admin.fetchval("SELECT public.cloud_project_upload_state($1)->>'limit'", owner) == "100"

            for _ in range(11):
                await admin.execute(
                    "INSERT INTO public.cloud_project(owner_user_id,local_project_id,source) VALUES($1,$2,'H5')",
                    owner, uuid4(),
                )
            await admin.execute(
                "UPDATE public.product_oem_entitlement SET monthly_started_at=now()-interval '2 months', "
                "monthly_expires_at=now()-interval '1 month' WHERE administrator_id=$1", owner,
            )
            assert not (await commerce.overview(owner))["grants"][0]["active"]
            assert await admin.fetchval("SELECT public.cloud_project_upload_state($1)->>'limit'", owner) == "10"
            assert await admin.fetchval("SELECT count(*) FROM public.cloud_project WHERE owner_user_id=$1", owner) == 11

            new_payment = datetime(2031, 5, 12, 1, 20, tzinfo=timezone.utc)
            resumed = await settle("93203", new_payment)
            assert resumed["organizationId"] == first["organizationId"]
            assert resumed["expiresAt"] == new_payment.replace(month=6)

    asyncio.run(run())


def test_signed_runtime_grant_never_outlives_paid_month(tmp_path):
    from yhcpower_platform.identity_oem.product_oem_brand import BrandSigner

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    path = tmp_path / "runtime.pem"
    path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                       serialization.NoEncryption()))
    path.chmod(0o600)
    issued = datetime(2026, 11, 20, 8, 1, tzinfo=timezone.utc)
    expires = issued.replace(hour=10)
    signed = BrandSigner("staging", path).runtime_envelope(uuid4(), {
        "monthly_expires_at": expires, "organization_id": uuid4(), "display_name": "测试品牌", "logo": b"fixture logo",
        "edition": "PERSONAL_MONTHLY",
    }, issued)
    payload = json.loads(b64decode(signed["descriptor"]))
    assert payload["issuedAt"] == int(issued.timestamp())
    assert payload["validUntil"] == int(expires.timestamp())


def test_switch_only_after_definitive_close_and_award_one_monthly_gift(owned_database):
    async def run():
        billing, settings = repositories(owned_database)
        wechat, alipay = Provider(), Provider()
        commerce = ProductCommerce(billing, settings, wechat, alipay=alipay)
        async with fixture_admin(owned_database) as admin:
            owner = await seed_account(admin)
            await configure(settings, owner)
            first = await commerce.create(owner, "PERSONAL_MONTHLY", channel="WECHAT")
            assert first["channel"] == "WECHAT"
            no = first["order_id"].hex
            wechat.orders[no] = WechatPayment(no, "USERPAYING", None, None)
            with pytest.raises(HTTPException, match="PAYMENT_SWITCH_PENDING"):
                await commerce.create(owner, first["sku"], channel="ALIPAY", replace_order_id=first["order_id"])
            assert not alipay.created

            settings_before = await settings.read()
            mutable = settings_before.model_dump(exclude={"revision"})
            changed = await settings.update(PaymentSettingsUpdate(
                **{**mutable, "personalOemMonthlyPriceFen": 1234, "personalOemMonthlyBonusPoints": 6000},
                expectedRevision=settings_before.revision,
            ), owner)
            await settings.update(PaymentSettingsUpdate(
                **{key: value for key, value in mutable.items()
                   if key not in ("personalOemMonthlyPriceFen", "personalOemMonthlyBonusPoints")},
                expectedRevision=changed.revision,
            ), owner)
            refreshed = await settings.read()
            assert (refreshed.personalOemMonthlyPriceFen, refreshed.personalOemMonthlyBonusPoints) == (1234, 6000)

            wechat.orders[no] = WechatPayment(no, "NOTPAY", None, None)
            switched = await commerce.create(owner, first["sku"], channel="ALIPAY", replace_order_id=first["order_id"])
            assert wechat.closed == [no] and switched["channel"] == "ALIPAY"
            assert switched["order_id"] != first["order_id"]
            assert (switched["amount_fen"], switched["oem_bonus_points"]) == (990, 8_000)
            assert not alipay.created
            await commerce.open_alipay_checkout(owner, switched["order_id"])
            txn = WechatPayment(switched["order_id"].hex, "SUCCESS", 990, "80321", datetime.now(timezone.utc))
            with pytest.raises(HTTPException, match="PAYMENT_ORDER_MISMATCH"):
                await commerce.settle(txn, channel="WECHAT")
            await asyncio.gather(commerce.settle(txn, channel="ALIPAY"), commerce.settle(txn, channel="ALIPAY"))
            view = await commerce.overview(owner)
            assert view["balance"] == 8_000 and len(view["ledger"]) == 1
            assert view["channels"] == {"WECHAT": True, "ALIPAY": True}
            settled = await commerce.create(owner, first["sku"], channel="WECHAT", replace_order_id=switched["order_id"])
            assert settled["state"] == "FULFILLED" and len(wechat.created) == 1
            new = await commerce.create(owner, first["sku"], channel="WECHAT")
            assert (new["amount_fen"], new["oem_bonus_points"]) == (1234, 6000)

    asyncio.run(run())


def test_unqueryable_alipay_checkout_requires_definitive_close(owned_database):
    class DeferredTrade(WebPayProvider):
        allow_close = False

        async def close(self, trade_no):
            if not self.allow_close:
                self.closed.append(trade_no)
                raise WechatPayError("WECHAT_PAY_ORDER_NOT_FOUND")
            await super().close(trade_no)

    async def run():
        billing, settings = repositories(owned_database)
        wechat, alipay = Provider(), DeferredTrade()
        commerce = ProductCommerce(billing, settings, wechat, alipay=alipay)
        async with fixture_admin(owned_database) as admin:
            owner = await seed_account(admin)
            await configure(settings, owner)
            initial = await commerce.create(owner, "PERSONAL_MONTHLY", channel="ALIPAY")
            identity = initial["order_id"]
            assert await commerce.open_alipay_checkout(owner, identity) == alipay.url
            for _ in range(2):
                with pytest.raises(HTTPException, match="PAYMENT_SWITCH_PENDING"):
                    await commerce.create(owner, initial["sku"], channel="WECHAT", replace_order_id=identity)
                assert (await commerce.order(owner, identity))["state"] == "WAITING"
            assert len(alipay.closed) == 2 and not wechat.created
            alipay.allow_close = True
            switched = await commerce.create(owner, initial["sku"], channel="WECHAT", replace_order_id=identity)
            assert (await commerce.order(owner, identity))["state"] == "CLOSED"
            assert switched["channel"] == "WECHAT" and len(wechat.created) == 1

    asyncio.run(run())


def test_desktop_web_checkout_requires_owner_and_new_contract_and_settles_once(owned_database):
    async def run():
        billing, settings = repositories(owned_database)
        wechat, alipay = Provider(), WebPayProvider()
        commerce = ProductCommerce(billing, settings, wechat, alipay=alipay)
        app = FastAPI()
        accounts = AccountService(PostgresAccountRepository(billing.database_url))
        app.include_router(create_commerce_router(commerce, accounts, None))
        base = "/api/v2/account/payment"
        headers = {"Authorization": "Bearer " + "a" * 43, "x-yhc-payment-contract": "3", "x-yhc-oem-contract": "2"}
        older = {**headers, "x-yhc-payment-contract": "2"}
        outsider = {**headers, "Authorization": "Bearer " + "b" * 43}
        async with fixture_admin(owned_database) as admin:
            owner, other = await seed_account(admin), await seed_account(admin)
            for user_id, token in ((owner, "a"*43), (other, "b"*43)):
                await admin.execute(
                    "INSERT INTO public.product_user_session VALUES($1,$2,now()+interval '1 hour')",
                    hashlib.sha256(token.encode()).hexdigest(), user_id,
                )
            await configure(settings, owner)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            def order(user_headers):
                return client.post(base + "/orders", headers=user_headers, json={"sku": "POINTS-SMALL", "channel": "ALIPAY"})

            assert (await client.get(base, headers=older)).json()["channels"] == {"WECHAT": True, "ALIPAY": False}
            assert (await order(older)).status_code == 422
            created = await order(headers)
            assert created.status_code == 200
            view = created.json()
            assert view["checkoutReady"] and view["qrImage"] is None and not alipay.created
            route = base + "/orders/" + view["id"]
            assert (await client.post(route + "/open", headers=outsider)).status_code == 404
            assert (await client.post(route + "/open", headers=older)).status_code == 422
            launched = await client.post(route + "/open", headers=headers)
            assert launched.json() == {"checkoutUrl": alipay.url}
            assert launched.headers["cache-control"] == "no-store"
            number, amount = alipay.created[0]
            assert number == UUID(view["id"]).hex and amount == 200
            payload = {"trade_no": number, "state": "SUCCESS", "amount_fen": 200, "transaction_id": "30199"}
            replies = await asyncio.gather(*(client.post(
                ALIPAY_NOTIFY_PATH, headers={"X-Synthetic-Callback": "1"}, json=payload,
            ) for _ in range(2)))
            assert all(response.text == "success" for response in replies)
            assert (await client.post(route + "/open", headers=headers)).status_code == 409
            checked = (await client.post(route + "/check", headers=headers)).json()
            assert checked["state"] == "FULFILLED" and not checked["checkoutReady"]
            overview = (await client.get(base, headers=headers)).json()
            assert overview["balance"] == 300 and len(overview["ledger"]) == 1

            unopened = (await order(headers)).json()
            new_order = await client.post(base + "/orders", headers=headers, json={
                "sku": "POINTS-SMALL", "channel": "WECHAT", "replaceOrderId": unopened["id"],
            })
            assert new_order.status_code == 200 and new_order.json()["channel"] == "WECHAT"
            assert len(alipay.created) == 1 and not alipay.closed

    asyncio.run(run())


def test_prepaid_top_up_uses_provider_amount_and_credits_exactly_once(owned_database):
    async def run():
        admin = await asyncpg.connect(owned_database)
        try:
            owner = await seed_account(admin)
            billing, settings = repositories(owned_database)
            await configure(settings, owner)
            provider = Provider()
            commerce = ProductCommerce(billing, settings, provider, funds_enabled=True)
            for sku in ("CASH-99", "CASH-300001", "CASH-00100"):
                with pytest.raises(HTTPException) as failure:
                    await commerce.create(owner, sku, channel="WECHAT", include_funds=True)
                assert failure.value.detail == "PAYMENT_OFFER_UNAVAILABLE"
            with pytest.raises(HTTPException) as failure:
                await commerce.create(owner, "CASH-5000", channel="WECHAT")
            assert failure.value.detail == "PAYMENT_OFFER_UNAVAILABLE"

            order = await commerce.create(owner, "CASH-5012", channel="WECHAT", include_funds=True)
            pending = await commerce.overview(owner, include_funds=True)
            assert pending["funds"]["prepaidFen"] == 0
            assert order["kind"] == "CASH_TOPUP" and order["amount_fen"] == 5012
            tx = uuid4().hex
            paid_at = datetime.now(timezone.utc)
            with pytest.raises(HTTPException) as failure:
                await commerce.settle(WechatPayment(order["order_id"].hex, "SUCCESS", 5000, tx, paid_at))
            assert failure.value.detail == "PAYMENT_ORDER_MISMATCH"
            accepted = WechatPayment(order["order_id"].hex, "SUCCESS", 5012, tx, paid_at)
            await asyncio.gather(commerce.settle(accepted), commerce.settle(accepted))
            view = await commerce.overview(owner, include_funds=True)
            assert view["funds"]["prepaidFen"] == 5012
            assert not view["balance"]
            older = await commerce.overview(owner)
            assert "funds" not in older and older["orders"] == []
        finally:
            await admin.close()

    asyncio.run(run())


@pytest.mark.parametrize("environment,flag,available", [
    ("staging", "1", True), ("production", "1", True), ("dev", "1", False),
    ("staging", None, False), ("production", None, False),
])
def test_wechat_wallet_release_flag_is_explicit_and_does_not_require_alipay(
    owned_database, tmp_path, monkeypatch, without_project_packs, environment, flag, available,
):
    for name in ("YHCPOWER_ENABLE_ACCOUNT_FUNDS", "YHCPOWER_ENABLE_WECHAT_WALLET_RECHARGE",
                 "YHCPOWER_WECHAT_PAY_CONFIG_FILE", "YHCPOWER_ALIPAY_PAY_CONFIG_FILE"):
        monkeypatch.delenv(name, raising=False)
    if flag is not None:
        monkeypatch.setenv("YHCPOWER_ENABLE_WECHAT_WALLET_RECHARGE", flag)

    async def run():
        token = uuid4().hex + "r" * 11
        billing, settings = repositories(owned_database)
        async with fixture_admin(owned_database) as admin:
            owner = await seed_account(admin)
            await admin.execute(
                "INSERT INTO public.product_user_session VALUES($1,$2,now()+interval '1 hour')",
                hashlib.sha256(token.encode()).hexdigest(), owner,
            )
            await configure(settings, owner)
        app = create_app(settings=Settings(
            environment=environment, version_manifest_path=tmp_path / "version.json",
            database_url=billing.database_url,
        ))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get("/api/v2/account/payment", headers={
                "Authorization": "Bearer " + token, "x-yhc-account-funds-contract": "1",
                "x-yhc-payment-contract": "3",
            })
        assert response.status_code == 200
        data = response.json()
        assert ("funds" in data) == available
        if available:
            assert data["funds"] == {
                "prepaidFen": 0, "rechargeEnabled": False, "balanceEnabled": True, "promotionEnabled": False,
            }

    asyncio.run(run())


def test_wechat_only_wallet_topup_spend_and_verified_refund(owned_database):
    async def run():
        billing, settings = repositories(owned_database)
        wechat, alipay = Provider(), WebPayProvider()
        commerce = ProductCommerce(billing, settings, wechat, alipay=alipay, wechat_wallet_recharge_enabled=True)
        accounts = AccountService(PostgresAccountRepository(billing.database_url))
        app = FastAPI()
        app.include_router(create_commerce_router(commerce, accounts, None))
        base = "/api/v2/account/payment"
        token = uuid4().hex + "p" * 11
        headers = {"Authorization": "Bearer " + token, "x-yhc-payment-contract": "3",
                   "x-yhc-account-funds-contract": "1"}
        contractless = {key: value for key, value in headers.items() if key != "x-yhc-account-funds-contract"}
        async with fixture_admin(owned_database) as admin:
            owner, referrer = await seed_account(admin), await seed_account(admin)
            await admin.execute(
                "INSERT INTO public.product_user_session VALUES($1,$2,now()+interval '1 hour')",
                hashlib.sha256(token.encode()).hexdigest(), owner,
            )
            await configure(settings, owner, amount=300, points=900)
            await admin.execute("INSERT INTO public.product_referral_invite(referrer_id) VALUES($1)", referrer)
            await admin.execute(
                "INSERT INTO public.product_referral_binding(referred_id,referrer_id) VALUES($1,$2)", owner, referrer,
            )
            assert await accounts.repository.record_verified_phone(
                referrer, "136" + str(referrer.int % 100_000_000).zfill(8),
            )

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.post(base + "/orders", json={"sku": "CASH-500"})).status_code == 401
            assert (await client.post(base + "/orders", headers=contractless, json={"sku": "CASH-500"})).status_code == 422
            assert "funds" not in (await client.get(base, headers=contractless)).json()
            overview = (await client.get(base, headers=headers)).json()
            assert overview["channels"] == {"WECHAT": True, "ALIPAY": True}
            assert overview["funds"] == {
                "prepaidFen": 0, "rechargeEnabled": True, "balanceEnabled": True, "promotionEnabled": False,
            }
            for sku in ("CASH-99", "CASH-300001", "CASH-00100"):
                assert (await client.post(base + "/orders", headers=headers, json={"sku": sku})).status_code == 422
            denied = await client.post(base + "/orders", headers=headers, json={"sku": "CASH-500", "channel": "ALIPAY"})
            assert denied.status_code == 422 and denied.json()["detail"] == "PAYMENT_CHANNEL_UNAVAILABLE"
            assert (await client.post(base + "/promotion-link", headers=headers)).status_code == 503
            assert (await client.post(base + "/withdrawals", headers=headers,
                                      json={"requestId": str(uuid4()), "amountFen": 1})).status_code == 503
            normal_alipay = await client.post(base + "/orders", headers=headers, json={"sku": "TEAM", "channel": "ALIPAY"})
            assert normal_alipay.status_code == 200 and normal_alipay.json()["checkoutReady"] is True

            for valid_sku in ("CASH-100", "CASH-300000"):
                boundary = await client.post(base + "/orders", headers=headers, json={"sku": valid_sku})
                assert boundary.status_code == 200 and boundary.json()["qrImage"]
            created = await client.post(base + "/orders", headers=headers, json={"sku": "CASH-500"})
            assert created.status_code == 200
            order = created.json()
            assert order["channel"] == "WECHAT" and order["qrImage"] and not order["checkoutReady"]
            identity = UUID(order["id"])
            payload = {"trade_no": identity.hex, "state": "SUCCESS", "amount_fen": 500,
                       "transaction_id": uuid4().hex}
            notification = {"X-Synthetic-Callback": "1"}
            wrong_channel = await client.post(ALIPAY_NOTIFY_PATH, json=payload, headers=notification)
            assert wrong_channel.status_code == 422
            replies = await asyncio.gather(*(client.post(NOTIFY_PATH, json=payload, headers=notification) for _ in range(2)))
            assert [response.status_code for response in replies] == [204, 204]
            assert (await client.get(base, headers=headers)).json()["funds"]["prepaidFen"] == 500

            quote = {"sku": "POINTS-SMALL", "channel": "BALANCE",
                     "balance": {"requestId": str(uuid4()), "amountFen": 300, "points": 900}}
            replies = await asyncio.gather(*(client.post(base + "/orders", json=quote, headers=headers) for _ in range(2)))
            assert [response.status_code for response in replies] == [200, 200]
            assert all(response.json()["id"] == quote["balance"]["requestId"] for response in replies)

            refund = RefundReconciliation(orderId=identity, refundNumber="verified-cash-refund")
            with pytest.raises(HTTPException) as failure:
                await commerce.reconcile_refund(refund, referrer)
            assert failure.value.detail == "PAYMENT_REFUND_NOT_CONFIRMED"
            wechat.refunded[refund.refundNumber, identity.hex] = 100
            assert await commerce.reconcile_refund(refund, referrer) == {"amountFen": 100}
            assert await commerce.reconcile_refund(refund, referrer) == {"amountFen": 100}
            view = (await client.get(base, headers=headers)).json()
            assert view["funds"]["prepaidFen"] == 100 and view["balance"] == 900
            quote["balance"]["requestId"] = str(uuid4())
            exhausted = await client.post(base + "/orders", json=quote, headers=headers)
            assert exhausted.status_code == 409 and exhausted.json()["detail"] == "PAYMENT_BALANCE_INSUFFICIENT"
            async with fixture_admin(owned_database) as admin:
                assert not await admin.fetchval(
                    "SELECT 1 FROM public.product_promotion_credit WHERE referrer_id=$1", referrer,
                )

        alipay_only = ProductCommerce(billing, settings, None, alipay=alipay, wechat_wallet_recharge_enabled=True)
        overview = await alipay_only.overview(owner, include_funds=True)
        assert overview["channels"] == {"WECHAT": False, "ALIPAY": True}
        assert overview["funds"]["rechargeEnabled"] is False
        with pytest.raises(HTTPException) as failure:
            await alipay_only.create(owner, "CASH-200", include_funds=True)
        assert failure.value.detail == "PAYMENT_CHANNEL_UNAVAILABLE"

    asyncio.run(run())


def test_prepaid_checkout_fulfils_once_and_preserves_the_source_order(owned_database):
    async def run():
        admin = await asyncpg.connect(owned_database)
        try:
            owner = await seed_account(admin)
            billing, settings = repositories(owned_database)
            await configure(settings, owner, amount=300, points=900)
            commerce = ProductCommerce(billing, settings, Provider(), funds_enabled=True)
            topup = await commerce.create(owner, "CASH-500", include_funds=True)
            await commerce.settle(WechatPayment(
                topup["order_id"].hex, "SUCCESS", 500, uuid4().hex, datetime.now(timezone.utc),
            ))
            quote = BalanceQuote(requestId=uuid4(), amountFen=300, points=900)
            orders = await asyncio.gather(*[commerce.purchase_balance(owner, "POINTS-SMALL", quote) for _ in range(2)])
            assert [order["order_id"] for order in orders] == [quote.requestId] * 2
            view = await commerce.overview(owner, include_funds=True)
            assert view["funds"]["prepaidFen"] == 200 and view["balance"] == 900
            assert await admin.fetchval(
                "SELECT amount_fen FROM public.product_prepaid_spend WHERE purchase_id=$1 AND credit_id=$2",
                quote.requestId, topup["order_id"],
            ) == 300
            with pytest.raises(HTTPException) as failure:
                await commerce.purchase_balance(owner, "POINTS-SMALL", quote.model_copy(update={"requestId": uuid4()}))
            assert failure.value.detail == "PAYMENT_BALANCE_INSUFFICIENT"
            older = await commerce.overview(owner)
            assert older["orders"] == []
        finally:
            await admin.close()

    asyncio.run(run())


def test_verified_promoter_owns_first_registration_and_reward_excludes_promotion_spend(owned_database):
    async def run():
        admin = await asyncpg.connect(owned_database)
        try:
            login_token = uuid4().hex + "t" * 11
            owner = await seed_account(admin, issue_session=True, welcome=True, session_token=login_token)
            billing, settings = repositories(owned_database)
            await configure(settings, owner, amount=300, points=900)
            provider = Provider()
            root = "https://sandbox.example.test/invite"
            commerce = ProductCommerce(billing, settings, provider, funds_enabled=True, invite_root=root)
            points_only = ProductCommerce(billing, settings, provider, invite_root=root)
            with pytest.raises(HTTPException) as failure:
                await commerce.create_promotion_link(owner)
            assert failure.value.detail == "PROMOTION_PHONE_REQUIRED"
            repo = PostgresAccountRepository(billing.database_url)
            assert await repo.record_verified_phone(owner, "139" + str(owner.int % 100_000_000).zfill(8))
            assert not await repo.record_verified_phone(owner, "137" + str(owner.int % 100_000_000).zfill(8))
            link = await commerce.create_promotion_link(owner)
            assert await commerce.create_promotion_link(owner) == link
            assert await points_only.create_promotion_link(owner) == link
            points_view = (await points_only.overview(owner, include_funds=True))["funds"]
            assert points_view["inviteRewardPoints"] == 2000 and points_view["inviteUrl"] == link["inviteUrl"]
            assert not points_view["promotionEnabled"] and not points_view["balanceEnabled"]

            wallet = LiveCommerceWallet(billing, settings)
            rule = await billing.rule()
            await billing.update(RuleUpdate(
                expectedRevision=rule.revision, outputCnyPerMillion="30.00", multiplier="2",
            ), owner)
            hold = await wallet.begin_chat(login_token)
            assert await wallet.finish_chat(
                hold, [{"usage": {"prompt_tokens": 0, "completion_tokens": 10000}}], delivered=True,
            ) == 2400

            other = await seed_account(admin)
            assert await repo.record_verified_phone(other, "138" + str(other.int % 100_000_000).zfill(8))
            other_link = await commerce.create_promotion_link(other)
            login = StagingWechatLoginRepository(billing.database_url)
            open_id = "fake-promo-" + uuid4().hex
            first_user = None
            for invite in (link, other_link):
                code = UUID(invite["inviteUrl"].rsplit("/", 1)[1])
                challenge = uuid4().hex
                await login.call("start", {"id": challenge, "proof": "desktop-proof"})
                assert await login.attach_invite(challenge, code) == challenge
                await admin.execute(
                    "UPDATE public.staging_wechat_login SET mobile_hash=$2,app_id=$3,open_id=$4 WHERE id=$1",
                    challenge, "mobile-proof", "wx0000000000000002", open_id,
                )
                assert await login.call("confirm", {
                    "id": challenge, "browser": "mobile-proof", "loginName": "wx-official-" + uuid4().hex[:20],
                    "passwordHash": "scrypt:16384:8:1:" + "a" * 32 + ":" + "a" * 128,
                }) == {"state": "confirmed"}
                user = await admin.fetchval("SELECT user_id FROM public.staging_wechat_login WHERE id=$1", challenge)
                if first_user is None:
                    first_user = user
                assert first_user == user
            assert await admin.fetchval("SELECT referrer_id FROM public.product_referral_binding WHERE referred_id=$1", first_user) == owner
            reward = await commerce.overview(owner, include_funds=True)
            assert reward["balance"] == 4400
            assert sorted((entry["kind"], entry["delta"]) for entry in reward["ledger"]) == [
                ("CONSUMPTION", -600), ("REFERRAL", 2000), ("WELCOME", 3000),
            ]
            assert (await commerce.overview(other))["balance"] == 0
            async with billing.connect() as connection:
                rows = json.loads(await connection.fetchval(
                    "SELECT public.account_management_product_referrals($1, 0)", owner,
                ))
                assert [(row["userId"], row["rewardPoints"]) for row in rows] == [(str(first_user), 2000)]

            async def finish(user, sku, amount, paid_at):
                order = await commerce.create(user, sku, include_funds=True)
                await commerce.settle(WechatPayment(order["order_id"].hex, "SUCCESS", amount, uuid4().hex, paid_at))
                return order["order_id"]

            now = datetime.now(timezone.utc)
            await finish(first_user, "CASH-500", 500, now)
            pending = await finish(first_user, "POINTS-SMALL", 300, now)
            mature = await finish(first_user, "POINTS-SMALL", 300, now - timedelta(days=8))
            view = (await commerce.overview(owner, include_funds=True))["funds"]
            assert view["promotionPendingFen"] == 90 and view["promotionAvailableFen"] == 90
            assert await admin.fetchval("SELECT available_at FROM public.product_promotion_credit WHERE order_id=$1", pending) == now + timedelta(days=7)

            await admin.execute("INSERT INTO public.product_referral_binding(referred_id,referrer_id) VALUES($1,$2)", owner, other)
            await finish(owner, "CASH-220", 220, now)
            quote = BalanceQuote(requestId=uuid4(), amountFen=300, points=900)
            await commerce.purchase_balance(owner, "POINTS-SMALL", quote)
            view = (await commerce.overview(owner, include_funds=True))["funds"]
            assert view["prepaidFen"] == 0 and view["promotionAvailableFen"] == 10
            assert await admin.fetchval(
                "SELECT amount_fen FROM public.product_promotion_spend WHERE purchase_id=$1 AND credit_id=$2",
                quote.requestId, mature,
            ) == 80
            assert (await commerce.overview(other, include_funds=True))["funds"]["promotionPendingFen"] == 66

            withdrawal = WithdrawalRequest(requestId=uuid4(), amountFen=10)
            request = await commerce.submit_withdrawal(owner, withdrawal)
            assert await commerce.submit_withdrawal(owner, withdrawal) == request
            assert (await commerce.overview(owner, include_funds=True))["funds"]["promotionAvailableFen"] == 0
            with pytest.raises(HTTPException) as failure:
                await commerce.submit_withdrawal(owner, withdrawal.model_copy(update={"requestId": uuid4()}))
            assert failure.value.detail == "PAYMENT_BALANCE_INSUFFICIENT"
            await commerce.review_withdrawal(withdrawal.requestId, other, WithdrawalReview(state="REJECTED", note="fixture"))
            assert (await commerce.overview(owner, include_funds=True))["funds"]["promotionAvailableFen"] == 10

            refund = RefundReconciliation(orderId=mature, refundNumber="verified-1")
            with pytest.raises(HTTPException) as failure:
                await commerce.reconcile_refund(refund, other)
            assert failure.value.detail == "PAYMENT_REFUND_NOT_CONFIRMED"
            provider.refunded[refund.refundNumber, mature.hex] = 300
            confirmed = await commerce.reconcile_refund(refund, other)
            assert await commerce.reconcile_refund(refund, other) == confirmed == {"amountFen": 300}
            view = (await commerce.overview(owner, include_funds=True))["funds"]
            assert view["promotionAvailableFen"] == 0 and view["promotionRecoveryFen"] == 80
            await finish(first_user, "POINTS-SMALL", 300, now - timedelta(days=8))
            view = (await commerce.overview(owner, include_funds=True))["funds"]
            assert view["promotionAvailableFen"] == 10 and view["promotionRecoveryFen"] == 0
        finally:
            await admin.close()

    asyncio.run(run())
