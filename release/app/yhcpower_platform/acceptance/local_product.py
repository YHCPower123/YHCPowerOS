"""Acceptance simulator product sessions, projected into the existing desktop read policy."""
from ..database import connect as pooled_connect
import hashlib
import json
import re
import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Request

from .policy import FEATURES, stamp

RESUME = '/api/v2/account/wechat-demo/resume'
REMEMBERED = '/api/v2/account/wechat-demo/remembered'
TOKEN = re.compile(r'[A-Za-z0-9_-]{43}')


class LocalProductAccess:
    def __init__(self, acceptance, database_url, *, allow_staging=False, official=None):
        environment = acceptance.profile.environment
        if environment != 'local' and not (environment == 'staging' and allow_staging):
            raise ValueError('Simulator product sessions require an enabled acceptance profile')
        self.credential = f'{acceptance.profile.key}-wechat-desktop-session'
        self.acceptance, self.database_url = acceptance, database_url
        self.official = official if environment == 'staging' else None

    def token(self, request):
        self.acceptance.network(request)
        auth = request.headers.get('authorization', '')
        if (not auth.startswith('Bearer ') or not TOKEN.fullmatch(auth[7:])
                or request.cookies.get(self.acceptance.profile.cookie_name)
                or request.headers.get('x-yhcpower-client-id') != self.acceptance.profile.client_id('DESKTOP')
                or request.headers.get('origin') not in (None, self.acceptance.profile.origin)):
            raise HTTPException(401, 'ACCOUNT_SESSION_REQUIRED')
        return auth[7:]

    async def session(self, request, *, renew=False):
        import asyncpg

        current = self.token(request)
        next_token = secrets.token_urlsafe(32) if renew else None
        digest = lambda value: hashlib.sha256(value.encode('ascii')).hexdigest()
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=10)
            try:
                hashes = (digest(current), digest(next_token) if next_token else None)
                value = await connection.fetchval('SELECT wechat_acceptance.desktop_session($1,$2)',
                                                  *hashes)
                if value is None and self.official is not None:
                    value = await connection.fetchval('SELECT public.staging_wechat_desktop_session($1,$2)', *hashes)
            finally:
                await connection.close()
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, 'ACCOUNT_STORAGE_UNAVAILABLE') from None
        if value is None:
            raise HTTPException(401, 'ACCOUNT_SESSION_REQUIRED')
        return json.loads(value), next_token

    async def bind_directory(self, request):
        auth = request.headers.get('authorization', '')
        if not auth.startswith('Bearer ') or not TOKEN.fullmatch(auth[7:]):
            return  # Existing independent acceptance authentication.
        if '/admin/' in request.url.path or request.method in ('DELETE', 'PUT', 'PATCH'):
            raise HTTPException(403, 'DENIED_OPERATION')
        user, _ = await self.session(request)
        if request.headers.get('x-yhcpower-actor-id') not in (None, user['userId']):
            raise HTTPException(403, 'AUDIT_ACTOR_MISMATCH')
        # Use the same bounded GLOBAL directory permissions. No admin/OEM or payment grant.
        record = {'credentialId': self.credential, 'clientId': self.acceptance.profile.client_id('DESKTOP'),
                  'purpose': 'DESKTOP', 'featureCodes': [*FEATURES, 'LOAD_POLICY', 'WEATHER_RESOURCE',
                                                         'REALTIME_TARIFF', 'PRODUCT_CATALOG'],
                  'scope': {'scopeType': 'GLOBAL', 'ownerOemId': None}}
        def when(field):
            return stamp(datetime.fromtimestamp(user[field], tz=timezone.utc))
        data = {'subject': {'userId': user['userId'], 'displayName': user['displayName']},
                'issuedAt': when('issuedAtEpochSeconds'), 'expiresAt': when('expiresAtEpochSeconds')}
        request.state.acceptance_verified = (self.acceptance, data, record, None)

    def router(self):
        router = APIRouter()

        if self.official is not None:
            @router.get(REMEMBERED)
            async def remembered(request: Request):
                user, _ = await self.session(request)
                if not user.get('wechatOpenId'):
                    raise HTTPException(401, 'ACCOUNT_SESSION_REQUIRED')
                return {'userId': user['userId'], 'displayName': user['displayName'],
                        **await self.official.remembered_follow(user)}

        @router.post(RESUME)
        async def resume(request: Request):
            user, token = await self.session(request, renew=True)
            return {'user': {key: user[key] for key in ('userId', 'loginName', 'displayName', 'expiresAt')},
                    'expiresAtEpochSeconds': user['expiresAtEpochSeconds'], 'token': token}

        return router
