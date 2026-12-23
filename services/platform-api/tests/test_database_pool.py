"""Requests share a bounded set of database connections instead of opening one each."""
import asyncio
import os

import asyncpg
import pytest

from yhcpower_platform import database

URL = os.environ.get('YHC_PUBLICATION_PG')
pytestmark = pytest.mark.skipif(not URL, reason='owned PostgreSQL, opt-in')


def test_connections_are_reused_and_bounded(monkeypatch):
    monkeypatch.setenv('YHCPOWER_DATABASE_POOL_SIZE', '3')

    async def run():
        async def one():
            connection = await database.connect(URL, timeout=5, command_timeout=10)
            try:
                await connection.fetchval('SELECT pg_sleep(0.05)')
                return await connection.fetchval('SELECT pg_backend_pid()')
            finally:
                await connection.close()
        backends = await asyncio.gather(*[one() for _ in range(30)])
        assert len(set(backends)) <= 3
        assert database.pool_usage() == [{'size': len(set(backends)), 'idle': len(set(backends)), 'limit': 3}]
        await database.close_pools()
        assert database.pool_usage() == []
    asyncio.run(run())


def test_a_returned_connection_starts_clean_and_cannot_be_used_again():
    async def run():
        first = await database.connect(URL)
        await first.execute("SET application_name='left-behind'")
        transaction = first.transaction()
        await transaction.start()
        await first.execute('CREATE TEMP TABLE left_open(id int) ON COMMIT DROP')
        await first.close()
        await first.close()
        with pytest.raises(asyncpg.InterfaceError):
            await first.fetchval('SELECT 1')
        second = await database.connect(URL)
        try:
            assert await second.fetchval('SHOW application_name') != 'left-behind'
            assert await second.fetchval("SELECT to_regclass('pg_temp.left_open')") is None
        finally:
            await second.close()
            await database.close_pools()
    asyncio.run(run())


def test_the_time_limit_of_a_call_site_is_kept():
    async def run():
        connection = await database.connect(URL, command_timeout=0.2)
        try:
            with pytest.raises((asyncio.TimeoutError, TimeoutError)):
                await connection.fetchval('SELECT pg_sleep(2)')
        finally:
            connection.terminate()
            await database.close_pools()
    asyncio.run(run())


def test_the_pool_can_be_switched_off(monkeypatch):
    monkeypatch.setenv('YHCPOWER_DATABASE_POOL', '0')

    async def run():
        connection = await database.connect(URL, timeout=5)
        try:
            assert isinstance(connection, asyncpg.Connection)
        finally:
            await connection.close()
    asyncio.run(run())
