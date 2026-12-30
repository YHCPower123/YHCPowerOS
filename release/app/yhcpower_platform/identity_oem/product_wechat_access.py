"""Read-only desktop catalog authorization backed by a verified WeChat product session."""

import json
import re
import secrets
from datetime import datetime, timezone
from functools import partial
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response

from ..acceptance.policy import COOKIE, COUNTRIES, FEATURES, stamp
from ..catalog_access import LOAD_FEATURE_CODE, PRODUCT_FEATURE_CODE, WEATHER_FEATURE_CODE
from ..request_guard import request_address
from .account_service import AccountError
from .wechat_demo import DemoError


LOGIN = "/api/v2/account/wechat"
CATALOG = "/api/v2/account/catalog"
CLIENT = "desktop-product"
CREDENTIAL = "wechat-product-session"
SCOPE = {"scopeType": "GLOBAL", "ownerOemId": None}
READ_FEATURES = (*FEATURES, LOAD_FEATURE_CODE, WEATHER_FEATURE_CODE, "REALTIME_TARIFF", PRODUCT_FEATURE_CODE)


class ProductWechatAccess:
    def __init__(self, official, environment, origin):
        self.official, self.environment, self.origin = official, environment, origin

    @staticmethod
    async def call(operation, *args):
        try:
            return await operation(*args)
        except (AccountError, DemoError) as error:
            raise HTTPException(error.status, error.code) from None

    async def session(self, request, replacement=None):
        auth = request.headers.getlist("authorization")
        if (len(auth) != 1 or not re.fullmatch(r"Bearer [A-Za-z0-9_-]{43}", auth[0])
                or request.headers.getlist("x-yhcpower-client-id") != [CLIENT]
                or COOKIE in request.cookies or request.headers.get("origin") not in (None, self.origin)):
            raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
        actor = request.headers.get("x-yhcpower-actor-id")
        if replacement is not None and actor is not None:
            raise HTTPException(403, "AUDIT_ACTOR_MISMATCH")
        user = await self.call(self.official.desktop_session, auth[0][7:], replacement)
        if not user:
            raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
        if actor not in (None, user["userId"]):
            raise HTTPException(403, "AUDIT_ACTOR_MISMATCH")
        return user

    async def __call__(self, request: Request):
        user = await self.session(request)
        def grant(features, operations):
            return {"grantRef": CREDENTIAL, "countryCodes": list(COUNTRIES), "featureCodes": list(features),
                    "operations": operations, "scope": SCOPE}
        return {"trustKind": "TRUSTED_ADAPTER", "provenanceRef": CREDENTIAL,
                "subject": {"user": {"contractVersion": "1.0.0", "userId": user["userId"]}},
                "platformAdministrator": False, "edition": {"defaultCountry": "CN"},
                "grants": [grant(READ_FEATURES, ["READ"]), grant(FEATURES, ["MANIFEST", "CHUNK"])]}

    def enforce_scope(self, request, feature, operation, country, scope_type, owner):
        if country not in COUNTRIES:
            raise HTTPException(403, "DENIED_COUNTRY")
        if scope_type != "GLOBAL" or owner is not None:
            raise HTTPException(403, "DENIED_OWNER")
        if not (feature in READ_FEATURES and operation == "READ"
                or feature in FEATURES and operation in ("MANIFEST", "CHUNK")):
            raise HTTPException(403, "DENIED_OPERATION")

    def receipt(self, user, country, feature):
        issued = user["issuedAtEpochSeconds"]
        expires = user["expiresAtEpochSeconds"]
        return {"contractVersion": "1.0.0", "environment": self.environment, "origin": self.origin,
                "subjectId": user["userId"], "credentialId": CREDENTIAL, "clientId": CLIENT,
                "countryCode": country, "featureCode": feature, "operation": "READ", "scope": SCOPE,
                "issuedAt": stamp(datetime.fromtimestamp(issued, timezone.utc)),
                "expiresAt": stamp(datetime.fromtimestamp(expires, timezone.utc)),
                "issuedAtEpochSeconds": issued, "expiresAtEpochSeconds": expires}

    def router(self, accounts=None):
        router = APIRouter()

        async def body(request):
            if request.headers.get("origin") not in (None, self.origin):
                raise HTTPException(403, "ACCOUNT_ORIGIN_REJECTED")
            if request.headers.get("content-type", "").split(";")[0] != "application/json":
                raise HTTPException(415, "WECHAT_LOGIN_INPUT")
            raw = bytearray()
            async for chunk in request.stream():
                if len(raw) + len(chunk) > 2048:
                    raise HTTPException(413, "WECHAT_LOGIN_INPUT")
                raw.extend(chunk)
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, dict):
                    return parsed
            except (ValueError, UnicodeError):
                pass
            raise HTTPException(422, "WECHAT_LOGIN_INPUT")

        def oem_organization(value):
            """The package that the client was installed from. It never stops a sign-in."""
            try:
                return UUID(value) if isinstance(value, str) else None
            except ValueError:
                return None

        @router.post(LOGIN + "/start")
        async def start(request: Request, response: Response):
            organization = oem_organization((await body(request)).get("organizationId"))
            if accounts is not None:
                try:
                    accounts.throttle("wechat-product:" + request_address(request))
                except AccountError as error:
                    raise HTTPException(error.status, error.code) from None
            response.headers["Cache-Control"] = "no-store"
            return await self.call(partial(self.official.start, organization=organization))

        @router.post(LOGIN + "/poll")
        async def poll(request: Request, response: Response):
            response.headers["Cache-Control"] = "no-store"
            return await self.call(self.official.desktop, "poll", await body(request))

        @router.post(LOGIN + "/cancel")
        async def cancel(request: Request, response: Response):
            response.headers["Cache-Control"] = "no-store"
            return await self.call(self.official.desktop, "cancel", await body(request))

        @router.post(LOGIN + "/resume")
        async def resume(request: Request, response: Response):
            replacement = secrets.token_urlsafe(32)
            user = await self.session(request, replacement)
            response.headers["Cache-Control"] = "no-store"
            return {"user": {key: user[key] for key in ("userId", "loginName", "displayName", "expiresAt")},
                    "expiresAtEpochSeconds": user["expiresAtEpochSeconds"], "token": replacement}

        @router.get(LOGIN + "/remembered")
        async def remembered(request: Request, response: Response):
            user = await self.session(request)
            response.headers["Cache-Control"] = "no-store"
            return {"userId": user["userId"], "displayName": user["displayName"],
                    **await self.call(self.official.remembered_follow, user)}

        @router.get(CATALOG + "/read-context")
        async def read_context(request: Request, response: Response, countryCode: str,
                               scopeType: str = "GLOBAL", ownerOemId: str | None = None):
            user = await self.session(request)
            self.enforce_scope(request, FEATURES[0], "READ", countryCode, scopeType, ownerOemId)
            response.headers["Cache-Control"] = "no-store"
            return {"subjectDisplayName": user["displayName"],
                    "receipts": [self.receipt(user, countryCode, feature) for feature in READ_FEATURES]}

        @router.get(CATALOG + "/read-authorization")
        async def read_authorization(request: Request, response: Response, countryCode: str,
                                     featureCode: str = WEATHER_FEATURE_CODE, operation: str = "READ",
                                     scopeType: str = "GLOBAL", ownerOemId: str | None = None):
            user = await self.session(request)
            if operation != "READ":
                raise HTTPException(403, "DENIED_OPERATION")
            self.enforce_scope(request, featureCode, operation, countryCode, scopeType, ownerOemId)
            response.headers["Cache-Control"] = "no-store"
            return self.receipt(user, countryCode, featureCode)

        return router
