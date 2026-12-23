"""Financial rules, optimisation and recognition share one way of drafting, checking, publishing and stopping."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from yhcpower_platform.data_recognition import models as recognition, repository as recognition_store
from yhcpower_platform.data_recognition.routes import create_data_recognition_router
from yhcpower_platform.data_recognition.service import RecognitionService
from yhcpower_platform.financial_capability import models as financial, repository as financial_store
from yhcpower_platform.financial_capability.routes import create_financial_capability_router
from yhcpower_platform.financial_capability.service import FinancialService
from yhcpower_platform.optimization_plugin import models as optimization, repository as optimization_store
from yhcpower_platform.optimization_plugin.routes import create_optimization_plugin_router
from yhcpower_platform.optimization_plugin.service import OptimizationService

ACTOR = '11111111-1111-4111-8111-111111111111'
SOURCE = {'sourceId': '00000000-0000-4000-8000-0000000000aa', 'sourceTypeCode': 'OFFICIAL_NOTICE', 'locator': 'https://example.com/a',
          'version': None, 'sha256': None}


class Gate:
    async def require(self, request, feature, operation, country):
        return {'subject': {'user': {'userId': ACTOR}}}

    async def require_platform_administrator(self, request):
        return None


PLUGINS = {
    'financial': (financial, financial_store.InMemoryFinancialRepository, FinancialService, create_financial_capability_router,
                  '/api/v2/admin/system/financial-capabilities', '/api/v2/system/financial-capability', 'FINANCIAL_CAPABILITY', ''),
    'optimization': (optimization, optimization_store.InMemoryOptimizationRepository, OptimizationService, create_optimization_plugin_router,
                     '/api/v2/admin/system/optimization-plugins', '/api/v2/system/optimization-plugin', 'OPTIMIZATION_PLUGIN', ''),
    'recognition': (recognition, recognition_store.InMemoryRecognitionRepository, RecognitionService, create_data_recognition_router,
                    '/api/v2/admin/system/data-recognition-plugins', '/api/v2/system/data-recognition-plugin', 'DATA_RECOGNITION',
                    '&projectType=RESIDENTIAL'),
}


@pytest.mark.parametrize('name', PLUGINS)
def test_a_plugin_goes_from_draft_to_published_to_stopped_at_its_own_addresses(name):
    models, store, service, router, admin, read, prefix, project = PLUGINS[name]
    app = FastAPI()
    app.include_router(router(service(store()), Gate()))
    client, q, item = TestClient(app), '?countryCode=CN', f'{admin}/{models.KEY}'

    start = client.get(item + q).json()
    assert start['status'] == 'MISSING' and start['template']['presetKey'] == models.KEY
    assert client.get(read + q + project).json()['items'] == []

    # A draft that still lacks what publishing needs is kept, but cannot be published.
    template = models.initial_template('CN')
    assert client.put(item + q, json={'expectedRevision': 0, 'configuration': template}).json()['status'] == 'DRAFT'
    refused = client.post(item + '/validate' + q, json={'expectedRevision': 1})
    assert refused.status_code == 422 and refused.json()['detail']['code'] == prefix + '_INCOMPLETE'
    assert 'sourceRefs' in refused.json()['detail']['missingFields']
    assert client.put(item + q, json={'expectedRevision': 0, 'configuration': template}).json()['detail'] == prefix + '_REVISION_CONFLICT'

    complete = {**template, 'sourceRefs': [SOURCE]}
    if 'tiers' in complete['parameters']:
        complete['parameters'] = {**complete['parameters'],
                                  'tiers': {band: {field: '0.1' for field in rates} for band, rates in complete['parameters']['tiers'].items()}}
    assert client.put(item + q, json={'expectedRevision': 1, 'configuration': complete}).status_code == 200
    proof = client.post(item + '/validate' + q, json={'expectedRevision': 2}).json()['validationFingerprint']
    assert client.post(item + '/publish' + q, json={'expectedRevision': 2, 'validationFingerprint': 'c' * 64}).json()['detail'] == prefix + '_VALIDATION_CONFLICT'
    published = client.post(item + '/publish' + q, json={'expectedRevision': 2, 'validationFingerprint': proof}).json()
    release = published['current']['releaseId']
    assert published['status'] == 'PUBLISHED' and published['draft'] is None

    current = client.get(read + q + project).json()
    assert current['status'] == 'PUBLISHED' and current['items'][0]['releaseId'] == release
    assert ('projectType' in current) == bool(project)
    assert client.get(read + '/head' + q + project).json()['releaseId'] == release
    assert client.get(f'{read}/releases/{release}{q}').json()['configuration'] == published['current']['configuration']

    stopped = client.post(item + '/stop' + q, json={'expectedRevision': 3, 'expectedReleaseId': release}).json()
    assert stopped['status'] == 'STOPPED' and client.get(read + q + project).json()['items'] == []
    # The stopped version stays readable for projects that used it.
    assert client.get(f'{read}/releases/{release}{q}').json()['status'] == 'INACTIVE'
    assert client.get(f'{admin}/SOMETHING_ELSE{q}').json()['detail'] == prefix + '_NOT_FOUND'


def test_only_recognition_asks_which_project_type_is_read():
    models, store, service, router, admin, read, prefix, project = PLUGINS['recognition']
    app = FastAPI()
    app.include_router(router(service(store()), Gate()))
    client = TestClient(app)
    assert client.get(read + '?countryCode=CN').status_code == 422
    assert client.get(read + '?countryCode=CN&projectType=NOPE').json()['detail'] == 'DATA_RECOGNITION_INPUT_INVALID'
    models, store, service, router, admin, read, prefix, project = PLUGINS['financial']
    app = FastAPI()
    app.include_router(router(service(store()), Gate()))
    assert TestClient(app).get(read + '?countryCode=CN&projectType=RESIDENTIAL').json()['detail'] == 'FINANCIAL_CAPABILITY_INPUT_INVALID'
