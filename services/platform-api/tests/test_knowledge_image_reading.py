"""Synthetic, in-process regression: existing local account binding, no reachable test gate."""
import asyncio
from pathlib import Path
from uuid import UUID
import httpx
from test_loopback_acceptance import bundle, NOW, values
from yhcpower_platform.acceptance.local_product import LocalProductAccess
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings

JPEG=b'\xff\xd8\xff\xe0\xff\xd9'
class MediaStore:
    async def publication(self):
        return {'articles':[{'visibility':visibility,'desktop':desktop,'reader':{'image':f'/knowledge-v2/assets/covers/{name}-landscape.jpg'}} for name,visibility,desktop in [('public','GUEST',True),('login','LOGIN',True),('oem','OEM',True),('hidden','LOGIN',False)]]}
    async def is_public_cover(self,path):return path=='/knowledge-v2/assets/covers/public-landscape.jpg'

def test_local_media_uses_normal_subject_binding_and_article_readability(bundle,tmp_path,monkeypatch):
    root=tmp_path/'media';(root/'assets/covers').mkdir(parents=True);(root/'assets/thumbs').mkdir()
    for name in ['public','login','oem','hidden','unpublished']:
        (root/f'assets/covers/{name}-landscape.jpg').write_bytes(JPEG)
        (root/f'assets/thumbs/{name}-landscape.jpg').write_bytes(JPEG)
    monkeypatch.setenv('YHCPOWER_KNOWLEDGE_MEDIA_ROOT',str(root))
    async def session(self,request,renew=False):
        assert request.headers['authorization']=='Bearer '+'S'*43
        return {'userId':str(UUID(int=1)),'displayName':'SYNTHETIC reader','issuedAtEpochSeconds':int(NOW.timestamp())-1,'expiresAtEpochSeconds':int(NOW.timestamp())+3600},'S'*43
    monkeypatch.setattr(LocalProductAccess,'session',session)
    registry,_=values(bundle,'local')
    app=create_app(settings=Settings(environment='dev',acceptance_profile='local',acceptance_registry_file=registry,
        database_url='postgresql://fixture@127.0.0.1/fixture',version_manifest_path=Path('/tmp/unused.json')),
        knowledge_repository=MediaStore(),acceptance_clock=lambda:NOW)
    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app,client=('172.30.182.2',1234)),base_url='http://127.0.0.1:18205') as client:
            for path in ['/knowledge-v2/assets/thumbs/login-landscape.jpg','/knowledge-v2/assets/covers/public-landscape.jpg']:
                response=await client.get(path);assert response.status_code==200 and response.content==JPEG
            assert (await client.get('/knowledge-v2/assets/covers/login-landscape.jpg')).status_code==401
            signed={'Authorization':'Bearer '+'S'*43}
            response=await client.get('/knowledge-v2/assets/covers/login-landscape.jpg',headers=signed)
            assert response.status_code==200,response.text
            assert response.headers['content-type']=='image/jpeg' and response.content==JPEG
            for name in ['oem','hidden','unpublished']:
                assert (await client.get(f'/knowledge-v2/assets/covers/{name}-landscape.jpg',headers=signed)).status_code==403
            assert (await client.get('/knowledge-v2/assets/covers/login-landscape.jpg',headers={**signed,'Host':'wrong.invalid'})).status_code==403
    asyncio.run(run())
