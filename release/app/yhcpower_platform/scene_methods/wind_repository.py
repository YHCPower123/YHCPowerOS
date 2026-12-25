"""Owned WIND persistence; in-memory variant only through explicit test injection."""
from ..database import connect as pooled_connect
import asyncio
from copy import deepcopy
import hashlib
import json
from uuid import uuid4

from .wind_parameters import WindParametersError


def content_sha256(value):
    return hashlib.sha256(json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode('utf8')).hexdigest()


def empty(country,parameter):
    return dict(countryCode=country,parameterId=parameter,revision=0,draft=None,current=None)


class UnavailableWindParametersRepository:
    async def state(self,*args):raise WindParametersError('WIND_PARAMETERS_STORAGE_UNAVAILABLE',503)
    write=state
    head=state
    changes=state
    import_records=state
    list=state


class InMemoryWindParametersRepository:
    def __init__(self):
        self.rows={};self.kinds={};self.clocks={};self.change_heads={};self.lock=asyncio.Lock()

    async def state(self,country,parameter):
        async with self.lock:return deepcopy(self.rows.get((country,parameter),empty(country,parameter)))

    async def head(self,country):
        async with self.lock:return dict(countryCode=country,windRevision=self.clocks.get(country,0))

    async def list(self,country,kind,limit,offset):
        async with self.lock:
            rows=[state for (c,id),state in sorted(self.rows.items()) if c==country and self.kinds.get((c,id))==kind]
            return dict(countryCode=country,total=len(rows),items=deepcopy(rows[offset:offset+limit]))

    async def write(self,action,country,parameter,expected,configuration,actor):
        async with self.lock:
            state=deepcopy(self.rows.get((country,parameter),empty(country,parameter)))
            if state['revision']!=expected:raise WindParametersError('WIND_PARAMETER_REVISION_CONFLICT')
            if action=='save':
                if (country,parameter) in self.kinds and self.kinds[country,parameter]!=configuration['kind']:
                    raise WindParametersError('WIND_PARAMETER_KIND_MISMATCH',422)
                state['draft']=deepcopy(configuration)
            elif action=='publish':
                if state['draft'] is None:raise WindParametersError('WIND_PARAMETER_DRAFT_MISSING',422)
                from decimal import Decimal
                def key(config):
                    if config['kind']=='REGIONAL':return ('REGIONAL',config['regionObjectId'])
                    if config['kind']=='CURVE':return ('CURVE',config['productId'])
                    return ('PROFILE',config['productId'],Decimal(config['hubHeightM']),config['terrainCode'])
                target=key(state['draft'])
                if any(c==country and id!=parameter and other['current'] is not None and key(other['current']['configuration'])==target for (c,id),other in self.rows.items()):
                    raise WindParametersError('WIND_PARAMETER_BUSINESS_KEY_CONFLICT')
                state['current']=dict(countryCode=country,parameterId=parameter,revision=expected+1,
                    status='PUBLISHED',configurationVersion=str(uuid4()),
                    contentSha256=content_sha256(state['draft']),configuration=state['draft'])
                state['draft']=None
            elif action=='stop':
                if state['current'] is None:raise WindParametersError('WIND_PARAMETER_NOT_PUBLISHED',422)
                state['current']=None
            elif action=='delete':
                if expected==0:raise WindParametersError('WIND_PARAMETER_NOT_FOUND',404)
                state['draft']=None;state['current']=None
            else:raise WindParametersError('WIND_PARAMETER_ACTION_INVALID',422)
            state['revision']+=1
            if action=='delete':self.rows.pop((country,parameter));self.kinds.pop((country,parameter))
            else:
                self.rows[country,parameter]=state
                if action=='save':self.kinds[country,parameter]=configuration['kind']
            if action!='save':
                self.clocks[country]=self.clocks.get(country,0)+1
                self.change_heads[country,parameter]=self.clocks[country]
            return deepcopy(state)

    async def changes(self,country,after,through,limit):
        async with self.lock:
            if self.clocks.get(country,0)!=through:raise WindParametersError('WIND_PARAMETERS_TARGET_CHANGED')
            values=sorted((revision,parameter) for (c,parameter),revision in self.change_heads.items()
                if c==country and after<revision<=through)
            chosen=values[:limit];more=len(values)>limit
            return dict(countryCode=country,revision=through,
                nextRevision=chosen[-1][0] if more else through,hasMore=more,
                items=[dict(revision=revision,parameterId=parameter,
                    record=deepcopy(self.rows.get((country,parameter),{}).get('current'))) for revision,parameter in chosen])

    async def import_records(self,country,records,actor):
        async with self.lock:
            if any((country,r['parameterId']) in self.rows for r in records):
                raise WindParametersError('WIND_PARAMETER_IMPORT_CONFLICT')
            scratch=InMemoryWindParametersRepository()
            scratch.rows=deepcopy(self.rows);scratch.kinds=deepcopy(self.kinds);scratch.clocks=deepcopy(self.clocks);scratch.change_heads=deepcopy(self.change_heads)
            for record in records:
                await scratch.write('save',country,record['parameterId'],0,record['configuration'],actor)
                await scratch.write('publish',country,record['parameterId'],1,None,actor)
            self.rows,self.kinds,self.clocks,self.change_heads=scratch.rows,scratch.kinds,scratch.clocks,scratch.change_heads
            return dict(countryCode=country,windRevision=self.clocks[country],publishedCount=len(records))


# Fixed typed persistence mappings, never caller-selected table/column names.
_SPECS={
 'REGIONAL':('wind_regional_parameter',{
    'regionObjectId':('region_object_id','uuid'),'regionCode':('region_code','text'),
    'regionLevel':('region_level','text'),'sourceCoefficient':('source_coefficient','numeric'),
    'calculationCoefficient':('calculation_coefficient','numeric'),
    'referenceRegionName':('reference_region_name','text'), 'referenceHours':('reference_hours','numeric'),
    'referenceStatisticsYear':('reference_statistics_year','integer'), 'referencePrecision':('reference_precision','text'),
    'referenceHoursRange':('reference_hours_range','text'), 'referenceRangeSource':('reference_range_source','text')}),
 'PROFILE':('wind_product_profile',{
    'productId':('product_id','text'),'productConfigurationCode':('product_configuration_code','text'),
    'productConfigurationVersion':('product_configuration_version','text'),
    'profileVersion':('profile_version','text'),'hubHeightM':('hub_height_m','numeric'),
    'hubHeightStatus':('hub_height_status','text'),
    'terrainCode':('terrain_code','text'),'influenceFactor':('influence_factor','numeric'),
    'provincesPassed':('provinces_passed','integer'),'provincesTotal':('provinces_total','integer'),
    'maxAbsRelativeError':('max_abs_relative_error','numeric')}),
 'CURVE':('wind_product_curve',{
    'productId':('product_id','text'),'productConfigurationCode':('product_configuration_code','text'),
    'productConfigurationVersion':('product_configuration_version','text'),
    'curveVersion':('curve_version','text'),'ratedPowerKw':('rated_power_kw','numeric'),
    'cutInMS':('cut_in_m_s','numeric'),'ratedMS':('rated_m_s','numeric'),'cutOutMS':('cut_out_m_s','numeric'),
    'evidenceGrade':('evidence_grade','text'),'generationMethod':('generation_method','text'),
    'points':('points','jsonb')})}
for _table,_fields in _SPECS.values():
    _fields.update(sourceRef=('source_ref','text'),sourceSha256=('source_sha256','text'))


class PostgresWindParametersRepository:
    def __init__(self,url):self.url=url

    async def _call(self,operation):
        import asyncpg
        connection=None
        try:
            connection=await pooled_connect(self.url,timeout=5,command_timeout=10)
            return await operation(connection)
        except WindParametersError:raise
        except asyncpg.UniqueViolationError:
            raise WindParametersError('WIND_PARAMETER_BUSINESS_KEY_CONFLICT') from None
        except (asyncpg.PostgresError,OSError,TimeoutError,ValueError,TypeError,KeyError):
            raise WindParametersError('WIND_PARAMETERS_STORAGE_UNAVAILABLE',503) from None
        finally:
            if connection is not None:await connection.close()

    async def _configuration(self,connection,country,parameter,kind,projection):
        table,fields=_SPECS[kind]
        row=await connection.fetchrow(f'SELECT * FROM public.{table} WHERE country_code=$1 AND parameter_id=$2 AND projection=$3',country,parameter,projection)
        if row is None:return None
        value={'kind':kind}
        for key,(column,type_) in fields.items():
            raw=row[column]
            if raw is None:continue
            if type_=='uuid':raw=str(raw)
            elif type_=='numeric':raw=format(raw,'f')
            elif type_=='jsonb' and isinstance(raw,str):raw=json.loads(raw)
            value[key]=raw
        return value

    async def _state(self,connection,country,parameter):
        row=await connection.fetchrow('SELECT * FROM public.wind_parameter_state WHERE country_code=$1 AND parameter_id=$2',country,parameter)
        if row is None:return empty(country,parameter)
        draft=await self._configuration(connection,country,parameter,row['kind'],'DRAFT')
        current=None
        if row['published_revision'] is not None:
            configuration=await self._configuration(connection,country,parameter,row['kind'],'PUBLISHED')
            if configuration is None:raise WindParametersError('WIND_PARAMETERS_STORAGE_UNAVAILABLE',503)
            current=dict(countryCode=country,parameterId=parameter,revision=row['published_revision'],status='PUBLISHED',
                configurationVersion=str(row['configuration_version']),contentSha256=row['content_sha256'],configuration=configuration)
        return dict(countryCode=country,parameterId=parameter,revision=row['revision'],draft=draft,current=current)

    async def state(self,country,parameter):
        async def action(connection):
            async with connection.transaction(isolation='repeatable_read',readonly=True):
                return await self._state(connection,country,parameter)
        return await self._call(action)

    async def list(self,country,kind,limit,offset):
        async def action(connection):
            async with connection.transaction(isolation='repeatable_read',readonly=True):
                total=await connection.fetchval('SELECT count(*) FROM public.wind_parameter_state WHERE country_code=$1 AND kind=$2',country,kind)
                rows=await connection.fetch('SELECT parameter_id FROM public.wind_parameter_state WHERE country_code=$1 AND kind=$2 ORDER BY parameter_id LIMIT $3 OFFSET $4',country,kind,limit,offset)
                return dict(countryCode=country,total=total,items=[await self._state(connection,country,row['parameter_id']) for row in rows])
        return await self._call(action)

    async def _head(self,connection,country):
        return await connection.fetchval('SELECT revision FROM public.wind_parameter_clock WHERE country_code=$1',country) or 0

    async def head(self,country):
        async def action(connection):return dict(countryCode=country,windRevision=await self._head(connection,country))
        return await self._call(action)

    async def _put(self,connection,country,parameter,projection,configuration):
        from decimal import Decimal
        from uuid import UUID
        table,fields=_SPECS[configuration['kind']]
        await connection.execute(f'DELETE FROM public.{table} WHERE country_code=$1 AND parameter_id=$2 AND projection=$3',country,parameter,projection)
        values=[country,parameter,projection]
        columns=['country_code','parameter_id','projection']
        bindings=['$1','$2','$3']
        for key,(column,type_) in fields.items():
            if key not in configuration:continue
            value=configuration[key]
            if type_=='uuid':value=UUID(value)
            elif type_=='numeric':value=Decimal(value)
            elif type_=='jsonb':value=json.dumps(value,ensure_ascii=False,separators=(',',':'))
            values.append(value);columns.append(column);bindings.append(f'${len(values)}::{type_}')
        await connection.execute(f'INSERT INTO public.{table} ({",".join(columns)}) VALUES ({",".join(bindings)})',*values)

    async def write(self,action,country,parameter,expected,configuration,actor,*,_connection=None):
        from uuid import UUID
        async def operation(connection):
            async with connection.transaction():
                await connection.execute('SELECT pg_advisory_xact_lock(hashtext($1))','wind-parameters:'+country)
                state=await self._state(connection,country,parameter)
                if state['revision']!=expected:raise WindParametersError('WIND_PARAMETER_REVISION_CONFLICT')
                if action=='delete':
                    if expected==0:raise WindParametersError('WIND_PARAMETER_NOT_FOUND',404)
                    await connection.execute('DELETE FROM public.wind_parameter_state WHERE country_code=$1 AND parameter_id=$2',country,parameter)
                    revision=await connection.fetchval('INSERT INTO public.wind_parameter_clock(country_code,revision) VALUES($1,1) ON CONFLICT(country_code) DO UPDATE SET revision=wind_parameter_clock.revision+1 RETURNING revision',country)
                    await connection.execute('INSERT INTO public.wind_parameter_change(country_code,parameter_id,revision) VALUES($1,$2,$3) ON CONFLICT(country_code,parameter_id) DO UPDATE SET revision=excluded.revision',country,parameter,revision)
                    return empty(country,parameter)
                kind=configuration['kind'] if action=='save' else (state['draft'] or (state['current'] or {}).get('configuration') or {}).get('kind')
                if kind not in _SPECS:raise WindParametersError('WIND_PARAMETER_DRAFT_MISSING',422)
                old_kind=await connection.fetchval('SELECT kind FROM public.wind_parameter_state WHERE country_code=$1 AND parameter_id=$2',country,parameter)
                if old_kind is not None and kind!=old_kind:raise WindParametersError('WIND_PARAMETER_KIND_MISMATCH',422)
                await connection.execute('INSERT INTO public.wind_parameter_state(country_code,parameter_id,kind,revision,updated_by) VALUES($1,$2,$3,1,$4) ON CONFLICT(country_code,parameter_id) DO NOTHING',country,parameter,kind,UUID(actor))
                table,_=_SPECS[kind]
                if action=='save':
                    await self._put(connection,country,parameter,'DRAFT',configuration)
                elif action=='publish':
                    if state['draft'] is None:raise WindParametersError('WIND_PARAMETER_DRAFT_MISSING',422)
                    await self._put(connection,country,parameter,'PUBLISHED',state['draft'])
                    await connection.execute(f"DELETE FROM public.{table} WHERE country_code=$1 AND parameter_id=$2 AND projection='DRAFT'",country,parameter)
                    await connection.execute('UPDATE public.wind_parameter_state SET published_revision=$3,configuration_version=$4,content_sha256=$5 WHERE country_code=$1 AND parameter_id=$2',country,parameter,expected+1,uuid4(),content_sha256(state['draft']))
                elif action=='stop':
                    if state['current'] is None:raise WindParametersError('WIND_PARAMETER_NOT_PUBLISHED',422)
                    await connection.execute(f"DELETE FROM public.{table} WHERE country_code=$1 AND parameter_id=$2 AND projection='PUBLISHED'",country,parameter)
                    await connection.execute('UPDATE public.wind_parameter_state SET published_revision=NULL,configuration_version=NULL,content_sha256=NULL WHERE country_code=$1 AND parameter_id=$2',country,parameter)
                else:raise WindParametersError('WIND_PARAMETER_ACTION_INVALID',422)
                await connection.execute('UPDATE public.wind_parameter_state SET revision=$3,updated_by=$4,updated_at=now() WHERE country_code=$1 AND parameter_id=$2',country,parameter,expected+1,UUID(actor))
                if action!='save':
                    revision=await connection.fetchval('INSERT INTO public.wind_parameter_clock(country_code,revision) VALUES($1,1) ON CONFLICT(country_code) DO UPDATE SET revision=wind_parameter_clock.revision+1 RETURNING revision',country)
                    await connection.execute('INSERT INTO public.wind_parameter_change(country_code,parameter_id,revision) VALUES($1,$2,$3) ON CONFLICT(country_code,parameter_id) DO UPDATE SET revision=excluded.revision',country,parameter,revision)
                return await self._state(connection,country,parameter)
        return await operation(_connection) if _connection is not None else await self._call(operation)

    async def changes(self,country,after,through,limit):
        async def operation(connection):
            async with connection.transaction(isolation='repeatable_read',readonly=True):
                if await self._head(connection,country)!=through:raise WindParametersError('WIND_PARAMETERS_TARGET_CHANGED')
                rows=await connection.fetch('SELECT parameter_id,revision FROM public.wind_parameter_change WHERE country_code=$1 AND revision>$2 AND revision<=$3 ORDER BY revision LIMIT $4',country,after,through,limit+1)
                chosen=rows[:limit];more=len(rows)>limit;items=[]
                for row in chosen:
                    state=await self._state(connection,country,row['parameter_id'])
                    items.append(dict(revision=row['revision'],parameterId=row['parameter_id'],record=state['current']))
                return dict(countryCode=country,revision=through,nextRevision=chosen[-1]['revision'] if more else through,hasMore=more,items=items)
        return await self._call(operation)

    async def import_records(self,country,records,actor):
        async def operation(connection):
            async with connection.transaction():
                await connection.execute('SELECT pg_advisory_xact_lock(hashtext($1))','wind-parameters:'+country)
                for record in records:
                    state=await self._state(connection,country,record['parameterId'])
                    if state['revision']!=0:raise WindParametersError('WIND_PARAMETER_IMPORT_CONFLICT')
                for record in records:
                    await self.write('save',country,record['parameterId'],0,record['configuration'],actor,_connection=connection)
                    await self.write('publish',country,record['parameterId'],1,None,actor,_connection=connection)
                return dict(countryCode=country,windRevision=await self._head(connection,country),publishedCount=len(records))
        return await self._call(operation)
