"""The timed job. Every step claims its work in the database, so several processes do no harm."""
from __future__ import annotations

import asyncio
import logging
import secrets

from ..customers.repository import collect as collect_customers
from ..database import connect
from . import user_messages, work_notices

SECONDS = 30
log = logging.getLogger(__name__)
RUNNER = secrets.token_hex(8)


async def collect_work(connection) -> None:
    """Servers can see different disks and backups, so only one of them reports until it stops doing so."""
    if await connection.fetchval("UPDATE public.admin_notice_settings SET runner=$1,runner_until=now()+interval '3 minutes' "
                                 "WHERE runner=$1 OR runner_until<now() RETURNING true", RUNNER):
        await work_notices.collect(connection)


async def deliver_user(connection, sender) -> None:
    if sender is not None:
        await user_messages.deliver(connection, sender)


async def remind(connection) -> None:
    """Days that are watched in the projects. The database does it once a day, whoever asks."""
    await connection.execute("SELECT public.project_due_remind()")


async def round_once(database_url: str, sender) -> None:
    connection = await connect(database_url, timeout=5, command_timeout=30)
    try:
        for step in (lambda: collect_customers(connection), lambda: collect_work(connection), lambda: work_notices.deliver(connection),
                     lambda: remind(connection), lambda: user_messages.collect(connection), lambda: deliver_user(connection, sender)):
            try:
                await step()
            except Exception as error:  # One failing part must not stop the others; the next round tries again.
                log.warning("message round failed: %s", type(error).__name__)
    finally:
        await connection.close()


async def run(database_url: str, sender) -> None:
    while True:
        try:
            await round_once(database_url, sender)
        except asyncio.CancelledError:
            raise
        except Exception as error:
            log.warning("message database unavailable: %s", type(error).__name__)
        await asyncio.sleep(SECONDS)
