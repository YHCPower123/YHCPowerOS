"""Real hash verification plus bounded in-memory Admin sessions.

Transport peer comes from ASGI, with Uvicorn proxy-header trust disabled. A
verified credential remains mandatory even on the dedicated proxy network.
"""
from dataclasses import dataclass
from datetime import timedelta
import hashlib
import json
import logging
from pathlib import Path
import re
import secrets
import stat
from uuid import UUID

from fastapi import HTTPException, Request

from .issuer import digest
from .policy import MODE, COUNTRIES, FEATURES, OPERATIONS, PROFILES, parse_stamp, stamp, utc_now, registry_features_allowed, WEATHER_FEATURE_CODE, LOAD_FEATURE_CODE
from ..catalog_access import PRODUCT_FEATURE_CODE

AUDIT = logging.getLogger('yhcpower.acceptance.audit')
PREFIX = '/api/v1/acceptance'
FORWARDED = ('forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto',
             'x-forwarded-port', 'x-real-ip')


def reject(code: str, status: int = 403):
    raise HTTPException(status_code=status, detail=code)


def _weather_reference_maintenance_route(request):
    path=request.url.path
    base='/api/v2/admin/weather-reference-hours'
    if path==base:return request.method=='GET'
    identity=r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
    if re.fullmatch(base+'/'+identity,path):return request.method in ('PUT','DELETE')
    if re.fullmatch(base+'/'+identity+'/resource-hours',path):return request.method=='GET'
    return request.method=='POST' and re.fullmatch(base+'/'+identity+'/publish',path) is not None


def _unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result: raise ValueError('Duplicate registry key')
        result[key] = value
    return result


@dataclass
class Session:
    credential_id: str
    registry_hash: str
    csrf_hash: str
    expires_at: object
    last_seen: object


class AcceptanceAccess:
    def __init__(self, environment: str, registry: Path, *, clock=utc_now):
        self.profile = PROFILES[environment]
        self.registry = Path(registry)
        self.clock = clock
        self.sessions: dict[str, Session] = {}
        self.login_attempts: list = []
        if not AUDIT.handlers:
            handler = logging.StreamHandler()
            handler.setFormatter(logging.Formatter('%(message)s'))
            AUDIT.addHandler(handler)
        AUDIT.setLevel(logging.INFO)

    def audit(self, event: str, record=None, registry=None, **fields):
        value = {'event': event, 'environment': self.profile.environment, **fields}
        if record:
            value.update(credentialId=record['credentialId'], clientId=record['clientId'], purpose=record['purpose'])
        if registry: value['userId'] = registry['subject']['userId']
        AUDIT.info(json.dumps(value, ensure_ascii=False, separators=(',', ':')))

    def network(self, request: Request):
        critical = {'host', 'origin', 'authorization', 'cookie', 'x-csrf-token',
                    'x-yhcpower-client-id', 'x-yhcpower-actor-id'}
        names = [key.decode('latin1').lower() for key, _ in request.scope['headers']]
        if any(names.count(name) > 1 for name in critical):
            reject('ACCEPTANCE_AMBIGUOUS_HEADERS')
        if (request.client is None or request.client.host != self.profile.proxy_peer
                or any(name in request.headers for name in FORWARDED)):
            reject('ACCEPTANCE_NETWORK_REJECTED')
        if (request.scope.get('scheme') != 'http'
                or request.headers.get('host') != self.profile.origin.removeprefix('http://')):
            reject('ACCEPTANCE_ORIGIN_REJECTED')

    def validate_document(self, raw):
        """Schema/grant validation only; no session, network or lifetime bypass."""
        if not isinstance(raw, bytes) or len(raw) > 65536:
            raise ValueError("Bounded hash registry required")
        data = json.loads(raw, object_pairs_hook=_unique_pairs)
        if set(data) != {'mode', 'environment', 'subject', 'issuanceKind', 'issuedAt', 'expiresAt', 'credentials'}:
            raise ValueError('Invalid registry shape')
        if data['mode'] != MODE or data['environment'] != self.profile.environment:
            raise ValueError('Wrong registry binding')
        if data['issuanceKind'] not in ('USER_AUTHORIZED', 'SYNTHETIC'):
            raise ValueError('Unknown issuer')
        subject = data['subject']
        if set(subject) != {'userId', 'displayName'} or not isinstance(subject['displayName'], str) or not subject['displayName'].strip():
            raise ValueError('Missing acceptance subject')
        UUID(subject['userId'])
        issued, expires = parse_stamp(data['issuedAt']), parse_stamp(data['expiresAt'])
        if expires - issued != timedelta(days=7): raise ValueError('Wrong lifetime')
        if not isinstance(data['credentials'], list) or len(data['credentials']) != 2:
            raise ValueError('Exactly two environment credentials required')
        purposes = set()
        hashes = set()
        for r in data['credentials']:
            if set(r) != {'credentialId', 'clientId', 'purpose', 'audience', 'enabled', 'secretHash',
                          'countryCodes', 'featureCodes', 'operations', 'scope'}:
                raise ValueError('Invalid credential shape')
            purpose = r['purpose']
            if purpose not in OPERATIONS or purpose in purposes: raise ValueError('Wrong purpose')
            purposes.add(purpose)
            if (r['credentialId'] != self.profile.credential_id(purpose)
                    or r['clientId'] != self.profile.client_id(purpose) or r['audience'] != self.profile.origin
                    or type(r['enabled']) is not bool or re.fullmatch('[0-9a-f]{64}', r['secretHash']) is None
                    or r['secretHash'] in hashes or r['countryCodes'] != list(COUNTRIES)
                    or not registry_features_allowed(self.profile.environment, purpose, r['featureCodes']) or r['operations'] != list(OPERATIONS[purpose])
                    or r['scope'] != {'scopeType': 'GLOBAL', 'ownerOemId': None}):
                raise ValueError('Credential exceeds fixed profile')
            hashes.add(r['secretHash'])
        return data

    def read_registry(self):
        try:
            info = self.registry.lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_size > 65536:
                raise ValueError('Invalid registry file')
            # Runtime needs read, never other-user access or group write.
            if info.st_mode & 0o027: raise ValueError('Unsafe registry permissions')
            raw = self.registry.read_bytes()
            data = self.validate_document(raw)
            issued, expires = parse_stamp(data['issuedAt']), parse_stamp(data['expiresAt'])
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            # Never include registry values or secret-bearing parse errors.
            self.sessions.clear()
            reject('ACCEPTANCE_REGISTRY_UNAVAILABLE', 503)
        now = self.clock()
        if not issued <= now < expires:
            self.sessions.clear()
            reject('ACCEPTANCE_EXPIRED', 401)
        return data, hashlib.sha256(raw).hexdigest()

    def record(self, data, credential_id, client_id, purpose):
        for r in data['credentials']:
            if (r['credentialId'] == credential_id and r['clientId'] == client_id
                    and r['purpose'] == purpose and r['enabled']):
                return r
        reject('ACCEPTANCE_CREDENTIAL_INVALID', 401)

    def verify_secret(self, data, credential_id, secret, client_id, purpose):
        r = self.record(data, credential_id, client_id, purpose)
        if not isinstance(secret, str) or re.fullmatch(r'[A-Za-z0-9_-]{43}', secret) is None:
            reject('ACCEPTANCE_CREDENTIAL_INVALID', 401)
        if not secrets.compare_digest(r['secretHash'], digest(secret)):
            reject('ACCEPTANCE_CREDENTIAL_INVALID', 401)
        return r

    def login(self, request, credential_id, secret):
        self.network(request)
        if request.headers.get('origin') != self.profile.origin:
            reject('ACCEPTANCE_ORIGIN_REJECTED')
        now = self.clock()
        self.login_attempts = [t for t in self.login_attempts if now - t < timedelta(minutes=1)]
        if len(self.login_attempts) >= 20: reject('ACCEPTANCE_LOGIN_THROTTLED', 429)
        self.login_attempts.append(now)
        data, fingerprint = self.read_registry()
        r = self.verify_secret(data, credential_id, secret, request.headers.get('x-yhcpower-client-id'), 'ADMIN')
        # Bounded process memory. No persisted or manually injected session rows.
        self.sessions = {k: v for k, v in self.sessions.items()
            if v.expires_at > now and now - v.last_seen < timedelta(minutes=30) and v.registry_hash == fingerprint}
        if len(self.sessions) >= 32: reject('ACCEPTANCE_SESSION_LIMIT', 429)
        token = secrets.token_urlsafe(32)
        csrf = digest('csrf:' + token)
        expiry = min(now + timedelta(hours=8), parse_stamp(data['expiresAt']))
        self.sessions[digest(token)] = Session(r['credentialId'], fingerprint, digest(csrf), expiry, now)
        self.audit('LOGIN', r, data)
        return token, self.session_view(data, r, csrf, expiry)

    def session_view(self, data, record, csrf, expiry):
        return {'mode': MODE, 'environment': self.profile.environment, 'clientId': record['clientId'],
                'userId': data['subject']['userId'], 'displayName': data['subject']['displayName'],
                'expiresAt': stamp(expiry), 'credentialExpiresAt': data['expiresAt'], 'csrfToken': csrf}

    def authenticate(self, request: Request):
        self.network(request)
        cached = getattr(request.state, 'acceptance_verified', None)
        if cached and cached[0] is self: return cached[1:]
        data, fingerprint = self.read_registry()
        cookie = request.cookies.get(self.profile.cookie_name)
        authorization = request.headers.get('authorization')
        if cookie and authorization: reject('SESSION_TRANSPORT_AMBIGUOUS', 401)
        client = request.headers.get('x-yhcpower-client-id')
        token = None
        if cookie:
            if len(re.findall(r'(?:^|;\s*)' + re.escape(self.profile.cookie_name) + '=', request.headers.get('cookie', ''))) != 1:
                reject('SESSION_TRANSPORT_AMBIGUOUS', 401)
            session = self.sessions.get(digest(cookie))
            now = self.clock()
            if (session is None or session.registry_hash != fingerprint or session.expires_at <= now
                    or now - session.last_seen >= timedelta(minutes=30)):
                self.sessions.pop(digest(cookie), None)
                reject('SESSION_REQUIRED', 401)
            r = self.record(data, session.credential_id, client, 'ADMIN')
            origin = request.headers.get('origin')
            if origin is not None and origin != self.profile.origin: reject('CSRF_REJECTED')
            if request.method not in ('GET', 'HEAD', 'OPTIONS'):
                if origin != self.profile.origin or not secrets.compare_digest(
                        session.csrf_hash, digest(request.headers.get('x-csrf-token', ''))):
                    reject('CSRF_REJECTED')
            session.last_seen = now
            token = cookie
        elif authorization and authorization.startswith('Bearer '):
            credential_id, separator, secret = authorization[7:].partition('.')
            if not separator: reject('ACCEPTANCE_CREDENTIAL_INVALID', 401)
            r = self.verify_secret(data, credential_id, secret, client, 'DESKTOP')
        else:
            reject('SESSION_REQUIRED', 401)
        actor = request.headers.get('x-yhcpower-actor-id')
        if actor is not None and actor != data['subject']['userId']: reject('AUDIT_ACTOR_MISMATCH')
        if '/admin/' in request.url.path and actor != data['subject']['userId']:
            reject('AUDIT_ACTOR_MISMATCH')
        request.state.acceptance_verified = (self, data, r, token)
        return data, r, token

    def guard_path(self, request):
        if (request.url.path == '/api/v2/admin/products' or request.url.path.startswith('/api/v2/admin/products/')
                or request.url.path == '/api/v2/admin/product-scenes' or request.url.path.startswith('/api/v2/admin/product-scenes/')
                or request.url.path == '/api/v2/admin/product-accounts'):
            _,record,_=self.authenticate(request)
            if record['purpose']!='ADMIN': reject('DENIED_OPERATION')
            self.enforce_scope(request,PRODUCT_FEATURE_CODE,'MAINTAIN',request.query_params.get('countryCode'),'GLOBAL',None)
            return
        path = request.url.path
        if request.method == 'GET' and path in (
                '/api/v2/knowledge/public-snapshot', '/api/v2/system/platform-contact/wechat-support',
                '/api/v2/system/desktop-home-info', '/api/v2/system/map-source', '/api/v2/sync/heads', '/api/v2/account/access', '/api/v2/knowledge/home',
                '/api/v2/models-3d') or request.method == 'GET' and path.startswith('/api/v2/models-3d/files/'):
            return
        if request.method == 'POST' and path in ('/api/v2/system/map-source/refused', '/api/v2/financing/check'):
            return
        data, r, token = self.authenticate(request)
        # Some historical GLOBAL selectors normalize scope before the gate.
        # This explicitly bounded profile must reject a claimed OEM scope first.
        if (request.query_params.get('scopeType', 'GLOBAL') != 'GLOBAL'
                or request.query_params.get('ownerOemId') is not None):
            reject('DENIED_OWNER')
        if _weather_reference_maintenance_route(request):
            if self.profile.environment == 'staging' and request.method == 'GET' and r['purpose'] == 'ADMIN':
                self.enforce_scope(request, WEATHER_FEATURE_CODE, 'READ', request.query_params.get('countryCode'), 'GLOBAL', None)
                return
            if self.profile.environment!='local' or r['purpose']!='ADMIN':reject('DENIED_OPERATION')
            self.enforce_scope(request,WEATHER_FEATURE_CODE,'MAINTAIN',request.query_params.get('countryCode'),'GLOBAL',None)
            return
        if path.startswith(PREFIX):
            if (path in (PREFIX + '/desktop-read-authorization',PREFIX + '/desktop-read-context') and request.method == 'GET'
                    and r['purpose'] == 'DESKTOP'):
                return
            if r['purpose'] != 'ADMIN': reject('DENIED_OPERATION')
            return
        if '/catalog-import' in path:
            # Existing Admin formal-only mode recognizes this closed legacy contract.
            reject('CATALOG_LEGACY_SCOPE_NOT_READY', 503)
        if request.method == 'DELETE' and path == '/api/v2/admin/load-policy':
            if r['purpose'] != 'ADMIN': reject('DENIED_OPERATION')
            country = request.query_params.get('countryCode')
            self.enforce_scope(request, LOAD_FEATURE_CODE, 'MAINTAIN', country, 'GLOBAL', None)
            return
        if request.method == 'DELETE' and re.fullmatch(
                r'/api/v2/admin/knowledge/(?:articles|categories)/[A-Za-z0-9][A-Za-z0-9-]{0,63}', path):
            if r['purpose'] != 'ADMIN': reject('DENIED_OPERATION')
            return
        if request.method == 'DELETE' and re.fullmatch(
                r'/api/v2/admin/proposal-catalog/(?:(?:templates|companies)/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
                r'|templates/(?:brief-v1|detail-v1))', path):
            if r['purpose'] != 'ADMIN': reject('DENIED_OPERATION')
            self.enforce_scope(request, PRODUCT_FEATURE_CODE, 'MAINTAIN', request.query_params.get('countryCode'), 'GLOBAL', None)
            return
        if request.method == 'POST' and path == '/api/v2/admin/catalog/proxy-tariffs/month-range/stop':
            # Reversible by month-range/restore; the catalog gate still checks MAINTAIN on the target.
            if r['purpose'] != 'ADMIN': reject('DENIED_OPERATION')
            return
        if (request.method == 'DELETE' or any(part in path for part in (
                '/current-delete', '/monthly-stop', '/month-range/stop',
                '/inactivate', '/province-price-area-baseline', '/v22/'))):
            reject('DENIED_OPERATION')
        if r['purpose'] == 'DESKTOP' and '/admin/' in path: reject('DENIED_OPERATION')

    def enforce_scope(self, request, feature, operation, country, scope_type, owner):
        _, r, _ = self.authenticate(request)
        if country not in COUNTRIES: reject('DENIED_COUNTRY')
        if feature not in r['featureCodes']: reject('DENIED_FEATURE')
        if feature == WEATHER_FEATURE_CODE and operation != 'READ':
            if not (operation=='MAINTAIN' and r['purpose']=='ADMIN' and self.profile.environment=='local'
                    and _weather_reference_maintenance_route(request)):reject('DENIED_OPERATION')
        if feature == LOAD_FEATURE_CODE and operation not in ('READ', 'MAINTAIN'): reject('DENIED_OPERATION')
        if operation not in OPERATIONS[r['purpose']]: reject('DENIED_OPERATION')
        if scope_type != 'GLOBAL' or owner is not None: reject('DENIED_OWNER')
        scopes = getattr(request.state, 'acceptance_scopes', set())
        scopes.add((country, feature, operation))
        request.state.acceptance_scopes = scopes

    def desktop_read_authorization(self, request, country, operation, scope_type, owner, feature=WEATHER_FEATURE_CODE):
        data, record, _ = self.authenticate(request)
        if record['purpose'] != 'DESKTOP' or operation != 'READ':
            reject('DENIED_OPERATION')
        if feature not in (*FEATURES, LOAD_FEATURE_CODE, WEATHER_FEATURE_CODE, 'REALTIME_TARIFF', PRODUCT_FEATURE_CODE):
            reject('DENIED_FEATURE')
        self.enforce_scope(request, feature, 'READ', country, scope_type, owner)
        return {'contractVersion':'1.0.0', 'environment':self.profile.environment,
                'origin':self.profile.origin, 'subjectId':data['subject']['userId'],
                'credentialId':record['credentialId'], 'clientId':record['clientId'],
                'countryCode':country, 'featureCode':feature, 'operation':'READ',
                'scope':record['scope'], 'issuedAt':data['issuedAt'], 'expiresAt':data['expiresAt'],
                'issuedAtEpochSeconds':int(parse_stamp(data['issuedAt']).timestamp()),
                'expiresAtEpochSeconds':int(parse_stamp(data['expiresAt']).timestamp())}

    def desktop_read_context(self,request,country,scope_type,owner):
        data,record,_=self.authenticate(request)
        # Aggregate the same existing READ receipt; no new issuer, duration or grant.
        if record['purpose']!='DESKTOP':
            reject('DENIED_OPERATION')
        if country not in COUNTRIES: reject('DENIED_COUNTRY')
        if scope_type!='GLOBAL' or owner is not None: reject('DENIED_OWNER')
        return {'subjectDisplayName':data['subject']['displayName'],
            'receipts':[self.desktop_read_authorization(request,country,'READ',scope_type,owner,feature)
            for feature in (*FEATURES, LOAD_FEATURE_CODE, WEATHER_FEATURE_CODE, 'REALTIME_TARIFF', PRODUCT_FEATURE_CODE)
            if feature in record['featureCodes']]}

    def __call__(self, request: Request):
        data, r, _ = self.authenticate(request)
        grant = {'grantRef': r['credentialId'], 'countryCodes': list(COUNTRIES), 'featureCodes': list(r['featureCodes']),
            'operations': list(OPERATIONS[r['purpose']]), 'scope': {'scopeType': 'GLOBAL', 'ownerOemId': None}}
        grants = [grant]
        if self.profile.environment == 'staging' and WEATHER_FEATURE_CODE in grant['featureCodes']:
            grant['featureCodes'].remove(WEATHER_FEATURE_CODE)
            grants.append({**grant, 'grantRef': grant['grantRef'] + ':weather-read',
                           'featureCodes': [WEATHER_FEATURE_CODE], 'operations': ['READ']})
        return {'trustKind': 'TRUSTED_ADAPTER', 'provenanceRef': f"loopback-acceptance:{r['credentialId']}",
            'platformAdministrator': r['purpose'] == 'ADMIN',
            'subject': {'user': {'contractVersion': '1.0.0', 'userId': data['subject']['userId']}},
            'edition': {'defaultCountry': 'CN'}, 'grants': grants}
