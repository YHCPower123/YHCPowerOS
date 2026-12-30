"""Preset persistence port. Memory implementation requires explicit test injection."""
from ..database import connect as pooled_connect
import asyncio
from copy import deepcopy
import hashlib
import json
import logging
from uuid import uuid4

from .models import SimulationPresetError, verify_baseline_references, verify_publication_policy


def content_sha256(configuration):
    encoded=json.dumps(configuration,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode('utf8')
    return hashlib.sha256(encoded).hexdigest()


def empty(country, category, key):
    return dict(countryCode=country,category=category,presetKey=key,objectId=None,
        revision=0,status='MISSING',draft=None,current=None)


class UnavailableSimulationPresetsRepository:
    async def state(self,*args):
        raise SimulationPresetError('SIMULATION_PRESET_STORAGE_UNAVAILABLE',503)
    states=state
    write=state
    history=state


class InMemorySimulationPresetsRepository:
    """Controlled test Port, never selected after a PostgreSQL error."""
    def __init__(self):
        self.rows={}
        self.releases={}
        self.lock=asyncio.Lock()

    async def state(self,country,category,key):
        async with self.lock:
            return deepcopy(self.rows.get((country,category,key),empty(country,category,key)))

    async def states(self,country,category):
        async with self.lock:
            return deepcopy([row for (c,k,_),row in sorted(self.rows.items()) if c==country and k==category])

    async def history(self,country,category,release):
        async with self.lock:
            value=self.releases.get(release)
            if (value is None or value['countryCode']!=country or value['category']!=category
                    or value['status'] not in ('PUBLISHED','INACTIVE')):
                raise SimulationPresetError('SIMULATION_PRESET_RELEASE_NOT_FOUND',404)
            return deepcopy(value)

    async def write(self,action,country,category,key,expected,configuration,actor):
        async with self.lock:
            if category=='COUPLED_SIMULATION_PROFILE' and (country,key) in getattr(self,'suite_managed',set()) and not getattr(self,'suite_internal',False):
                raise SimulationPresetError('COUPLED_SUITE_REQUIRED')
            identity=(country,category,key)
            row=deepcopy(self.rows.get(identity,empty(country,category,key)))
            if row.get('removedAt'):raise SimulationPresetError('COUPLED_SUITE_REMOVED')
            if row['revision']!=expected:
                raise SimulationPresetError('SIMULATION_PRESET_REVISION_CONFLICT')
            if category=='COUPLED_SIMULATION_PROFILE' and action=='publish' and row.get('draft'):
                types=set(row['draft']['configuration']['projectTypes'])
                for (c,k,other_key),other in self.rows.items():
                    if (c,k)==(country,category) and other_key!=key and (c,other_key) in getattr(self,'suite_managed',set()) and not other.get('removedAt') and other['status']=='PUBLISHED' and other['current'] and types.intersection(other['current']['configuration']['projectTypes']):
                        raise SimulationPresetError('COUPLED_SUITE_CLASS_ALREADY_PUBLISHED')
            if action=='save':
                if row['objectId'] is None:
                    row['objectId']=str(uuid4())
                if row['draft'] is None:
                    versions=[v['version'] for v in self.releases.values() if v['objectId']==row['objectId']]
                    row['draft']=dict(objectId=row['objectId'],releaseId=str(uuid4()),version=max(versions,default=0)+1,
                        countryCode=country,category=category,presetKey=key,status='DRAFT')
                row['draft'].update(configuration=deepcopy(configuration),contentSha256=content_sha256(configuration),updatedBy=actor)
                row['status']=row['status'] if row['current'] is not None else 'DRAFT'
            elif action=='publish':
                if row['draft'] is None:
                    raise SimulationPresetError('SIMULATION_PRESET_DRAFT_MISSING',422)
                verify_publication_policy(row['draft']['configuration'])
                verify_baseline_references(row['draft']['configuration'],self.releases)
                if row['current'] is not None:
                    old=deepcopy(row['current'])
                    old['status']='INACTIVE'
                    self.releases[old['releaseId']]=old
                current=deepcopy(row['draft'])
                current.update(status='PUBLISHED',publishedBy=actor)
                self.releases[current['releaseId']]=deepcopy(current)
                row.update(current=current,draft=None,status='PUBLISHED')
            elif action=='stop':
                if row['current'] is None or row['current']['status']!='PUBLISHED':
                    raise SimulationPresetError('SIMULATION_PRESET_NOT_PUBLISHED',422)
                row['current']['status']='INACTIVE'
                self.releases[row['current']['releaseId']]=deepcopy(row['current'])
                row['status']='STOPPED'
            else:
                raise SimulationPresetError('SIMULATION_PRESET_ACTION_INVALID',422)
            row['revision']+=1
            self.rows[identity]=row
            return deepcopy(row)


class PostgresSimulationPresetsRepository:
    def __init__(self,database_url):
        self.database_url=database_url

    async def _call(self,operation):
        import asyncpg
        connection=None
        try:
            connection=await pooled_connect(self.database_url,timeout=10)
            return await operation(connection)
        except SimulationPresetError:
            raise
        except Exception as error:
            message=str(error)
            code=next((code for code in ('COUPLED_SUITE_REQUIRED','COUPLED_SUITE_REMOVED','COUPLED_SUITE_RELEASE_CONFLICT','COUPLED_SUITE_PAYLOAD_REQUIRED','COUPLED_SUITE_PAYLOAD_INVALID','COUPLED_SUITE_CLASS_ALREADY_PUBLISHED','SIMULATION_PRESET_NOT_FOUND','SIMULATION_PRESET_REVISION_CONFLICT','SIMULATION_PRESET_DRAFT_MISSING',
                'SIMULATION_PRESET_NOT_PUBLISHED','SIMULATION_PRESET_INCOMPLETE','SIMULATION_PRESET_INPUT_INVALID',
                'SIMULATION_PRESET_BASELINE_REFERENCE_INVALID','SIMULATION_PRESET_LID_POLICY_MISMATCH') if code in message),None)
            if code is not None:
                raise SimulationPresetError(code,409 if code.endswith(('REVISION_CONFLICT','ALREADY_PUBLISHED','RELEASE_CONFLICT','SUITE_REQUIRED','SUITE_REMOVED')) else 422) from None
            logging.getLogger(__name__).error('Preset storage failed: type=%s sqlstate=%s detail=%s',
                type(error).__name__,getattr(error,'sqlstate',None),getattr(error,'message',''))
            raise SimulationPresetError('SIMULATION_PRESET_STORAGE_UNAVAILABLE',503) from None
        finally:
            if connection is not None:await connection.close()

    async def state(self,country,category,key):
        async def query(connection):
            value=await connection.fetchval('SELECT public.simulation_preset_state($1,$2,$3)',country,category,key)
            return json.loads(value) if value is not None else empty(country,category,key)
        return await self._call(query)

    async def states(self,country,category):
        async def query(connection):
            values=await connection.fetch('SELECT public.simulation_preset_states($1,$2) AS value',country,category)
            return [json.loads(row['value']) for row in values]
        return await self._call(query)

    async def history(self,country,category,release):
        from uuid import UUID
        async def query(connection):
            value=await connection.fetchval('SELECT public.simulation_preset_history($1,$2,$3)',country,category,UUID(release))
            if value is None:raise SimulationPresetError('SIMULATION_PRESET_RELEASE_NOT_FOUND',404)
            return json.loads(value)
        return await self._call(query)

    async def write(self,action,country,category,key,expected,configuration,actor):
        from uuid import UUID
        async def query(connection):
            value=await connection.fetchval('SELECT public.simulation_preset_write($1,$2,$3,$4,$5,$6::jsonb,$7)',
                action,country,category,key,expected,
                json.dumps(configuration,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False) if configuration is not None else None,UUID(actor))
            return json.loads(value)
        return await self._call(query)
