"""Atomic sidecar for the original catalog release; no second current pointer."""
from copy import deepcopy
import json
from datetime import datetime,timezone
from .models import SimulationPresetError
from .repository import InMemorySimulationPresetsRepository,PostgresSimulationPresetsRepository

class InMemoryCoupledParameterSuitesRepository:
    def __init__(self,presets):
        self.presets=presets;self.payloads={}
        if not hasattr(presets,'suite_managed'):presets.suite_managed=set()
    async def payload(self,release):return deepcopy(self.payloads.get(release))
    async def put_payload(self,release,payload,actor):
        self.payloads[release]=deepcopy(payload)
    async def write_profile(self,action,country,key,expected,configuration,actor):
        self.presets.suite_internal=True
        try:result=await self.presets.write(action,country,'COUPLED_SIMULATION_PROFILE',key,expected,configuration,actor)
        finally:self.presets.suite_internal=False
        self.presets.suite_managed.add((country,key));return result
    async def remove(self,country,key,expected,release,actor):
        identity=(country,'COUPLED_SIMULATION_PROFILE',key);row=self.presets.rows.get(identity)
        if not row:raise SimulationPresetError('SIMULATION_PRESET_NOT_FOUND',404)
        current=row['current']['releaseId'] if row['current'] else None
        if release!=current:raise SimulationPresetError('COUPLED_SUITE_RELEASE_CONFLICT')
        if row.get('removedAt'):return dict(presetKey=key,removedAt=row['removedAt'],revision=row['revision'])
        if row['revision']!=expected:raise SimulationPresetError('SIMULATION_PRESET_REVISION_CONFLICT')
        row['removedAt']=datetime.now(timezone.utc).isoformat();row['revision']+=1
        return dict(presetKey=key,removedAt=row['removedAt'],revision=row['revision'])
    async def atomic(self,action):
        async with self.presets.lock:
            clone=InMemorySimulationPresetsRepository()
            clone.rows=deepcopy(self.presets.rows);clone.releases=deepcopy(self.presets.releases);clone.suite_managed=set(self.presets.suite_managed)
            tx=InMemoryCoupledParameterSuitesRepository(clone);tx.payloads=deepcopy(self.payloads)
            result=await action(tx,None)
            self.presets.rows,self.presets.releases,self.presets.suite_managed=clone.rows,clone.releases,clone.suite_managed
            self.payloads=tx.payloads;return result

class PostgresCoupledParameterSuitesRepository:
    def __init__(self,presets,connection=None):
        self.presets,self.connection=presets,connection
    async def payload(self,release):
        from uuid import UUID
        async def query(connection):
            raw=await connection.fetchval('SELECT public.coupled_parameter_suite_payload($1)',UUID(release))
            return json.loads(raw) if raw is not None else None
        return await query(self.connection) if self.connection else await self.presets._call(query)
    async def put_payload(self,release,payload,actor):
        from uuid import UUID
        await self.connection.execute('SELECT public.coupled_parameter_suite_put($1,$2::jsonb,$3)',UUID(release),json.dumps(payload,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False),UUID(actor))
    async def write_profile(self,action,country,key,expected,configuration,actor):
        from uuid import UUID
        raw=await self.connection.fetchval('SELECT public.coupled_parameter_suite_profile_write($1,$2,$3,$4,$5::jsonb,$6)',
            action,country,key,expected,json.dumps(configuration,ensure_ascii=False) if configuration is not None else None,UUID(actor))
        return json.loads(raw)
    async def remove(self,country,key,expected,release,actor):
        from uuid import UUID
        raw=await self.connection.fetchval('SELECT public.coupled_parameter_suite_remove($1,$2,$3,$4,$5)',
            country,key,expected,UUID(release) if release is not None else None,UUID(actor))
        return json.loads(raw)
    async def atomic(self,action):
        if not callable(getattr(self.presets,'_call',None)):raise SimulationPresetError('SIMULATION_PRESET_STORAGE_UNAVAILABLE',503)
        async def execute(connection):
            async with connection.transaction(isolation='serializable'):
                # All coupled publications share this owner lock; class uniqueness
                # is checked while holding it, including concurrent different keys.
                await connection.execute("SELECT pg_advisory_xact_lock(hashtext('coupled-parameter-suite-publication'))")
                tx_presets=PostgresSimulationPresetsRepository(self.presets.database_url)
                async def call(operation):return await operation(connection)
                tx_presets._call=call
                return await action(PostgresCoupledParameterSuitesRepository(tx_presets,connection),connection)
        return await self.presets._call(execute)
