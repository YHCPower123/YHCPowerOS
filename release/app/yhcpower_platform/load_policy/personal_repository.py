from ..database import connect as pooled_connect
import asyncio
from copy import deepcopy
from uuid import uuid4
from .models import LoadPolicyError

def dto(row):
    owner,country,id,name,revision,draft=row
    return {'id':id,'countryCode':country,'name':name,'revision':revision,'availability':'AVAILABLE',
      'current':{'contractVersion':'1.0.0','countryCode':country,'scope':{'scopeType':'GLOBAL','ownerOemId':None},
        'status':'PUBLISHED','revision':revision,'policySnapshot':{**deepcopy(draft['policy']),'policyId':id,'policyVersion':str(revision)},
        'defaultParameters':deepcopy(draft['defaultParameters'])}}

class InMemoryPersonalRepository:
    """Explicit isolated test dependency; never the runtime factory default."""
    def __init__(self):self.rows={};self.lock=asyncio.Lock()
    async def list(self,owner,country):
        async with self.lock:return {'countryCode':country,'total':sum(row[0]==owner for row in self.rows.values()),'limit':30,'items':[dto(row) for row in self.rows.values() if row[0]==owner and row[1]==country]}
    def owned(self,owner,country,id):
        row=self.rows.get(id)
        if not row or row[0]!=owner or row[1]!=country:raise LoadPolicyError('LOAD_PERSONAL_NOT_FOUND',404)
        return row
    async def get(self,owner,country,id):
        async with self.lock:return dto(self.owned(owner,country,id))
    async def write(self,action,owner,country,id,body):
        async with self.lock:
            if action=='create':
                if sum(row[0]==owner for row in self.rows.values())>=30:raise LoadPolicyError('LOAD_PERSONAL_LIMIT_REACHED',409)
                id=str(uuid4());revision=1
            else:
                row=self.owned(owner,country,id)
                if row[4]!=body['expectedRevision']:raise LoadPolicyError('LOAD_PERSONAL_REVISION_CONFLICT',409)
                if action=='delete':del self.rows[id];return None
                revision=row[4]+1
            row=(owner,country,id,body['name'],revision,deepcopy({key:body[key] for key in ('policy','defaultParameters')}));self.rows[id]=row;return dto(row)

class UnavailablePersonalRepository:
    async def list(self,*args):raise LoadPolicyError('LOAD_PERSONAL_STORAGE_UNAVAILABLE',503)
    get=list
    write=list

class PostgresPersonalRepository:
    def __init__(self,url):self.url=url
    async def call(self,sql,*args):
        import asyncpg,json
        connection=None
        try:
            connection=await pooled_connect(self.url,timeout=5)
            result=await connection.fetchval(sql,*args,timeout=10)
            return json.loads(result) if isinstance(result,str) else result
        except asyncpg.RaiseError as error:
            code=str(error).splitlines()[0]
            if code in ('LOAD_PERSONAL_NOT_FOUND','LOAD_PERSONAL_LIMIT_REACHED','LOAD_PERSONAL_REVISION_CONFLICT','LOAD_PERSONAL_INPUT_INVALID'):
                raise LoadPolicyError(code,404 if code.endswith('NOT_FOUND') else 422 if code.endswith('INPUT_INVALID') else 409) from None
            raise LoadPolicyError('LOAD_PERSONAL_STORAGE_UNAVAILABLE',503) from None
        except Exception:raise LoadPolicyError('LOAD_PERSONAL_STORAGE_UNAVAILABLE',503) from None
        finally:
            if connection is not None:await connection.close()
    def result(self,row):return dto((row['owner'],row['country'],row['id'],row['name'],row['revision'],row['draft']))
    async def list(self,owner,country):
        value=await self.call('SELECT public.load_personal_read($1::uuid,$2::text,NULL)',owner,country)
        return {'countryCode':country,'total':value['total'],'limit':30,'items':[self.result(row) for row in value['rows']]}
    async def get(self,owner,country,id):
        value=await self.call('SELECT public.load_personal_read($1::uuid,$2::text,$3::uuid)',owner,country,id)
        return self.result(value['rows'][0])
    async def write(self,action,owner,country,id,body):
        import json
        value=await self.call('SELECT public.load_personal_write($1::text,$2::uuid,$3::text,$4::uuid,$5::jsonb)',action,owner,country,id,json.dumps(body,ensure_ascii=False))
        return self.result(value) if value else None
