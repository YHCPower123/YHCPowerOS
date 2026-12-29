"""The notice that a newer desktop version can be downloaded, and its administrator-only editor.

The newest version is the one on the download page, so publishing an installer there replaces the
notice by itself. Notes belong to the version they were written for and never outlive it.
"""
from typing import Annotated

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .models import SystemSettingsError


class SaveUpdateNotice(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expectedRevision: int = Field(strict=True, ge=1, lt=2**53 - 1)
    enabled: bool = Field(strict=True)
    version: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r'^(?:[0-9]{1,6}(?:\.[0-9]{1,6}){2})?$')]
    notes: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000, pattern=r'^[^\x00]*$')]


class UpdateNoticeService:
    def __init__(self, repository, downloads, packages=None):
        self.repository = repository
        self.downloads = downloads
        self.packages = packages

    async def settings(self):
        return self._for_version(await self.repository.get(), (await self.downloads.get())['version'])

    async def current(self):
        notice, download = await self.repository.get(), await self.downloads.get()
        offered = (download['serverUrl'] or any(channel['enabled'] for channel in download['channels'])
                   or self.packages is not None and self.packages.offered())
        if not notice['enabled'] or not download['version'] or not offered:
            return {'notice': None}
        value = self._for_version(notice, download['version'])
        # Installed programs fetch only what changed and say how much that is. The size of the whole installer misled their users.
        inside = self.packages is not None and self.packages.update()
        return {'notice': {'version': value['version'], 'notes': value['notes'], 'sizeBytes': 0 if inside else download['sizeBytes']}}

    async def save(self, value, actor):
        version = (await self.downloads.get())['version']
        if value.version != version:
            raise SystemSettingsError('UPDATE_NOTICE_VERSION_CHANGED', 409)
        saved = await self.repository.save(value.model_dump(exclude={'expectedRevision'}), value.expectedRevision, actor)
        return self._for_version(saved, version)

    @staticmethod
    def _for_version(notice, version):
        return {**notice, 'version': version, 'notes': notice['notes'] if notice['version'] == version else ''}


def create_update_notice_router(service, access_gate):
    router = APIRouter()
    admin_path = '/api/v2/admin/system/update-notice'

    async def call(response, action, *values):
        response.headers['Cache-Control'] = 'no-store'
        try:
            return await action(*values)
        except SystemSettingsError as error:
            raise HTTPException(error.status, detail=error.code) from None

    # Same content as the public download page, so it needs no sign-in.
    @router.get('/api/v2/system/update-notice')
    async def read(response: Response):
        return await call(response, service.current)

    @router.get(admin_path)
    async def admin_read(request: Request, response: Response):
        await access_gate.require_platform_administrator(request)
        return await call(response, service.settings)

    @router.put(admin_path)
    async def save(request: Request, response: Response, body: SaveUpdateNotice):
        context = await access_gate.require_platform_administrator(request)
        return await call(response, service.save, body, context['subject']['user']['userId'])

    return router
