"""Owned resident-only TEST fixtures. No external DSN, output path, auth or service override.

Run generate -> freeze (first reviewed seed only) -> verify -> serve. Once pinned,
local generation must reproduce exactly the checked-in allowlist. Normal Desktop
and production services never import this module.
"""
from __future__ import annotations
import argparse
import asyncio
from datetime import datetime, timezone
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import re
import shutil
import socket
import stat
import sys
import subprocess
import tempfile
import time
from urllib.parse import parse_qs, urlsplit
from uuid import UUID
from unittest.mock import patch

REPO=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(REPO/'services/platform-api/src'))
LOCAL_DOCKER_ENDPOINT=None
OUTPUT=REPO/'artifacts/residential-acceptance'
PIN=REPO/'apps/desktop/src-tauri/acceptance/residential-manifest.json'
SAMPLES=REPO/'tests/fixtures/residential/review-samples.json'
MARKER='YHC RESIDENTIAL TEST ONLY v1\n'
FEATURES=['GEO_GRID','RETAIL_TOU_TARIFF']
CHUNKS=['geo-grid','tou-plans','proxy-tariffs','retail-tou-tariffs']
STAMP='2026-10-04T00:00:00Z'
def sha(data):return hashlib.sha256(data).hexdigest()
def encoded(value):return (json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False)+'\n').encode()
def scope(country):return dict(countryCode=country,scopeType='GLOBAL',ownerOemId=None,featureCodes=FEATURES)
def uid(n):return UUID(f'00000000-0000-4000-8000-{n:012d}')
def reject_external_database():
    if any(os.environ.get(k) for k in ['DATABASE_URL','YHCPOWER_DATABASE_URL','PGHOST','PGSERVICE','PGSERVICEFILE']):
        raise ValueError('EXTERNAL_DATABASE_REFUSED: unset database connection overrides')
def ordinary(path, *, file=False):
    for part in [path,*path.parents]:
        try:metadata=part.lstat()
        except FileNotFoundError:continue
        if stat.S_ISLNK(metadata.st_mode) or getattr(metadata,'st_file_attributes',0)&0x400:raise ValueError('PATH_ALIAS_REFUSED')
    if file and (not path.is_file() or path.stat().st_nlink!=1):raise ValueError('LINKED_OR_MISSING_FILE')
def check_output(root):
    ordinary(root)
    marker=root/'RESIDENTIAL-TEST.marker';ordinary(marker,file=True)
    if marker.read_text()!=MARKER:raise ValueError('FOREIGN_OUTPUT_REFUSED')
def samples():return json.loads(SAMPLES.read_text(encoding='utf-8'))['records']

def verify(root=OUTPUT, *, pinned=True):
    """Verify every byte and business payload, returning immutable response bytes."""
    from jsonschema import Draft202012Validator,FormatChecker
    check_output(root)
    schema=json.loads((REPO/'contracts/catalog/data-distribution/v3/schema.json').read_text())
    validator=Draft202012Validator(schema,format_checker=FormatChecker())
    packages=[]; bodies={}
    for country in ['CN','VN']:
        directory=root/country
        ordinary(directory)
        manifest_path=directory/'manifest.json';ordinary(manifest_path,file=True)
        raw=manifest_path.read_bytes();m=json.loads(raw);validator.validate(m)
        if m['contentScope']!=scope(country) or m['scopeType']!='GLOBAL' or m['ownerOemId'] is not None or m['generatedAt']!=STAMP:raise ValueError('SCOPE_OR_STAMP_MISMATCH')
        if [c['catalogType'] for c in m['chunks']]!=CHUNKS:raise ValueError('CHUNK_SET_MISMATCH')
        identity={k:m[k] for k in ['contractVersion','formalRevision','scopeType','coverage','chunks','contentScope']}
        if sha(encoded(identity))!=m['packageId']:raise ValueError('PACKAGE_ID_MISMATCH')
        bodies[(country,'manifest')]=raw
        geo=[]
        for item in m['chunks']:
            if item['chunkId']!=item['catalogType']+'.json':raise ValueError('CHUNK_NAME_MISMATCH')
            path=directory/item['chunkId'];ordinary(path,file=True);body=path.read_bytes();chunk=json.loads(body)
            validator.validate(chunk)
            if sha(body)!=item['sha256'] or len(body)!=item['byteLength'] or len(chunk['records'])!=item['recordCount']:raise ValueError('CHUNK_HASH_OR_COUNT_MISMATCH')
            if chunk['formalRevision']!=m['formalRevision'] or chunk['catalogType']!=item['catalogType']:raise ValueError('CHUNK_IDENTITY_MISMATCH')
            if item['catalogType'] in ['tou-plans','proxy-tariffs'] and chunk['records']:raise ValueError('NON_RESIDENT_DATA_REFUSED')
            if item['catalogType']=='retail-tou-tariffs':
                expected=[{k:v for k,v in row.items() if k!='sourceNotes'} for row in samples() if row['countryCode']==country]
                if sorted((r['data'] for r in chunk['records']),key=lambda d:d['effectiveFromMonth'])!=sorted(expected,key=lambda d:d['effectiveFromMonth']):raise ValueError('REVIEW_SAMPLE_MISMATCH')
                if any(r['release']['schemaVersion']!='2.0.0' or 'sourceNotes' in r['data'] for r in chunk['records']):raise ValueError('RESIDENT_SCHEMA_MISMATCH')
            if item['catalogType']=='geo-grid':geo=chunk['records']
            bodies[(country,item['chunkId'])]=body
        if len(geo)!=8 or sorted(r['data']['level'] for r in geo if r['release']['categoryCode']=='ADMIN_REGION')!=['CITY','COUNTRY','COUNTY','PROVINCE']:raise ValueError('GEO_TREE_INCOMPLETE')
        if len([r for r in geo if r['release']['categoryCode']=='REGION_PRICE_AREA_BINDING'])!=3:raise ValueError('GEO_BINDINGS_INCOMPLETE')
        packages.append(dict(countryCode=country,contentScope=scope(country),packageId=m['packageId'],formalRevision=m['formalRevision'],manifestSha256=sha(raw),chunks=m['chunks']))
        bodies[(country,'status')]=encoded(dict(status='READY',contractVersion='3.0.0',formalRevision=m['formalRevision'],readyRevision=m['formalRevision'],packageId=m['packageId'],chunks=m['chunks'],coverage=m['coverage'],error=None))
    allowlist=dict(contractVersion=1,purpose='RESIDENTIAL_TEST_ONLY',origin='http://127.0.0.1:18009',sampleSha256=sha(SAMPLES.read_bytes()),packages=packages)
    if pinned:
        ordinary(PIN,file=True)
        if json.loads(PIN.read_bytes())!=allowlist:raise ValueError('COMPILED_ALLOWLIST_MISMATCH')
    return allowlist,bodies

async def seed(dsn):
    import asyncpg
    c=await asyncpg.connect(dsn)
    async def release(obj,rid,category,version,start='2023-01',end=None):
        await c.execute("INSERT INTO catalog_object VALUES($1,$2,'GLOBAL',NULL,$3::text::timestamptz,$4)",uid(obj),category,STAMP,uid(999))
        await c.execute("INSERT INTO catalog_release VALUES($1,$2,1,'DRAFT',$3::text::timestamptz,$4::text::timestamptz,$5::text::timestamptz,$6,NULL,NULL,$7)",uid(rid),uid(obj),start+'-01T00:00:00Z',None if end is None else end+'-01T00:00:00Z',STAMP,uid(999),version)
        await c.execute("INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES($1,$2,'SYNTHETIC_SOURCE','test://resident-acceptance-v1')",uid(rid+10000),uid(rid))
        await c.execute("INSERT INTO catalog_release_business_month(release_id,business_month,business_end_month) VALUES($1,$2,$3)",uid(rid),start,end)
    async def publish(rid):
        await c.execute("UPDATE catalog_release SET status='PUBLISHED',published_at=$2::text::timestamptz,published_by=$3 WHERE release_id=$1",uid(rid),STAMP,uid(999))
    try:
        for country,area,base,zone in [('CN',120,1000,'Asia/Shanghai'),('VN',220,2000,'Asia/Ho_Chi_Minh')]:
            parent=None
            for i,level in enumerate(['COUNTRY','PROVINCE','CITY','COUNTY']):
                obj=base+i*10;rid=obj+1
                await release(obj,rid,'ADMIN_REGION','2.0.0' if i==0 else '1.0.0')
                await c.execute('INSERT INTO admin_region(release_id,region_code,display_name,region_level,parent_region_release_id,active,time_zone) VALUES($1,$2,$3,$4,$5,true,$6)',uid(rid),country if i==0 else f'{country}_TEST_{level}',f'TEST 合成 {country} {level}',level,parent,zone if i==0 else None)
                await publish(rid);parent=uid(rid)
            await release(area,area+1,'PRICE_AREA','1.0.0')
            await c.execute('INSERT INTO price_area VALUES($1,$2,$3)',uid(area+1),f'{country}_TEST_RESIDENTIAL',f'TEST 合成 {country} 居民价区')
            await c.execute('INSERT INTO catalog_price_area_country VALUES($1,$2)',uid(area),country)
            await publish(area+1)
            for i in range(1,4):
                obj=base+100+i*10;rid=obj+1
                await release(obj,rid,'REGION_PRICE_AREA_BINDING','2.0.0')
                await c.execute('INSERT INTO region_price_area_binding_v2 VALUES($1,$2,NULL,$3,$4,$5)',uid(rid),uid(base+i*10),uid(area),'PROVINCE_DEFAULT' if i==1 else 'COMBINATION',i==1)
                await publish(rid)
        for i,row in enumerate(samples()):
            rid=3001+i*10
            await release(rid-1,rid,'RETAIL_TOU_TARIFF','2.0.0',row['effectiveFromMonth'],row['effectiveToMonthExclusive'])
            await c.execute('INSERT INTO residential_tariff(release_id,payload) VALUES($1,$2::jsonb)',uid(rid),json.dumps(row,ensure_ascii=False))
            await publish(rid)
    finally:await c.close()

class FixedClock(datetime):
    @classmethod
    def now(cls,tz=None):return datetime(2026,10,4,tzinfo=timezone.utc)

def docker_command(*args):return ['docker',*(['--host',LOCAL_DOCKER_ENDPOINT] if LOCAL_DOCKER_ENDPOINT else []),*args]

def docker(*args,input=None):
    result=subprocess.run(docker_command(*args),input=input,text=True,capture_output=True)
    if result.returncode:raise RuntimeError(f'OWNED_DOCKER_FAILED: {result.stderr.strip()}')
    return result.stdout.strip()

def check_local_docker():
    global LOCAL_DOCKER_ENDPOINT
    if any(os.environ.get(k) for k in ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH']):raise ValueError('DOCKER_OVERRIDE_REFUSED')
    endpoint=docker('context','inspect','--format','{{.Endpoints.docker.Host}}')
    if not (endpoint.startswith('unix:///') or endpoint in ['npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine']):raise ValueError('REMOTE_DOCKER_REFUSED')
    LOCAL_DOCKER_ENDPOINT=endpoint

def generate():
    reject_external_database();ordinary(OUTPUT)
    if OUTPUT.exists():
        verify();print('Existing generated TEST bytes verified; not regenerated.');return
    check_local_docker()
    OUTPUT.parent.mkdir(parents=True,exist_ok=True)
    name='yhc-resident-test-'+sha(str(REPO).encode())[:12]
    # Never adopt/remove an existing container, even one with a matching name.
    if subprocess.run(docker_command('container','inspect',name),capture_output=True).returncode==0:raise ValueError('OWNED_CONTAINER_NAME_BUSY')
    container=docker('run','-d','--name',name,'--label','yhc.residential.acceptance=v1','--tmpfs','/var/lib/postgresql/data:rw','-e','POSTGRES_HOST_AUTH_METHOD=trust','-p','127.0.0.1::5432','postgres:17-alpine')
    try:
        for _ in range(60):
            if subprocess.run(docker_command('exec',container,'pg_isready','-h','127.0.0.1','-U','postgres'),capture_output=True).returncode==0:break
            time.sleep(.5)
        else:raise ValueError('OWNED_PG_NOT_READY')
        docker('exec','-i',container,'psql','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-qAt',input='CREATE DATABASE resident_acceptance_v1;')
        def sql(text):return docker('exec','-i',container,'psql','-U','postgres','-d','resident_acceptance_v1','-v','ON_ERROR_STOP=1','-qAt',input=text)
        sql('CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;')
        for path in sorted((REPO/'database/postgres/migrations').glob('*.up.sql')):
            n=int(path.name[:6])
            if n>40 and n!=42:continue
            sql(path.read_text(encoding='utf-8'))
            if n==10:sql('ALTER TABLE catalog_ui_generation OWNER TO yhcpower_app;')
            if n==16:sql("DO $$ DECLARE t record; BEGIN FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',t.tablename); END LOOP; END $$;")
        assert sql("SELECT count(*) FROM schema_migration WHERE version LIKE '000041%'")=='0'
        info=json.loads(docker('inspect',container))[0]
        port=info['NetworkSettings']['Ports']['5432/tcp'][0]
        if port['HostIp']!='127.0.0.1':raise ValueError('NON_LOOPBACK_PG_REFUSED')
        dsn=f"postgresql://postgres@127.0.0.1:{int(port['HostPort'])}/resident_acceptance_v1"
        asyncio.run(seed(dsn))
        from yhcpower_platform.catalog_distribution.cli import build
        from yhcpower_platform.catalog_distribution import artifacts
        with tempfile.TemporaryDirectory(prefix='resident-build-',dir=OUTPUT.parent) as temporary:
            root=Path(temporary);(root/'RESIDENTIAL-TEST.marker').write_text(MARKER)
            for country in ['CN','VN']:
                with patch.object(artifacts,'datetime',FixedClock):
                    m=asyncio.run(build(dsn,root/'builder',country_code=country,feature_codes=FEATURES))
                store=artifacts.ArtifactStore(root/'builder').scoped(scope(country))
                source=store.root/m['packageId'];(root/country).mkdir()
                for file in ['manifest.json',*[c+'.json' for c in CHUNKS]]:shutil.copyfile(source/file,root/country/file)
            allowlist,_=verify(root,pinned=PIN.exists())
            (root/'verified-allowlist.json').write_bytes(encoded(allowlist))
            shutil.rmtree(root/'builder')
            root.rename(OUTPUT)
        print(json.dumps(allowlist,ensure_ascii=False))
    finally:
        # ID returned by this invocation only; never stop another Docker service.
        docker('rm','-f',container)

def freeze():
    allowlist,_=verify(pinned=False)
    if PIN.exists():
        if json.loads(PIN.read_bytes())!=allowlist:raise ValueError('PIN_ALREADY_EXISTS_WITH_DIFFERENT_BYTES')
    else:
        PIN.parent.mkdir(parents=True,exist_ok=True)
        with PIN.open('xb') as f:f.write(encoded(allowlist))
    verify();print('Verified TEST allowlist frozen; review/commit before Desktop build.')

def parse_request(target):
    u=urlsplit(target)
    if u.scheme or u.netloc or u.fragment:raise ValueError('ROUTE_REFUSED')
    query=parse_qs(u.query,strict_parsing=True,keep_blank_values=True)
    if set(query)!={'countryCode','scopeType','featureCodes'} or any(len(v)!=1 for v in query.values()):raise ValueError('SCOPE_REFUSED')
    country=query['countryCode'][0]
    if country not in ['CN','VN'] or query['scopeType']!=['GLOBAL'] or query['featureCodes']!=[','.join(FEATURES)]:raise ValueError('SCOPE_REFUSED')
    if u.path in ['/api/v1/catalog-data/status','/api/v1/catalog-data/manifest']:return u.path.rsplit('/',1)[1],country,None
    m=re.fullmatch(r'/api/v1/catalog-data/packages/([a-f0-9]{64})/chunks/(geo-grid|tou-plans|proxy-tariffs|retail-tou-tariffs)\.json',u.path)
    if not m:raise ValueError('ROUTE_REFUSED')
    return m[2]+'.json',country,m[1]

def configure_listener(listener, *, windows=None):
    if windows is None:windows=os.name=='nt'
    if windows:
        if not hasattr(socket,'SO_EXCLUSIVEADDRUSE'):raise ValueError('WINDOWS_EXCLUSIVE_SOCKET_UNAVAILABLE')
        listener.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
    else:
        # POSIX only: reuse TIME_WAIT, never a live listener (no SO_REUSEPORT).
        listener.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)

class ResidentialServer(HTTPServer):
    allow_reuse_address=False
    allow_reuse_port=False
    def server_bind(self):
        configure_listener(self.socket)
        super().server_bind()

def serve():
    allowlist,bodies=verify() # Snapshot once; never serve files changed after verification.
    ids={p['countryCode']:p['packageId'] for p in allowlist['packages']}
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            try:
                kind,country,package=parse_request(self.path)
                if package is not None and package!=ids[country]:raise ValueError('PACKAGE_REFUSED')
                body=bodies[country,kind]
            except (ValueError,KeyError):self.send_error(403,'TEST scope/route refused');return
            self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(body)));self.send_header('Cache-Control','no-store')
            if kind=='manifest':self.send_header('ETag','"'+ids[country]+'"')
            if kind.endswith('.json'):
                self.send_header('X-Content-SHA256',sha(body));self.send_header('ETag','"'+sha(body)+'"')
            self.end_headers();self.wfile.write(body)
        def log_message(self,fmt,*args):pass
    # bind failure is fatal; no retries, process kill, proxy, redirect or maintenance API.
    with ResidentialServer(('127.0.0.1',18009),Handler) as server:
        print('TEST / 居民待审样例 / 合成GEO / 非生产 http://127.0.0.1:18009',flush=True)
        server.serve_forever()

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('action',choices=['generate','freeze','verify','serve']);args=parser.parse_args()
    reject_external_database()
    if args.action=='verify':print(json.dumps(verify()[0],ensure_ascii=False))
    else:globals()[args.action]()
if __name__=='__main__':main()
