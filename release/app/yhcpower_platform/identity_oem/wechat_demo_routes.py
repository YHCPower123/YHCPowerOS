"""Local-only interface; admin scope, mobile challenge and product session are distinct."""
import json
import re
import secrets
from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import HTMLResponse

from ..catalog_access import PRODUCT_FEATURE_CODE
from ..request_guard import request_address
from .account_service import AccountError
from .wechat_demo import DemoError

PREFIX="/api/v2/account/wechat-demo"
ADMIN="/api/v2/admin/product-accounts/wechat-demo"
REFERRAL_POLICY=ADMIN+"/referral-policy"
PUBLIC_POST=frozenset({"start","poll","cancel","mobile-action","invite-follow","order","mock-callback"})


def demo_consumer(request):
    path=request.url.path
    return ((request.method=="POST" and path in {PREFIX+"/"+p for p in PUBLIC_POST})
            or (request.method=="GET" and (path==PREFIX+"/overview" or
                re.fullmatch(PREFIX+r"/(?:mobile|invite)/[a-f0-9]{32}",path) is not None)))


def create_demo_router(demo, accounts, gate, *, official=None):
    router=APIRouter()
    sign_in = official if official is not None else demo

    async def data(request):
        if request.headers.get("content-type","").split(";")[0]!="application/json":
            raise HTTPException(415,"DEMO_INPUT")
        raw=bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw)>2048:
                raise HTTPException(413,"DEMO_INPUT")
        try:
            result=json.loads(raw)
            if not isinstance(result,dict):
                raise ValueError()
            return result
        except (UnicodeError, ValueError):
            raise HTTPException(422,"DEMO_INPUT") from None

    async def call(fn,*args):
        try:
            return await fn(*args)
        except (DemoError,AccountError) as exc:
            raise HTTPException(exc.status,exc.code) from None

    def throttle(request):
        try:
            # Same bounded limiter as login, separated from ordinary account passwords.
            accounts.throttle("wechat-demo:"+request_address(request))
        except AccountError as exc:
            raise HTTPException(exc.status,exc.code) from None

    @router.post(PREFIX+"/start")
    async def start(request:Request):
        throttle(request)
        await data(request)
        return await call(sign_in.start)

    @router.post(PREFIX+"/poll")
    async def poll(request:Request):
        return await call(sign_in.desktop,"poll",await data(request))

    @router.post(PREFIX+"/cancel")
    async def cancel(request:Request):
        return await call(sign_in.desktop,"cancel",await data(request))

    def html_page(name):
        nonce=secrets.token_urlsafe(18)
        page=Path(__file__).with_name(name).read_text(encoding="utf-8-sig")
        return HTMLResponse(page.replace("__NONCE__",nonce),headers={
            "Cache-Control":"no-store","Referrer-Policy":"no-referrer",
            "Content-Security-Policy":f"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
        })

    @router.get(PREFIX+"/mobile/{identity}",response_class=HTMLResponse)
    async def mobile_page(identity:str):
        if not re.fullmatch(r"[a-f0-9]{32}",identity):
            raise HTTPException(404)
        return html_page("wechat_demo_mobile.html")

    @router.get(PREFIX+"/invite/{invite_token}",response_class=HTMLResponse)
    async def invite_page(invite_token:str, request:Request):
        throttle(request)
        await call(demo.invite,"invite-status",invite_token)
        return html_page("wechat_demo_invite.html")

    @router.post(PREFIX+"/invite-follow")
    async def invite_follow(request:Request):
        throttle(request)
        body = await data(request)
        if set(body) != {"inviteToken","identity"}:
            raise HTTPException(422,"DEMO_INPUT")
        return await call(demo.invite,"invite-follow",body["inviteToken"],body["identity"])

    @router.post(PREFIX+"/mobile-action")
    async def mobile(request:Request):
        throttle(request)
        return await call(demo.mobile,await data(request))

    @router.get(PREFIX+"/overview")
    async def overview(request:Request):
        account=await call(accounts.authenticate,request)
        return await call(demo.commerce,"overview",account["userId"],{})

    @router.post(PREFIX+"/order")
    async def order(request:Request):
        account=await call(accounts.authenticate,request)
        return await call(demo.commerce,"order",account["userId"],await data(request))

    @router.post(PREFIX+"/mock-callback")
    async def callback(request:Request):
        account=await call(accounts.authenticate,request)
        return await call(demo.commerce,"settle",account["userId"],await data(request))

    @router.get(ADMIN)
    async def admin(request:Request, user_id: UUID | None = Query(None, alias="userId")):
        await gate.require(request,PRODUCT_FEATURE_CODE,"MAINTAIN","CN")
        await gate.require_platform_administrator(request)
        if user_id is None:
            return await call(demo.repository.call,"admin",{})
        try:
            account = await demo.commerce("overview", str(user_id), {})
        except DemoError as exc:
            if exc.code != "DEMO_SESSION":
                raise HTTPException(exc.status, exc.code) from None
            account = None
        return {"account": account}

    @router.get(REFERRAL_POLICY)
    async def referral_policy(request: Request):
        await gate.require(request, PRODUCT_FEATURE_CODE, "MAINTAIN", "CN")
        await gate.require_platform_administrator(request)
        return await call(demo.repository.call, "referral-policy", {})

    @router.post(REFERRAL_POLICY)
    async def save_referral_policy(request: Request):
        await gate.require(request, PRODUCT_FEATURE_CODE, "MAINTAIN", "CN")
        context = await gate.require_platform_administrator(request)
        body = await data(request)
        points = body.get("points")
        if set(body) != {"points"} or (points is not None and (type(points) is not int or not 1 <= points <= 1000000)):
            raise HTTPException(422, "DEMO_INPUT")
        return await call(demo.repository.call, "referral-policy-save", {
            "points": points, "actor": context["subject"]["user"]["userId"],
        })

    return router
