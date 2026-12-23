from __future__ import annotations

import re
import hashlib
import json
from uuid import UUID
from pydantic import ValidationError

from .models import PolicyDraft, SaveRequest, ExpectedVersion, DeleteRequest, LoadPolicyError, validate_current


class LoadPolicyService:
    def __init__(self, repository):
        self.repository = repository

    @staticmethod
    def country(country):
        if not isinstance(country, str) or re.fullmatch("[A-Z]{2}", country) is None:
            raise LoadPolicyError("LOAD_POLICY_COUNTRY_INVALID", 422)
        return country

    async def current(self, country, policy_id=None):
        country = self.country(country)
        return validate_current(await self.repository.current(country, policy_id), country)

    async def head(self, country):
        country=self.country(country)
        rows=await self.repository.published_heads(country)
        for row in rows:
            try:
                if set(row)!={'policyId','publishedRevision','systemDefault'} or UUID(row['policyId']).int==0:
                    raise ValueError()
                if type(row['publishedRevision']) is not int or row['publishedRevision']<1 or type(row['systemDefault']) is not bool:
                    raise ValueError()
            except (ValueError,TypeError,KeyError):
                raise LoadPolicyError('LOAD_POLICY_STORAGE_UNAVAILABLE',503) from None
        if len({row['policyId'] for row in rows})!=len(rows) or sum(row['systemDefault'] for row in rows)>1:
            raise LoadPolicyError('LOAD_POLICY_STORAGE_UNAVAILABLE',503)
        value={'countryCode':country,'scope':{'scopeType':'GLOBAL','ownerOemId':None},
               'configurations':sorted(rows,key=lambda row:row['policyId'])}
        digest=hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':')).encode()).hexdigest()
        return {**value,'contentDigest':digest}

    async def calendar_preset(self, country, year):
        from .calendar_presets import simulated_calendar
        country=self.country(country)
        if type(year) is not int or not 1 <= year <= 9999:
            raise LoadPolicyError('LOAD_CALENDAR_YEAR_UNSUPPORTED',422)
        return simulated_calendar(country,year)

    async def configurations(self, country, admin=False):
        country = self.country(country)
        value = await self.repository.configurations(country, admin)
        for item in value["items"]:
            validate_current(item["current"], country)
        return value

    async def preview(self, country, request):
        import asyncio
        from .preview import preview
        return await asyncio.to_thread(preview,self.country(country),request)

    async def admin_state(self, country, policy_id=None):
        return await self.repository.admin_state(self.country(country), policy_id)

    async def _write(self, action, country, request, actor, model):
        country = self.country(country)
        try:
            if UUID(actor).int == 0:
                raise ValueError()
            body = model.model_validate(request, context={"countryCode": country}).model_dump(mode="json", by_alias=True)
        except (ValidationError, ValueError, TypeError, AttributeError):
            raise LoadPolicyError("LOAD_POLICY_INPUT_INVALID", 422) from None
        return await self.repository.write(action, country, body, actor)

    async def create(self, country, request, actor):
        return await self._write("create", country, request, actor, PolicyDraft)

    async def save(self, country, request, actor):
        return await self._write("save", country, request, actor, SaveRequest)

    async def publish(self, country, request, actor):
        return await self._write("publish", country, request, actor, ExpectedVersion)

    async def stop(self, country, request, actor):
        return await self._write("stop", country, request, actor, ExpectedVersion)

    async def delete_preview(self, country, policy_id=None):
        return await self.repository.delete_preview(self.country(country), policy_id)

    async def delete(self, country, request, actor):
        return await self._write("delete", country, request, actor, DeleteRequest)
