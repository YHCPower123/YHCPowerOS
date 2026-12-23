"""Admin-only test server reader, separate from product mini-program tickets."""
from types import SimpleNamespace
from datetime import datetime, timedelta, timezone

from fastapi import FastAPI
from fastapi.testclient import TestClient
from yhcpower_platform.identity_oem.account_service import token_hash
from yhcpower_platform.identity_oem.platform_admin_access import PlatformAdminAccess
from yhcpower_platform.identity_oem.staging_wechat_login import StagingWechatLogin
from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity

HOST = "https://staging.example.com"
PREFIX = "/api/v2/admin-access"
APP = "wx0000000000000002"
CLIENT = {"X-YHCPower-Client-Id":"platform-admin", "Origin":HOST}


def test_staging_admin_session_split():
    sessions = {}
    admin = WechatIdentity(APP,"isolated-administrator",None)
    expires = (datetime.now(timezone.utc)+timedelta(hours=8)).isoformat()
    class Synthetic:
        scanned = None
        async def call(self, operation, body):
            if operation=="start":
                return {"expiresAt":expires}
            assert operation=="poll"
            if self.scanned is None:
                return {"state":"waiting"}
            sessions[body["tokenHash"]]=dict(userId="531a9ebc-c42f-4503-920e-f0c5e3604d4a",
                displayName="仿真管理员",wechatOpenId=self.scanned,wechatAppId=APP,expiresAt=expires)
            return {"state":"confirmed"}
        async def desktop_session(self, ref, replacement):
            assert ref.startswith("admin-v1:") and len(ref)==73 and replacement is None
            return sessions.get(token_hash("stage-admin-store:"+ref))
        async def logout(self, digest):
            sessions.pop(digest,None)
    repo=Synthetic()
    official=StagingWechatLogin(repo,identity=object(),admin_identity=admin,mini_product=True)
    accounts=SimpleNamespace(repository=repo,throttle=lambda key:None)
    gate=PlatformAdminAccess(accounts,official,"staging",HOST,separate_mobile=True)
    app=FastAPI()
    app.include_router(gate.router())
    with TestClient(app,base_url=HOST,headers=CLIENT) as client:
        def start():
            assert client.post(PREFIX+"/wechat/start").status_code==200
        def poll():
            return client.post(PREFIX+"/wechat/poll")
        start()
        assert poll().json()=={"state":"waiting"}
        repo.scanned="other-synthetic-id"
        assert poll().status_code==403
        assert not sessions
        start()
        repo.scanned=admin.open_id
        accepted=poll()
        assert accepted.status_code==200
        assert "wechatOpenId" not in accepted.text
        body=accepted.json()["session"]
        assert client.get(PREFIX+"/session").json()==body
        assert client.get(PREFIX+"/session").json()==body
        assert client.delete(PREFIX+"/session").status_code==403
        assert client.delete(PREFIX+"/session",headers={"X-CSRF-Token":body["csrfToken"],
            "X-YHCPower-Actor-Id":body["userId"]}).status_code==204
        assert client.get(PREFIX+"/session").status_code==401
        assert not sessions
    old=PlatformAdminAccess(accounts,official,"production","https://example.invalid")
    assert old.session_reference("synthetic")==old.session_hash("synthetic")
    assert old.session_hash("synthetic")==token_hash(f"platform-admin-session:production:{APP}:{admin.open_id}:synthetic")
