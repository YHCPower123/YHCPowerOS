"""One rule for modules and cloud projects: what may be published, what each kind of user gets, and where it is kept."""
import asyncio
from datetime import datetime, timedelta, timezone
import json
import os
from uuid import UUID, uuid4

from fastapi import FastAPI, HTTPException
import httpx
import pytest

from account_access_fixture import add_account_access
from test_product_commerce import MIGRATIONS, fixture_admin, owned_database, repositories, seed_account
from yhcpower_platform.account_access.guard import install_account_access
from yhcpower_platform.account_access.models import MODULES, RULE_KEY, TIERS, default_rule
from yhcpower_platform.account_access.routes import create_account_access_router
from yhcpower_platform.account_access.service import AccountAccessService, evaluate
from yhcpower_platform.admin_staff.policy import Person, refusal
from yhcpower_platform.calculation_rules.models import CalculationRuleError
from yhcpower_platform.calculation_rules.repository import InMemoryCalculationRuleRepository
from yhcpower_platform.calculation_rules.service import CalculationRuleService
from yhcpower_platform.identity_oem.account_service import AccountError
from yhcpower_platform.project_retention import deadline
from yhcpower_platform.temporary_relay import TemporaryRelay

ADMIN = "10000000-0000-4000-8000-000000000001"


class Held:
    """Editions by user, as the entitlement table would answer."""
    def __init__(self, **editions):
        self.editions = editions

    async def active(self, owner):
        return [(edition, None) for edition in self.editions.get(str(owner), [])]


async def published(content=None):
    repository = InMemoryCalculationRuleRepository()
    rules = CalculationRuleService(repository)
    await rules.save("CN", RULE_KEY, content or default_rule(), 0, ADMIN)
    await rules.publish("CN", RULE_KEY, 1, "", ADMIN)
    return repository


def test_migration_publishes_the_same_rule_the_server_describes():
    text = (MIGRATIONS / "000147_account_access.up.sql").read_text(encoding="utf-8")
    first = json.loads(text.split("$rule$")[1])
    # 000150 raises the team limit and adds what more projects cost; the database test below compares the result.
    first["tiers"]["TEAM_OEM"]["projects"] = 300
    # 000159 opens projects on the web after sign-in.
    first["modules"]["project"]["web"] = "signed-in"
    # 000183 adds the map, out of sight until the owner opens it.
    first["modules"]["energy-map"] = {"desktop": "hidden", "web": "hidden"}
    # 000186 adds the project hall in the same way.
    first["modules"]["project-hall"] = {"desktop": "hidden", "web": "hidden"}
    assert first | {key: default_rule()[key] for key in ("addOn", "buildFiles")} == default_rule()
    assert CalculationRuleService.validate(RULE_KEY, first) == default_rule()
    assert CalculationRuleService.validate(RULE_KEY, default_rule()) == default_rule()


def change(path, value):
    content = default_rule()
    target = content
    for step in path[:-1]:
        target = target[step]
    target[path[-1]] = value
    return content


@pytest.mark.parametrize("content,reason", [
    (change(("rules", 1, "levels", "REGISTERED"), "HIDE"), "越高级越少"),
    (change(("rules", 2, "levels", "TEAM_OEM"), "HIDE"), "越高级越少"),
    (change(("modules", "ai-chat", "web"), "everyone"), "需要登录后才能运行"),
    (change(("modules", "finance-tool", "web"), "signed-in"), "在网页端只能展示"),
    (change(("modules", "knowledge", "desktop"), "gone"), "已经删除"),
    (change(("rules", 1, "name"), "所有人可用"), "不能重复"),
])
def test_a_wrong_rule_is_refused_with_its_reason(content, reason):
    with pytest.raises(CalculationRuleError, match=reason):
        CalculationRuleService.validate(RULE_KEY, content)


def test_module_missing_from_the_rule_or_unknown_is_refused():
    content = default_rule()
    del content["modules"]["knowledge"]
    with pytest.raises(CalculationRuleError):
        CalculationRuleService.validate(RULE_KEY, content)
    with pytest.raises(CalculationRuleError):
        CalculationRuleService.validate(RULE_KEY, change(("tiers", "REGISTERED", "keepDays"), 0))


def test_first_rule_keeps_what_each_client_did_before():
    rule = default_rule()
    visitor, member = evaluate(rule, ["VISITOR"], "web"), evaluate(rule, ["REGISTERED"], "web")
    assert visitor["modules"]["ai-chat"] == "VIEW" and visitor["need"]["ai-chat"] == "REGISTERED"
    assert visitor["modules"]["knowledge"] == "USE" and "knowledge" not in visitor["need"]
    assert member["modules"]["pv-simulation-tool"] == "USE"
    # Pages the browser cannot run show their layout to everybody; signing in or paying does not change that.
    assert member["modules"]["iot-operations"] == "VIEW" and member["need"]["iot-operations"] is None
    assert evaluate(rule, ["VISITOR"], "desktop")["modules"]["iot-operations"] == "USE"


def test_several_kinds_of_access_give_the_best_of_each_and_a_newer_module_stays_open():
    async def run():
        content = change(("modules", "optimization-tool", "desktop"), "team-oem")
        content["modules"]["finance-tool"]["desktop"] = "oem"
        content["tiers"]["TEAM_OEM"] = {"projects": 300, "keepDays": 60}
        repository = await published(content)
        user, plain = uuid4(), uuid4()
        service = AccountAccessService(repository, Held(**{str(user): ["PERSONAL_MONTHLY", "TEAM"]}))
        both = await service.current(user, "desktop")
        assert both["tier"] == "TEAM_OEM" and both["modules"]["optimization-tool"] == both["modules"]["finance-tool"] == "USE"
        assert both["ownProjects"] == {"projects": 300, "keepDays": None}
        single = await service.current(plain, "desktop")
        assert single["need"] == {"energy-map": None, "project-hall": None, "optimization-tool": "TEAM_OEM", "finance-tool": "OEM"}
        assert single["ownProjects"] == {"projects": 10, "keepDays": 15}
        visitor = await service.current(None, "web")
        assert visitor["tier"] == "VISITOR" and visitor["ownProjects"] is None
        del content["modules"]["cable-loss"]
        assert evaluate(content, ["VISITOR"], "desktop")["modules"]["cable-loss"] == "USE"
        assert evaluate(content, ["VISITOR"], "web")["modules"]["cable-loss"] == "VIEW"
        empty = await AccountAccessService(InMemoryCalculationRuleRepository(), Held()).current(plain, "desktop")
        assert empty["modules"] == {} and empty["revision"] == 0
    asyncio.run(run())


def test_a_demonstration_account_sees_what_is_hidden_from_everybody_else():
    async def run():
        chosen, other = uuid4(), uuid4()

        async def opened(user):
            return ("project-hall",) if user == chosen else ()
        service = AccountAccessService(await published(), Held(), opened=opened)
        for client in ("desktop", "web"):
            mine = await service.current(chosen, client)
            assert mine["modules"]["project-hall"] == "USE" and "project-hall" not in mine["need"] and mine["modules"]["energy-map"] == "HIDE"
            for user in (other, None):
                assert (await service.current(user, client))["modules"]["project-hall"] == "HIDE"
    asyncio.run(run())


def test_answer_follows_a_new_publication():
    async def run():
        repository, clock = await published(), [0.0]
        service = AccountAccessService(repository, Held(), now=lambda: clock[0])
        assert (await service.current(None, "desktop"))["modules"]["price-library"] == "USE"
        rules = CalculationRuleService(repository)
        await rules.save("CN", RULE_KEY, change(("modules", "price-library", "desktop"), "signed-in"), 2, ADMIN)
        await rules.publish("CN", RULE_KEY, 3, "", ADMIN)
        clock[0] = 6
        answer = await service.current(None, "desktop")
        assert answer["revision"] == 2 and answer["need"]["price-library"] == "REGISTERED"
    asyncio.run(run())


class Accounts:
    def __init__(self, user):
        self.user = user

    async def authenticate(self, request):
        return await self.authenticate_token(request.headers["authorization"][7:])

    async def authenticate_token(self, token):
        if token != "t" * 43:
            raise AccountError("ACCOUNT_SESSION_REQUIRED")
        return {"userId": str(self.user)}


class Gate:
    async def require_platform_administrator(self, request):
        if request.headers.get("x-test-admin") != "1":
            raise HTTPException(403, "ADMIN_REQUIRED")


class Web:
    def __init__(self, user):
        self.user = user

    def read_cookie(self, request, name):
        return request.cookies.get(name)

    def is_catalog_request(self, request):
        return "__Host-yhcpower-web" in request.cookies

    async def current_user(self, request):
        if request.cookies.get("__Host-yhcpower-web") != "w" * 43:
            raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
        return {"userId": str(self.user)}


def test_both_clients_ask_the_same_address_and_the_server_refuses_what_the_rule_refuses():
    async def run():
        user = uuid4()
        content = default_rule()
        content["modules"]["ai-chat"] = {"desktop": "oem", "web": "oem"}
        content["modules"]["rooftop-visual"]["desktop"] = "oem"
        content["modules"]["iot-operations"]["desktop"] = "oem"
        for module in MODULES:
            if module.key.endswith("-simulation-tool") or module.key == "coupling-workspace":
                content["modules"][module.key]["web"] = "oem"
        held = Held()
        service = AccountAccessService(await published(content), held)
        accounts, web, app = Accounts(user), Web(user), FastAPI()
        app.include_router(create_account_access_router(service, accounts, Gate(), web))

        @app.post("/api/v2/ai/chat")
        @app.post("/api/v2/ai/site-render")
        @app.api_route("/api/v2/account/energy-workspace", methods=["GET", "PUT"])
        @app.get("/model/{name}")
        async def reached(name: str = ""):
            return {"reached": True}
        install_account_access(app, service, accounts, web)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://test") as client:
            path = "/api/v2/account/access"
            assert (await client.get(path)).status_code == 422
            assert (await client.get(path + "?client=desktop")).json()["tier"] == "VISITOR"
            signed = {"authorization": "Bearer " + "t" * 43}
            own = await client.get(path + "?client=desktop", headers=signed)
            assert own.json()["tier"] == "REGISTERED" and own.headers["cache-control"] == "private, no-store"
            assert (await client.get(path + "?client=desktop", headers={"authorization": "Bearer " + "x" * 43})).status_code == 401
            cookie = {"cookie": "__Host-yhcpower-web=" + "w" * 43}
            assert (await client.get(path + "?client=web", headers=cookie)).json()["tier"] == "REGISTERED"
            assert (await client.get(path + "?client=web", headers={"cookie": "__Host-yhcpower-web=ended"})).json()["tier"] == "VISITOR"
            desktop = {"x-yhc-consumption-session": "t" * 43}
            async def codes():
                return [(await client.post("/api/v2/ai/chat", headers=desktop)).status_code,
                        (await client.post("/api/v2/ai/site-render", headers=desktop)).status_code,
                        (await client.post("/api/v2/ai/chat", headers=cookie)).status_code,
                        (await client.get("/model/package.zip", headers=cookie)).status_code]
            assert await codes() == [403] * 4
            # Who may only look still reads the enterprises saved before, but saves nothing new.
            energy = "/api/v2/account/energy-workspace"
            assert (await client.get(energy, headers=signed)).status_code == 200
            assert (await client.put(energy, headers=signed)).status_code == 403
            held.editions[str(user)] = ["PERSONAL"]
            assert await codes() == [200] * 4
            assert (await client.put(energy, headers=signed)).status_code == 200
            # Without a sign-in the route itself answers.
            assert (await client.post("/api/v2/ai/chat")).status_code == 200
            assert (await client.get("/api/v2/admin/account-access/modules")).status_code == 403
            listed = (await client.get("/api/v2/admin/account-access/modules", headers={"x-test-admin": "1"})).json()
            assert [row["key"] for row in listed["modules"]] == [module.key for module in MODULES]
            assert (await client.get("/api/v2/admin/cloud-projects")).status_code == 403
            assert (await client.put(f"/api/v2/admin/cloud-projects/{user}/limit", json={"projects": 3})).status_code == 403
    asyncio.run(run())


def test_staff_prepare_the_rule_and_only_the_owner_publishes_or_changes_one_user():
    staff, rules = Person(ADMIN, "运营", roles=("OPERATIONS",)), Person(ADMIN, "规则", roles=("RULES",))
    base = "/api/v2/admin/calculation-rules/ACCOUNT_ACCESS"
    assert refusal(staff, "PUT", base + "/draft") is None and refusal(staff, "GET", "/api/v2/admin/cloud-projects") is None
    assert refusal(staff, "POST", base + "/publish") and refusal(staff, "PUT", f"/api/v2/admin/cloud-projects/{ADMIN}/limit")
    assert refusal(rules, "PUT", base + "/draft") and refusal(rules, "GET", "/api/v2/admin/cloud-projects")


postgres = pytest.mark.skipif(os.getenv("YHC_PRODUCT_COMMERCE_PG") != "1", reason="owned disposable database opt-in")


@postgres
def test_free_projects_end_and_oem_projects_stay(owned_database):
    async def run():
        import asyncpg
        async with fixture_admin(owned_database) as db:
            await add_account_access(db)
            free, late = await seed_account(db), await seed_account(db)
        relay = TemporaryRelay(repositories(owned_database)[0].database_url)

        async def call(name, *args):
            async with relay.connection() as db:
                marks = ",".join(f"${number}" for number in range(1, len(args) + 1))
                value = await db.fetchval(f"SELECT public.{name}({marks})", *args)
                return json.loads(value) if isinstance(value, str) else value

        async def save(owner, project, sha, source="DESKTOP", base=None):
            return await call("cloud_project_save", owner, project, sha * 64, 10, source, base)

        async def admin(query, *args):
            async with fixture_admin(owned_database) as db:
                return await db.execute(query, *args)

        # A project saved from the computer and one from the browser both end after the published number of days.
        desktop, browser = uuid4(), uuid4()
        await save(free, desktop, "a")
        assert (await save(free, browser, "b", "H5"))["used"] == 2
        state = await relay.state(free)
        assert state["retentionDays"] == 15 and {row["source"] for row in state["temporaryProjects"]} == {"DESKTOP", "H5"}
        heads = await relay.heads(free)
        for row in heads:
            created, ends = (datetime.fromisoformat(row[key]) for key in ("created_at", "expires_at"))
            assert ends == deadline(created)
        # The same package again never starts a new period.
        await save(free, desktop, "a")
        assert await relay.heads(free) == heads
        with pytest.raises(asyncpg.RaiseError, match="ALREADY_UPLOADED"):
            await save(free, desktop, "c")
        # After its end the computer's copy may be uploaded again; the browser's version chain may not.
        await admin("UPDATE public.cloud_temporary_version SET created_at=created_at-interval '16 days',expires_at=expires_at-interval '16 days'")
        assert (await call("cloud_project_upload_state", free))["used"] == 0
        again = await save(free, desktop, "a")
        assert again["used"] == 1 and again["uploadedProjectIds"] == [str(desktop)]
        assert datetime.fromisoformat((await relay.heads(free))[0]["expires_at"]) > datetime.now(timezone.utc) + timedelta(days=14)
        with pytest.raises(asyncpg.RaiseError, match="ALREADY_UPLOADED"):
            await save(free, browser, "d", "H5")

        # A limit of one's own comes first and can be taken away again.
        assert await call("cloud_project_set_limit", free, 1) is True
        with pytest.raises(asyncpg.RaiseError, match="QUOTA_REACHED"):
            await save(free, uuid4(), "e")
        found = await call("cloud_project_usage", "", 20, 0)
        assert found["total"] == 1 and found["items"][0] | {"displayName": "", "loginName": ""} == {
            "userId": str(free), "displayName": "", "loginName": "", "used": 1, "temporary": 1, "ending": 0,
            "ownLimit": 1, "limit": 1, "added": 0, "keepDays": 15, "tier": "REGISTERED"}
        assert await call("cloud_project_set_limit", free, None) is True
        assert await call("cloud_project_set_limit", uuid4(), 5) is False

        # Opening OEM keeps what is still there, and later projects have no end.
        await admin("ALTER TABLE public.product_oem_entitlement DISABLE TRIGGER ALL")
        await admin("ALTER TABLE public.product_oem_entitlement ENABLE TRIGGER cloud_project_keep")
        await admin("INSERT INTO public.product_oem_entitlement(organization_id,administrator_id,edition,order_id,monthly_started_at,monthly_expires_at) "
                    "VALUES(gen_random_uuid(),$1,'PERSONAL_MONTHLY',gen_random_uuid(),now(),now()+interval '30 days')", free)
        state = await relay.state(free)
        assert state["temporaryProjects"] == [] and state["retentionDays"] is None
        assert await save(free, uuid4(), "f") | {"uploadedProjectIds": 0} == {"limit": 100, "used": 2, "uploadedProjectIds": 0, "webProjectIds": []}
        # When the month ends the projects stay; only new ones follow the free terms.
        await admin("UPDATE public.product_oem_entitlement SET monthly_started_at=now()-interval '31 days',monthly_expires_at=now()-interval '1 day'")
        assert (await call("cloud_project_upload_state", free)) | {"uploadedProjectIds": 0} == {"limit": 10, "used": 2, "uploadedProjectIds": 0, "webProjectIds": []}
        await save(free, uuid4(), "1")
        assert len(await relay.heads(free)) == 1

        # Publishing long-term storage for registered users keeps their present projects too; shorter terms never cut one.
        await save(late, browser, "2", "H5")
        content = default_rule()
        content["tiers"]["REGISTERED"] = {"projects": 20, "keepDays": None}
        publish = ("WITH added AS (INSERT INTO public.calculation_rule_release(country_code,rule_key,published_revision,content) "
                   "VALUES('CN','ACCOUNT_ACCESS',$1,$2::jsonb) RETURNING 1) SELECT * FROM added")
        for revision, days in ((4, None), (5, 30)):
            content["tiers"]["REGISTERED"]["keepDays"] = days
            await admin(publish, revision, json.dumps(content))
            await admin("UPDATE public.calculation_rule_state SET published_revision=$1,revision=revision+2 WHERE rule_key='ACCOUNT_ACCESS'", revision)
            assert await relay.heads(late) == [] and (await call("cloud_project_upload_state", late))["used"] == 1
        # A kept browser project that gets another version is still kept.
        await save(late, browser, "3", "H5", "2" * 64)
        assert await relay.heads(late) == [] and (await call("cloud_project_upload_state", late))["webProjectIds"] == [str(browser)]
        await save(late, desktop, "4")
        assert (await relay.state(late))["retentionDays"] == 30 and len(await relay.heads(late)) == 1
    asyncio.run(run())
