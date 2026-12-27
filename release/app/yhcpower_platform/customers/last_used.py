"""The last day an account was used: one short write per account, day and server process."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import logging
from uuid import UUID

import asyncpg

from ..database import connect

BEIJING = timezone(timedelta(hours=8))
log = logging.getLogger(__name__)


class LastUsed:
    def __init__(self, database_url: str):
        self.database_url, self.day, self.seen = database_url, None, set()

    async def __call__(self, user_id) -> None:
        today = datetime.now(BEIJING).date()
        if today != self.day:
            self.day, self.seen = today, set()
        if user_id in self.seen:
            return
        # Noted first: when the write fails, the next day tries again and nobody waits a second time.
        self.seen.add(user_id)
        connection = None
        try:
            connection = await connect(self.database_url, timeout=2, command_timeout=2)
            await connection.execute(
                "INSERT INTO public.product_account_last_used AS u(user_id,day) VALUES($1,$2) "
                "ON CONFLICT(user_id) DO UPDATE SET day=excluded.day WHERE u.day<excluded.day", UUID(str(user_id)), today)
        except (asyncpg.PostgresError, asyncpg.InterfaceError, OSError, TimeoutError, ValueError) as error:
            log.warning("last use was not recorded: %s", type(error).__name__)
        finally:
            if connection is not None:
                try:
                    await connection.close()
                except (asyncpg.PostgresError, asyncpg.InterfaceError, OSError, TimeoutError):
                    pass
