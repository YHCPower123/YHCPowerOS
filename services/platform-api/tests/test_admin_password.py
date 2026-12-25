"""The owner's password: first set with the code from the server, slow to guess, and no way in for anyone else."""
import asyncio
from datetime import datetime, timedelta, timezone

from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
import pytest

from yhcpower_platform.identity_oem.account_service import AccountService
from yhcpower_platform.identity_oem.admin_password import AdminPassword, digest, hashed, matches
from yhcpower_platform.identity_oem.platform_admin_access import PlatformAdminAccess

ORIGIN = "https://www.example.com"
HEADERS = {"X-YHCPower-Client-Id": "platform-admin", "Origin": ORIGIN}
COOKIE = "__Host-yhcpower-admin-production"
CODE, PASSWORD = "abcd-efgh-ijkl-mnop", "correct horse 1"


class Memory(AdminPassword):
    """The two tables, without a database."""
    saved = None
    sessions: dict

    async def row(self):
        return self.saved

    async def save(self, password, user_id, name, code):
        async def keep(_):
            self.saved = {"user_id": user_id, "display_name": name, "password_hash": hashed(password), "used_code": code or (self.saved or {}).get("used_code")}
            self.sessions = {}
        original, self.run = self.run, keep
        try:
            await super().save(password, user_id, name, code)
        finally:
            self.run = original

    async def open_session(self):
        token = "pw-" + str(len(self.sessions)).zfill(40)
        self.sessions[digest("admin-session", token)] = datetime.now(timezone.utc) + timedelta(hours=8)
        return token

    async def session(self, token):
        ends = self.sessions.get(digest("admin-session", token))
        return {"userId": self.saved["user_id"], "displayName": self.saved["display_name"], "expiresAt": ends.isoformat()} if ends else None

    async def close_session(self, token):
        return self.sessions.pop(digest("admin-session", token), None) is not None


class NoWechat:
    admin_identity, admin_mini = None, False

    class repository:
        async def desktop_session(*_):
            return None

    def admin_ready(self):
        return False


@pytest.fixture
def site(tmp_path):
    (tmp_path / "code").write_text(CODE + "\n")
    password = Memory("", str(tmp_path / "code"))
    password.sessions = {}
    access = PlatformAdminAccess(AccountService(None), NoWechat(), "production", ORIGIN, password=password)
    app = FastAPI()
    app.include_router(access.router())

    @app.get("/entry")
    async def entry(request: Request):
        return await access.entry(request)
    return TestClient(app, base_url=ORIGIN), password


def test_the_first_password_needs_the_code_once(site):
    client, _ = site
    assert client.get("/entry").json()["signIn"] == {"wechat": False, "password": False, "setup": True}
    assert client.post("/api/v2/admin-access/setup", headers=HEADERS, json={"code": "wrong", "password": PASSWORD}).status_code == 401
    assert client.post("/api/v2/admin-access/setup", headers=HEADERS, json={"code": CODE, "password": "1234567890"}).json()["detail"] == "ADMIN_PASSWORD_WEAK"
    done = client.post("/api/v2/admin-access/setup", headers=HEADERS, json={"code": CODE.upper(), "password": PASSWORD})
    assert done.status_code == 200 and done.json()["displayName"] == "负责人" and all(
        flag in done.headers["set-cookie"].lower() for flag in ("secure", "httponly", "samesite=strict"))
    assert client.get("/api/v2/admin-access/session", headers=HEADERS).json()["userId"] == done.json()["userId"]
    assert client.get("/entry").json()["signIn"] == {"wechat": False, "password": True, "setup": False}
    client.cookies.clear()
    assert client.post("/api/v2/admin-access/setup", headers=HEADERS, json={"code": CODE, "password": PASSWORD + "2"}).status_code == 401


def test_signing_in_and_out_and_a_new_password_ends_other_sessions(site):
    client, _ = site
    first = client.post("/api/v2/admin-access/setup", headers=HEADERS, json={"code": CODE, "password": PASSWORD}).json()
    write = {**HEADERS, "X-YHCPower-Actor-Id": first["userId"], "X-CSRF-Token": first["csrfToken"]}
    path = "/api/v2/admin-access/password"
    assert client.put(path, headers=HEADERS, json={"password": "another pass 2"}).status_code == 403
    assert client.put(path, headers=write, json={"password": "another pass 2"}).status_code == 401  # the present one is missing
    assert client.put(path, headers=write, json={"password": "another pass 2", "current": PASSWORD}).status_code == 204
    assert client.get("/api/v2/admin-access/session", headers=HEADERS).status_code == 401
    client.cookies.clear()
    assert client.post(path, headers=HEADERS, json={"password": PASSWORD}).status_code == 401
    signed = client.post(path, headers=HEADERS, json={"password": "another pass 2"}).json()
    write = {**HEADERS, "X-YHCPower-Actor-Id": signed["userId"], "X-CSRF-Token": signed["csrfToken"]}
    assert client.delete("/api/v2/admin-access/session", headers=write).status_code == 204


def test_guessing_stops_and_foreign_pages_are_refused(site):
    client, _ = site
    path = "/api/v2/admin-access/password"
    assert client.post(path, headers={**HEADERS, "Origin": "https://evil.example"}, json={"password": "x"}).status_code == 403
    assert [client.post(path, headers=HEADERS, json={"password": "x"}).status_code for _ in range(6)] == [401] * 5 + [429]


def test_an_owner_known_by_wechat_keeps_the_same_account():
    password = Memory("")
    password.sessions = {}

    async def scenario():
        from yhcpower_platform.identity_oem.admin_password import Change
        await password.change(Change(password=PASSWORD), "531a9ebc-c42f-4503-920e-f0c5e3604d4a", "源", "1.1.1.1")
        with pytest.raises(HTTPException):
            await password.change(Change(password=PASSWORD + "x"), "other", "x", "1.1.1.1")
    asyncio.run(scenario())
    assert password.saved["user_id"].startswith("531a9ebc") and matches(PASSWORD, password.saved["password_hash"])
