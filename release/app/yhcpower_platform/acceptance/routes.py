"""Minimal acceptance HTTP surface; secret inputs never appear in validation errors."""
import json

from fastapi import APIRouter, Request, Response

from .issuer import digest
from .policy import MODE
from .service import PREFIX, AcceptanceAccess, reject


def create_acceptance_router(access: AcceptanceAccess | None, admin_entry=None):
    router = APIRouter(prefix=PREFIX)

    @router.get('/entry')
    async def entry(request: Request, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        if access is None:
            return await admin_entry(request) if admin_entry is not None else {'mode': 'DISABLED'}
        access.network(request)
        access.read_registry()
        return {'mode': MODE, 'environment': access.profile.environment, 'origin': access.profile.origin,
                'clientId': access.profile.client_id('ADMIN'), 'credentialId': access.profile.credential_id('ADMIN')}

    @router.get('/desktop-read-authorization')
    async def desktop_read_authorization(request:Request,response:Response,countryCode:str,
                                         operation:str='READ',scopeType:str='GLOBAL',ownerOemId:str|None=None,
                                         featureCode:str='WEATHER_RESOURCE'):
        if access is None: reject('ACCEPTANCE_NOT_CONFIGURED',503)
        response.headers['Cache-Control']='no-store'
        return access.desktop_read_authorization(request,countryCode,operation,scopeType,ownerOemId,featureCode)

    @router.get('/desktop-read-context')
    async def desktop_read_context(request:Request,response:Response,countryCode:str,
                                   scopeType:str='GLOBAL',ownerOemId:str|None=None):
        if access is None: reject('ACCEPTANCE_NOT_CONFIGURED',503)
        response.headers['Cache-Control']='no-store'
        return access.desktop_read_context(request,countryCode,scopeType,ownerOemId)

    @router.post('/session')
    async def login(request: Request, response: Response):
        if access is None: reject('ACCEPTANCE_NOT_CONFIGURED', 503)
        access.network(request)
        if request.headers.get('origin') != access.profile.origin: reject('ACCEPTANCE_ORIGIN_REJECTED')
        if request.headers.get('content-type', '').split(';')[0].strip() != 'application/json':
            reject('ACCEPTANCE_INPUT_INVALID', 400)
        raw = await request.body()
        try:
            if len(raw) > 1024: raise ValueError('Too large')
            body = json.loads(raw)
            if not isinstance(body, dict) or set(body) != {'credentialId', 'secret'}:
                raise ValueError('Unexpected input')
            if not all(isinstance(body[k], str) for k in body): raise ValueError('Wrong type')
        except (ValueError, TypeError):
            reject('ACCEPTANCE_INPUT_INVALID', 400)
        token, value = access.login(request, body['credentialId'], body['secret'])
        response.set_cookie(access.profile.cookie_name, token, secure=True, httponly=True, samesite='strict', path='/')
        response.headers['Cache-Control'] = 'no-store'
        return value

    @router.get('/session')
    async def current(request: Request, response: Response):
        if access is None: reject('ACCEPTANCE_NOT_CONFIGURED', 503)
        data, record, token = access.authenticate(request)
        if token is None: reject('DENIED_OPERATION')
        response.headers['Cache-Control'] = 'no-store'
        return access.session_view(data, record, digest('csrf:' + token), access.sessions[digest(token)].expires_at)

    @router.delete('/session', status_code=204)
    async def logout(request: Request):
        if access is None: reject('ACCEPTANCE_NOT_CONFIGURED', 503)
        data, record, token = access.authenticate(request)
        if token is None: reject('DENIED_OPERATION')
        access.sessions.pop(digest(token), None)
        access.audit('LOGOUT', record, data)
        response = Response(status_code=204, headers={'Cache-Control': 'no-store'})
        response.delete_cookie(access.profile.cookie_name, secure=True, httponly=True, samesite='strict', path='/')
        return response

    return router
