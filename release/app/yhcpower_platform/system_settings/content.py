"""Settings kept as one record with a revision: storage and the administrator-only routes."""
import json

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response

from ..database import connect as pooled_connect
from .models import SystemSettingsError


class PostgresContentRepository:
    """`table` is a name from this program, never input."""

    def __init__(self, database_url, table, code):
        self.database_url = database_url
        self.table = table
        self.code = code

    async def _row(self, statement, *values):
        if self.database_url is None:
            raise SystemSettingsError(self.code + '_STORAGE_UNAVAILABLE', 503)
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=10)
            row = await connection.fetchrow(statement, *values)
        except (asyncpg.PostgresError, OSError, TimeoutError) as error:
            raise SystemSettingsError(self.code + '_STORAGE_UNAVAILABLE', 503) from error
        finally:
            if connection is not None:
                await connection.close()
        return {**json.loads(row['content']), 'revision': row['revision']} if row else None

    async def get(self):
        value = await self._row(f'SELECT revision,content FROM public.{self.table} WHERE singleton')
        if value is None:
            raise SystemSettingsError(self.code + '_STORAGE_UNAVAILABLE', 503)
        return value

    async def save(self, content, expected_revision, actor):
        value = await self._row(
            f"""UPDATE public.{self.table}
               SET content=$1::jsonb, revision=revision+1, updated_by=$2, updated_at=now()
               WHERE singleton AND revision=$3 RETURNING revision,content""",
            json.dumps(content), actor, expected_revision)
        if value is None:
            raise SystemSettingsError(self.code + '_REVISION_CONFLICT', 409)
        return value


def create_content_router(path, save_model, repository, access_gate):
    """`save_model` is the content plus `expectedRevision`."""
    router = APIRouter()

    async def call(response, action, *values):
        response.headers['Cache-Control'] = 'no-store'
        try:
            return await action(*values)
        except SystemSettingsError as error:
            raise HTTPException(error.status, detail=error.code) from None

    @router.get(path)
    async def read(request: Request, response: Response):
        await access_gate.require_platform_administrator(request)
        return await call(response, repository.get)

    @router.put(path)
    async def save(request: Request, response: Response, body: save_model):
        context = await access_gate.require_platform_administrator(request)
        return await call(response, repository.save, body.model_dump(exclude={'expectedRevision'}),
                          body.expectedRevision, context['subject']['user']['userId'])

    return router
