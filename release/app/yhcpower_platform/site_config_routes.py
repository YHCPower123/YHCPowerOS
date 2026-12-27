"""The admin page 系统配置: shows what is set, never a secret, and saves one section at a time."""
import asyncio
from collections.abc import Mapping
import os
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from .admin_staff.routes import person_of
from .identity_oem.product_commerce import ALIPAY_NOTIFY_PATH, NOTIFY_PATH
from .identity_oem.service_account_welcome import CALLBACK
from . import stable_publish
from .site_config import APPLIED, MAX_VALUE, ON_SERVER, SECTIONS, VERIFICATION, VERIFICATION_FILE, ConfigError, Store, clean, verify

PREFIX = "/api/v2/admin/system/site-config"
STATUS = {"REVISION": 409, "UNREADABLE": 503, "NOT_SAVED": 503}


class SaveSection(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    expectedRevision: int = Field(strict=True, ge=0, lt=9007199254740991)
    values: dict[str, str] = Field(max_length=20)


def ask_wechat(value: Mapping[str, str]) -> str:
    """OK, or the reason WeChat gives for refusing this pair of id and secret."""
    from .identity_oem.wechat_identity import WechatIdentityError, _request
    try:
        _request("/cgi-bin/stable_token", body={"grant_type": "client_credential", "appid": value["appId"],
                                                "secret": value["appSecret"], "force_refresh": False}, timeout=8)
        return "OK"
    except WechatIdentityError as error:
        code = str(error).removeprefix("WECHAT_IDENTITY_API_")
        return {"40013": "APP_ID", "40125": "APP_SECRET", "40001": "APP_SECRET", "40164": "ADDRESS_NOT_ALLOWED"}.get(code, "NO_ANSWER")


def create_site_config_router(environment: Mapping[str, str] = os.environ) -> APIRouter:
    router = APIRouter(prefix=PREFIX)
    origin = environment.get("YHCPOWER_PRODUCT_WEB_ORIGIN") or environment.get("YHCPOWER_WECHAT_LOGIN_ORIGIN") or ""

    def failed(error: ConfigError) -> HTTPException:
        return HTTPException(STATUS.get(str(error), 422), "SITE_CONFIG_" + str(error), headers={"Cache-Control": "no-store"})

    def store() -> Store:
        found = Store.from_environment(environment)
        if found is None:
            raise HTTPException(503, "SITE_CONFIG_NOT_AVAILABLE")
        return found

    def view(response: Response) -> dict:
        response.headers["Cache-Control"] = "no-store"
        try:
            revision, sections = store().read()
        except ConfigError as error:
            raise failed(error) from None
        by_hand = environment.get(ON_SERVER, "").split(",")
        return {
            "revision": revision, "applied": environment.get(APPLIED) == str(revision), "origin": origin,
            "addresses": {"official": origin + CALLBACK, "wechatPay": origin + NOTIFY_PATH, "alipay": origin + ALIPAY_NOTIFY_PATH},
            "publisher": stable_publish.publishes(environment),
            "alipaySandbox": environment.get("YHCPOWER_ENVIRONMENT") != "production",
            "sections": {name: {
                "source": "ADMIN" if name in sections else "SERVER" if name in by_hand else "NONE",
                "values": dict(sections.get(name, {})) if name == "verification" else
                          {field.name: sections[name][field.name] for field in fields if not field.secret and field.name in sections.get(name, {})},
                "kept": [field.name for field in fields if field.secret and field.name in sections.get(name, {})],
            } for name, fields in SECTIONS.items()},
        }

    def known(section: str) -> str:
        if section not in SECTIONS or section == "publish" and not stable_publish.publishes(environment):
            raise HTTPException(404, "SITE_CONFIG_SECTION")
        return section

    @router.get("")
    def read(request: Request, response: Response):
        person_of(request)
        return view(response)

    @router.put("/{section}")
    def save(request: Request, response: Response, section: str, body: SaveSection):
        person_of(request)
        if any(len(text) > MAX_VALUE for text in body.values.values()):
            raise HTTPException(422, "SITE_CONFIG_INPUT:" + known(section))

        def make(before):
            value = clean(section, body.values, before)
            if value.get("testOrigin") == origin:
                raise ConfigError("INPUT:testOrigin")
            if value:
                verify(section, value, environment)
            return value
        known(section)
        try:
            store().change(body.expectedRevision, section, make)
        except ConfigError as error:
            raise failed(error) from None
        return view(response)

    @router.delete("/{section}")
    def remove(request: Request, response: Response, section: str, expectedRevision: int = Query(ge=0)):
        person_of(request)
        known(section)
        try:
            store().change(expectedRevision, section, lambda _: None)
        except ConfigError as error:
            raise failed(error) from None
        return view(response)

    @router.post("/{section}/validate")
    async def check(request: Request, response: Response, section: str):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        if section not in ("official", "mini", "storage", "signing", "publish"):
            raise HTTPException(404, "SITE_CONFIG_SECTION")
        try:
            _, sections = store().read()
        except ConfigError as error:
            raise failed(error) from None
        if section not in sections:
            raise HTTPException(409, "SITE_CONFIG_NOT_SET")
        if section == "storage":
            from .object_storage import ObjectStorage
            return {"result": await ObjectStorage(sections[section]).check()}
        if section == "publish":
            return {"result": await asyncio.to_thread(stable_publish.check, sections[section]["token"])}
        if section == "signing":
            from . import desktop_signing
            updater = environment.get("YHCPOWER_UPDATER_DIR")
            return {"result": await asyncio.to_thread(desktop_signing.check, Path(updater) / "desktop" if updater else None, sections[section])}
        return {"result": await asyncio.to_thread(ask_wechat, sections[section])}

    return router


def create_verification_router(environment: Mapping[str, str] = os.environ) -> APIRouter:
    """The small text files by which WeChat checks who owns the address."""
    router = APIRouter()

    @router.get("/{name}.txt", include_in_schema=False)
    def file(name: str):
        folder = environment.get(VERIFICATION)
        path = Path(folder) / f"{name}.txt" if folder and VERIFICATION_FILE.fullmatch(f"{name}.txt") else None
        if path is None or not path.is_file():
            raise HTTPException(404)
        return Response(path.read_text(encoding="utf-8"), media_type="text/plain", headers={"Cache-Control": "no-store"})

    return router
