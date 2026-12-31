"""团队钱包 and 团队知识库 on the real database: who pays, the limits, two at once, and who sees the articles."""
import asyncio
import hashlib
import json
import os
from types import SimpleNamespace
from uuid import UUID, uuid4

from fastapi import FastAPI, HTTPException
import httpx
import pytest

from yhcpower_platform import ai_models
from yhcpower_platform.account_access.service import PostgresEntitlements
from yhcpower_platform.admin_staff.policy import Person, refusal
from yhcpower_platform.build_records import clearing, storage
from yhcpower_platform.commerce_wallet import LiveCommerceWallet
from yhcpower_platform.consumption_billing import PostgresBillingRepository, assess
from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request
from yhcpower_platform.identity_oem.product_commerce import ProductCommerce
from yhcpower_platform.identity_oem.product_web_login import TEAM
from yhcpower_platform.knowledge.repository import PostgresKnowledgeRepository
from yhcpower_platform.knowledge.service import KnowledgeService
from yhcpower_platform.teams import library, wallet as team_wallet
from yhcpower_platform.teams import routes as teams

PG = os.environ.get("YHC_TEAMS_PG")   # owner role, all migrations
ARTICLE = "TEAM-" + str(UUID(int=7))
WAYS = [("GET", "/wallet"), ("PUT", "/wallet"), ("PUT", f"/wallet/members/{UUID(int=7)}"), ("GET", "/knowledge"), ("POST", "/knowledge"),
        *((method, f"/knowledge/{ARTICLE}") for method in ("GET", "PUT", "DELETE")), ("PUT", f"/knowledge/{ARTICLE}/shown"),
        ("POST", f"/knowledge/{ARTICLE}/files"), *((method, f"/knowledge/{ARTICLE}/files/{UUID(int=8)}") for method in ("GET", "DELETE"))]


def test_the_ways_in_are_listed_and_no_others():
    for method, tail in WAYS:
        path = teams.PATH + tail
        assert is_account_consumer_request(SimpleNamespace(method=method, url=SimpleNamespace(path=path))) and TEAM.fullmatch(f"{method} {path}"), (method, tail)
    for method, tail in (("DELETE", "/wallet"), ("POST", "/wallet"), ("GET", f"/wallet/members/{UUID(int=7)}"), ("DELETE", "/knowledge"), ("GET", "/knowledge/search"), ("POST", "/knowledge/search"),
                         ("GET", f"/knowledge/{UUID(int=7)}"), ("GET", f"/knowledge/{ARTICLE}/files"), ("GET", f"/knowledge/{ARTICLE}/../x")):
        path = teams.PATH + tail
        assert not is_account_consumer_request(SimpleNamespace(method=method, url=SimpleNamespace(path=path))) and not TEAM.fullmatch(f"{method} {path}"), (method, tail)


def test_only_the_owner_of_the_admin_enters_points():
    staff, path = Person("2", "运营", roles=frozenset({"OPERATIONS"})), f"/api/v2/admin/teams/{UUID(int=1)}/points"
    assert refusal(staff, "GET", path) is None and refusal(staff, "POST", path) == "ADMIN_OWNER_REQUIRED"


def test_an_article_is_cut_into_passages_that_stand_in_it():
    text = "开头一段。\n\n## 接线\n\n第一段。\n\n第二段。\n\n" + "很长的一句话。" * 400 + "\n\n## 空的\n"
    found = library.passages("TEAM-x", "标题", text)
    assert (found[0]["section"], found[0]["text"]) == ("标题", "开头一段。") and found[1]["text"] == "第一段。\n\n第二段。"
    assert {row["section"] for row in found} == {"标题", "接线"} and all(row["text"] in text and len(row["text"]) <= library.PASSAGE for row in found)
    assert len(library.passages("TEAM-x", "标题", "一段。\n\n" + ("段" * 900 + "\n\n") * 200)) == library.MOST_PASSAGES
    assert library.passages("TEAM-x", "标题", "没有标题的一行")[0]["sources"][0]["title"] == "团队知识库：标题"


class Accounts:
    """Signs in whoever the test names in the header."""
    async def authenticate(self, request):
        return {"userId": request.headers["authorization"]}

    async def require_platform_subject(self, request):
        return {"subject": {"user": {"userId": request.headers["authorization"]}}}


class World:
    """A team edition with its owner, two members and a stranger, all with made-up numbers."""
    def __init__(self, monkeypatch, tmp_path):
        monkeypatch.setenv("YHCPOWER_DATABASE_POOL", "0")
        monkeypatch.setattr(teams, "person_of", lambda request: Person("1", "负责人", owner=True))
        monkeypatch.setenv(storage.FOLDER, str(tmp_path))
        self.runtime = PG.replace("yhcpower_app@", "yhcpower_runtime@", 1)
        self.boss, self.helper, self.worker, self.stranger = self.people = [uuid4() for _ in range(4)]
        self.orders = []
        self.billing = PostgresBillingRepository(self.runtime)

        async def settings():
            return SimpleNamespace(aiDebitEnabled=True)
        self.settings = SimpleNamespace(read=settings)
        self.wallet = LiveCommerceWallet(self.billing, self.settings)
        self.commerce = ProductCommerce(self.billing, self.settings, None)
        self.app = FastAPI()
        self.app.include_router(teams.create_team_router(self.runtime, Accounts()))
        self.app.include_router(teams.create_team_admin_router(self.runtime))
        self.app.include_router(library.create_team_library_router(self.runtime, Accounts()))

    @staticmethod
    def token(person):
        return (person.hex + "t" * 11)[:43]

    @staticmethod
    def by(person):
        return {"Authorization": str(person)}

    async def __aenter__(self):
        import asyncpg
        self.db = await asyncpg.connect(PG)
        for number, person in enumerate(self.people):
            await self.db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,password_hash,status) VALUES($1,$2,$3,'x','ACTIVE')", person, f"s{person.hex[:20]}", f"人{number}")
            await self.db.execute("INSERT INTO product_user_session VALUES($1,$2,now()+interval '1 hour')", hashlib.sha256(self.token(person).encode()).hexdigest(), person)
            await self.own(person, 0)   # Without the points of a first login.
        self.edition = await self.order()
        await self.db.execute("INSERT INTO product_oem_entitlement(organization_id,administrator_id,edition,order_id) VALUES($1,$2,'TEAM',$3)", uuid4(), self.boss, self.edition)
        self.web = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://t")
        return self

    async def order(self):
        order = uuid4()
        self.orders.append(order)
        await self.db.execute("INSERT INTO product_payment_order(order_id,user_id,sku,kind,amount_fen,points,state,expires_at,transaction_id,paid_at) VALUES($1,$2,'TEAM','TEAM',100,0,'FULFILLED',now()+interval '1 hour',$3,now())",
                              order, self.boss, "S" + order.hex)
        return order

    async def __aexit__(self, *_):
        await self.web.aclose()
        for person in (self.boss, self.stranger):
            await self.clear(person)
        await self.db.execute("DELETE FROM product_payment_order WHERE order_id=ANY($1)", self.orders)
        for table in ("product_project_input_export_free_receipt", "product_wallet_ledger", "product_wallet_hold", "consumption_billing_record", "product_wallet", "product_user_session", "product_user_account"):
            await self.db.execute(f"DELETE FROM {table} WHERE user_id=ANY($1)", self.people)
        await self.db.close()

    async def clear(self, owner):
        ours = "(SELECT team_id FROM team_wallet WHERE owner_user_id=$1)"
        for text in (f"DELETE FROM team_article_file WHERE article_id IN (SELECT article_id FROM team_article WHERE team_id IN {ours})", f"DELETE FROM team_article WHERE team_id IN {ours}",
                     f"DELETE FROM team_ledger WHERE team_id IN {ours}", f"DELETE FROM team_wallet_hold WHERE team_id IN {ours}",
                     "DELETE FROM team WHERE owner_user_id=$1", "DELETE FROM team_wallet WHERE owner_user_id=$1", "DELETE FROM team_points_waiting WHERE user_id=$1", "DELETE FROM product_oem_entitlement WHERE administrator_id=$1"):
            await self.db.execute(text, owner)

    async def call(self, person, method, tail, **more):
        return await self.web.request(method, teams.PATH + tail, headers={**self.by(person), **more.pop("headers", {})}, **more)

    async def open(self, *members):
        self.team = UUID((await self.call(self.boss, "POST", "", json={"name": "某某新能源"})).json()["team"]["id"])
        code = (await self.call(self.boss, "POST", "/invites")).json()["invite"]["code"]
        for person in members:
            assert (await self.call(person, "POST", "/join", json={"code": code})).status_code == 200
        return code

    async def enter(self, points, entry=None, note="测试登记"):
        return await self.web.post(f"{teams.ADMIN}/{self.team}/points", json={"entryId": str(entry or uuid4()), "points": points, "note": note})

    async def own(self, person, points=None):
        if points is not None:
            await self.db.execute("INSERT INTO product_wallet(user_id,available_points) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET available_points=$2", person, points)
        return await self.db.fetchval("SELECT available_points FROM product_wallet WHERE user_id=$1", person)

    async def balance(self):
        return await self.db.fetchval("SELECT points FROM team_wallet WHERE team_id=$1", self.team)

    async def limit(self, person, own, limit=None, by=None):
        return await self.call(by or self.boss, "PUT", f"/wallet/members/{person}", json={"own": own, "limit": limit})

    async def ask(self, person, answer=400):
        """One question from its start to its settlement; gives what it cost."""
        calls = [{"usage": {"prompt_tokens": 0, "completion_tokens": answer}}]
        hold = await self.wallet.begin_chat(self.token(person))
        await self.wallet.finish_chat(hold, calls, delivered=True)
        return assess(hold[2], calls, [], delivered=True, operation="chat")["estimatedPoints"]


pytestmark_pg = pytest.mark.skipif(not PG, reason="needs YHC_TEAMS_PG")


@pytestmark_pg
def test_postgres_the_team_pays_first_up_to_the_limit(monkeypatch, tmp_path):
    async def run():
        async with World(monkeypatch, tmp_path) as at:
            await at.open(at.helper, at.worker)
            assert await at.balance() == 0
            # Nothing in either wallet: as before.
            with pytest.raises(HTTPException, match="SOURCE_POINTS_INSUFFICIENT"):
                await at.ask(at.worker)
            # The admin's entry counts once, is written down with its reason, and never takes more than there is.
            entry = uuid4()
            for _ in range(2):
                answer = (await at.enter(10_000, entry)).json()
                assert answer["balance"] == 10_000 and [(row["points"], row["note"], row["staff"]) for row in answer["lines"]] == [(10_000, "测试登记", "负责人")]
            assert (await at.enter(9_000, entry)).json()["detail"] == "TEAM_POINTS_CHANGED"
            assert (await at.enter(-10_001)).json()["detail"] == "TEAM_POINTS_TOO_FEW"
            assert (await at.enter(0)).status_code == 422 and (await at.enter(5, note=" ")).status_code == 422
            # No limit: the team pays all of it, the own points stay.
            await at.own(at.worker, 1_000)
            price = await at.ask(at.worker)
            assert price > 1 and await at.balance() == 10_000 - price and await at.own(at.worker) == 1_000
            line = await at.db.fetchrow("SELECT kind,delta,user_id,user_name,operation FROM team_ledger WHERE team_id=$1 ORDER BY at DESC LIMIT 1", at.team)
            assert tuple(line) == ("SPEND", -price, at.worker, "人2", "chat")
            receipt = (await at.billing.list(at.worker, delivered_only=True, limit=1, offset=0))[0]
            assert (receipt["deductedPoints"], receipt["teamPoints"]) == (price, price)
            # A limit within one question: the team pays up to it, the person the rest; after that only the person.
            assert (await at.limit(at.worker, True, price + 1)).status_code == 200
            await at.ask(at.worker)
            assert await at.balance() == 10_000 - price - 1 and await at.own(at.worker) == 1_000 - (price - 1)
            await at.ask(at.worker)
            assert await at.balance() == 10_000 - price - 1 and await at.own(at.worker) == 1_000 - (2 * price - 1)
            # 0: none of the team's points, although there are some. Others keep theirs.
            await at.call(at.boss, "PUT", "/wallet", json={"limit": 0})
            with pytest.raises(HTTPException, match="SOURCE_POINTS_INSUFFICIENT"):
                await at.ask(at.helper)
            await at.ask(at.boss)
            assert await at.balance() == 10_000 - 2 * price - 1   # The owner has no limit.
            await at.call(at.boss, "PUT", "/wallet", json={"limit": None})
            await at.ask(at.helper)
            # An answer far dearer than what one question sets aside is still paid by the team.
            before = await at.balance()
            dear = await at.ask(at.helper, 40_000)
            assert dear > team_wallet.QUESTION_HOLD and await at.balance() == before - dear
            # A question that brings no answer costs nothing.
            hold = await at.wallet.begin_chat(at.token(at.helper))
            assert await at.balance() == before - dear - team_wallet.QUESTION_HOLD
            await at.wallet.finish_chat(hold, [], delivered=False)
            assert await at.balance() == before - dear
            # The answer never came: the part is given back when its time is over.
            hold = await at.wallet.begin_chat(at.token(at.helper))
            await at.db.execute("UPDATE product_wallet_hold SET expires_at=now() WHERE receipt_id=$1", hold[0])
            await at.db.execute("UPDATE team_wallet_hold SET expires_at=now() WHERE receipt_id=$1", hold[0])
            assert (await at.call(at.boss, "GET", "/wallet")).json()["wallet"]["balance"] == before - dear
            await at.ask(at.boss)
            assert await at.balance() == before - dear - price
            # What a month used is counted from the first of the month, not longer.
            used = (await at.call(at.worker, "GET", "/wallet")).json()["wallet"]["me"]["used"]
            assert used == price + 1
            await at.db.execute("UPDATE team_ledger SET at=at-interval '32 days' WHERE team_id=$1", at.team)
            assert (await at.call(at.worker, "GET", "/wallet")).json()["wallet"]["me"] == {"used": 0, "limit": price + 1, "left": price + 1}
            # The edition of the owner ends: the points wait and everyone pays for themselves.
            await at.db.execute("DELETE FROM product_oem_entitlement WHERE administrator_id=$1", at.boss)
            waiting = await at.balance()
            await at.ask(at.worker)
            assert await at.balance() == waiting
    asyncio.run(run())


@pytestmark_pg
def test_postgres_two_at_once_never_spend_a_point_twice(monkeypatch, tmp_path):
    async def run():
        async with World(monkeypatch, tmp_path) as at:
            await at.open(at.helper, at.worker)
            hold = await at.enter(1)
            assert hold.status_code == 200
            await at.own(at.boss, 1_000)
            await at.limit(at.worker, True, 0)
            # Learn the price from someone's own points.
            await at.own(at.worker, 1_000)
            price = await at.ask(at.worker)
            await at.limit(at.worker, False)
            # The team has enough for two questions and a half; six are asked at once by three people.
            await at.enter(price * 5 // 2 - 1)
            start = await at.balance()
            assert start == price * 5 // 2
            for person in (at.boss, at.helper, at.worker):
                await at.own(person, 1_000)
            calls = [{"usage": {"prompt_tokens": 0, "completion_tokens": 400}}]

            async def ask(person):
                held = await at.wallet.begin_chat(at.token(person))
                await asyncio.sleep(0.02)
                await at.wallet.finish_chat(held, calls, delivered=True)
            for _ in range(2):
                await asyncio.gather(*(ask(person) for person in (at.boss, at.helper, at.worker)))
            left = await at.balance()
            own = sum([await at.own(person) for person in (at.boss, at.helper, at.worker)])
            assert left >= 0 and (start - left) + (3_000 - own) == 6 * price
            assert await at.db.fetchval("SELECT -sum(delta) FROM team_ledger WHERE team_id=$1 AND kind='SPEND'", at.team) == start - left
            assert await at.db.fetchval("SELECT count(*) FROM team_wallet_hold WHERE team_id=$1 AND released_at IS NULL", at.team) == 0
            # A long question of one member leaves the team's points to the others.
            await at.enter(2_000 - left)
            first = await at.wallet.begin_chat(at.token(at.helper))
            assert await at.balance() == 2_000 - team_wallet.QUESTION_HOLD
            await at.ask(at.worker)
            assert await at.balance() == 2_000 - team_wallet.QUESTION_HOLD - price
            # The settlement told twice counts once.
            await asyncio.gather(*(at.wallet.finish_chat(first, calls, delivered=True) for _ in range(2)))
            assert await at.balance() == 2_000 - 2 * price
            # Two entries taking back the same rest: one of them.
            rest = await at.balance()
            taken = await asyncio.gather(*(at.enter(-rest) for _ in range(2)))
            assert sorted(answer.status_code for answer in taken) == [200, 409] and await at.balance() == 0
    asyncio.run(run())


@pytestmark_pg
def test_postgres_who_sees_and_sets_what_in_the_wallet(monkeypatch, tmp_path):
    async def run():
        async with World(monkeypatch, tmp_path) as at:
            await at.open(at.helper, at.worker)
            await at.enter(10_000)
            await at.own(at.worker, 1_000)
            price = await at.ask(at.worker)
            await at.call(at.boss, "PUT", f"/members/{at.helper}", json={"role": "ADMIN"})
            assert (await at.call(at.stranger, "GET", "/wallet")).json()["detail"] == "TEAM_NONE"

            async def holder(request, code):
                return UUID(code)
            at.app.include_router(teams.create_team_mini_router(at.runtime, holder))
            phone = (await at.web.post(teams.MINI_PATH, json={"code": str(at.worker), "action": "read"})).json()
            assert phone["points"] == {"balance": 10_000 - price, "left": None}
            # A member: the balance, the own use and what is left of the limit, nobody else.
            assert (await at.call(at.helper, "PUT", "/wallet", json={"limit": 100_000})).status_code == 200
            mine = (await at.call(at.worker, "GET", "/wallet")).json()["wallet"]
            assert set(mine) == {"balance", "me", "lines"} and mine["me"] == {"used": price, "limit": 100_000, "left": 100_000 - price}
            assert [row["points"] for row in mine["lines"]] == [-price] and "staff" not in mine["lines"][0]
            for method, tail, body in (("PUT", "/wallet", {"limit": 5}), ("PUT", f"/wallet/members/{at.helper}", {"own": False, "limit": None})):
                assert (await at.call(at.worker, method, tail, json=body)).json()["detail"] == "TEAM_NOT_ALLOWED"
            # Who manages sees everyone and all lines, sets members; only the owner sets the managers, nobody the owner.
            all_of_it = (await at.limit(at.worker, True, 50, by=at.helper)).json()["wallet"]
            assert [(row["name"], row["used"], row["limit"], row["ownLimit"]) for row in all_of_it["members"]] == [("人0", 0, None, False), ("人1", 0, 100_000, False), ("人2", price, 50, True)]
            assert all_of_it["defaultLimit"] == 100_000 and [row["kind"] for row in all_of_it["lines"]] == ["SPEND", "ADMIN"]
            assert (await at.limit(at.helper, True, 1, by=at.helper)).json()["detail"] == "TEAM_MEMBER_UNKNOWN"
            assert (await at.limit(at.helper, True, 1)).status_code == 200
            assert (await at.limit(at.boss, True, 1)).json()["detail"] == "TEAM_MEMBER_UNKNOWN"
            assert (await at.limit(at.stranger, True, 1)).json()["detail"] == "TEAM_MEMBER_UNKNOWN"
            for wrong in ({"own": False, "limit": 5}, {"own": True, "limit": -1}, {"limit": 5}):
                assert (await at.call(at.boss, "PUT", f"/wallet/members/{at.worker}", json=wrong)).status_code == 422
            # An own limit can also be "no limit" while the default is one.
            assert [row["limit"] for row in (await at.limit(at.worker, True)).json()["wallet"]["members"]] == [None, 1, None]
            # The admin sees the balance in the list.
            listed = (await at.web.get(teams.ADMIN, params={"search": "某某新能源"})).json()["teams"]
            assert [row["points"] for row in listed if row["id"] == str(at.team)] == [10_000 - price]
            assert (await at.web.get(f"{teams.ADMIN}/{uuid4()}/points")).json()["detail"] == "TEAM_UNKNOWN"
            # Leaving: nothing moves; the person pays alone from then on. The line keeps the name.
            await at.call(at.worker, "DELETE", f"/members/{at.worker}")
            before = await at.balance()
            await at.ask(at.worker)
            assert await at.balance() == before == 10_000 - price
            assert (await at.call(at.worker, "GET", "/wallet")).json()["detail"] == "TEAM_NONE"
            assert "人2" in [row["member"] for row in (await at.call(at.boss, "GET", "/wallet")).json()["wallet"]["lines"]]
            # Taken out while a question runs: what was set aside is settled, no more than that.
            await at.own(at.helper, 1_000)
            hold = await at.wallet.begin_chat(at.token(at.helper))
            await at.call(at.boss, "DELETE", f"/members/{at.helper}")
            calls = [{"usage": {"prompt_tokens": 0, "completion_tokens": 400}}]
            await at.wallet.finish_chat(hold, calls, delivered=True)
            assert before - await at.balance() == 1 and await at.own(at.helper) == 1_000 - (price - 1)
            # Closing keeps the wallet in the records; a new team starts without it.
            assert (await at.call(at.boss, "DELETE", "")).status_code == 200
            kept = await at.db.fetchrow("SELECT points,closed_at IS NOT NULL AS closed,team_name FROM team_wallet WHERE team_id=$1", at.team)
            assert tuple(kept) == (before - 1, True, "某某新能源")
            assert (await at.enter(5)).json()["detail"] == "TEAM_UNKNOWN"
            await at.open()
            assert await at.balance() == 0
    asyncio.run(run())


@pytestmark_pg
def test_postgres_a_bought_edition_brings_its_points_to_the_team(monkeypatch, tmp_path):
    async def run():
        async with World(monkeypatch, tmp_path) as at:
            async def bought(points, kind="TEAM"):
                order = await at.order()
                async with at.billing.connect() as connection, connection.transaction():
                    await at.commerce.team_points(connection, at.boss, order, kind, SimpleNamespace(teamOemTeamPoints=points))
            # Bought before there is a team: they arrive when it is opened. Not in the buyer's own wallet.
            await bought(700)
            await at.open(at.worker)
            assert await at.balance() == 700 and await at.own(at.boss) == 0
            await bought(300)
            await bought(0)          # Not filled in by the admin: nothing.
            await bought(900, "PERSONAL")
            assert await at.balance() == 1_000
            assert [(row["kind"], row["points"]) for row in (await at.call(at.boss, "GET", "/wallet")).json()["wallet"]["lines"]] == [("PURCHASE", 300), ("PURCHASE", 700)]
    asyncio.run(run())


@pytestmark_pg
def test_postgres_a_member_has_the_edition_a_former_one_and_a_stranger_do_not(monkeypatch, tmp_path):
    async def run():
        async with World(monkeypatch, tmp_path) as at:
            await at.open(at.worker)
            held = PostgresEntitlements(at.runtime)

            async def rights(person):
                """The tiers, the articles for members, the files without points, and the days of cloud projects."""
                request = uuid4()
                try:
                    free = (await at.commerce.file_export(person, request, "reserve"))["points"] == 0
                    await at.commerce.file_export(person, request, "cancel")
                except HTTPException as refused:
                    free = refused.detail
                terms = json.loads(await at.db.fetchval("SELECT cloud_project_terms($1)::jsonb::text", person))
                return [edition for edition, _ in await held.active(person)], bool(await at.commerce.member_access_until(person)), await at.commerce.oem_member(person), free, terms

            team, stranger = await rights(at.boss), await rights(at.stranger)
            assert team[:4] == (["TEAM"], True, True, True) and stranger[:3] == ([], False, False) and stranger[3] is not True
            assert await rights(at.worker) == team
            await at.call(at.worker, "DELETE", f"/members/{at.worker}")
            assert await rights(at.worker) == stranger
            # The team edition of the owner ends: the member has nothing from it either.
            code = (await at.call(at.boss, "POST", "/invites")).json()["invite"]["code"]
            await at.call(at.worker, "POST", "/join", json={"code": code})
            assert await rights(at.worker) == team
            await at.db.execute("DELETE FROM product_oem_entitlement WHERE administrator_id=$1", at.boss)
            assert await rights(at.worker) == stranger == await rights(at.boss)
    asyncio.run(run())


@pytestmark_pg
def test_postgres_the_library_of_a_team(monkeypatch, tmp_path):
    async def run():
        async with World(monkeypatch, tmp_path) as at:
            code = await at.open(at.helper, at.worker)
            await at.call(at.boss, "PUT", f"/members/{at.helper}", json={"role": "ADMIN"})
            word = "晴雾" + uuid4().hex[:6]
            text = f"## 送电步骤\n\n{word}站先合上级开关，再合并网柜。\n\n## 备件\n\n备件放在二号柜。"

            async def make(person, title, text=text):
                return await at.call(person, "POST", "/knowledge", json={"title": title, "summary": "内部做法", "text": text})
            assert (await make(at.worker, "不行")).json()["detail"] == "TEAM_NOT_ALLOWED"
            assert (await make(at.stranger, "不行")).json()["detail"] == "TEAM_NONE"
            article = (await make(at.helper, word + "送电规程")).json()
            key = article["card"]["id"]
            assert key.startswith("TEAM-") and article["card"]["layers"] == [{"id": "ARTICLE", "text": text}] and article["shown"]
            path = f"/knowledge/{key}"
            # Members read, strangers find nothing.
            for person, sees in ((at.worker, True), (at.boss, True), (at.stranger, False)):
                assert ((await at.call(person, "GET", path)).status_code == 200) == sees
                assert ((await at.call(person, "GET", "/knowledge")).status_code == 200) == sees
            # The owner of another team, with a library of their own, sees nothing of it, whatever number they name.
            await at.db.execute("INSERT INTO product_oem_entitlement(organization_id,administrator_id,edition,order_id) VALUES($1,$2,'TEAM',$3)", uuid4(), at.stranger, await at.order())
            await at.call(at.stranger, "POST", "", json={"name": "另一个队"})
            assert (await make(at.stranger, "别队的规程", "别队自己的做法。")).status_code == 200
            assert [row["title"] for row in (await at.call(at.stranger, "GET", "/knowledge")).json()["articles"]] == ["别队的规程"]
            for method, tail, body in (("GET", path, None), ("PUT", path, {"title": "x", "text": "x", "expectedVersion": 1}), ("PUT", path + "/shown", {"shown": False}), ("DELETE", path, None)):
                assert (await at.call(at.stranger, method, tail, json=body)).json()["detail"] == "TEAM_ARTICLE_UNKNOWN"
            assert (await at.call(at.worker, "PUT", path, json={"title": "x", "text": "x", "expectedVersion": 1})).json()["detail"] == "TEAM_NOT_ALLOWED"

            # Files: in the space of who pays, only for the team, and gone after they are removed.
            png = b"\x89PNG\r\n\x1a\n" + b"0" * 64
            asked = {"params": {"name": "接线图.png"}, "headers": {"content-type": "image/png"}, "content": png}
            assert (await at.call(at.worker, "POST", path + "/files", **asked)).json()["detail"] == "TEAM_NOT_ALLOWED"
            used = await at.db.fetchval("SELECT build_space_used($1)", at.boss)
            added = await at.call(at.helper, "POST", path + "/files", params={"name": "接线图.png"}, headers={"content-type": "image/png"}, content=png)
            assert added.status_code == 200, added.text
            file = added.json()["files"][0]
            assert await at.db.fetchval("SELECT build_space_used($1)", at.boss) == used + len(png)
            assert (await at.call(at.worker, "GET", f"{path}/files/{file['id']}")).content == png
            assert (await at.call(at.stranger, "GET", f"{path}/files/{file['id']}")).json()["detail"] == "TEAM_ARTICLE_UNKNOWN"
            assert (await at.call(at.helper, "POST", path + "/files", params={"name": "x.exe"}, headers={"content-type": "application/x-msdownload"}, content=b"MZ")).status_code == 415

            # The AI: only for the team, marked, and checked again when the answer is opened.
            knowledge = KnowledgeService(PostgresKnowledgeRepository(at.runtime))
            knowledge.commerce = at.commerce
            config = SimpleNamespace(chatEnabled=True, knowledgeEnabled=True, revision=1, chatProvider="deepseek", deepseek=SimpleNamespace(model="deepseek-flash", apiKey="dummy"))
            sent, meanwhile = [], []

            async def model(url, secret, body):
                sent.append(json.dumps(body, ensure_ascii=False))
                for step in meanwhile:
                    await step()
                return json.dumps({"kind": "KNOWLEDGE", "text": "知识库资料：先合上级开关。", "citations": [1]}, ensure_ascii=False)
            monkeypatch.setenv("YHCPOWER_AI_SETTINGS_FILE", str(tmp_path / "ai.json"))
            monkeypatch.setattr(ai_models.SettingsFile, "read", lambda self: config)
            monkeypatch.setattr(ai_models, "complete", model)
            app = FastAPI()
            app.include_router(ai_models.create_ai_router(SimpleNamespace(environment="dev", acceptance_profile="test"), Accounts(), knowledge))
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as ai:
                async def ask(person, what="chat", **body):
                    answer = await ai.post(f"/api/v2/ai/{what}", json=body, headers={**at.by(person), "X-YHC-Consumption-Session": at.token(person)})
                    assert answer.status_code == 200, answer.text
                    return answer.json()
                question = f"只查知识库，{word}送电规程"
                answer = await ask(at.worker, message=question)
                assert answer["kind"] == "KNOWLEDGE" and answer["text"].startswith("来自团队知识库") and "知识库资料" not in answer["text"], answer
                assert {row["articleId"] for row in answer["citations"]} == {key} and answer["citations"][0]["text"] in text
                references = answer["references"]
                assert await ask(at.worker, "knowledge/check", references=references) == references
                assert await ask(at.stranger, "knowledge/check", references=references) == []
                asked_before = len(sent)
                assert key not in json.dumps(await ask(at.stranger, message=question))
                assert not any("站先合" in body for body in sent[asked_before:])
                # A hidden article is for who manages only, and not for the AI.
                assert (await at.call(at.worker, "PUT", path + "/shown", json={"shown": False})).json()["detail"] == "TEAM_NOT_ALLOWED"
                await at.call(at.helper, "PUT", path + "/shown", json={"shown": False})
                assert (await at.call(at.worker, "GET", path)).json()["detail"] == "TEAM_ARTICLE_UNKNOWN"
                assert (await at.call(at.worker, "GET", f"{path}/files/{file['id']}")).json()["detail"] == "TEAM_ARTICLE_UNKNOWN"
                assert (await at.call(at.worker, "GET", "/knowledge")).json()["articles"] == [] and len((await at.call(at.boss, "GET", "/knowledge")).json()["articles"]) == 1
                assert await ask(at.worker, "knowledge/check", references=references) == [] and not (await ask(at.boss, message=question)).get("citations")
                await at.call(at.helper, "PUT", path + "/shown", json={"shown": True})
                # Taken out while the AI is writing: the answer is not given.
                async def out():
                    meanwhile.clear()
                    await at.call(at.boss, "DELETE", f"/members/{at.worker}")
                meanwhile.append(out)
                assert not (await ask(at.worker, message=question)).get("citations")
                assert (await at.call(at.worker, "GET", path)).json()["detail"] == "TEAM_NONE"
                assert not (await ask(at.worker, message=question)).get("citations")
                # The platform's own pages never list it.
                assert key not in json.dumps(await knowledge.snapshot(True), ensure_ascii=False, default=str)

            # Two people changing the same version: the second is told.
            version = (await at.call(at.boss, "GET", path)).json()["card"]["version"]
            changed = [await at.call(person, "PUT", path, json={"title": "新标题", "text": text, "expectedVersion": version}) for person in (at.boss, at.helper)]
            assert [answer.status_code for answer in changed] == [200, 409]
            monkeypatch.setattr(library, "MOST_ARTICLES", 1)
            assert (await make(at.boss, "多一篇")).json()["detail"] == "TEAM_ARTICLES_FULL"
            # Without the edition it can be read and taken away, nothing added.
            row = await at.db.fetchrow("DELETE FROM product_oem_entitlement WHERE administrator_id=$1 RETURNING organization_id,order_id", at.boss)
            assert (await at.call(at.helper, "GET", path)).status_code == 200
            assert (await at.call(at.boss, "PUT", path, json={"title": "x", "text": "x", "expectedVersion": version + 1})).json()["detail"] == "TEAM_EDITION_REQUIRED"
            await at.db.execute("INSERT INTO product_oem_entitlement(organization_id,administrator_id,edition,order_id) VALUES($1,$2,'TEAM',$3)", row[0], at.boss, row[1])
            # Removing: the file counts no more and its contents are cleared.
            assert (await at.call(at.helper, "DELETE", path)).json()["articles"] == []
            assert await at.db.fetchval("SELECT build_space_used($1)", at.boss) == used
            assert (await at.call(at.boss, "GET", path)).json()["detail"] == "TEAM_ARTICLE_UNKNOWN"
            assert await clearing.clear(at.runtime) >= 1
            assert await at.db.fetchval("SELECT content_gone_at IS NOT NULL FROM team_article_file WHERE file_id=$1", UUID(file["id"]))
            # Closing the team ends the rest of the library.
            last = (await make(at.boss, "最后一篇")).json()["card"]["id"]
            await at.call(at.boss, "DELETE", f"/members/{at.helper}")
            assert (await at.call(at.boss, "DELETE", "")).status_code == 200
            assert await at.db.fetchval("SELECT removed_at IS NOT NULL FROM team_article WHERE article_id=$1", UUID(last[5:]))
    asyncio.run(run())
