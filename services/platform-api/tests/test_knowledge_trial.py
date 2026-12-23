"""No network, model keys or shared database required."""
from types import SimpleNamespace
from uuid import uuid4

import pytest

from yhcpower_platform.knowledge.trial import trial_scope, pin, visible_publication


def settings(database, env="dev"):
    return SimpleNamespace(environment=env, database_url=SimpleNamespace(
        get_secret_value=lambda: "postgresql://yhcpower_runtime@127.0.0.1/"+database),
        product_wechat_official=False, acceptance_profile=None,
        staging_wechat_simulator=False, wechat_app_id=None, platform_admin_origin=None)


def test_no_implicit_enrollment_or_production(monkeypatch):
    scope = uuid4()
    name = "yhcpower_trial_"+scope.hex
    monkeypatch.delenv("YHCPOWER_KNOWLEDGE_TRIAL", raising=False)
    assert trial_scope(settings("ordinary")) is None
    with pytest.raises(ValueError):
        trial_scope(settings(name))
    monkeypatch.setenv("YHCPOWER_KNOWLEDGE_TRIAL", str(scope))
    assert trial_scope(settings(name)) == scope
    for db in ("ordinary", "yhcpower_trial_"+uuid4().hex, name+"?database=other"):
        with pytest.raises(ValueError):
            trial_scope(settings(db))
    for env in ("production", "staging"):
        with pytest.raises(ValueError):
            trial_scope(settings(name, env))


def test_pin_covers_index_directory_and_version():
    cat = {"id": "C", "label": "category"}
    def entry(key, tier):
        return dict(id=key, categoryId="C", visibility=tier, version=1,
                    desktop=True, ai=True, aliases=[], excerpts=[{"text": "v1"}])
    public, private = entry("P", "GUEST"), entry("T", "MEMBER")
    data = dict(articles=[public, private, entry("other", "MEMBER")],
                categories=[cat, {"id": "unrelated"}], revision=12)
    pins = {"GUEST": pin(public, cat), "MEMBER": pin(private, cat)}
    assert visible_publication(data, pins, False)["articles"] == [public]
    allowed = visible_publication(data, pins, True)
    assert allowed["articles"] == [public, private] and allowed["categories"] == [cat]
    for change in ({"version": 2}, {"visibility": "GUEST"}, {"aliases": ["new"]},
                   {"excerpts": []}, {"summary": "changed"}, {"desktop": False}):
        changed = dict(data, articles=[dict(private, **change)])
        assert visible_publication(changed, pins, True)["articles"] == []
    changed = dict(data, categories=[dict(cat, label="other")])
    assert visible_publication(changed, pins, True)["categories"] == []
    assert data["articles"][1] == private


def test_no_paid_environment_fallback(monkeypatch):
    scope = uuid4()
    monkeypatch.setenv("YHCPOWER_KNOWLEDGE_TRIAL", str(scope))
    for key in ("YHCPOWER_AI_SETTINGS_FILE", "YHCPOWER_LIVE_COMMERCE",
                "YHCPOWER_WECHAT_PAY_CONFIG_FILE", "YHCPOWER_ALIPAY_PAY_CONFIG_FILE"):
        with monkeypatch.context() as current:
            current.setenv(key, "1")
            with pytest.raises(ValueError):
                trial_scope(settings("yhcpower_trial_"+scope.hex))


def test_budget_cannot_select_a_replay_provider_on_staging(monkeypatch, tmp_path):
    from fastapi import HTTPException
    from yhcpower_platform.knowledge.trial import TrialRepository, TrialDeepSeek
    scope, budget = uuid4(), uuid4()
    monkeypatch.setenv("YHCPOWER_TRIAL_DEEPSEEK_BUDGET", str(budget))
    with pytest.raises(ValueError):
        TrialRepository(None, scope, object(), local=False)
    with pytest.raises(ValueError):
        TrialRepository(None, scope, None, local=True)
    with pytest.raises(ValueError):
        trial_scope(settings("ordinary"))
    repository = TrialRepository(None, scope, None, local=False)
    assert repository.provider == TrialDeepSeek(scope, budget)
    monkeypatch.setattr("yhcpower_platform.knowledge.trial.Path", lambda _: tmp_path)
    with pytest.raises(HTTPException) as exc:
        repository.provider.configuration()
    assert exc.value.detail == "TRIAL_MODEL_BUDGET_REQUIRED"


def test_approval_is_checked_before_returning_an_out_of_scope_session():
    import asyncio
    from unittest.mock import AsyncMock
    from fastapi import HTTPException
    from yhcpower_platform.knowledge.trial import TrialLogin

    async def run():
        opaque = object()
        original = SimpleNamespace(desktop=AsyncMock(return_value={"state": "confirmed", "token": opaque}))
        accounts = SimpleNamespace(authenticate_token=AsyncMock(return_value={"userId": str(uuid4())}),
                                   logout=AsyncMock())
        repository = SimpleNamespace(approved=AsyncMock(side_effect=HTTPException(403)))
        with pytest.raises(HTTPException) as exc:
            await TrialLogin(original, accounts, repository).desktop("poll", {})
        assert exc.value.status_code == 403
        accounts.logout.assert_awaited_once_with(opaque)
    asyncio.run(run())


def test_lease_and_export_stay_with_the_same_approved_actor():
    import asyncio
    from unittest.mock import AsyncMock
    from fastapi import HTTPException
    from yhcpower_platform.knowledge.trial import TrialKnowledgeRights

    async def run():
        who = SimpleNamespace(actor=uuid4(), monthly=True, deadline=120)
        authority = SimpleNamespace(current=AsyncMock(return_value=who))
        commerce = SimpleNamespace(billing=object(), member_access_until=AsyncMock(return_value=150),
                                   knowledge_member=AsyncMock(return_value=True),
                                   file_export=AsyncMock(return_value={"status": "FREE", "points": 0}))
        rights = TrialKnowledgeRights(authority, commerce)
        assert await rights.member_access_until(who.actor) == 120
        commerce.member_access_until.return_value = 115
        assert await rights.member_access_until(who.actor) == 115
        with pytest.raises(HTTPException):
            await rights.file_export(uuid4(), uuid4(), "reserve")
        commerce.file_export.assert_not_awaited()
        receipt = uuid4()
        assert (await rights.file_export(who.actor, receipt, "reserve"))["points"] == 0
        commerce.file_export.assert_awaited_once_with(who.actor, receipt, "reserve")
        authority.current.side_effect = HTTPException(403)
        with pytest.raises(HTTPException):
            await rights.knowledge_member(who.actor)
        commerce.knowledge_member.assert_not_awaited()
    asyncio.run(run())


def test_missing_context_and_role_change_refuse_reads_before_projection(monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock
    from dataclasses import replace
    from fastapi import HTTPException
    from yhcpower_platform.knowledge.trial import Reader, TrialRepository
    from yhcpower_platform.knowledge.repository import PostgresKnowledgeRepository

    async def run():
        repo = TrialRepository(None, uuid4(), None, local=True)
        database = AsyncMock()
        monkeypatch.setattr(PostgresKnowledgeRepository, "publication", database)
        with pytest.raises(HTTPException):
            await repo.publication()
        who = Reader(uuid4(), True, "a"*64, "b"*64, None, 0, 1000)
        repo.reader.set(who)
        for replacement in (replace(who, monthly=False), replace(who, actor=uuid4()),
                            replace(who, monthly_pin="c"*64), replace(who, budget=uuid4())):
            repo.approved = AsyncMock(return_value=replacement)
            with pytest.raises(HTTPException):
                await repo.publication()
        database.assert_not_awaited()
    asyncio.run(run())
