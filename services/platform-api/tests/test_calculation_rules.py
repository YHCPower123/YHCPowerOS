"""Rule maintenance: drafts, publishing, history and the copy that projects read."""
import asyncio
from copy import deepcopy
import json
import os
from pathlib import Path

import httpx
import pytest

from yhcpower_platform.calculation_rules.repository import InMemoryCalculationRuleRepository
from yhcpower_platform.load_policy.repository import InMemoryLoadPolicyRepository
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings

ACTOR = '4e8d6310-f2ba-4bd1-9c96-cfb534815156'
FIXTURE = json.loads((Path(__file__).parents[3] / 'tests/fixtures/calculation-rules-current.json').read_text('utf-8'))
RULE = FIXTURE['gridCapacity']
ADMIN = '/api/v2/admin/calculation-rules/GRID_CAPACITY'
CN = {'countryCode': 'CN'}


class LoadPolicy(InMemoryLoadPolicyRepository):
    async def current(self, country, policy_id=None):
        value = json.loads((Path(__file__).parents[3] / 'tests/fixtures/load-policy-boundary.json').read_text('utf-8'))
        current = deepcopy(value['currents'][1])
        current['defaultParameters']['monthlyProfile'] = {
            'profileId': 'NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1', 'baseRatiosPercent': FIXTURE['monthWeights']}
        return current


def client(repository):
    def provider(request):
        admin = request.headers.get('x-test-admin') == '1'
        return {'trustKind': 'TEST', 'provenanceRef': 'SYNTHETIC:rules', 'subject': {'user': {'userId': ACTOR}},
                'edition': {'defaultCountry': 'CN'}, 'platformAdministrator': admin,
                'grants': [{'grantRef': 'SYNTHETIC:rules', 'countryCodes': ['CN'], 'featureCodes': ['LOAD_POLICY'],
                            'operations': ['READ'], 'scope': {'scopeType': 'GLOBAL', 'ownerOemId': None}}]}
    app = create_app(settings=Settings(environment='dev', version_manifest_path=Path('unused-manifest.json')),
                     calculation_rule_repository=repository, load_policy_repository=LoadPolicy(),
                     catalog_access_provider=provider, catalog_access_test_mode=True)
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test',
                             headers={'x-test-admin': '1'}, params=CN)


async def lifecycle(repository, first):
    """The same journey for the test storage and for PostgreSQL."""
    async with client(repository) as api:
        state = (await api.get(ADMIN)).json()
        assert state['publishedRevision'] == first
        content = deepcopy(RULE)
        content['COMMERCIAL_INDUSTRIAL']['factor'] = '3.2'
        saved = await api.put(ADMIN + '/draft', json={'expectedRevision': state['revision'], 'content': content})
        assert saved.status_code == 200, saved.text
        # A draft reaches nobody until it is published.
        assert (await api.get('/api/v2/catalog/calculation-rules/current')).json()['revision'] == first
        stale = await api.put(ADMIN + '/draft', json={'expectedRevision': state['revision'], 'content': content})
        assert (stale.status_code, stale.json()['detail']) == (409, 'CALCULATION_RULE_REVISION_CONFLICT')
        revision = saved.json()['revision']
        published = (await api.post(ADMIN + '/publish', json={'expectedRevision': revision, 'note': '系数调整'})).json()
        assert published['publishedRevision'] == first + 1 and published['draft'] is None
        current = (await api.get('/api/v2/catalog/calculation-rules/current')).json()
        assert current == {'contractVersion': '1.0.0', 'countryCode': 'CN', 'revision': first + 1,
                           'gridCapacity': content, 'monthWeights': FIXTURE['monthWeights'], 'weatherSeats': {}}
        empty = await api.post(ADMIN + '/publish', json={'expectedRevision': published['revision']})
        assert empty.json()['detail'] == 'CALCULATION_RULE_DRAFT_MISSING'
        history = (await api.get(ADMIN + '/history')).json()['items']
        assert [(row['publishedRevision'], row['note'], row['publishedBy']) for row in history][0] == (
            first + 1, '系数调整', ACTOR)
        restored = (await api.post(ADMIN + '/restore', json={
            'expectedRevision': published['revision'], 'publishedRevision': first + 1})).json()
        assert restored['draft'] == content and restored['publishedRevision'] == first + 1
        dropped = (await api.post(ADMIN + '/discard', json={'expectedRevision': restored['revision']})).json()
        assert dropped['draft'] is None and dropped['published'] == content


def test_lifecycle_in_memory():
    asyncio.run(lifecycle(InMemoryCalculationRuleRepository(), 0))


def test_lifecycle_postgres():
    url = os.environ.get('CALCULATION_RULE_TEST_DATABASE_URL')
    if not url:
        pytest.skip('needs a disposable migrated database')
    from yhcpower_platform.calculation_rules.repository import PostgresCalculationRuleRepository
    repository = PostgresCalculationRuleRepository(url)
    seeded = asyncio.run(repository.state('CN', 'GRID_CAPACITY'))
    if seeded['publishedRevision'] == 1:
        assert seeded['published'] == RULE
    asyncio.run(lifecycle(repository, seeded['publishedRevision']))


def test_reading_and_maintaining_are_separate():
    async def run():
        async with client(InMemoryCalculationRuleRepository()) as api:
            reader = {'x-test-admin': '0'}
            assert (await api.get(ADMIN, headers=reader)).status_code == 403
            body = {'expectedRevision': 0, 'content': RULE}
            assert (await api.put(ADMIN + '/draft', headers=reader, json=body)).status_code == 403
            missing = await api.get('/api/v2/catalog/calculation-rules/current', headers=reader)
            assert missing.json() == {'contractVersion': '1.0.0', 'countryCode': 'CN', 'revision': 0,
                                      'gridCapacity': None, 'monthWeights': None, 'weatherSeats': {}}
            assert (await api.get('/api/v2/admin/calculation-rules/OTHER')).status_code == 422
    asyncio.run(run())


@pytest.mark.parametrize('path,value,reason', [
    (('COMMERCIAL_INDUSTRIAL', 'tiers'), ['500', '315'], '从小到大'),
    (('COMMERCIAL_INDUSTRIAL', 'factor'), '0', '系数'),
    (('RESIDENTIAL', 'safetyRatio'), '1.1', '安全比例'),
    (('COMMERCIAL_INDUSTRIAL', 'factor'), 'abc', '最多 4 位小数'),
    (('UTILITY_SCALE', 'lines'), RULE['UTILITY_SCALE']['lines'][:2], '最后一行'),
])
def test_invalid_numbers_say_what_to_fix(path, value, reason):
    async def run():
        async with client(InMemoryCalculationRuleRepository()) as api:
            content = deepcopy(RULE)
            content[path[0]][path[1]] = value
            answer = await api.put(ADMIN + '/draft', json={'expectedRevision': 0, 'content': content})
            assert answer.status_code == 422
            assert reason in answer.json()['detail']
    asyncio.run(run())


def test_region_rule_reaches_new_projects_only_after_publishing():
    async def journey():
        async with client(InMemoryCalculationRuleRepository()) as api:
            admin, read = '/api/v2/admin/calculation-rules/REGION_DATA', '/api/v2/catalog/calculation-rules/current'
            seats = {'CN_C_1101': 'CN_D_110112000000'}
            saved = await api.put(admin + '/draft', json={
                'expectedRevision': 0, 'content': {'weatherBasis': 'GOVERNMENT_SEAT', 'seats': seats}})
            assert saved.status_code == 200 and (await api.get(read)).json()['weatherSeats'] == {}
            await api.post(admin + '/publish', json={'expectedRevision': 1})
            assert (await api.get(read)).json()['weatherSeats'] == seats
            for content in ({'weatherBasis': 'AVERAGE', 'seats': seats}, {'weatherBasis': 'GOVERNMENT_SEAT', 'seats': {'北京': '通州'}}):
                wrong = await api.put(admin + '/draft', json={'expectedRevision': 2, 'content': content})
                assert wrong.status_code == 422
    asyncio.run(journey())
