"""Public WeChat handoff routes for staging and production."""

import json
from pathlib import Path
import secrets
from uuid import UUID

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse

from .staging_wechat_login import ADMIN_CHALLENGE_PREFIX, ADMIN_PREFIX, PREFIX
from .wechat_demo import DemoError

COOKIE = "__Secure-yhc-staging-wechat"
MESSAGE_COOKIE = "__Secure-yhc-staging-wechat-message"
HEADERS = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff"}
ERRORS = {
    "ADMIN_WECHAT_IDENTITY_DENIED": "这个微信账号未获平台管理员授权。",
    "WECHAT_LOGIN_EXPIRED": "二维码已过期，请在电脑上刷新后重新扫码。",
    "WECHAT_LOGIN_THROTTLED": "操作过于频繁，请稍后重试。",
    "WECHAT_IDENTITY_CONFLICT": "该微信的账号关联需要核对，请联系管理员。",
    "WECHAT_LOGIN_SMS_EXPIRED": "验证码已过期，请重新获取。",
    "SMS_CODE_INVALID": "验证码不正确，请重新输入。",
    "SMS_NOT_CONFIGURED": "短信登录暂不可用。",
    "SMS_SEND_REJECTED": "暂时无法发送验证码，请核对手机号后重试。",
}
DEFAULT_ERROR = "暂时无法继续登录。请在电脑上刷新二维码后重试。"


def create_staging_wechat_router(login, *, production: bool = False, admin_only=False, separate_admin=False, promotion_guard=None):
    prefix = ADMIN_PREFIX if admin_only else PREFIX
    router = APIRouter(prefix=prefix)
    title = "登录源和储" if production else "登录源和储测试服"

    def expected_route(challenge_id, *, message=False):
        admin_challenge = (challenge_id or "").startswith(ADMIN_CHALLENGE_PREFIX)
        return (admin_challenge and not message if admin_only else not (admin_challenge and separate_admin))

    def page(challenge_id="", state="error", message="", status=200):
        nonce = secrets.token_urlsafe(18)
        template = Path(__file__).with_name("staging_wechat_mobile.html").read_text(encoding="utf-8")
        content = (template.replace("__TITLE__", title).replace("__NONCE__", nonce)
                   .replace("__CHALLENGE__", challenge_id)
                   .replace("__STATE__", state).replace("__MESSAGE__", message)
                   .replace("__MOBILE_PATH__", prefix + "/mobile"))
        return HTMLResponse(content, status_code=status, headers={
            **HEADERS, "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; "
            f"base-uri 'none'; form-action 'none'; connect-src 'self'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'",
        })

    def invite_page(image):
        nonce = secrets.token_urlsafe(18)
        template = Path(__file__).with_name("mini_invite.html").read_text(encoding="utf-8")
        return HTMLResponse(template.replace("__NONCE__", nonce).replace("__IMAGE__", image), headers={
            **HEADERS, "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; "
            f"form-action 'none'; img-src 'self' data:; style-src 'nonce-{nonce}'",
        })

    if promotion_guard is not None and not admin_only:
        @router.get("/invite/{code}")
        async def use_invite(code: UUID, request: Request):
            if login.mini_product:
                try:
                    promotion_guard(request)
                    return invite_page(await login.invite_image(code))
                except DemoError as error:
                    return page(message="推广链接已失效，请向推荐人重新获取。" if error.status == 404
                                else "推广链接暂时不可用，请稍后重试。", status=error.status)
            if "micromessenger" not in request.headers.get("user-agent", "").lower():
                return page(message="请在手机微信中打开推广链接。", status=400)
            try:
                promotion_guard(request)
                path = await login.invite_start(code)
            except DemoError as error:
                return page(message="推广链接暂时不可用。", status=error.status)
            return RedirectResponse(path, status_code=302, headers=HEADERS)

    @router.get("/scan/{challenge_id}")
    async def scan(challenge_id: str, request: Request):
        message = request.query_params.get("source") == "message"
        if not expected_route(challenge_id, message=message):
            return page(message=DEFAULT_ERROR, status=404)
        if "micromessenger" not in request.headers.get("user-agent", "").lower():
            return page(message="请使用微信扫一扫打开此登录页面。", status=400)
        try:
            url, browser = await (login.scan(challenge_id, admin_route=True) if admin_only
                                  else login.scan(challenge_id, message=message))
        except DemoError as error:
            return page(message=ERRORS.get(error.code, DEFAULT_ERROR), status=error.status)
        response = RedirectResponse(url, status_code=302, headers=HEADERS)
        response.set_cookie(MESSAGE_COOKIE if message else COOKIE, browser, max_age=600, path=prefix,
                            secure=True, httponly=True, samesite="lax")
        return response

    @router.get("/callback")
    async def callback(request: Request):
        message = request.query_params.get("source") == "message"
        if not expected_route(request.query_params.get("state"), message=message):
            return page(message=DEFAULT_ERROR, status=404)
        try:
            challenge_id, state = await login.exchange(
                request.query_params.get("code"), request.query_params.get("state"),
                request.cookies.get(MESSAGE_COOKIE if message else COOKIE), message=message,
            )
        except DemoError as error:
            return page(message=ERRORS.get(error.code, DEFAULT_ERROR), status=error.status)
        return page(challenge_id, state)

    @router.post("/mobile")
    async def mobile(request: Request):
        try:
            if (request.headers.get("origin") != login.origin
                    or request.headers.get("content-type", "").split(";")[0] != "application/json"):
                raise DemoError(403, "WECHAT_LOGIN_SESSION")
            raw = bytearray()
            async for chunk in request.stream():
                raw.extend(chunk)
                if len(raw) > 512:
                    raise DemoError(413, "WECHAT_LOGIN_INPUT")
            try:
                body = json.loads(raw)
                if not isinstance(body, dict):
                    raise ValueError()
            except (UnicodeError, ValueError):
                raise DemoError(422, "WECHAT_LOGIN_INPUT") from None
            challenge_id = body.get("challengeId")
            if isinstance(challenge_id, str) and not expected_route(
                    challenge_id, message=body.get("action") == "message-confirm"):
                raise DemoError(404, "WECHAT_LOGIN_INPUT")
            if admin_only and not isinstance(challenge_id, str):
                raise DemoError(422, "WECHAT_LOGIN_INPUT")
            cookie = MESSAGE_COOKIE if body.get("action") == "message-confirm" else COOKIE
            result = await login.mobile(body.get("challengeId"), request.cookies.get(cookie), body)
            response = JSONResponse(result, headers=HEADERS)
            if result["state"] == "confirmed":
                for name in (COOKIE, MESSAGE_COOKIE):
                    response.delete_cookie(name, path=prefix, secure=True, httponly=True, samesite="lax")
            return response
        except DemoError as error:
            return JSONResponse({"message": ERRORS.get(error.code, DEFAULT_ERROR)}, status_code=error.status, headers=HEADERS)

    return router
