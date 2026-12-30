"""Catalog-only policy. Only server-injected adapters can supply trusted context.

Neither audit headers nor the JSON trustKind field authenticates a caller. The
adapter must verify identity/edition/grants before invoking this pure policy.
No wallet, model grants or local-project execution enters this boundary.
"""
from __future__ import annotations

import inspect
import re
from collections.abc import Callable
from typing import Any
from uuid import UUID

from fastapi import HTTPException, Request

FEATURES = {'proxy-tariff-rules': 'PROXY_TARIFF', 'geo-grid': 'GEO_GRID', 'tou-plans': 'TOU_PERIOD',
            'price-book': 'GEO_GRID', 'proxy-tariffs': 'PROXY_TARIFF', 'retail-tou-tariffs': 'RETAIL_TOU_TARIFF',
            'realtime-tariffs': 'REALTIME_TARIFF', 'model-references': 'TOU_PERIOD', 'mechanism-prices': 'TOU_PERIOD', 'province-carbon-references': 'TOU_PERIOD', 'esg-market-references': 'TOU_PERIOD', 'storage-revenue-references': 'TOU_PERIOD'}
WEATHER_FEATURE_CODE = 'WEATHER_RESOURCE'
LOAD_FEATURE_CODE = 'LOAD_POLICY'
PRODUCT_FEATURE_CODE = 'PRODUCT_CATALOG'
OPERATIONS = {'READ', 'MAINTAIN', 'MANIFEST', 'CHUNK'}
AccessProvider = Callable[[Request], Any]


def _decision(reason: str) -> dict[str, Any]:
    return {'contractVersion': '1.0.0', 'kind': 'DECISION',
            'allowed': reason.startswith('ALLOWED_'), 'reason': reason}


def authorize_catalog_access(context: dict[str, Any], request: dict[str, Any], *, allow_test: bool = False) -> dict[str, Any]:
    """Evaluate adapter-resolved input; never accept this context from HTTP JSON."""
    if not isinstance(context, dict) or context.get('trustKind') not in (
            ('TEST', 'TRUSTED_ADAPTER') if allow_test else ('TRUSTED_ADAPTER',)):
        return _decision('UNTRUSTED_CONTEXT')
    try:
        UUID(context['subject']['user']['userId'])
        if not context['provenanceRef']:
            raise ValueError('missing provenance')
        default = context['edition']['defaultCountry']
        if re.fullmatch('[A-Z]{2}', default) is None:
            raise ValueError('invalid edition')
        country, feature, operation, scope = (request[k] for k in ('countryCode', 'featureCode', 'operation', 'scope'))
        if re.fullmatch('[A-Z]{2}', country) is None:
            return _decision('DENIED_COUNTRY')
        if feature not in (*FEATURES.values(), WEATHER_FEATURE_CODE, LOAD_FEATURE_CODE, PRODUCT_FEATURE_CODE):
            return _decision('FEATURE_UNAVAILABLE')
        if (operation not in OPERATIONS or (feature == WEATHER_FEATURE_CODE and operation != 'READ'
                and not (operation == 'MAINTAIN' and context.get('platformAdministrator') is True
                         and scope == {'scopeType':'GLOBAL','ownerOemId':None}))
                or (feature in (LOAD_FEATURE_CODE,PRODUCT_FEATURE_CODE) and operation not in ('READ', 'MAINTAIN'))):
            return _decision('DENIED_OPERATION')
        owner = scope.get('ownerOemId')
        if feature in (LOAD_FEATURE_CODE,PRODUCT_FEATURE_CODE) and (scope['scopeType'] != 'GLOBAL' or owner is not None):
            return _decision('DENIED_OWNER')
        if scope['scopeType'] == 'GLOBAL':
            if owner is not None:
                return _decision('DENIED_OWNER')
        elif scope['scopeType'] == 'OEM':
            organization = context['subject'].get('organization')
            if not owner or not organization or organization['oemId'] != owner:
                return _decision('DENIED_OWNER')
            UUID(owner)
            if feature == 'GEO_GRID' and operation == 'MAINTAIN':
                return _decision('DENIED_OPERATION')
        else:
            return _decision('DENIED_OWNER')
        if (scope['scopeType'] == 'GLOBAL' and country == default and operation != 'MAINTAIN'
                and feature not in (WEATHER_FEATURE_CODE, LOAD_FEATURE_CODE, PRODUCT_FEATURE_CODE)):
            return _decision('ALLOWED_EDITION')
        grants = [g for g in context['grants'] if g['scope'] == scope and country in g['countryCodes']]
        if not grants:
            return _decision('DENIED_OPERATION' if country == default else 'DENIED_COUNTRY')
        matching = [g for g in grants if feature in g['featureCodes']]
        if not matching:
            return _decision('DENIED_FEATURE')
        if any(operation in g['operations'] for g in matching):
            return _decision('ALLOWED_GRANT')
        return _decision('DENIED_OPERATION')
    except (KeyError, TypeError, ValueError, AttributeError):
        return _decision('UNTRUSTED_CONTEXT')


class CatalogAccessGate:
    def __init__(self, provider: AccessProvider | None, *, allow_test: bool = False, constraint: Callable | None = None) -> None:
        self.provider, self.allow_test = provider, allow_test
        self.constraint = constraint

    async def reject_unscoped_legacy(self, request: Request) -> None:
        """Keep legacy full-catalog/import routes closed until scope is proven.

        A configured adapter, audit header, or country READ grant must never
        turn a global candidate cache or historical importer into a writer.
        Current scoped maintenance remains on the existing month-group routes.
        """
        if self.provider is None:
            raise HTTPException(503, detail='CATALOG_AUTH_NOT_CONFIGURED')
        raise HTTPException(503, detail='CATALOG_LEGACY_SCOPE_NOT_READY')

    async def require_maintenance_context(self, request: Request, feature: str) -> dict[str, Any]:
        """Reject READ-only subjects before even looking up maintenance targets.

        This is preflight only. Each actual target still needs require().
        """
        if self.provider is None:
            raise HTTPException(503, detail='CATALOG_AUTH_NOT_CONFIGURED')
        context=self.provider(request)
        if inspect.isawaitable(context):
            context=await context
        if isinstance(context,dict):
            for grant in context.get('grants',[]):
                for country in grant.get('countryCodes',[]):
                    result=authorize_catalog_access(context,{'featureCode':feature,'operation':'MAINTAIN',
                        'countryCode':country,'scope':grant.get('scope')},allow_test=self.allow_test)
                    if result['allowed']:
                        return context
        raise HTTPException(403,detail='DENIED_OPERATION')

    async def require_platform_subject(self, request: Request) -> dict[str, Any]:
        """Resolve the authenticated subject for platform-wide content."""
        if self.provider is None:
            raise HTTPException(503, detail='CATALOG_AUTH_NOT_CONFIGURED')
        context = self.provider(request)
        if inspect.isawaitable(context):
            context = await context
        trusted = ('TEST', 'TRUSTED_ADAPTER') if self.allow_test else ('TRUSTED_ADAPTER',)
        if not isinstance(context, dict) or context.get('trustKind') not in trusted:
            raise HTTPException(403, detail='DENIED_OPERATION')
        try:
            UUID(context['subject']['user']['userId'])
            if not context['provenanceRef']:
                raise ValueError('missing provenance')
        except (KeyError, TypeError, ValueError):
            raise HTTPException(403, detail='UNTRUSTED_CONTEXT') from None
        return context

    async def require_platform_administrator(self, request: Request) -> dict[str, Any]:
        """Platform role comes only from the trusted adapter, never UI or grants alone."""
        context = await self.require_platform_subject(request)
        if context.get('platformAdministrator') is not True:
            raise HTTPException(403, detail='DENIED_OPERATION')
        return context

    async def require(self, request: Request, feature: str, operation: str, country: str,
                      scope_type: str = 'GLOBAL', owner_oem_id: str | None = None, *,
                      context: dict[str, Any] | None = None) -> dict[str, Any]:
        """`context` is what an earlier check of this same request returned; the person is then not looked up again."""
        if self.provider is None:
            raise HTTPException(503, detail='CATALOG_AUTH_NOT_CONFIGURED')
        if context is None:
            context = self.provider(request)
            if inspect.isawaitable(context):
                context = await context
        if self.constraint is not None:
            self.constraint(request, feature, operation, country, scope_type, owner_oem_id)
        result = authorize_catalog_access(context, {'featureCode': feature, 'operation': operation,
            'countryCode': country, 'scope': {'scopeType': scope_type, 'ownerOemId': owner_oem_id}},
            allow_test=self.allow_test)
        if not result['allowed']:
            raise HTTPException(403, detail=result['reason'])
        return context
