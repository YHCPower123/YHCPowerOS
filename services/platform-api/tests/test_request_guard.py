"""Requests are numbered, the slow and failed ones are written down, and no single address takes the whole server."""
import asyncio
import logging

import httpx
from fastapi import FastAPI

from yhcpower_platform.request_guard import RequestGuard


class Clock:
    def __init__(self):
        self.value = 0.0

    def __call__(self):
        return self.value


def served(guard_options, calls):
    app = FastAPI()

    @app.get('/api/v2/thing')
    async def thing():
        return {'ok': True}

    @app.get('/api/v2/broken')
    async def broken():
        raise RuntimeError('x')

    @app.get('/health/live')
    async def live():
        return {'status': 'ok'}

    guard = RequestGuard(app, **guard_options)

    async def scenario():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=guard, raise_app_exceptions=False), base_url='http://server') as client:
            return [await client.request(method, path, headers=headers) for method, path, headers in calls]
    return asyncio.run(scenario()), guard


def test_each_address_gets_its_share_and_it_comes_back_with_time(caplog):
    clock = Clock()
    caplog.set_level(logging.INFO, logger='yhcpower.access')
    one, two = {'x-forwarded-for': '1.1.1.1, 10.0.0.1'}, {'x-forwarded-for': '2.2.2.2'}
    answers, guard = served(dict(limit=2, trusted_proxy=True, now=clock), [
        ('GET', '/api/v2/thing', one), ('GET', '/api/v2/thing', one), ('GET', '/api/v2/thing', one),
        ('GET', '/api/v2/thing', two), ('GET', '/health/live', one)])
    assert [a.status_code for a in answers] == [200, 200, 429, 200, 200]          # health checks are never counted
    assert answers[2].json() == {'detail': 'TOO_MANY_REQUESTS'} and answers[2].headers['retry-after'] == '10'
    assert all(len(a.headers['x-request-id']) == 16 for a in answers)
    clock.value = 30.0                                                           # half a minute gives back half the share
    assert guard.allowed('1.1.1.1') and not guard.allowed('1.1.1.1')
    lines = [record.getMessage() for record in caplog.records]
    assert sum('status=429' in line and 'from=1.1.1.1' in line for line in lines) == 1
    assert not any('/health/live' in line for line in lines)


def test_a_given_number_is_kept_failures_are_logged_and_forwarded_addresses_need_trust(caplog):
    caplog.set_level(logging.INFO, logger='yhcpower.access')
    answers, guard = served(dict(limit=0, trusted_proxy=False), [
        ('GET', '/api/v2/thing', {'x-request-id': 'abc12345XYZ', 'x-forwarded-for': '9.9.9.9'}),
        ('GET', '/api/v2/thing', {'x-request-id': 'bad id!'}), ('GET', '/api/v2/broken', {})])
    assert answers[0].headers['x-request-id'] == 'abc12345XYZ' and answers[1].headers['x-request-id'] != 'bad id!'
    assert answers[2].status_code == 500
    lines = [record.getMessage() for record in caplog.records]
    assert guard.limit == 0
    assert 'from=9.9.9.9' not in lines[0] and 'id=abc12345XYZ' in lines[0] and 'path=/api/v2/thing status=200' in lines[0]
    assert caplog.records[-1].levelno == logging.WARNING and 'path=/api/v2/broken status=500' in lines[-1]


def test_without_knowing_the_real_callers_nobody_is_held_back():
    answers, guard = served(dict(limit=1, trusted_proxy=False), [('GET', '/api/v2/thing', {'x-forwarded-for': '1.1.1.1'})] * 3)
    assert [a.status_code for a in answers] == [200, 200, 200]      # all arrive from the gateway's own address
