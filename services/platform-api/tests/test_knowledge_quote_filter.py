"""Offline quotation tests. The transport never contacts a provider or a real account."""
import asyncio
import json
from types import SimpleNamespace
from unittest.mock import patch

import httpx
import pytest
from fastapi import FastAPI

from test_knowledge_scope import Ledger, MEMBER, PUBLIC, OEM, Publication
from yhcpower_platform import ai_models as api
from yhcpower_platform.knowledge.models import SaveArticle, ChangePublication
from yhcpower_platform.knowledge.service import KnowledgeService

TITLE = '【隔离验收·测试】潮汐示范'
LINE = '云影入潮汐，微光落空庭。'
OTHER = '潮退石痕在，灯明又一程。'
NOTICE = '仅用于隔离验收。'
QUESTION = f'只查知识库，请逐字引用《{TITLE}》中含“云影”的原文'


async def publication(lines=(LINE, OTHER, NOTICE), visibility='MEMBER'):
    service = KnowledgeService(Publication())
    service.commerce = Ledger()
    draft = SaveArticle(
        expectedRevision=0, title=TITLE, categoryId='test', sourceVersion='fixture-1',
        aliases=['潮汐示范'], summary='合成测试', visibility=visibility, kind='KNOWLEDGE',
        layers=[dict(id=key, text=f'## {section}\n\n{line}')
                for key, section, line in zip('ABC', ['初潮', '次潮', '测试说明'], lines, strict=True)],
    )
    await service.save_article('tide', draft, 'test')
    await service.publish('tide', ChangePublication(expectedRevision=1, desktop=True, ai=True), 'test')
    return service


def candidates(question, lines=(LINE, OTHER, NOTICE)):
    async def read():
        service = await publication(lines)
        rows, _ = await service.search_for_ai(question, {}, exact=True, member=True)
        return [part['text'] for row in rows for part in row['excerpts']]
    return asyncio.run(read())


def test_title_identifies_publication_but_does_not_rank_its_disclaimer_first():
    assert candidates(f'逐字引用《{TITLE}》初潮的原文')[0] == LINE
    assert candidates(QUESTION) == [LINE]


@pytest.mark.parametrize('question', [
    f'《{TITLE}》只引用含云影原句',
    QUESTION, f'《{TITLE}》只引用含「云影」的原句', f'引用{TITLE}里包含云影的原句',
    f'请在《{TITLE}》中直接引用带有"云影"的句子',
])
def test_each_original_passage_must_contain_the_requested_text(question):
    assert candidates(question) == [LINE]
    assert candidates(question, (OTHER, LINE, NOTICE)) == [LINE]
    assert candidates(question, (OTHER, '云散影犹在。', NOTICE)) == []


def test_explicit_sentence_does_not_include_its_neighbours_or_change_precision():
    question = f'《{TITLE}》只引用含“1.5 kWh”的原句'
    assert candidates(question, ('额定 15 kWh。实际 1.5 kWh。复核完毕。', OTHER, NOTICE)) == ['实际 1.5 kWh。']
    assert candidates(question, ('额定 15 kWh。', OTHER, NOTICE)) == []


def test_unquoted_literal_can_itself_contain_a_conjunction():
    phrase = '源和储是一个产品名称。'
    assert candidates(f'《{TITLE}》只引用含源和储的原句', (LINE, phrase, NOTICE)) == [phrase]


def test_overview_and_multiple_passages_survive():
    assert set(candidates(f'概览《{TITLE}》的原文')) == {LINE, OTHER, NOTICE}
    compared = candidates(f'对比《{TITLE}》含“云影”和“石痕”的两段原文')
    assert set(compared[:2]) == {LINE, OTHER}
    matches = candidates(QUESTION, (LINE, OTHER, '夜看云影。'))
    assert set(matches) == {LINE, '夜看云影。'}


def test_matching_across_access_checks_reopening_and_changed_publication(tmp_path, monkeypatch):
    monkeypatch.setenv("YHCPOWER_AI_SETTINGS_FILE", str(tmp_path / "offline.json"))

    async def run():
        service = await publication()
        row = service.repository.rows[0]
        calls, on_call = [], []
        who = [MEMBER]

        async def subject(request):
            return dict(subject=dict(user=dict(userId=str(who[0]))))

        async def select_all(url, key, body):
            excerpts = json.loads(body['messages'][-1]['content'])['excerpts']
            calls.append([e['text'] for e in excerpts])
            if on_call:
                on_call.pop()()
            # Even a model selecting every offered excerpt must not introduce extra text.
            return json.dumps(dict(kind='KNOWLEDGE', text='非原文', citations=[e['number'] for e in excerpts]))

        cfg = SimpleNamespace(chatEnabled=True, knowledgeEnabled=True, revision=1,
                              chatProvider='deepseek', deepseek=SimpleNamespace(model='deepseek-flash', apiKey='test'))
        app = FastAPI()
        with patch.object(api.SettingsFile, 'read', return_value=cfg), patch.object(api, 'complete', select_all):
            app.include_router(api.create_ai_router(SimpleNamespace(environment='dev', acceptance_profile='test'),
                                                    SimpleNamespace(require_platform_subject=subject), service))
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
                async def request(owner, question=QUESTION, refs=None, related=None):
                    who[0] = owner
                    token = {PUBLIC: 'a', MEMBER: 'b', OEM: 'c'}[owner] * 43
                    result = await client.post('/api/v2/ai/' + ('knowledge/check' if refs else 'chat'),
                                               headers={'x-yhc-consumption-session': token},
                                               json={'references': refs} if refs else {'message': question, 'relatedQuestion': related})
                    assert result.status_code == 200, result.text
                    return result.json()

                for reader in [PUBLIC, OEM]:
                    assert (await request(reader))['kind'] == 'INSUFFICIENT'
                assert (await request(MEMBER, QUESTION.replace('云影', '隔离验收·测试')))['kind'] == 'INSUFFICIENT'
                # A quoted term in a previous question must not widen a failed lookup.
                missing = QUESTION.replace('云影', '无此正文')
                assert (await request(MEMBER, missing, related='比较“初潮”和“次潮”'))['kind'] == 'INSUFFICIENT'
                assert not calls
                for question in [QUESTION, f'《{TITLE}》只引用含“云影”的原句']:
                    reply = await request(MEMBER, question)
                    assert calls[-1] == [LINE]
                    assert reply['text'].endswith(LINE) and NOTICE not in str(reply)
                    assert [(c['excerptId'], c['layerId']) for c in reply['citations']] == [('tide-C1', 'A')]
                refs = reply['references']
                assert await request(MEMBER, refs=refs) == refs
                assert await request(PUBLIC, refs=refs) == []
                on_call.append(service.commerce.active.clear)
                assert (await request(MEMBER))['kind'] == 'INSUFFICIENT'
                assert await request(MEMBER, refs=refs) == []
                count = len(calls)
                assert (await request(MEMBER))['kind'] == 'INSUFFICIENT' and len(calls) == count
                service.commerce.active.add(MEMBER)
                on_call.append(lambda: row.update(version=4, sourceVersion='fixture-2'))
                assert (await request(MEMBER))['kind'] == 'INSUFFICIENT'
                assert await request(MEMBER, refs=refs) == []
                updated = await request(MEMBER)
                assert updated['references'][0]['version'] == 4
                assert updated['references'][0]['sourceSha256'] != refs[0]['sourceSha256']
                assert await request(MEMBER, refs=updated['references']) == updated['references']
                row['visibility'] = 'GUEST'
                ordinary = await request(PUBLIC)
                assert ordinary['text'].endswith(LINE) and 'validUntilEpochSeconds' not in ordinary
                overview = await request(PUBLIC, f'逐字引用《{TITLE}》中初潮、次潮两段原文')
                assert {c['text'] for c in overview['citations']} == {LINE, OTHER}

    asyncio.run(run())
