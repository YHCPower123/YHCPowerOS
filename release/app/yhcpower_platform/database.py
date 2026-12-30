"""Shared database connections.

Every repository used to open a connection of its own for each request and close it again, which
costs a new login to PostgreSQL every time and has no upper limit when many people use the site at
once. `connect` is a drop-in for `asyncpg.connect`: it hands out a connection from one shared pool
per database address, and `close()` on what it returns gives the connection back instead of
closing it. Under load, requests wait briefly for a free connection instead of piling new ones
onto the database.

YHCPOWER_DATABASE_POOL_SIZE  most connections one server process keeps per address (default 10)
YHCPOWER_DATABASE_POOL=0     opens a connection per call, as before
"""
from __future__ import annotations

import asyncio
import os
import weakref

import asyncpg

# Keeps a waiting request from hanging when every connection is busy for long.
ACQUIRE_SECONDS = 10.0
IDLE_SECONDS = 120.0

_pools: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, dict[str, asyncpg.Pool]]" = weakref.WeakKeyDictionary()
_opening: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, dict[str, asyncio.Lock]]" = weakref.WeakKeyDictionary()


def _pool_size() -> int:
    try:
        return max(1, min(100, int(os.environ.get("YHCPOWER_DATABASE_POOL_SIZE", "10"))))
    except ValueError:
        return 10


class PooledConnection:
    """A borrowed connection. Everything not listed here is the connection's own."""

    _TIMED = frozenset(("execute", "executemany", "fetch", "fetchrow", "fetchval"))

    def __init__(self, pool: asyncpg.Pool, connection: asyncpg.Connection, command_timeout: float | None):
        self._pool, self._connection, self._command_timeout = pool, connection, command_timeout

    def __getattr__(self, name):
        target = getattr(self._lent(), name)
        if self._command_timeout is None or name not in self._TIMED:
            return target
        limit = self._command_timeout

        def timed(*args, timeout=None, **kwargs):
            return target(*args, timeout=limit if timeout is None else timeout, **kwargs)
        return timed

    def _lent(self) -> asyncpg.Connection:
        if self._connection is None:
            raise asyncpg.InterfaceError("the connection has been given back")
        return self._connection

    def is_closed(self) -> bool:
        return self._connection is None or self._connection.is_closed()

    async def close(self, *, timeout: float | None = None) -> None:
        connection, self._connection = self._connection, None
        if connection is not None:
            # Rolls back whatever was left open and clears session settings before the next user.
            await self._pool.release(connection, timeout=timeout)

    def terminate(self) -> None:
        connection, self._connection = self._connection, None
        if connection is not None:
            connection.terminate()


async def _pool(dsn: str, timeout: float | None) -> asyncpg.Pool:
    loop = asyncio.get_running_loop()
    pools = _pools.setdefault(loop, {})
    pool = pools.get(dsn)
    if pool is not None:
        return pool
    async with _opening.setdefault(loop, {}).setdefault(dsn, asyncio.Lock()):
        pool = pools.get(dsn)
        if pool is None:
            # No connection is opened until somebody needs one, so an unreachable database fails
            # the request that asked, exactly as a direct connection did.
            pool = asyncpg.create_pool(dsn, min_size=0, max_size=_pool_size(), timeout=timeout or 10,
                                       max_inactive_connection_lifetime=IDLE_SECONDS)
            await pool
            pools[dsn] = pool
        return pool


async def connect(dsn: str, *, timeout: float | None = None, command_timeout: float | None = None):
    if os.environ.get("YHCPOWER_DATABASE_POOL", "1") == "0":
        return await asyncpg.connect(dsn, timeout=timeout or 60, command_timeout=command_timeout)
    pool = await _pool(dsn, timeout)
    connection = await pool.acquire(timeout=max(timeout or 0, ACQUIRE_SECONDS))
    return PooledConnection(pool, connection, command_timeout)


async def close_pools() -> None:
    """On shutdown: finish what is running, then close this process's connections."""
    pools = _pools.pop(asyncio.get_running_loop(), {})
    for pool in pools.values():
        try:
            await asyncio.wait_for(pool.close(), 10)
        except (asyncio.TimeoutError, TimeoutError):
            pool.terminate()


def pool_usage() -> list[dict[str, int]]:
    """For the health page: how many connections exist and how many are free, per address."""
    try:
        pools = _pools.get(asyncio.get_running_loop(), {})
    except RuntimeError:
        return []
    return [{"size": pool.get_size(), "idle": pool.get_idle_size(), "limit": pool.get_max_size()} for pool in pools.values()]
