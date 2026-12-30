from __future__ import annotations

import json

from ..database import connect


class PostgresProjectUsage:
    """How many cloud projects each user keeps, for the admin page."""
    page_size = 20

    def __init__(self, database_url):
        self.database_url = database_url

    async def _value(self, query, *args):
        connection = await connect(self.database_url, timeout=5, command_timeout=15)
        try:
            return await connection.fetchval(query, *args)
        finally:
            await connection.close()

    async def list(self, search: str, page: int) -> dict:
        found = json.loads(await self._value("SELECT public.cloud_project_usage($1,$2,$3)", search, self.page_size, (page - 1) * self.page_size))
        return {**found, "page": page, "pageSize": self.page_size}

    async def set_limit(self, user, projects: int | None) -> bool:
        return await self._value("SELECT public.cloud_project_set_limit($1,$2)", user, projects)
