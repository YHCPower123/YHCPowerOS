from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response

from .service import PublicationError


def create_publication_router(service) -> APIRouter:
    router = APIRouter()

    async def call(action):
        try:
            return await action()
        except PublicationError as error:
            raise HTTPException(error.status, error.code) from None

    @router.get("/api/v2/sync/heads")
    async def heads(request: Request, response: Response):
        """Counters only, no content: every client may ask, signed in or not."""
        value = await call(service.heads)
        tag = f'"{value["sequence"]}"'
        headers = {"ETag": tag, "Cache-Control": "no-cache"}
        if request.headers.get("if-none-match") == tag:
            return Response(status_code=304, headers=headers)
        response.headers.update(headers)
        return value

    @router.get("/api/v2/admin/publications")
    async def publications(request: Request, response: Response):
        if getattr(request.state, "admin_person", None) is None:
            raise HTTPException(401, "ADMIN_SESSION_REQUIRED")
        response.headers["Cache-Control"] = "no-store"
        return await call(service.overview)

    return router
