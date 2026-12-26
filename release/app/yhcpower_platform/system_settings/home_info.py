"""Platform-managed public workbench home content."""
from ..database import connect as pooled_connect
import json
from typing import Annotated

import asyncpg
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .models import SystemSettingsError


Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240, pattern=r'^[^\x00]+$')]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60, pattern=r'^[^\x00]+$')]


class HomeCard(BaseModel):
    model_config = ConfigDict(extra='forbid')
    title: Title
    description: Text


class HomeInfoContent(BaseModel):
    model_config = ConfigDict(extra='forbid')
    theme: Text
    cards: list[HomeCard] = Field(min_length=3, max_length=3)


class SaveHomeInfo(HomeInfoContent):
    expectedRevision: int = Field(strict=True, ge=1, lt=9007199254740991)


class PostgresHomeInfoRepository:
    def __init__(self, database_url):
        self.database_url = database_url

    async def _read_row(self, statement, *args):
        if self.database_url is None:
            raise SystemSettingsError('DESKTOP_HOME_INFO_STORAGE_UNAVAILABLE', 503)
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=10)
            row = await connection.fetchrow(statement, *args)
        except (asyncpg.PostgresError, OSError, TimeoutError) as error:
            raise SystemSettingsError('DESKTOP_HOME_INFO_STORAGE_UNAVAILABLE', 503) from error
        finally:
            if connection is not None:
                await connection.close()
        if row is None:
            return None
        return {'revision': row['revision'], 'theme': row['theme'], 'cards': json.loads(row['cards'])}

    async def get(self):
        row = await self._read_row(
            'SELECT revision, theme, cards FROM public.desktop_home_info WHERE singleton=TRUE',
        )
        if row is None:
            raise SystemSettingsError('DESKTOP_HOME_INFO_STORAGE_UNAVAILABLE', 503)
        return row

    async def save(self, content, expected_revision, actor):
        row = await self._read_row(
            """UPDATE public.desktop_home_info SET theme=$1, cards=$2, revision=revision+1,
                updated_by=$3, updated_at=now()
                WHERE singleton=TRUE AND revision=$4
                RETURNING revision, theme, cards""",
            content['theme'], json.dumps(content['cards'], ensure_ascii=False), actor, expected_revision,
        )
        if row is None:
            raise SystemSettingsError('DESKTOP_HOME_INFO_REVISION_CONFLICT', 409)
        return row


class HomeInfoService:
    def __init__(self, repository):
        self.repository = repository

    async def get(self):
        return await self.repository.get()

    async def save(self, value, actor):
        return await self.repository.save(value.model_dump(exclude={'expectedRevision'}), value.expectedRevision, actor)


def create_home_info_router(service, access_gate):
    router = APIRouter()
    admin_path = '/api/v2/admin/system/desktop-home-info'

    async def call(response, action, *args):
        response.headers['Cache-Control'] = 'no-store'
        try:
            return await action(*args)
        except SystemSettingsError as error:
            raise HTTPException(error.status, detail=error.code) from None

    @router.get('/api/v2/system/desktop-home-info')
    async def read(request: Request, response: Response, countryCode: str = Query(..., pattern='^[A-Z]{2}$')):
        if request.query_params.multi_items() != [('countryCode', countryCode)]:
            raise HTTPException(422, detail='DESKTOP_HOME_INFO_QUERY_INVALID')
        return await call(response, service.get)

    @router.get(admin_path)
    async def admin_read(request: Request, response: Response):
        await access_gate.require_platform_administrator(request)
        if request.query_params:
            raise HTTPException(422, detail='DESKTOP_HOME_INFO_QUERY_INVALID')
        return await call(response, service.get)

    @router.put(admin_path)
    async def save(request: Request, response: Response, body: SaveHomeInfo):
        context = await access_gate.require_platform_administrator(request)
        if request.query_params:
            raise HTTPException(422, detail='DESKTOP_HOME_INFO_QUERY_INVALID')
        return await call(response, service.save, body, context['subject']['user']['userId'])

    return router
