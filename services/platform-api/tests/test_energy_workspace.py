"""Every user has their own enterprises and parks for energy management."""
import asyncio
import json
import os
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI

from yhcpower_platform.admin_staff.policy import Person, refusal
from yhcpower_platform.energy_workspace import (ADMIN_PATH, MAX_BYTES, PATH, PostgresEnergyWorkspaceRepository,
                                                WorkspaceError, create_energy_workspace_router)
from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request
from yhcpower_platform.identity_oem.account_service import AccountError

EMPTY = {'companies': [], 'parks': [], 'removed': [], 'examples': []}
FIRM = {**EMPTY, 'companies': [{'id': 'a', 'name': '甲厂', 'source': '', 'standalone': True,
                               'accounting': {'basis': 'electricity', 'factor': 0.5, 'link': ''}}],
        'parks': [{'id': 'p', 'name': '一期', 'members': ['a']}]}


class Accounts:
    async def authenticate(self, request):
        token = request.headers.get('authorization', '')
        if token not in ('Bearer one', 'Bearer two'):
            raise AccountError('ACCOUNT_SESSION_REQUIRED', 401)
        return {'userId': token[7:]}


class Memory:
    def __init__(self):
        self.rows = {}

    async def read(self, user):
        return self.rows.get(user, {'revision': 0, 'content': None})

    async def save(self, user, expected, content):
        if (await self.read(user))['revision'] != expected:
            raise WorkspaceError('ENERGY_WORKSPACE_CONFLICT', 409)
        self.rows[user] = {'revision': expected + 1, 'content': content}
        return self.rows[user]

    async def summary(self, search, limit, offset):
        return {'users': 0, 'companies': 0, 'parks': 0, 'items': [], 'asked': [search, limit, offset]}


def client(token=None, admin=False):
    app = FastAPI()

    @app.middleware('http')
    async def admitted(request, call_next):
        if admin:
            request.state.admin_person = Person('1', '负责人', owner=True)
        return await call_next(request)
    app.include_router(create_energy_workspace_router(Accounts(), client.memory))
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test',
                             headers={'authorization': f'Bearer {token}'} if token else {})


@pytest.fixture(autouse=True)
def fresh():
    client.memory = Memory()


def put(revision, content):
    return {'expectedRevision': revision, 'content': content}


def test_each_user_reads_and_saves_only_their_own():
    async def run():
        async with client('one') as one, client('two') as two, client() as visitor:
            assert (await one.get(PATH)).json() == {'revision': 0, 'content': None}
            saved = await one.put(PATH, json=put(0, FIRM))
            assert saved.status_code == 200 and saved.json() == {'revision': 1, 'content': FIRM}
            assert saved.headers['cache-control'] == 'no-store'
            assert (await one.get(PATH)).json()['content'] == FIRM
            assert (await two.get(PATH)).json()['content'] is None
            assert (await visitor.get(PATH)).status_code == (await visitor.put(PATH, json=put(0, FIRM))).status_code == 401
            assert (await two.get(PATH, params={'userId': 'one'})).status_code == 403
            clash = await one.put(PATH, json=put(0, EMPTY))
            assert clash.status_code == 409 and clash.json()['detail'] == 'ENERGY_WORKSPACE_CONFLICT'
    asyncio.run(run())


def test_refuses_what_is_not_a_workspace():
    async def run():
        async with client('one') as one:
            for body in (put('0', EMPTY), put(-1, EMPTY), put(0, {}), put(0, {**EMPTY, 'devices': [{'host': '192.168.1.9'}]}),
                         {**put(0, EMPTY), 'userId': 'two'}, put(0, {**EMPTY, 'companies': [{'id': 'a', 'name': '', 'source': ''}]})):
                assert (await one.put(PATH, json=body)).status_code == 422, body
            assert (await one.put(PATH, content=b'{')).status_code == 422
            assert (await one.put(PATH, content=b' ' * (MAX_BYTES + 1))).status_code == 413
        assert client.memory.rows == {}
    asyncio.run(run())


def test_the_admin_list_needs_a_person_with_the_right_part():
    async def run():
        async with client('one') as user, client(admin=True) as admin:
            assert (await user.get(ADMIN_PATH)).status_code == 401
            assert (await admin.get(ADMIN_PATH, params={'search': ' 甲 ', 'offset': 20})).json()['asked'] == ['甲', 20, 20]
    asyncio.run(run())
    assert refusal(Person('2', '小赵', roles=('OPERATIONS',)), 'GET', ADMIN_PATH) is None
    assert refusal(Person('3', '小李', roles=('DATA',)), 'GET', ADMIN_PATH) == 'ADMIN_ROLE_REQUIRED'


def test_the_path_counts_as_an_account_request():
    from starlette.requests import Request
    ask = lambda method, path: is_account_consumer_request(Request(
        {'type': 'http', 'method': method, 'path': path, 'headers': [], 'query_string': b'', 'server': ('test', 80), 'scheme': 'http'}))
    assert ask('GET', PATH) and ask('PUT', PATH)
    assert not ask('DELETE', PATH) and not ask('GET', PATH + '/other')


@pytest.mark.skipif(not os.environ.get('YHC_ENERGY_PG'), reason='owned PostgreSQL with all migrations, opt-in')
def test_the_database_keeps_users_apart_and_refuses_an_outdated_save():
    """YHC_ENERGY_PG is the owner address of a scratch database; the runtime role may sign in there."""
    async def run():
        import asyncpg
        url = os.environ['YHC_ENERGY_PG']
        owner = await asyncpg.connect(url)
        first, second = str(uuid4()), str(uuid4())
        mark = first[:8]
        for user, name in ((first, f'{mark}甲'), (second, f'{mark}乙')):
            await owner.execute(
                "INSERT INTO product_user_account(user_id,login_name,display_name,status,activation_hash,activation_expires_at) "
                "VALUES($1::uuid,$2,$3,'PENDING_ACTIVATION',$4,now())", user, 'u' + user[:8], name, user.replace('-', '') * 2)
        store = PostgresEnergyWorkspaceRepository(url.replace('postgres@', 'yhcpower_runtime@', 1))
        try:
            assert await store.read(first) == {'revision': 0, 'content': None}
            assert (await store.save(first, 0, FIRM))['revision'] == 1
            for outdated in (0, 5):
                with pytest.raises(WorkspaceError, match='CONFLICT'):
                    await store.save(first, outdated, EMPTY)
            hidden = {**FIRM, 'companies': [*FIRM['companies'], {'id': 'b', 'name': '乙厂', 'source': '', 'hidden': True}]}
            assert (await store.save(first, 1, hidden))['revision'] == 2
            assert await store.read(first) == {'revision': 2, 'content': hidden}
            assert (await store.read(second))['content'] is None
            both = await asyncio.gather(*(store.save(second, 0, EMPTY) for _ in range(2)), return_exceptions=True)
            assert sorted(type(x).__name__ for x in both) == ['WorkspaceError', 'dict']
            listed = await store.summary(mark, 1, 0)
            assert [listed[k] for k in ('users', 'companies', 'parks')] == [2, 1, 1] and len(listed['items']) == 1
            assert (await store.summary(mark, 20, 5))['items'] == []
            assert '甲厂' not in json.dumps(listed, ensure_ascii=False)
        finally:
            await owner.execute('DELETE FROM product_user_account WHERE user_id=ANY($1::uuid[])', [first, second])
            assert await owner.fetchval('SELECT count(*) FROM energy_workspace WHERE user_id=ANY($1::uuid[])', [first, second]) == 0
            await owner.close()
    asyncio.run(run())
