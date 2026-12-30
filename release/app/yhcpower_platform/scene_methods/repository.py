"""Owned parameter persistence only; in-memory storage requires explicit test injection."""
from ..database import connect as pooled_connect
import asyncio
from copy import deepcopy
import json
from uuid import uuid4
import asyncpg
from .service import SceneMethodsError

def empty(country,scene):
    return {"countryCode":country,"sceneId":scene,"revision":0,"draft":None,"current":None}

class UnavailableSceneMethodsRepository:
    async def state(self,*args):
        raise SceneMethodsError("SCENE_METHODS_STORAGE_UNAVAILABLE",503)
    write=state
    head=state
    changes=state

class InMemorySceneMethodsRepository:
    def __init__(self):
        self.rows={}
        self.clocks={}
        self.distribution={}
        self.lock=asyncio.Lock()

    async def state(self,country,scene):
        async with self.lock:
            return deepcopy(self.rows.get((country,scene),empty(country,scene)))

    async def write(self,action,country,scene,expected,configuration,actor):
        async with self.lock:
            row=self.rows.get((country,scene))
            if (row["revision"] if row else None)!=expected:
                raise SceneMethodsError("SCENE_METHODS_REVISION_CONFLICT")
            row=deepcopy(row or empty(country,scene))
            if action=="save":
                row["draft"]=deepcopy(configuration)
            elif action=="publish":
                if row["draft"] is None:
                    raise SceneMethodsError("SCENE_METHODS_DRAFT_MISSING")
                row["current"]={"sceneId":scene,"countryCode":country,
                    "revision":(row["current"]["revision"] if row["current"] else 0)+1,
                    "configurationVersion":str(uuid4()),"configuration":row["draft"]}
                row["draft"]=None
                self.clocks[country]=self.clocks.get(country,0)+1
                self.distribution[country,scene]=self.clocks[country]
            else:
                raise SceneMethodsError("SCENE_METHODS_ACTION_INVALID",422)
            row["revision"]+=1
            self.rows[country,scene]=row
            return deepcopy(row)

    async def head(self,country):
        async with self.lock:
            return {"countryCode":country,"methodRevision":self.clocks.get(country,0)}

    async def changes(self,country,after,through,limit):
        async with self.lock:
            if self.clocks.get(country,0)!=through:
                raise SceneMethodsError("SCENE_METHODS_TARGET_CHANGED")
            rows=sorted((revision,scene) for (c,scene),revision in self.distribution.items()
                if c==country and after<revision<=through)
            chosen=rows[:limit];more=len(rows)>limit
            next_revision=chosen[-1][0] if more else through
            return {"countryCode":country,"revision":through,"nextRevision":next_revision,
                "hasMore":more,"items":[{"revision":rev,"record":deepcopy(self.rows[country,scene]["current"])}
                for rev,scene in chosen]}

class PostgresSceneMethodsRepository:
    def __init__(self,url):
        self.url=url
    async def call(self,sql,*args):
        connection=None
        try:
            connection=await pooled_connect(self.url,timeout=5,command_timeout=10)
            value=await connection.fetchval(sql,*args)
            return json.loads(value) if isinstance(value,str) else value
        except asyncpg.RaiseError as error:
            code=str(error).splitlines()[0]
            if code in {"SCENE_METHODS_REVISION_CONFLICT","SCENE_METHODS_DRAFT_MISSING",
                        "SCENE_NOT_FOUND","SCENE_METHODS_INPUT_INVALID","SCENE_METHOD_MODEL_MISMATCH",
                        "SCENE_METHODS_TARGET_CHANGED"}:
                raise SceneMethodsError(code,404 if code=="SCENE_NOT_FOUND" else
                    422 if code.endswith(("INPUT_INVALID","MODEL_MISMATCH")) else 409) from None
            raise SceneMethodsError("SCENE_METHODS_STORAGE_UNAVAILABLE",503) from None
        except (asyncpg.PostgresError,OSError,TimeoutError,ValueError,TypeError):
            raise SceneMethodsError("SCENE_METHODS_STORAGE_UNAVAILABLE",503) from None
        finally:
            if connection is not None:
                await connection.close()
    async def state(self,country,scene):
        return await self.call("SELECT public.scene_methods_state($1,$2)",country,scene)
    async def head(self,country):
        return await self.call("SELECT public.scene_methods_head($1)",country)
    async def changes(self,country,after,through,limit):
        return await self.call("SELECT public.scene_methods_changes($1,$2,$3,$4)",country,after,through,limit)
    async def write(self,action,country,scene,expected,configuration,actor):
        return await self.call("SELECT public.scene_methods_write($1,$2,$3,$4,$5::jsonb,$6::uuid)",
            action,country,scene,expected,json.dumps(configuration),actor)
