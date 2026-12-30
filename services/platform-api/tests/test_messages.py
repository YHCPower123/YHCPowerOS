"""Work notices and user messages. The WeCom robot and WeChat are always fakes.

The database part needs a migrated, disposable database: YHCPOWER_MESSAGES_TEST_DATABASE_URL (owner role).
"""
import asyncio
from datetime import date, datetime, timedelta, timezone
import io
import json
import os
from uuid import uuid4

import asyncpg
from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.admin_staff.policy import Person, change, refusal
from yhcpower_platform.identity_oem import wechat_identity as wx
from yhcpower_platform.notifications import schedule, user_messages, wecom, work_notices
from yhcpower_platform.notifications.routes import create_message_router

ADDRESS = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=00000000-0000-4000-8000-000000000000"
MACHINE = {"disk": {"ready": True, "usedPercent": 20}, "backup": None}
A = "/api/v2/admin/"
DATABASE = os.environ.get("YHCPOWER_MESSAGES_TEST_DATABASE_URL")
needs_database = pytest.mark.skipif(not DATABASE, reason="needs a disposable database")


def test_daily_text_reports_yesterday_and_what_is_waiting():
    business = {"users": {"total": 120, "month": 9}, "payments": {"monthFen": 123450, "monthOrders": 3},
                "withdrawals": {"waiting": 2, "waitingFen": 5000},
                "days": [{"day": "2026-12-22", "users": 4, "paidFen": 99000}, {"day": "2026-12-23", "users": 1, "paidFen": 1}]}
    text = work_notices.daily_text(business, MACHINE, 3, date(2026, 12, 23))
    assert "12月22日运营情况" in text and "新增用户 4 人，累计 120 人" in text and "收款 990.00 元" in text
    assert "提现申请 2 笔，共 50.00 元；未发布的草稿 3 份" in text and text.endswith("系统运行：正常")
    broken = {"disk": {"ready": False, "usedPercent": 91}, "backup": {"ready": False}}
    assert work_notices.daily_text(business, broken, 0, date(2026, 12, 23)).endswith("磁盘已用 91%；每日备份没有按时完成")


@pytest.mark.parametrize("answer,expected", [
    (b'{"errcode":0,"errmsg":"ok"}', None), (b'{"errcode":93000,"errmsg":"invalid"}', "WECOM_93000"), (b"<html>", "NO_ANSWER"), (b"[]", "NO_ANSWER")])
def test_wecom_answers_are_judged_by_errcode(monkeypatch, answer, expected):
    class Opener:
        def open(self, request, timeout):
            assert request.full_url == ADDRESS and json.loads(request.data)["text"]["content"] == "你好"
            return io.BytesIO(answer)
    monkeypatch.setattr(wecom, "build_opener", lambda *_: Opener())
    assert wecom.post(ADDRESS, "你好") == expected
    assert wecom.post("https://example.com/?key=" + "a" * 36, "你好") == "ADDRESS_INVALID"


def test_template_slots_are_found_proposed_and_filled_within_limits():
    fields = user_messages.read_fields("充值类型:{{thing1.DATA}}\n充值金额:{{amount2.DATA}}\n到账时间:{{time3.DATA}}\n状态:{{phrase4.DATA}}")
    assert [f["label"] for f in fields] == ["充值类型", "充值金额", "到账时间", "状态"]
    assert user_messages.guess(fields) == {"thing1": "title", "amount2": "amount", "time3": "time", "phrase4": "topic"}
    message = {"topic": "project", "title": "很" * 30, "detail": "", "amountFen": 990, "at": 1798005600}
    out = user_messages.fill({"thing1": "title", "amount2": "amount", "time3": "time", "phrase4": "topic", "thing5": "text:请处理"}, message)
    assert len(out["thing1"]["value"]) == 20 and out["amount2"]["value"] == "¥9.90" and out["phrase4"]["value"] == "项目到期提"
    assert out["time3"]["value"] == "2026-12-23 14:00" and out["thing5"]["value"] == "请处理"


class Client:
    def __init__(self, version="release"):
        self._mini_version = version

    def _credential(self, provider):
        return provider, "secret"


MESSAGE = {"id": 7, "channel": "mini", "to": "open", "template": "template-1", "fields": {"thing1": "title"}, "topic": "account",
           "title": "充值已到账", "detail": "", "amountFen": 100, "article": None, "at": 1798005600}


def test_each_account_uses_its_own_call_and_the_token_is_kept(monkeypatch):
    calls = []

    def request(path, *, query=None, body=None, timeout):
        calls.append((path, body))
        return {"access_token": "t", "expires_in": 7200} if path.endswith("stable_token") else {}
    monkeypatch.setattr(user_messages, "_request", request)
    sender = user_messages.WechatSender(Client())
    assert sender.send(MESSAGE) == sender.send({**MESSAGE, "article": "a1"}) == ("SENT", "")
    assert sender.send({**MESSAGE, "channel": "service"}) == ("SENT", "")
    assert [path.rsplit("/", 2)[-2] for path, _ in calls] == ["cgi-bin", "subscribe", "subscribe", "cgi-bin", "template"]
    assert calls[1][1]["miniprogram_state"] == "formal" and calls[2][1]["page"] == "pages/workspace/index?article=a1"
    assert calls[4][1]["miniprogram"] == {"appid": user_messages.MINI_APP, "pagepath": "pages/messages/index"}
    user_messages.WechatSender(Client("trial")).send(MESSAGE)
    assert calls[-1][1]["miniprogram_state"] == "trial"


@pytest.mark.parametrize("channel,code,outcome", [
    ("mini", "WECHAT_IDENTITY_API_43101", "REFUSED"), ("service", "WECHAT_IDENTITY_API_43004", "UNFOLLOWED"), ("mini", "WECHAT_IDENTITY_API_45009", "RETRY"),
    ("mini", "WECHAT_IDENTITY_API_47003", "FAILED"), ("mini", "WECHAT_IDENTITY_UPSTREAM_FAILED", "UNKNOWN")])
def test_refusals_are_told_apart_from_silence(monkeypatch, channel, code, outcome):
    def request(path, **_):
        if path.endswith("stable_token"):
            return {"access_token": "t", "expires_in": 7200}
        raise wx.WechatIdentityError(code)
    monkeypatch.setattr(user_messages, "_request", request)
    assert user_messages.WechatSender(Client()).send({**MESSAGE, "channel": channel}) == (outcome, code)


def test_an_expired_token_is_renewed_once(monkeypatch):
    seen = []

    def request(path, *, query=None, **_):
        if path.endswith("stable_token"):
            seen.append("token")
            return {"access_token": str(len(seen)), "expires_in": 7200}
        if query["access_token"] == "1":
            raise wx.WechatIdentityError("WECHAT_IDENTITY_API_40001")
        return {}
    monkeypatch.setattr(user_messages, "_request", request)
    assert user_messages.WechatSender(Client()).send(MESSAGE) == ("SENT", "") and len(seen) == 2


def test_only_the_owner_reaches_the_robot_and_sends_to_everybody():
    staff = Person("2", "小赵", roles=("OPERATIONS",))
    assert refusal(staff, "GET", A + "user-messages") is None
    for method, path in (("GET", "work-notices"), ("PUT", "work-notices"), ("POST", "work-notices/test"), ("POST", "user-messages/broadcast"),
                         ("PUT", "user-messages/topics/account")):
        assert refusal(staff, method, A + path) == "ADMIN_OWNER_REQUIRED"
    assert change("POST", A + "user-messages/broadcast")[:2] == ("用户消息", "发送消息")


class Access:
    async def require_platform_administrator(self, request):
        return {"subject": {"user": {"userId": "00000000-0000-4000-8000-0000000000ad"}}}


class Sender:
    """WeChat with one template per account; `answers` are the outcomes of the next sends."""
    def __init__(self):
        self.sent, self.answers = [], []

    def templates(self, channel):
        fields = user_messages.read_fields("内容:{{thing1.DATA}}\n时间:{{time2.DATA}}")
        return [{"templateId": f"{channel}-template", "title": "通知", "fields": fields, "proposal": user_messages.guess(fields)}]

    def send(self, message):
        self.sent.append(message)
        return self.answers.pop(0) if self.answers else ("SENT", "")


RUNTIME = "SET ROLE yhcpower_runtime"


def database_test(work):
    async def run():
        owner = await asyncpg.connect(DATABASE)
        runtime = await asyncpg.connect(DATABASE)
        try:
            await owner.execute("TRUNCATE public.user_message,public.user_message_project,public.user_message_consent,public.user_message_template,"
                                "public.admin_notice,public.admin_notice_event,public.product_mini_member")
            await owner.execute("UPDATE public.admin_notice_settings SET webhook='',enabled=false,daily_time='09:00',revision=1,system_problems='',runner_until=now(),collected_at=now(),"
                                "kinds=ARRAY['DAILY','PAYMENT','WITHDRAWAL','SYSTEM']; UPDATE public.user_message_topic SET enabled=true,since=now()-interval '1 minute';")
            await runtime.execute(RUNTIME)
            await work(owner, runtime)
        finally:
            await runtime.close()
            await owner.close()
    return asyncio.run(run())


async def member(owner, service=None):
    user, tag = uuid4(), uuid4().hex
    await owner.execute("INSERT INTO public.product_user_account(user_id,login_name,display_name,status,password_hash) VALUES($1,$2,'小源','ACTIVE','x')", user, "t-" + tag)
    await owner.execute("INSERT INTO public.product_mini_member(open_id,user_id,service_id) VALUES($1,$2,$3)", tag, user, service)
    return user, tag


async def pay(owner, user, kind="CASH_TOPUP", fen=10000, channel="WECHAT"):
    order = uuid4()
    await owner.execute("INSERT INTO public.product_payment_order(order_id,user_id,sku,kind,amount_fen,points,state,transaction_id,expires_at,paid_at,channel) "
                        "VALUES($1,$2,'test',$3,$4,$5,'FULFILLED',$6,now(),now(),$7)", order, user, kind, fen, 100 if kind == "POINTS" else 0, str(order), channel)


async def as_member(runtime, operation, tag, **body):
    return json.loads(await runtime.fetchval("SELECT public.user_message_member($1,$2::jsonb)", operation, json.dumps({"appId": user_messages.MINI_APP, "openId": tag, **body})))


@needs_database
def test_payments_reach_the_group_once_and_the_day_is_summed_up_once():
    async def work(owner, runtime):
        user, _ = await member(owner)
        await pay(owner, user, fen=100)
        await owner.execute("UPDATE public.admin_notice_settings SET webhook=$1,enabled=true,started_at=clock_timestamp()", ADDRESS)
        early, late = (datetime(2026, 12, 23, hour, tzinfo=work_notices.BEIJING) for hour in (8, 10))
        await pay(owner, user)
        await pay(owner, user, fen=5000)
        await pay(owner, user, kind="PERSONAL", fen=7000, channel="BALANCE")
        for _ in range(2):
            await work_notices.collect(runtime, early, MACHINE)
        rows = await runtime.fetch("SELECT kind,content FROM public.admin_notice ORDER BY notice_id")
        assert [tuple(r) for r in rows] == [("PAYMENT", "【源和储】收款到账 150.00 元，共 2 笔")]
        for _ in range(2):
            await work_notices.collect(runtime, late, {**MACHINE, "disk": {"ready": False, "usedPercent": 90}})
        await work_notices.collect(runtime, late, MACHINE)
        assert [r["kind"] for r in await runtime.fetch("SELECT kind FROM public.admin_notice ORDER BY notice_id")] == ["PAYMENT", "DAILY", "SYSTEM", "SYSTEM"]
        answers, posted = ["NO_ANSWER", None, None, None], []

        def post(address, content):
            posted.append(content)
            assert address == ADDRESS
            return answers.pop(0)
        await work_notices.deliver(runtime, post=post)
        assert len(posted) == 4
        assert [r["state"] for r in await runtime.fetch("SELECT state FROM public.admin_notice ORDER BY notice_id")] == ["WAITING", "SENT", "SENT", "SENT"]
        # Only one server looks for new notices.
        assert await runtime.fetchval("UPDATE public.admin_notice_settings SET runner='other',runner_until=now()+interval '1 minute' RETURNING true")
        await pay(owner, user, fen=300)
        await schedule.collect_work(runtime)
        assert await runtime.fetchval("SELECT count(*) FROM public.admin_notice") == 4
    database_test(work)


@needs_database
def test_mini_program_is_the_default_and_needs_one_permission_per_message():
    async def work(owner, runtime):
        sender = Sender()
        user, tag = await member(owner)
        assert set((await as_member(runtime, "read", tag))["channels"].items()) >= {("account", "mini"), ("project", "mini"), ("article", "mini")}
        await pay(owner, user)
        assert await user_messages.collect(runtime) == 1 and await user_messages.collect(runtime) == 0
        await user_messages.deliver(runtime, sender)
        state = "SELECT state,reason,channel FROM public.user_message ORDER BY message_id DESC LIMIT 1"
        assert tuple(await owner.fetchrow(state)) == ("INBOX", "NO_TEMPLATE", None)
        await runtime.execute("INSERT INTO public.user_message_template(channel,topic,template_id,title,fields) VALUES('mini','account','mini-template','通知','{\"thing1\":\"title\"}'),"
                              "('service','account','service-template','通知','{\"thing1\":\"title\"}')")
        await as_member(runtime, "consent", tag, templates=["mini-template", "never-heard-of"])
        assert (await as_member(runtime, "read", tag))["topics"]["account"]["allowed"] == 1
        for expected in (("SENT", None, "mini"), ("INBOX", "NO_CONSENT", None)):
            await pay(owner, user)
            await user_messages.collect(runtime)
            await user_messages.deliver(runtime, sender)
            assert tuple(await owner.fetchrow(state)) == expected
        assert [m["to"] for m in sender.sent] == [tag]
        # A busy WeChat gives the permission back; a refusal uses it up.
        await as_member(runtime, "consent", tag, templates=["mini-template"])
        sender.answers = [("RETRY", "x")]
        await pay(owner, user)
        await user_messages.collect(runtime)
        await user_messages.deliver(runtime, sender)
        assert (await owner.fetchrow(state))["state"] == "WAITING" and (await as_member(runtime, "read", tag))["topics"]["account"]["allowed"] == 1
        await owner.execute("UPDATE public.user_message SET next_at=now()")
        sender.answers = [("REFUSED", "x")]
        await user_messages.deliver(runtime, sender)
        assert tuple(await owner.fetchrow(state)) == ("INBOX", "NO_CONSENT", "mini")
        rows = (await as_member(runtime, "read", tag))["rows"]
        assert len(rows) == 4 and rows[0]["title"] == "充值已到账" and rows[0]["kind"] == "account"
    database_test(work)


@needs_database
def test_service_account_is_chosen_after_following_and_falls_back_to_the_mini_program():
    async def work(owner, runtime):
        user, tag = await member(owner)
        with pytest.raises(asyncpg.RaiseError, match="MINI_FOLLOW_REQUIRED"):
            await as_member(runtime, "channel", tag, topic="account", via="service")
        await owner.execute("UPDATE public.product_mini_member SET service_id=$1 WHERE user_id=$2", "s" + tag, user)
        assert (await as_member(runtime, "channel", tag, topic="account", via="service"))["channels"]["account"] == "service"
        with pytest.raises(asyncpg.RaiseError, match="WECHAT_LOGIN_INPUT"):
            await as_member(runtime, "channel", tag, topic="article", via="service")
        await runtime.execute("INSERT INTO public.user_message_template(channel,topic,template_id,title,fields) VALUES('service','account','service-template','通知','{\"thing1\":\"title\"}')")
        await pay(owner, user, kind="PERSONAL")
        await user_messages.collect(runtime)
        sender = Sender()
        sender.answers = [("UNFOLLOWED", "x")]
        await user_messages.deliver(runtime, sender)
        assert [(m["channel"], m["to"]) for m in sender.sent] == [("service", "s" + tag)]
        view = await as_member(runtime, "read", tag)
        assert view["channels"]["account"] == "mini" and view["serviceBound"] is False
        assert tuple(await owner.fetchrow("SELECT title,state FROM public.user_message")) == ("套餐已开通", "INBOX")
        await as_member(runtime, "channel", tag, topic="account", via="off")
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await runtime.fetch("SELECT open_id FROM public.product_mini_member")
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await runtime.fetch("SELECT * FROM public.user_message")
    database_test(work)


@needs_database
def test_projects_about_to_end_are_announced_once_in_one_message():
    async def work(owner, runtime):
        user, tag = await member(owner)

        async def temporary(days):
            project, version, digest = uuid4(), uuid4(), uuid4().hex * 2
            await owner.execute("INSERT INTO public.cloud_project(cloud_project_id,owner_user_id,local_project_id) VALUES($1,$2,$1)", project, user)
            await owner.execute("INSERT INTO public.cloud_project_version(cloud_project_version_id,cloud_project_id,version,package_sha256,package_bytes) VALUES($1,$2,1,$3,1)", version, project, digest)
            await owner.execute("INSERT INTO public.cloud_temporary_version(version_id,owner_user_id,local_project_id,package_sha256,created_at,expires_at) "
                                "SELECT $1,$2,$3,$4,s,s+interval '360 hours' FROM (SELECT now()-interval '15 days'+$5::interval AS s) x", version, user, project, digest, timedelta(days=days))
        for days in (1, 2, 9):
            await temporary(days)
        assert await user_messages.collect(runtime) == 1 and await user_messages.collect(runtime) == 0
        row = (await as_member(runtime, "read", tag))["rows"][0]
        assert row["kind"] == "project" and row["detail"].startswith("2 个项目 ") and row["detail"].endswith("日到期")
        await temporary(1)
        assert await user_messages.collect(runtime) == 1
    database_test(work)


@needs_database
def test_admin_pages_never_show_the_robot_address():
    async def work(owner, runtime):
        user, tag = await member(owner)
        posted, sender = [], Sender()
        app = FastAPI()
        app.include_router(create_message_router(DATABASE, Access(), sender, post=lambda address, content: posted.append(content)))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as web:
            view = (await web.get(A + "work-notices")).json()
            assert view["dailyTime"] == "09:00" and not view["robotConfigured"]
            body = {"expectedRevision": view["revision"], "enabled": True, "kinds": ["DAILY"], "dailyTime": "18:30"}
            assert (await web.put(A + "work-notices", json=body)).status_code == 422
            wrong = await web.put(A + "work-notices", json={**body, "webhook": "https://example.com/secret-value"})
            assert wrong.status_code == 422 and "secret-value" not in wrong.text
            saved = await web.put(A + "work-notices", json={**body, "webhook": ADDRESS})
            assert saved.status_code == 200 and saved.json()["robotConfigured"] and "qyapi" not in saved.text and "key=" not in saved.text
            assert (await web.put(A + "work-notices", json=body)).status_code == 409
            again = await web.put(A + "work-notices", json={**body, "expectedRevision": 2, "webhook": ""})
            assert again.json()["dailyTime"] == "18:30" and again.json()["robotConfigured"]
            tested = (await web.post(A + "work-notices/test")).json()
            assert posted[0].startswith("【测试】【源和储】") and tested["records"][0]["state"] == "SENT"
            assert "运营情况" in (await web.get(A + "work-notices/daily")).json()["content"]

            offered = (await web.get(A + "user-messages/templates/mini")).json()["items"][0]
            url = A + "user-messages/templates/mini/article"
            assert (await web.put(url, json={"templateId": "mini-template", "fields": {"thing1": "title"}})).status_code == 422
            assert (await web.put(url, json={"templateId": "mini-template", "fields": offered["proposal"]})).status_code == 200
            assert (await web.put(A + "user-messages/templates/service/article", json={"templateId": "service-template", "fields": offered["proposal"]})).status_code == 422
            message = {"key": str(uuid4()), "title": "系统维护通知", "detail": "今晚 22 点维护"}
            first, second = (await web.post(A + "user-messages/broadcast", json=message)).json(), (await web.post(A + "user-messages/broadcast", json=message)).json()
            assert first["queued"] >= 1 and second["queued"] == 0
            assert first["records"][0]["user"] == "小源" and tag not in json.dumps(first)
            assert (await web.post(A + "user-messages/broadcast", json={**message, "key": str(uuid4()), "articleId": "missing"})).status_code == 422
            off = (await web.put(A + "user-messages/topics/project", json={"enabled": False, "daysBefore": 5})).json()
            assert off["daysBefore"] == 5 and next(t for t in off["topics"] if t["topic"] == "project")["enabled"] is False
            await web.put(A + "user-messages/topics/project", json={"enabled": True, "daysBefore": 3})
            from yhcpower_platform.database import close_pools
            await close_pools()
    database_test(work)


@needs_database
def test_refused_map_pictures_lead_to_one_notice_a_day():
    from yhcpower_platform.system_settings.map_source import PATH, create_map_source_router, refused_today

    async def work(owner, runtime):
        source = {"YHCPOWER_MAP_KEY": "0" * 32, "YHCPOWER_MAP_APPROVAL": "GS(2024)1号"}

        async def report(environment):
            app = FastAPI()
            app.include_router(create_map_source_router(environment, DATABASE))
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://test") as client:
                return [(await client.post(PATH + "/refused")).json() for _ in range(3)]
        assert await report({}) == [{"noted": False}] * 3
        assert not await refused_today(runtime)
        assert await report(source) == [{"noted": True}] * 3
        now = datetime.now(work_notices.BEIJING)
        assert await refused_today(runtime) and not await refused_today(runtime, now + timedelta(days=1))
        await owner.execute("UPDATE public.admin_notice_settings SET webhook=$1,enabled=true,kinds=ARRAY['SYSTEM'],started_at=clock_timestamp()", ADDRESS)
        for _ in range(2):
            await work_notices.collect(runtime, now, MACHINE)
        rows = await runtime.fetch("SELECT kind,content FROM public.admin_notice")
        assert len(rows) == 1 and rows[0]["kind"] == "SYSTEM" and "天地图今天拒绝了" in rows[0]["content"]
    database_test(work)
