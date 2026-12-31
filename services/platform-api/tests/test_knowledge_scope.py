"""Offline product boundary tests. No actual login, provider, payment or customer records."""
import asyncio
import json
import os
import tempfile
import time
from types import SimpleNamespace
from unittest.mock import patch
from uuid import UUID, uuid4

from fastapi import FastAPI, HTTPException
from yhcpower_platform import ai_models as api
from yhcpower_platform.knowledge.service import KnowledgeService, chapter_excerpts
from yhcpower_platform.knowledge.routes import create_knowledge_router
from yhcpower_platform.knowledge.models import SaveArticle, ChangePublication
from yhcpower_platform.knowledge.delivery import KnowledgeDelivery, ExportQuote

PUBLIC = UUID(int=20)
MEMBER = UUID(int=21)
OEM = UUID(int=22)


class Ledger:
    def __init__(self):
        self.billing = self
        self.active = {MEMBER}
        self.events = []

    async def account_id(self, token):
        if token not in ('a'*43, 'b'*43, 'c'*43):
            raise HTTPException(401)
        return {'a': PUBLIC, 'b': MEMBER, 'c': OEM}[token[0]]

    async def oem_member(self, owner):
        return owner in self.active

    async def member_access_until(self, owner):
        return int(time.time()) + 57 if owner in self.active else None

    async def file_export(self, owner, request_id, action, *, max_points, knowledge, authorize):
        member = await self.oem_member(owner)
        await authorize(member)
        self.events.append((owner, action, max_points, knowledge['version']))
        return {'points': 0 if member else 300}


class Publication:
    def __init__(self):
        self.rows = []
        self.pending = {}

    async def team_of(self, owner):
        return None

    async def save_article(self, key, content, revision, external, actor):
        self.pending[key] = {"id": key, **content}

    async def publish(self, key, value, actor):
        self.rows.append({**self.pending.pop(key), "version": 3, "desktop": value.desktop, "ai": value.ai,
                          "publishedAt": "2026-01-01T00:00:00Z"})

    async def publication(self):
        return dict(articles=self.rows, categories=[dict(id='test', label='合成', position=1)], revision=42)


async def run():
    app = FastAPI()
    ledger = Ledger()
    repo = Publication()
    kb = KnowledgeService(repo)
    for key, title, visibility, text in (
        ('sun', '日照示范', 'GUEST', '公开合成摘录一。'),
        ('tide', '潮汐示范', 'MEMBER', '有效会员合成摘录二。'),
        ('wind', '风廊示范', 'OEM', '独立归属合成摘录三。'),
    ):
        article = SaveArticle(expectedRevision=0, title=title, categoryId='test', sourceVersion='release-03',
                              aliases=[title], summary=title, visibility=visibility, kind='KNOWLEDGE',
                              layers=[dict(id='A', text='## 原文\n\n'+text), dict(id='B', text='## 原文\n\n'+ '另一段。'),
                                      dict(id='C', text='## 说明\n\n'+ '第三段。')])
        await kb.save_article(key, article, 'test-author')
        await kb.publish(key, ChangePublication(expectedRevision=1, desktop=True, ai=True), 'test-editor')
    rows = repo.rows
    kb.commerce = ledger
    delivery = KnowledgeDelivery(kb, ledger)
    calls = []
    changes = []
    config = SimpleNamespace(chatEnabled=True, knowledgeEnabled=True, revision=1,
                             chatProvider='deepseek', deepseek=SimpleNamespace(model='deepseek-flash', apiKey='dummy'))
    async def verify(request):
        return dict(subject=dict(user=dict(userId=str(PUBLIC))))
    async def model(url, key, body):
        assert url == "https://api.deepseek.com/chat/completions"
        calls.append(json.dumps(body, ensure_ascii=False))
        if changes:
            changes.pop()()
        return json.dumps(dict(kind='KNOWLEDGE', text='已查询合成内容。', citations=[1]))

    async def web_session(request):
        user = web_identity[0]
        return dict(provenanceRef='web-user-session', subject=dict(user=dict(userId=str(user))))
    web_identity = [PUBLIC]
    app.include_router(create_knowledge_router(kb, SimpleNamespace(require_platform_subject=web_session), None))

    async def web_snapshot(owner):
        web_identity[0] = owner
        events = []
        async def send(evt):
            events.append(evt)
        await app(dict(type='http', http_version='1.1', method='GET', scheme='http',
                       path='/api/v2/knowledge/snapshot', query_string=b'', headers=[]), None, send)
        assert events[0]['status'] == 200 and b'no-store' in dict(events[0]['headers'])[b'cache-control']
        return json.loads(events[-1]['body'])

    async def post(owner, question=None, refs=None, lease=False):
        request = dict(message='只查知识库，'+question) if question else dict(references=refs, includeLease=lease)
        async def read():
            return dict(type='http.request', body=json.dumps(request).encode(), more_body=False)
        events = []
        async def send(evt):
            events.append(evt)
        session = {PUBLIC: b'a'*43, MEMBER: b'b'*43, OEM: b'c'*43}[owner]
        await app(dict(type='http', http_version='1.1', method='POST', scheme='http',
                       path='/api/v2/ai/'+('chat' if question else 'knowledge/check'),
                       query_string=b'', headers=[(b'content-type', b'application/json'),
                       (b'x-yhc-consumption-session', session)]), read, send)
        assert events[0]['status'] == 200, events[-1]
        return json.loads(events[-1]['body'])

    async def denied(owner, key):
        try:
            await delivery.source(owner, key)
        except HTTPException as exc:
            assert exc.status_code == 403
        else:
            raise AssertionError(key)

    with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {'YHCPOWER_AI_SETTINGS_FILE': folder+'/test.json'}), \
            patch.object(api.SettingsFile, 'read', return_value=config), patch.object(api, 'complete', model):
        app.include_router(api.create_ai_router(SimpleNamespace(environment='dev', acceptance_profile='test'),
                                                SimpleNamespace(require_platform_subject=verify), kb))
        for owner in (PUBLIC, MEMBER):
            answer = await post(owner, '日照示范')
            assert answer['kind'] == 'KNOWLEDGE', answer
            assert answer['citations'][0]['text'] == rows[0]['excerpts'][0]['text']
            assert (await delivery.source(owner, 'sun'))['points'] == (0 if owner == MEMBER else 300)
        count = len(calls)
        for owner in (PUBLIC, OEM):
            denied_answer = await post(owner, '潮汐示范')
            assert denied_answer['kind'] == 'INSUFFICIENT' and not denied_answer['citations']
            await denied(owner, 'tide')
        assert (await post(MEMBER, '风廊示范'))['kind'] == 'INSUFFICIENT'
        assert len(calls) == count
        assert not any('有效会员合成摘录二' in x or '独立归属合成摘录三' in x for x in calls)
        answer = await post(MEMBER, '潮汐示范')
        assert answer['kind'] == 'KNOWLEDGE', answer
        cite = answer['citations'][0]
        assert (cite['sourceVersion'], cite['version'], cite['articleId'], cite['excerptId']) == ('release-03',3,'tide','tide-C1')
        source = await delivery.source(MEMBER, 'tide')
        assert cite['text'] in source['article']['layers'][0]['text']
        assert source['points'] == 0
        quote = ExportQuote(articleId='tide', version=3, sourceSha256=source['sourceSha256'], maxPoints=0)
        request_id = uuid4()
        for action in ('reserve', 'settle'):
            assert (await delivery.export(MEMBER, request_id, action, quote))['points'] == 0
        refs = answer['references']
        assert await post(PUBLIC, refs=refs) == []
        assert await post(MEMBER, refs=refs) == refs
        for owner in (PUBLIC, MEMBER):
            snapshot = await web_snapshot(owner)
            card = next(row for row in snapshot['cards'] if row['id'] == 'tide')
            assert bool(card['layers']) == bool(card['canRead']) == (owner == MEMBER)
            if owner == MEMBER:
                assert snapshot['validUntilEpochSeconds'] > time.time() and snapshot['retrieval'] == []
        assert '有效会员合成摘录二' not in str(await kb.snapshot(True))
        assert (await post(PUBLIC, '请逐字引用日照示范原文'))['text'].endswith('公开合成摘录一。')
        assert source['sourceSha256'] == cite['sourceSha256'] and cite['layerId'] == 'A'
        assert (await post(MEMBER, '请逐字引用潮汐示范原文'))['text'].endswith('有效会员合成摘录二。')
        lease = await post(MEMBER, refs=refs, lease=True)
        assert lease['references'] == refs and lease['validUntilEpochSeconds'] > time.time()
        rows[1]['aliases'].append('日照')
        named = await post(MEMBER, '请逐字引用日照示范原文')
        assert 'validUntilEpochSeconds' not in named and {r['articleId'] for r in named['references']} == {'sun'}, named
        assert '潮汐示范' not in calls[-1]
        rows[1]['aliases'].remove('日照')
        # A desktop-only long title cannot redirect a quotation to a shorter, enabled one.
        rows.append({**rows[0], 'title':'日照示范扩展', 'id':'extended', 'ai':False})
        count = len(calls)
        for question in ('请逐字引用《日照示范扩展》原文', '请逐字引用《日照示范不存在》原文'):
            assert (await post(MEMBER, question))['kind'] == 'INSUFFICIENT'
        assert len(calls) == count
        rows.pop()
        # Identical chapter titles and text in A/B still have different published locators.
        original = rows[1]
        duplicate = {**original, 'layers':[original['layers'][0], dict(id='B',text=original['layers'][0]['text']),
                                          original['layers'][2]]}
        duplicate['excerpts'] = chapter_excerpts('tide', duplicate)
        rows[1] = duplicate
        selected, _ = await kb.search_for_ai('潮汐示范', {}, exact=True, member=True)
        assert [(part['id'], part['layerId']) for part in selected[0]['excerpts'][:2]] == [('tide-C1','A'),('tide-C2','B')]
        rows[1] = original
        saved = rows[1]['layers'][0]['text']
        rows[1]['layers'][0]['text'] += '正文变更'
        assert await post(MEMBER, refs=refs) == []
        rows[1]['layers'][0]['text'] = saved
        changes.append(ledger.active.clear)
        assert (await post(MEMBER, '潮汐示范'))['kind'] == 'INSUFFICIENT'
        assert await post(MEMBER, refs=refs) == []
        await denied(MEMBER, 'tide')
        ledger.active.add(MEMBER)
        changes.append(lambda: rows[1].update(version=4, sourceVersion='release-04'))
        assert (await post(MEMBER, '潮汐示范'))['kind'] == 'INSUFFICIENT'
        assert await post(MEMBER, refs=refs) == []
        for part in rows[1]['excerpts']:
            part['text'] = '合成正文没有的误引。'
        count = len(calls)
        assert (await post(MEMBER, '潮汐示范'))['kind'] == 'INSUFFICIENT'
        assert len(calls) == count
        print('Knowledge access ASGI passed', len(calls), 'synthetic model calls,', len(ledger.events), 'mock export actions')


def test_knowledge_scope():
    asyncio.run(run())


if __name__ == '__main__':
    test_knowledge_scope()
