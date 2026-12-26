"""Fixed, isolated professional workers. No HTTP-selected path or persistence.

The build-time receipt binds the unchanged LOAD source and independent PV /
Storage closures. This is an Internal execution adapter, not a plugin release.
"""
import asyncio
import hashlib
import json
from pathlib import Path
import stat
import sys

from .service import SceneMethodsError

MAX_BYTES=8*1024*1024
LOAD=('__init__.py','__main__.py','allocation.py','calendar.py','core.py','monthly.py','tou.py')
PV=('__init__.py','__main__.py','contract.py','core.py','solar.py','tiers.py')
STORAGE=('__init__.py','__main__.py','contract.py','numeric.py','opportunity.py','dispatch.py','tiers.py')
STORAGE_BUDGET=STORAGE+('highs.py','estimate.py','window_budget.py')
WIND=('__init__.py','__main__.py','contract.py','core.py','tiers.py')
PACKAGES={'pv':(PV,'NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1'),
          'storage':(STORAGE,'DAILY_PRICE_PREPLAN_V1')}
EXPECTED={*(f'load-engine/yhc_load/{name}' for name in LOAD),
          *(f'load-engine/yhc_load/yhc_pv/{name}' for name in PV),
          *(f'load-engine/yhc_load/yhc_storage/{name}' for name in STORAGE),
          'load-runtime/pv-runtime/manifest.json','load-runtime/storage-runtime/manifest.json'}
BUDGET_EXPECTED=EXPECTED|{*(f'load-engine/yhc_load/yhc_storage/{name}' for name in ('highs.py','estimate.py','window_budget.py')),
                         'load-runtime/storage-budget-runtime/manifest.json'}
WIND_FILES={*(f'load-engine/yhc_load/yhc_wind/{name}' for name in WIND),'load-runtime/wind-runtime/manifest.json'}
WIND_EXPECTED=EXPECTED|WIND_FILES
WIND_BUDGET_EXPECTED=BUDGET_EXPECTED|WIND_FILES

def _unique(pairs):
    result={}
    for key,value in pairs:
        if key in result:raise ValueError('SCENE_RUNTIME_JSON_INVALID')
        result[key]=value
    return result

def _constant(_):raise ValueError('SCENE_RUNTIME_JSON_INVALID')

def _json(bytes_):
    return json.loads(bytes_.decode('utf8'),object_pairs_hook=_unique,parse_constant=_constant)

def _regular(file):
    for item in (file,*file.parents):
        attributes=item.lstat()
        if stat.S_ISLNK(attributes.st_mode) or getattr(attributes,'st_file_attributes',0)&0x400:
            raise ValueError('SCENE_RUNTIME_IDENTITY_INVALID')
    if not file.is_file():raise ValueError('SCENE_RUNTIME_IDENTITY_INVALID')

class ProfessionalRuntime:
    timeout_seconds=60

    def __init__(self,resource_root=None):
        # Internal injection for owned tests only. The HTTP body never selects it.
        self.root=Path(resource_root) if resource_root is not None else Path(__file__).absolute().parents[3]/'resources/scene-runtime'

    def validate(self):
        if not self.root.exists():raise SceneMethodsError('SCENE_RUNTIME_UNAVAILABLE',503)
        try:
            manifest_file=self.root/'manifest.json';_regular(manifest_file)
            if manifest_file.stat().st_size>65536:raise ValueError()
            manifest=_json(manifest_file.read_bytes())
            if (type(manifest) is not dict or set(manifest)!={'schemaVersion','loadAlgorithmVersion','files'}
                or type(manifest['schemaVersion']) is not int or manifest['schemaVersion']!=1
                or manifest['loadAlgorithmVersion']!='5.0.0' or type(manifest['files']) is not list
                or len(manifest['files']) not in tuple(map(len,(EXPECTED,BUDGET_EXPECTED,WIND_EXPECTED,WIND_BUDGET_EXPECTED)))):raise ValueError()
            expected=next(s for s in (EXPECTED,BUDGET_EXPECTED,WIND_EXPECTED,WIND_BUDGET_EXPECTED) if len(s)==len(manifest['files']))
            seen={}
            for row in manifest['files']:
                if type(row) is not dict or set(row)!={'path','sizeBytes','sha256'}:raise ValueError()
                name=row['path']
                if type(name) is not str or name not in expected or name in seen:raise ValueError()
                if type(row['sizeBytes']) is not int or not 0<row['sizeBytes']<=1024*1024:raise ValueError()
                file=self.root/name;_regular(file)
                if file.stat().st_size!=row['sizeBytes']:raise ValueError()
                if hashlib.sha256(file.read_bytes()).hexdigest()!=row['sha256']:raise ValueError()
                seen[name]=row
            actual=set()
            for item in self.root.rglob('*'):
                attributes=item.lstat()
                if stat.S_ISLNK(attributes.st_mode) or getattr(attributes,'st_file_attributes',0)&0x400:raise ValueError()
                if item.is_file():actual.add(item.relative_to(self.root).as_posix())
                elif not item.is_dir():raise ValueError()
            if actual!=expected|{'manifest.json'}:raise ValueError()
            packages=PACKAGES|({'storage-budget':(STORAGE_BUDGET,'REGIONAL_WINDOW_BUDGET_V2')} if BUDGET_EXPECTED<=expected else {})
            if WIND_FILES<=expected:packages['wind']=(WIND,'WIND_CURVE_HEIGHT_V1')
            for kind,(members,method) in packages.items():
                source_kind='storage' if kind=='storage-budget' else kind
                child=_json((self.root/f'load-runtime/{kind}-runtime/manifest.json').read_bytes())
                if (type(child) is not dict or set(child)!={'schemaVersion','module','methodVersion','files'}
                    or type(child['schemaVersion']) is not int or child['schemaVersion']!=1
                    or child['module']!=f'yhc_load.yhc_{source_kind}' or child['methodVersion']!=method
                    or type(child['files']) is not list or len(child['files'])!=len(members)):raise ValueError()
                names=set()
                for row in child['files']:
                    if type(row) is not dict or set(row)!={'name','sizeBytes','sha256'}:raise ValueError()
                    name=row['name']
                    if name not in members or name in names:raise ValueError()
                    names.add(name)
                    recorded=seen[f'load-engine/yhc_load/yhc_{source_kind}/{name}']
                    if row['sizeBytes']!=recorded['sizeBytes'] or row['sha256']!=recorded['sha256']:raise ValueError()
        except (OSError,ValueError,KeyError,TypeError,UnicodeError,RecursionError):
            raise SceneMethodsError('SCENE_RUNTIME_IDENTITY_INVALID',503) from None

    async def load(self,request):return await self._run('yhc_load',request)
    async def pv(self,request):return await self._run('yhc_load.yhc_pv',request)
    async def storage(self,request):return await self._run('yhc_load.yhc_storage',request)

    async def wind(self,request):
        self.validate()
        if not (self.root/'load-runtime/wind-runtime/manifest.json').is_file():
            raise SceneMethodsError('SCENE_RUNTIME_UNAVAILABLE',503)
        return await self._run('yhc_load.yhc_wind',request)


    async def storage_estimate(self,request):
        self.validate()
        if not (self.root/'load-runtime/storage-budget-runtime/manifest.json').is_file():
            raise SceneMethodsError('SCENE_RUNTIME_UNAVAILABLE',503)
        if type(request) is not dict or request.get('operation')!='STORAGE_WINDOW_BUDGET_ESTIMATE':
            raise ValueError('STORAGE_ESTIMATE_INPUT_INVALID')
        return await self._run('yhc_load.yhc_storage',request)

    async def _run(self,module,request):
        self.validate()
        try:
            if type(request) is not dict:raise ValueError()
            encoded=json.dumps(request,ensure_ascii=False,allow_nan=False,separators=(',',':')).encode('utf8')
        except (ValueError,TypeError,UnicodeError,RecursionError):
            raise ValueError('SCENE_RUNTIME_INPUT_INVALID') from None
        if len(encoded)>MAX_BYTES:raise ValueError('SCENE_RUNTIME_RESOURCE_LIMIT')
        # -I ignores PYTHONPATH and user sites, -S skips site, -B forbids pyc.
        # Only the validated fixed root is inserted, never a caller's directory.
        code=f'import runpy,sys;sys.path.insert(0,sys.argv[1]);runpy.run_module({module!r},run_name="__main__")'
        spawn=asyncio.create_task(asyncio.create_subprocess_exec(sys.executable,'-I','-S','-B','-X','utf8','-c',code,
            str((self.root/'load-engine').absolute()),stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE))
        try:process=await asyncio.shield(spawn)
        except asyncio.CancelledError:
            process=await spawn
            if process.returncode is None:process.kill()
            await process.wait()
            raise
        except OSError:raise SceneMethodsError('SCENE_RUNTIME_UNAVAILABLE',503) from None

        async def write():
            try:
                process.stdin.write(encoded);await process.stdin.drain()
            except (BrokenPipeError,ConnectionResetError):pass
            finally:
                process.stdin.close()

        async def read(stream,limit):
            chunks=[];size=0
            while True:
                chunk=await stream.read(min(65536,limit-size+1))
                if not chunk:return b''.join(chunks)
                size+=len(chunk)
                if size>limit:raise ValueError('SCENE_RUNTIME_RESOURCE_LIMIT')
                chunks.append(chunk)

        work=asyncio.gather(write(),read(process.stdout,MAX_BYTES),read(process.stderr,16384),process.wait())
        try:
            _,output,error,status=await asyncio.wait_for(work,timeout=self.timeout_seconds)
        except TimeoutError:
            raise SceneMethodsError('SCENE_RUNTIME_TIMEOUT',503) from None
        finally:
            if process.returncode is None:
                try:process.kill()
                except ProcessLookupError:pass
            await process.wait()
            if not work.done():work.cancel()
            await asyncio.gather(work,return_exceptions=True)
        if status!=0:
            # Never forward arbitrary stderr, paths, tracebacks or input echoes.
            code=error.decode('ascii',errors='ignore').strip()
            if output or status!=2 or len(code)>100 or not code or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_' for c in code):
                raise SceneMethodsError('SCENE_RUNTIME_EXECUTION_FAILED',503)
            raise ValueError(code)
        try:
            if error:raise ValueError()
            result=_json(output)
            if type(result) is not dict:raise ValueError()
            return result
        except (ValueError,TypeError,UnicodeError,RecursionError):
            raise SceneMethodsError('SCENE_RUNTIME_RESPONSE_INVALID',503) from None
