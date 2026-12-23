"""Whatever is published moves the counter of its content; clients ask one small question."""
import asyncio
import os
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pytest

from yhcpower_platform.admin_staff.policy import Person, refusal
from yhcpower_platform.main import create_app
from yhcpower_platform.publication.registry import CONTENTS, KINDS
from yhcpower_platform.publication.service import PostgresPublicationRepository, PublicationService
from yhcpower_platform.settings import Settings

AT = datetime(2026, 12, 1, tzinfo=timezone.utc)


class Stored:
    def __init__(self):
        self.counters = {'TOU_PLAN': (3, AT), 'ADMIN_REGION': (1, AT), 'PRICE_AREA': (2, AT), 'LATER_KIND': (4, AT)}
        self.reads = 0

    async def clock(self):
        self.reads += 1
        return dict(self.counters)

    async def status(self):
        return {'TOU_PLAN': (120, AT), 'ADMIN_REGION': (3300, None)}, {'tou': 2, 'rule-capacity': 1, 'region-rule': 1}


def api(stored):
    app = create_app(settings=Settings(environment='dev', version_manifest_path=Path('unused-manifest.json')),
                     publication_repository=stored)
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test')


def test_every_kind_belongs_to_one_content_and_every_page_is_named():
    kinds = [kind for content in CONTENTS for kind in content.kinds]
    assert len(kinds) == len(set(kinds)) == len(KINDS)
    assert len({content.key for content in CONTENTS}) == len(CONTENTS)
    menu = (Path(__file__).parents[3] / 'apps/admin-web/src/lib/adminMenu.ts').read_text('utf-8')
    for content in CONTENTS:
        for page in content.pages:
            assert f"key: '{page}'" in menu, page


def test_clients_get_one_counter_per_content_and_an_unchanged_answer_costs_nothing():
    async def run():
        stored = Stored()
        async with api(stored) as client:
            first = await client.get('/api/v2/sync/heads')
            assert first.status_code == 200
            body = first.json()
            assert body['contents']['tou'] == 3 and body['contents']['regions'] == 3 and body['contents']['products'] == 0
            assert set(body['contents']) == {content.key for content in CONTENTS}
            # A kind this list does not name yet still tells clients that something changed.
            assert body['sequence'] == 10 and body['checkAfterSeconds'] >= 60
            again = await client.get('/api/v2/sync/heads', headers={'If-None-Match': first.headers['etag']})
            assert again.status_code == 304 and again.content == b''
            assert stored.reads == 1
    asyncio.run(run())


def test_counters_are_read_again_after_a_few_seconds():
    async def run():
        stored, time = Stored(), [100.0]
        service = PublicationService(stored, now=lambda: time[0])
        assert (await service.heads())['contents']['tou'] == 3
        stored.counters['TOU_PLAN'] = (4, AT)
        assert (await service.heads())['contents']['tou'] == 3
        time[0] += 6
        heads = await service.heads()
        assert heads['contents']['tou'] == 4 and heads['sequence'] == 11
    asyncio.run(run())


def test_the_admin_list_shows_amount_drafts_and_last_change():
    async def run():
        overview = await PublicationService(Stored()).overview()
        items = {item['key']: item for item in overview['items']}
        assert items['tou'] == {'key': 'tou', 'title': '分时时段', 'group': '基础数据', 'page': 'tou', 'delivery': 'COPY',
                                'published': 120, 'drafts': 2, 'lastChangedAt': AT.isoformat(), 'sequence': 3}
        assert items['regions']['published'] == 3300 and items['rules']['drafts'] == 2
        assert items['products']['lastChangedAt'] is None and overview['unlisted'] == ['LATER_KIND']
    asyncio.run(run())


def test_the_list_is_for_signed_in_staff_of_any_part():
    async def run():
        async with api(Stored()) as client:
            assert (await client.get('/api/v2/admin/publications')).status_code == 401
    asyncio.run(run())
    assert refusal(Person('2', '小王', roles=('CONTENT',)), 'GET', '/api/v2/admin/publications') is None


@pytest.mark.skipif(not os.environ.get('YHC_PUBLICATION_PG'), reason='owned PostgreSQL with all migrations, opt-in')
def test_publications_move_the_counters_and_drafts_do_not():
    """YHC_PUBLICATION_PG is the address of a scratch database; everything is rolled back."""
    async def run():
        import asyncpg
        url = os.environ['YHC_PUBLICATION_PG']
        connection = await asyncpg.connect(url)
        transaction = connection.transaction()
        await transaction.start()
        try:
            async def counter(kind):
                return await connection.fetchval('SELECT sequence FROM publication_clock WHERE kind=$1', kind) or 0
            actor = '4e8d6310-f2ba-4bd1-9c96-cfb534815156'
            before = await counter('CALCULATION_RULE')
            await connection.execute(
                "INSERT INTO calculation_rule_release(country_code,rule_key,published_revision,content,note) "
                "SELECT country_code,rule_key,max(published_revision)+1,'{}','test' FROM calculation_rule_release "
                "WHERE rule_key='REGION_DATA' GROUP BY 1,2")
            assert await counter('CALCULATION_RULE') == before + 1
            before = await counter('STORAGE_THRESHOLD')
            await connection.execute('UPDATE storage_threshold_settings SET revision=revision+1')
            assert await counter('STORAGE_THRESHOLD') == before + 1
            # A catalog object: the draft is silent, publishing counts once for the whole statement.
            before = await counter('PROVINCE_CARBON_REFERENCE')
            await connection.execute('ALTER TABLE catalog_release DISABLE TRIGGER USER')
            await connection.execute('ALTER TABLE catalog_release ENABLE TRIGGER publication_clock_release_insert')
            await connection.execute('ALTER TABLE catalog_release ENABLE TRIGGER publication_clock_release_update')
            await connection.execute('ALTER TABLE catalog_release ENABLE TRIGGER publication_clock_release_delete')
            await connection.execute('ALTER TABLE catalog_object DISABLE TRIGGER USER')
            objects = [await connection.fetchval(
                "INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) "
                "VALUES(gen_random_uuid(),'PROVINCE_CARBON_REFERENCE','GLOBAL',now(),$1::uuid) RETURNING object_id", actor) for _ in range(2)]
            await connection.execute(
                "INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) "
                "SELECT gen_random_uuid(),id,1,'DRAFT',now(),now(),$2::uuid,'1.0.0' FROM unnest($1::uuid[]) AS given(id)", objects, actor)
            assert await counter('PROVINCE_CARBON_REFERENCE') == before
            await connection.execute(
                "UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by=$2::uuid "
                "WHERE object_id=ANY($1::uuid[])", objects, actor)
            assert await counter('PROVINCE_CARBON_REFERENCE') == before + 1
            await connection.execute('DELETE FROM catalog_release WHERE object_id=$1', objects[0])
            assert await counter('PROVINCE_CARBON_REFERENCE') == before + 2
            status = {row['kind']: row['published'] for row in await connection.fetch('SELECT * FROM publication_status()')}
            assert status['PROVINCE_CARBON_REFERENCE'] == 1
            heads = await PublicationService(type('Read', (), {'clock': lambda self: read_clock(connection)})()).heads()
            assert heads['contents']['carbon'] == before + 2
        finally:
            await transaction.rollback()
            await connection.close()

    async def read_clock(connection):
        rows = await connection.fetch('SELECT kind,sequence,changed_at FROM publication_clock')
        return {row['kind']: (row['sequence'], row['changed_at']) for row in rows}
    asyncio.run(run())


def test_the_repository_answers_unavailable_instead_of_failing():
    async def run():
        from yhcpower_platform.publication.service import PublicationError
        with pytest.raises(PublicationError):
            await PostgresPublicationRepository('postgresql://nobody@127.0.0.1:1/none').clock()
    asyncio.run(run())


def test_web_and_acceptance_gates_let_the_small_question_through():
    from yhcpower_platform.identity_oem.product_web_login import WEB_ROUTES
    source = Path(__file__).parents[1] / 'src/yhcpower_platform/acceptance/service.py'

    assert ('GET', '/api/v2/sync/heads') in WEB_ROUTES
    assert "'/api/v2/sync/heads'" in source.read_text(encoding='utf-8')
