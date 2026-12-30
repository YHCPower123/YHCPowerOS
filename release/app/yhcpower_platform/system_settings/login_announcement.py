"""Platform-wide login announcement and its administrator-only editor."""
from ..database import connect as pooled_connect
from typing import Annotated

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from .models import SystemSettingsError


class SaveAnnouncement(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expectedRevision: int = Field(strict=True, ge=1, lt=9007199254740991)
    enabled: bool = Field(strict=True)
    autoCloseSeconds: int = Field(strict=True, ge=0, le=600)
    title: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80, pattern=r'^[^\x00]*$')]
    body: Annotated[str, StringConstraints(strip_whitespace=True, max_length=20000, pattern=r'^[^\x00]*$')]

    @model_validator(mode='after')
    def require_content_when_enabled(self):
        if self.enabled and (not self.title or not self.body):
            raise ValueError('An enabled announcement requires a title and body')
        return self


class PostgresLoginAnnouncementRepository:
    def __init__(self, database_url):
        self.database_url = database_url

    async def _read_row(self, statement, *values):
        if self.database_url is None:
            raise SystemSettingsError('LOGIN_ANNOUNCEMENT_STORAGE_UNAVAILABLE', 503)
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=10)
            row = await connection.fetchrow(statement, *values)
        except (asyncpg.PostgresError, OSError, TimeoutError) as error:
            raise SystemSettingsError('LOGIN_ANNOUNCEMENT_STORAGE_UNAVAILABLE', 503) from error
        finally:
            if connection is not None:
                await connection.close()
        return dict(row) if row is not None else None

    async def get(self):
        row = await self._read_row(
            'SELECT revision, enabled, auto_close_seconds AS "autoCloseSeconds", title, body '
            'FROM public.login_announcement WHERE singleton',
        )
        if row is None:
            raise SystemSettingsError('LOGIN_ANNOUNCEMENT_STORAGE_UNAVAILABLE', 503)
        return row

    async def save(self, value, expected_revision, actor):
        row = await self._read_row(
            """UPDATE public.login_announcement
               SET enabled=$1, auto_close_seconds=$2, title=$3, body=$4,
                   updated_by=$5, updated_at=now(), revision=revision+1
               WHERE singleton AND revision=$6
               RETURNING revision, enabled, auto_close_seconds AS "autoCloseSeconds", title, body""",
            value['enabled'], value['autoCloseSeconds'], value['title'], value['body'], actor, expected_revision,
        )
        if row is None:
            raise SystemSettingsError('LOGIN_ANNOUNCEMENT_REVISION_CONFLICT', 409)
        return row


class LoginAnnouncementService:
    def __init__(self, repository):
        self.repository = repository

    async def settings(self):
        return await self.repository.get()

    async def current(self):
        settings = await self.settings()
        return {'announcement': settings if settings['enabled'] else None}

    async def publish(self, value, actor):
        return await self.repository.save(value.model_dump(exclude={'expectedRevision'}), value.expectedRevision, actor)


def create_login_announcement_router(service, access_gate):
    router = APIRouter()
    admin_path = '/api/v2/admin/system/login-announcement'

    async def call(request, response, action, *values):
        if request.query_params:
            raise HTTPException(422, detail='LOGIN_ANNOUNCEMENT_QUERY_INVALID')
        response.headers['Cache-Control'] = 'no-store'
        try:
            return await action(*values)
        except SystemSettingsError as error:
            raise HTTPException(error.status, detail=error.code) from None

    @router.get('/api/v2/system/login-announcement')
    async def read(request: Request, response: Response):
        await access_gate.require_platform_subject(request)
        return await call(request, response, service.current)

    @router.get(admin_path)
    async def admin_read(request: Request, response: Response):
        await access_gate.require_platform_administrator(request)
        return await call(request, response, service.settings)

    @router.put(admin_path)
    async def publish(request: Request, response: Response, body: SaveAnnouncement):
        context = await access_gate.require_platform_administrator(request)
        return await call(request, response, service.publish, body, context['subject']['user']['userId'])

    return router
