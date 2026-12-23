"""A browser that already holds a large catalog answer is told "unchanged" instead of being sent it again."""
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

from yhcpower_platform.response_compression import CatalogCompression

state = {'regions': ['北京'] * 2000}


def client():
    app = FastAPI()

    @app.get('/api/v2/catalog/geo-grid/options')
    async def options():
        return state

    @app.get('/api/v2/catalog/products')
    async def products():
        return JSONResponse({'items': []}, headers={'cache-control': 'no-store'})

    @app.get('/api/v2/account/session')
    async def session():
        return {'user': 'a'}

    @app.post('/api/v2/catalog/geo-grid/resolve')
    async def resolve():
        return state
    app.add_middleware(CatalogCompression)
    return TestClient(app)


def test_the_same_answer_is_not_sent_twice_and_a_changed_one_is():
    c = client()
    first = c.get('/api/v2/catalog/geo-grid/options')
    tag = first.headers['etag']
    assert first.status_code == 200 and first.headers['cache-control'] == 'private, no-cache'
    assert first.headers['content-encoding'] == 'gzip' and first.json() == state
    again = c.get('/api/v2/catalog/geo-grid/options', headers={'if-none-match': tag})
    assert again.status_code == 304 and again.content == b'' and again.headers['etag'] == tag
    state['regions'].append('上海')
    changed = c.get('/api/v2/catalog/geo-grid/options', headers={'if-none-match': tag})
    assert changed.status_code == 200 and changed.headers['etag'] != tag and changed.json()['regions'][-1] == '上海'


def test_answers_with_their_own_rule_and_everything_else_are_left_alone():
    c = client()
    products = c.get('/api/v2/catalog/products')
    assert products.headers['cache-control'] == 'no-store' and 'etag' not in products.headers
    assert 'etag' not in c.get('/api/v2/account/session').headers
    assert 'etag' not in c.post('/api/v2/catalog/geo-grid/resolve').headers
