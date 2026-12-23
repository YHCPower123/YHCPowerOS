"""Several processes share the port: reads are answered where they land, everything else reaches the main process."""
import asyncio

import httpx
from fastapi import FastAPI, Request

from yhcpower_platform.request_guard import RequestGuard
from yhcpower_platform.serve import HandOver, handled_here


def test_only_listed_reads_stay_in_a_reading_process():
    assert handled_here('GET', '/api/v2/sync/heads') and handled_here('HEAD', '/api/v2/catalog/tou-plans/effective-year')
    assert handled_here('GET', '/api/v1/catalog-data/packages/a/chunks/b')
    assert not handled_here('POST', '/api/v2/catalog/geo-grid/resolve')          # even a harmless POST goes to the main process
    assert not handled_here('GET', '/api/v2/admin-access/session') and not handled_here('GET', '/api/v2/account/session')
    assert not handled_here('GET', '/api/v2/admin/publications')


def app(name):
    served = FastAPI()

    @served.get('/api/v2/sync/heads')
    async def heads():
        return {'by': name}

    @served.post('/api/v2/admin/things')
    async def change(request: Request):
        return {'by': name, 'body': (await request.body()).decode(), 'from': request.client.host,
                'origin': request.headers.get('origin'), 'cookie': request.headers.get('cookie')}

    @served.get('/api/v2/admin/missing')
    async def missing():
        from fastapi import HTTPException
        raise HTTPException(404, 'NOT_HERE')
    return served


def run(reader, calls):
    async def scenario():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=reader, client=('8.8.8.8', 1)), base_url='http://server') as client:
            return [await client.request(method, path, **options) for method, path, options in calls]
    return asyncio.run(scenario())


def test_changes_are_handed_to_the_main_process_with_everything_the_browser_sent():
    main = RequestGuard(app('main'), limit=2, secret='shared')
    reader = HandOver(app('reader'), '', client=httpx.AsyncClient(transport=httpx.ASGITransport(app=main, client=('127.0.0.1', 9))), secret='shared')
    headers = {'origin': 'https://admin.example', 'cookie': 'a=b', 'x-yhcpower-client-address': '6.6.6.6'}
    answers = run(reader, [('GET', '/api/v2/sync/heads', {}), ('POST', '/api/v2/admin/things', {'content': b'hello', 'headers': headers}),
                           ('POST', '/api/v2/admin/things', {'content': b'again'}), ('GET', '/api/v2/admin/missing', {})])
    assert answers[0].json() == {'by': 'reader'}
    # The caller cannot name an address of its own.
    assert answers[1].json() == {'by': 'main', 'body': 'hello', 'from': '8.8.8.8', 'origin': 'https://admin.example', 'cookie': 'a=b'}
    assert answers[2].json()['body'] == 'again'
    # The main process counts what was handed over against the real caller.
    assert answers[3].status_code == 429


def test_while_the_main_process_restarts_callers_are_told_to_try_again():
    reader = HandOver(app('reader'), '/nonexistent/main.sock')
    answers = run(reader, [('POST', '/api/v2/admin/things', {'content': b'x'}), ('GET', '/api/v2/sync/heads', {})])
    assert answers[0].status_code == 503 and answers[0].json() == {'detail': 'SERVICE_RESTARTING'} and answers[0].headers['retry-after'] == '3'
    assert answers[1].status_code == 200


def test_a_caller_on_the_public_port_cannot_pretend_to_be_someone_else():
    answers = run(RequestGuard(app('main'), limit=0, secret='shared'),
                  [('POST', '/api/v2/admin/things', {'content': b'x', 'headers': {'x-yhcpower-client-address': '6.6.6.6', 'x-yhcpower-handover': 'guess'}})])
    assert answers[0].json()['from'] == '8.8.8.8'
