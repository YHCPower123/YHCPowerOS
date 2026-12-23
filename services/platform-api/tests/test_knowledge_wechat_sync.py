import asyncio
from pathlib import Path

import httpx

from test_platform_contact_settings import context
from yhcpower_platform.knowledge.wechat_sync import WechatClient, article_draft
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings


LINK = "https://mp.weixin.qq.com/s/qxWn1fPmOwY4RQnOjnU1rw"
CONFIG = {"account": "示例公众号", "categoryId": "CH-01", "visibility": "LOGIN"}
NEWS = {"title": "示例文章", "article_url": LINK,
        "content_source_url": "https://example.test/reference",
        "content": "<h2>标题</h2><p>正文 &amp; 数据</p><script>隐藏脚本</script>"}


def test_official_article_uses_wechat_link_and_safe_text_with_no_inferred_publication_date():
    draft = article_draft(NEWS, CONFIG)
    assert draft.externalSource.originalUrl == LINK
    assert draft.externalSource.publishedOn is None
    assert draft.visibility == "LOGIN"
    assert draft.layers[0].text == "## 标题\n\n正文 & 数据"
    assert not draft.excerpts


def test_official_client_reads_each_page_using_stable_token_without_forcing_refresh():
    class Provider(WechatClient):
        def __init__(self):
            super().__init__("wx-test", "test-only")
            self.requests = []

        def post(self, path, body, token=None):
            self.requests.append((path, body, token))
            if path == "/cgi-bin/stable_token":
                return {"access_token": "test-token"}
            offset = body["offset"]
            return {"total_count": 2, "item_count": 1, "item": [{
                "article_id": f"source-{offset}", "content": {"news_item": [NEWS]},
            }]}

    client = Provider()
    result = asyncio.run(client.articles())
    assert len(result) == 2
    assert client.requests[0][1]["force_refresh"] is False
    assert [body["offset"] for _, body, _ in client.requests[1:]] == [0, 1]
    assert all(token == "test-token" for _, _, token in client.requests[1:])


def test_configuration_is_admin_only_and_reports_missing_server_credentials():
    class Store:
        async def wechat_settings(self):
            return {"revision": 1, **CONFIG, "enabled": False, "lastAttemptAt": None, "lastResult": None}

    async def run():
        app = create_app(
            settings=Settings(environment="dev", version_manifest_path=Path("unused.json")),
            catalog_access_provider=lambda request: context(admin=request.headers.get("x-test-role") == "admin"),
            catalog_access_test_mode=True,
            knowledge_repository=Store(),
        )
        path = "/api/v2/admin/knowledge/wechat-sync"
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.get(path)).status_code == 403
            headers = {"x-test-role": "admin"}
            response = await client.get(path, headers=headers)
            assert response.status_code == 200 and response.json()["credentialsConfigured"] is False
            assert response.headers["cache-control"] == "no-store"
            assert (await client.post(path + "/run", headers=headers)).json()["detail"] == "KNOWLEDGE_WECHAT_CREDENTIALS_REQUIRED"
    asyncio.run(run())
