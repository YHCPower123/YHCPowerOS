from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import ValidationError
from ..catalog_access import PRODUCT_FEATURE_CODE


def create_pack_router(pack, service, access_gate):
    router = APIRouter()
    admin, read = pack.admin_path, pack.read_path
    invalid = pack.prefix + '_INPUT_INVALID'
    project = Query(..., alias='projectType') if pack.by_project else None
    read_extra = ('projectType',) if pack.by_project else ()
    cq = Query(..., alias='countryCode', pattern='^[A-Z]{2}$')

    async def authorize(request, country, maintenance=False, extra=()):
        pairs = list(request.query_params.multi_items())
        if any(k in ('ownerOemId', 'scopeType') for k, _ in pairs): raise HTTPException(403, 'DENIED_OWNER')
        if len({k for k, _ in pairs}) != len(pairs) or any(k not in ('countryCode', *extra) for k, _ in pairs):
            raise HTTPException(422, invalid)
        context = await access_gate.require(request, PRODUCT_FEATURE_CODE, 'MAINTAIN' if maintenance else 'READ', country)
        if maintenance: await access_gate.require_platform_administrator(request)
        return context

    async def call(action, *args):
        try: return await action(*args)
        except pack.error_type as error:
            raise HTTPException(error.status, {'code': error.code, 'missingFields': error.missing} if error.missing else error.code) from None
        except (ValidationError, ValueError, TypeError): raise HTTPException(422, invalid) from None

    def body(value, keys):
        if type(value) is not dict or set(value) != set(keys): raise HTTPException(422, invalid)

    if pack.by_project:
        @router.get(read)
        async def current(request: Request, country: str = cq, project: str = project):
            await authorize(request, country, extra=read_extra); return await call(service.current, country, project)

        @router.get(read+'/head')
        async def head(request: Request, country: str = cq, project: str = project):
            await authorize(request, country, extra=read_extra); return await call(service.head, country, project)
    else:
        @router.get(read)
        async def current(request: Request, country: str = cq):
            await authorize(request, country); return await call(service.current, country)

        @router.get(read+'/head')
        async def head(request: Request, country: str = cq):
            await authorize(request, country); return await call(service.head, country)

    @router.get(read+'/releases/{release}')
    async def history(request: Request, release: str, country: str = cq):
        await authorize(request, country); return await call(service.history, country, release)

    @router.get(admin)
    async def listing(request: Request, country: str = cq):
        await authorize(request, country, True); return await call(service.list, country)

    @router.get(admin+'/{key}')
    async def state(request: Request, key: str, country: str = cq):
        await authorize(request, country, True); return await call(service.state, country, key)

    @router.put(admin+'/{key}')
    async def save(request: Request, key: str, value: dict, country: str = cq):
        ctx = await authorize(request, country, True); body(value, ('expectedRevision', 'configuration'))
        return await call(service.save, country, key, value['expectedRevision'], value['configuration'], ctx['subject']['user']['userId'])

    @router.post(admin+'/{key}/validate')
    async def validate(request: Request, key: str, value: dict, country: str = cq):
        await authorize(request, country, True); body(value, ('expectedRevision',))
        return await call(service.validate, country, key, value['expectedRevision'])

    @router.post(admin+'/{key}/publish')
    async def publish(request: Request, key: str, value: dict, country: str = cq):
        ctx = await authorize(request, country, True); body(value, ('expectedRevision', 'validationFingerprint'))
        return await call(service.publish, country, key, value['expectedRevision'], value['validationFingerprint'], ctx['subject']['user']['userId'])

    @router.post(admin+'/{key}/stop')
    async def stop(request: Request, key: str, value: dict, country: str = cq):
        ctx = await authorize(request, country, True); body(value, ('expectedRevision', 'expectedReleaseId'))
        return await call(service.stop, country, key, value['expectedRevision'], value['expectedReleaseId'], ctx['subject']['user']['userId'])

    @router.post(admin+'/{key}/remove')
    async def remove(request: Request, key: str, value: dict, country: str = cq):
        ctx = await authorize(request, country, True); body(value, ('expectedRevision', 'expectedReleaseId'))
        return await call(service.remove, country, key, value['expectedRevision'], value['expectedReleaseId'], ctx['subject']['user']['userId'])
    return router
