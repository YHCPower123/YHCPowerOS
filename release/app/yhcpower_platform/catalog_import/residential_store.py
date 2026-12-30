"""Durable resident execution receipts beside the existing import review ledger."""
import asyncio
from contextlib import asynccontextmanager
from copy import deepcopy
import json

from .repository import InMemoryCatalogImportRepository,PostgresCatalogImportRepository
from ..catalog_runtime.models import CatalogRuntimeError


class ResidentialImportStore:
    def __init__(self,repository):
        self.repository=repository
        self.memory=isinstance(repository,InMemoryCatalogImportRepository)

    async def connection(self):
        if not isinstance(self.repository,PostgresCatalogImportRepository):
            raise CatalogRuntimeError('DATABASE_UNAVAILABLE','导入回执存储未配置。',status_code=503)
        return await self.repository._connection()

    @asynccontextmanager
    async def lock(self,batch_id):
        if self.memory:
            lock=self.repository._residential_locks.setdefault(batch_id,asyncio.Lock())
            if lock.locked():raise CatalogRuntimeError('IMPORT_BUSY','该批次正在处理，请读取进度。',status_code=409)
            async with lock:yield
        else:
            connection=await self.connection()
            try:
                if not await connection.fetchval("SELECT pg_try_advisory_lock(hashtextextended($1,0))",'resident-import:'+batch_id):
                    raise CatalogRuntimeError('IMPORT_BUSY','该批次正在处理，请读取进度。',status_code=409)
                yield
            finally:await connection.close()

    async def get(self,batch_id):
        if self.memory:return deepcopy(self.repository._residential_sessions.get(batch_id))
        connection=await self.connection()
        try:
            raw=await connection.fetchval('SELECT document FROM catalog_residential_import WHERE batch_id=$1::uuid',batch_id)
            return json.loads(raw) if isinstance(raw,str) else raw
        finally:await connection.close()

    async def list(self,country):
        if self.memory:
            return [deepcopy(v) for v in self.repository._residential_sessions.values() if v['countryCode']==country][-20:][::-1]
        connection=await self.connection()
        try:
            rows=await connection.fetch('SELECT document FROM catalog_residential_import WHERE country_code=$1 ORDER BY updated_at DESC,batch_id LIMIT 20',country)
            return [json.loads(r['document']) if isinstance(r['document'],str) else r['document'] for r in rows]
        finally:await connection.close()

    async def stage(self,request,state,actor):
        if self.memory:
            await self.repository.apply_batch(request,actor)
            self.repository._residential_sessions.setdefault(state['batchId'],deepcopy(state))
            return
        connection=await self.connection()
        try:
            await connection.execute('SELECT catalog_stage_residential_import($1::jsonb,$2::jsonb,$3::uuid)',
                request.model_dump_json(by_alias=True),json.dumps(state,ensure_ascii=False),actor)
        finally:await connection.close()

    async def save(self,state):
        if self.memory:self.repository._residential_sessions[state['batchId']]=deepcopy(state);return
        connection=await self.connection()
        try:
            result=await connection.execute('UPDATE catalog_residential_import SET document=$2::jsonb,updated_at=now() WHERE batch_id=$1::uuid',state['batchId'],json.dumps(state,ensure_ascii=False))
            if result!='UPDATE 1':raise CatalogRuntimeError('IMPORT_NOT_FOUND','导入回执不存在。',status_code=404)
        finally:await connection.close()
