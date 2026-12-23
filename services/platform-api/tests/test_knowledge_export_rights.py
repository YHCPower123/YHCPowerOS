"""Only synthetic accounts in the maintained disposable local PostgreSQL."""
import asyncio
import json
import os
from datetime import datetime, timezone
from yhcpower_platform.identity_oem.wechat_native_pay import WechatPayment
from uuid import uuid4
import httpx
import pytest
from fastapi import FastAPI
from yhcpower_platform.knowledge.delivery import KnowledgeDelivery, create_delivery_router, source_fingerprint
from yhcpower_platform.knowledge.service import KnowledgeService, reader_allows
from yhcpower_platform.knowledge.member_assets import MemberAssets
import hashlib
import base64
from yhcpower_platform.identity_oem.account_repository import PostgresAccountRepository
from yhcpower_platform.identity_oem.account_service import AccountService
from yhcpower_platform.identity_oem.product_commerce import ProductCommerce
from test_product_commerce import owned_database, repositories, fixture_admin, seed_account, configure, Provider, MIGRATIONS

class Publication:
    def __init__(self):
        self.rows = [dict(id="TEST-READ", version=1, title="Synthetic article", categoryId="TEST", sourceVersion="test-only",
            visibility="LOGIN", desktop=True, ai=True, kind="KNOWLEDGE", summary="Test",
            layers=[dict(id="ARTICLE", text="## Test\nFrozen synthetic text")], sources=[], externalSource=None,
            publishedAt="2026-01-01T00:00:00+00:00", aliases=[], excerpts=[]),
            dict(id="TEST-MEMBER", version=1, title="Synthetic member", categoryId="TEST", sourceVersion="test-only",
            visibility="MEMBER", desktop=True, ai=True, kind="KNOWLEDGE", summary="Member test",
            layers=[dict(id="ARTICLE", text="Member body")], sources=[], externalSource=None,
            publishedAt="2026-01-01T00:00:00+00:00", aliases=[], excerpts=[])]
    async def publication(self):
        return dict(revision=1, categories=[dict(id="TEST", label="Test")], articles=self.rows)


def test_member_is_distinct_from_login_and_oem():
    assert not reader_allows({"visibility": "MEMBER"}, True)
    assert reader_allows({"visibility": "MEMBER"}, True, member=True)
    assert not reader_allows({"visibility": "OEM"}, True, member=True)
    async def run():
        service = KnowledgeService(Publication())
        free = await service.snapshot(True)
        paid = await service.snapshot(True, member=True)
        assert free["cards"][1]["layers"] == []
        assert paid["cards"][1]["layers"][0]["text"] == "Member body"
        assert (await service.snapshot(False, member=True))["cards"][1]["layers"] == []
        repo=Publication();repo.rows[1]["reader"]={"demo":{"path":"/knowledge-v2/demos/99-member.html"}}
        assert not await KnowledgeService(repo).can_read_demo("/knowledge-v2/demos/99-member.html",True)
        repo.rows[0]["reader"]={"demo":{"path":"/knowledge-v2/demos/01-basic.html"}}
        assert await KnowledgeService(repo).can_read_demo("/knowledge-v2/demos/01-basic.html",True)
    asyncio.run(run())

def test_reader_media_binds_current_article_version_and_visibility():
    from yhcpower_platform.knowledge.models import KnowledgeError
    async def run():
        repo=Publication();service=KnowledgeService(repo)
        path='/knowledge-v2/demos/01-basic.html';repo.rows[0]['reader']={'demo':{'path':path}}
        await service.require_reader_media('TEST-READ',1,path,True)
        await service.require_reader_media('TEST-READ',1,'/knowledge-v2/runtime/runtime.js',True)
        for identifier,version,expected in [('TEST-MEMBER',1,403),('TEST-READ',2,409),('UNKNOWN',1,404)]:
            with pytest.raises(KnowledgeError) as result:await service.require_reader_media(identifier,version,path,True)
            assert result.value.status==expected
        repo.rows[0]['version']=2
        with pytest.raises(KnowledgeError) as result:await service.require_reader_media('TEST-READ',1,path,True)
        assert result.value.status==409
    asyncio.run(run())

def test_reader_route_preserves_old_calls_and_enforces_optional_binding(tmp_path,monkeypatch):
    from fastapi import HTTPException
    from yhcpower_platform.knowledge.routes import create_knowledge_router
    class Gate:
        async def require_platform_subject(self,request):
            if request.headers.get('authorization')!='Bearer synthetic':raise HTTPException(401)
    root=tmp_path/'media';(root/'demos').mkdir(parents=True)
    (root/'demos/01-basic.html').write_text('<html>synthetic</html>')
    monkeypatch.setenv('YHCPOWER_KNOWLEDGE_MEDIA_ROOT',str(root))
    repo=Publication();repo.rows[0]['reader']={'demo':{'path':'/knowledge-v2/demos/01-basic.html'}}
    app=FastAPI();app.include_router(create_knowledge_router(KnowledgeService(repo),Gate(),None))
    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            path='/knowledge-v2/demos/01-basic.html';signed={'Authorization':'Bearer synthetic'}
            assert (await client.get(path,headers=signed)).status_code==200
            bound={**signed,'x-yhc-article-id':'TEST-READ','x-yhc-article-version':'1'}
            assert (await client.get(path,headers=bound)).status_code==200
            repo.rows[0]['version']=2
            assert (await client.get(path,headers=bound)).status_code==409
            assert (await client.get(path,headers={**signed,'x-yhc-article-id':'TEST-READ'})).status_code==422
            assert (await client.get(path,headers={'x-yhc-article-id':'TEST-READ','x-yhc-article-version':'2'})).status_code==401
    asyncio.run(run())


@pytest.mark.skipif(os.environ.get("YHC_PRODUCT_COMMERCE_PG") != "1", reason="disposable PostgreSQL opt-in")
def test_export_authority_binding_concurrency_and_cancel(owned_database,tmp_path,monkeypatch):
    async def run():
        async with fixture_admin(owned_database) as db:
            await db.execute((MIGRATIONS / "000134_knowledge_export_receipt.up.sql").read_text())
            owners = {kind: await seed_account(db, issue_session=True, session_token=token * 43)
                      for kind, token in (("free", "k"), ("poor", "p"), ("member", "m"))}
            # Test fixture data only, never an application wallet/database.
            await db.execute("INSERT INTO public.product_wallet VALUES($1,600),($2,299) ON CONFLICT(user_id) DO UPDATE SET available_points=EXCLUDED.available_points", owners["free"], owners["poor"])
        billing, settings = repositories(owned_database)
        await configure(settings, owners["free"])
        commerce = ProductCommerce(billing, settings, Provider())
        order = await commerce.create(owners["member"], "PERSONAL_MONTHLY")
        await commerce.settle(WechatPayment(order["order_id"].hex, "SUCCESS", 990, uuid4().hex, datetime.now(timezone.utc)))
        repo = Publication()
        from PIL import Image
        image_root=tmp_path/"media";covers=image_root/"assets"/"covers";covers.mkdir(parents=True)
        image=covers/"test-member-landscape.jpg";Image.new("RGB",(24,16),(20,120,160)).save(image,format="JPEG")
        monkeypatch.setenv("YHCPOWER_KNOWLEDGE_MEDIA_ROOT",str(image_root))
        repo.rows[1]["reader"]={"image":"/knowledge-v2/assets/covers/test-member-landscape.jpg"}
        demo_root=image_root/"demos";demo_root.mkdir()
        runtime=image_root/"runtime";runtime.mkdir()
        demo=demo_root/"99-member.html";demo.write_text("<html>Approved synthetic member demo</html>")
        (runtime/"runtime.js").write_text("export const synthetic=true;")
        (runtime/"runtime.css").write_text("body{color:navy}")
        repo.rows[1]["reader"]["demo"]={"path":"/knowledge-v2/demos/99-member.html"}
        content=b"glTF-synthetic"
        asset_root=tmp_path/"private";asset_root.mkdir();(asset_root/"scene.glb").write_bytes(content)
        manifest=tmp_path/"manifest.json"
        manifest.write_text(json.dumps({"schemaVersion":1,"version":"V62","files":{"scene.glb":{"sha256":hashlib.sha256(content).hexdigest(),"byteLength":len(content),"mime":"model/gltf-binary","tier":"FULL"}}}))
        pin=hashlib.sha256(manifest.read_bytes()).hexdigest()
        delivery = KnowledgeDelivery(KnowledgeService(repo), commerce,MemberAssets(asset_root,manifest,pin))
        app = FastAPI()
        app.include_router(create_delivery_router(delivery, AccountService(PostgresAccountRepository(billing.database_url))))
        base = "/api/v2/knowledge/export"
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            async def send(kind, method, path, body=None):
                token = dict(free="k", poor="p", member="m").get(kind)
                return await client.request(method, base + path, headers={"Authorization": "Bearer " + token * 43} if token else {}, json=body)
            assert (await send(None, "GET", "/TEST-READ")).status_code == 401
            assert (await send("free", "GET", "/TEST-MEMBER")).status_code == 403
            source = (await send("free", "GET", "/TEST-READ")).json()
            assert source["points"] == 300 and source["sourceSha256"] == source_fingerprint(source["article"])
            quote = dict(articleId="TEST-READ", version=1, sourceSha256=source["sourceSha256"], maxPoints=300)
            assert (await send("poor", "POST", f"/{uuid4()}/reserve", quote)).status_code == 402
            assert (await send("free", "POST", f"/{uuid4()}/reserve", {**quote, "maxPoints": 0})).status_code == 409
            canceled = str(uuid4())
            assert (await send("free", "POST", f"/{canceled}/reserve", quote)).json()["status"] == "RESERVED"
            assert (await send("free", "POST", f"/{canceled}/cancel", quote)).json()["status"] == "CANCELED"
            assert (await commerce.overview(owners["free"]))["balance"] == 600
            asset_base="/api/v2/knowledge/member-assets"
            assert (await client.get(asset_base)).status_code==401
            assert (await client.get(asset_base,headers={"Authorization":"Bearer "+"k"*43})).status_code==403
            assert (await client.get(asset_base,headers={"Authorization":"Bearer "+"m"*43})).json()["release"]==pin
            metadata=await client.get(f"{asset_base}/{pin}/metadata/scene.glb",headers={"Authorization":"Bearer "+"m"*43})
            assert metadata.status_code==200 and "contentBase64" not in metadata.json()
            raw=await client.get(f"{asset_base}/{pin}/content/scene.glb",headers={"Authorization":"Bearer "+"m"*43})
            assert base64.b64decode(raw.json()["contentBase64"])==content
            curated=await client.get("/api/v2/knowledge/member-articles",headers={"Authorization":"Bearer "+"m"*43})
            assert [row["id"] for row in curated.json()["cards"]]==["TEST-MEMBER"]
            image_path="/api/v2/knowledge/member-image/TEST-MEMBER/1/covers"
            cover=await client.get(image_path,headers={"Authorization":"Bearer "+"m"*43})
            assert cover.status_code==200 and base64.b64decode(cover.json()["contentBase64"])==image.read_bytes()
            assert (await client.get(image_path,headers={"Authorization":"Bearer "+"k"*43})).status_code==403
            demo_path="/api/v2/knowledge/member-demo/TEST-MEMBER/1"
            for kind in ("access","document","script","style"):
                assert (await client.get(demo_path+"/"+kind)).status_code==401
                assert (await client.get(demo_path+"/"+kind,headers={"Authorization":"Bearer "+"k"*43})).status_code==403
                result=await client.get(demo_path+"/"+kind,headers={"Authorization":"Bearer "+"m"*43})
                assert result.status_code==200 and result.headers["cache-control"]=="private, no-store"
                assert result.json()["declaredPath"]=="/knowledge-v2/demos/99-member.html"
                if kind=="document":assert base64.b64decode(result.json()["contentBase64"])==demo.read_bytes()
                if kind=="access":assert "contentBase64" not in result.json()
            assert (await client.get(demo_path.replace("/1","/2")+"/document",headers={"Authorization":"Bearer "+"m"*43})).status_code==404
            member_source = (await send("member", "GET", "/TEST-MEMBER")).json()
            assert member_source["points"] == 0
            member_quote = dict(articleId="TEST-MEMBER",version=1,sourceSha256=member_source["sourceSha256"],maxPoints=0)
            member_receipt = str(uuid4())
            assert (await send("member","POST",f"/{member_receipt}/reserve",member_quote)).json() == {"points":0,"status":"FREE"}
            async with fixture_admin(owned_database) as db:
                await db.execute("UPDATE public.product_oem_entitlement SET monthly_started_at=now()-interval '40 days',monthly_expires_at=now()-interval '1 day' WHERE administrator_id=$1",owners["member"])
            assert (await send("member","GET","/TEST-MEMBER")).status_code == 403
            assert (await client.get(image_path,headers={"Authorization":"Bearer "+"m"*43})).status_code==403
            assert (await client.get(demo_path+"/document",headers={"Authorization":"Bearer "+"m"*43})).status_code==403
            assert (await client.get(f"{asset_base}/{pin}/metadata/scene.glb",headers={"Authorization":"Bearer "+"m"*43})).status_code==403
            assert (await client.get(f"{asset_base}/{pin}/content/scene.glb",headers={"Authorization":"Bearer "+"m"*43})).status_code==403
            assert (await send("member","POST",f"/{uuid4()}/reserve",member_quote)).status_code == 403
            # Already accepted file recovery is not a new membership/content grant.
            assert (await send("member","POST",f"/{member_receipt}/settle",member_quote)).json() == {"points":0,"status":"FREE"}
            receipt = str(uuid4())
            reserved = await asyncio.gather(*(send("free", "POST", f"/{receipt}/reserve", quote) for _ in range(3)))
            assert [r.json() for r in reserved] == [{"points": 300, "status": "RESERVED"}] * 3
            wrong = await send("free", "POST", f"/{receipt}/reserve", {**quote, "sourceSha256": "0" * 64})
            assert (wrong.status_code, wrong.json()["detail"]) == (409, "KNOWLEDGE_EXPORT_SOURCE_CHANGED")
            assert (await send("poor", "POST", f"/{receipt}/settle", quote)).status_code == 409
            reduced = await send("free","POST",f"/{receipt}/settle",{**quote,"maxPoints":0})
            assert (reduced.status_code,reduced.json()["detail"]) == (409,"PROJECT_EXPORT_PRICE_CHANGED")
            async with fixture_admin(owned_database) as db:
                assert await db.fetchval("SELECT count(*) FROM public.product_wallet_ledger WHERE user_id=$1 AND delta=-300",owners["free"]) == 0
            settled = await asyncio.gather(*(send("free", "POST", f"/{receipt}/settle", quote) for _ in range(3)))
            assert [r.json() for r in settled] == [{"points": 300, "status": "APPLIED"}] * 3
            # Recovery of exactly the frozen export survives article revision changes.
            repo.rows[0]["version"] = 2
            assert (await send("free", "POST", f"/{receipt}/reserve", quote)).json()["status"] == "APPLIED"
            assert (await send("free", "POST", f"/{uuid4()}/reserve", quote)).status_code == 409
            assert (await commerce.overview(owners["free"]))["balance"] == 300
            async with fixture_admin(owned_database) as db:
                assert await db.fetchval("SELECT count(*) FROM public.product_wallet_ledger WHERE user_id=$1 AND delta=-300", owners["free"]) == 1
                assert await db.fetchval("SELECT detail->>'operation' FROM public.consumption_billing_record WHERE user_id=$1", owners["free"]) == "knowledge-article-export"
    asyncio.run(run())
