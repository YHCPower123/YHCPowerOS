"""Product owner adapter. Runtime role reads/writes through restricted SQL functions."""
from ..database import connect as pooled_connect
import json

from .service import ProductError


class UnavailableProductRepository:
    async def get_draft(self, *args, **kwargs):
        raise ProductError("PRODUCT_STORAGE_UNAVAILABLE", 503)

    get_current = list_current = get_draft
    __getattr__ = lambda self, name: self.get_draft


class PostgresProductRepository:
    def __init__(self, url):
        self.url = url

    async def call(self, sql, *args):
        import asyncpg
        connection = None
        try:
            connection = await pooled_connect(self.url, timeout=5)
            result = await connection.fetchval(sql, *args, timeout=10)
            return json.loads(result) if isinstance(result, str) else result
        except asyncpg.RaiseError as error:
            code = str(error).splitlines()[0]
            if code in ("PRODUCT_NOT_FOUND", "PRODUCT_INPUT_INVALID", "PRODUCT_REVISION_CONFLICT", "PRODUCT_STOPPED",
                        "PRODUCT_IMPORT_CONFLICT", "PRODUCT_DELETE_PREVIEW_CHANGED", "SCENE_NOT_FOUND", "SCENE_REFERENCE_CONFLICT",
                        "SCENE_PRIVATE_NOT_FOUND", "SCENE_PRIVATE_REVISION_CONFLICT"):
                raise ProductError(code, 404 if code.endswith("NOT_FOUND") else 422 if code.endswith("INPUT_INVALID") else 409) from None
            raise ProductError("PRODUCT_STORAGE_UNAVAILABLE", 503) from None
        except Exception:
            raise ProductError("PRODUCT_STORAGE_UNAVAILABLE", 503) from None
        finally:
            if connection is not None:
                await connection.close()

    async def read(self, mode, identity=None, filters=None):
        return await self.call("SELECT public.product_catalog_read($1,$2,$3::jsonb)",
                               mode, identity, json.dumps(filters or {}, ensure_ascii=False))

    async def get_draft(self, identity):
        return await self.read("draft", identity)

    async def get_current(self, identity):
        return await self.read("current", identity)

    async def list_current(self, *, category=None, subcategory=None, brand=None, search=None, limit=50, offset=0):
        return await self.read("list", filters={"category": category, "subcategory": subcategory,
                                               "brand": brand, "search": search, "limit": limit, "offset": offset})

    async def changes(self, after_revision, *, limit=200, through_revision=None):
        return await self.read("changes", filters={"afterRevision": after_revision,"limit":limit,"throughRevision":through_revision})

    async def head(self):
        return await self.call("SELECT public.product_catalog_head()")

    async def list_admin(self, **filters):
        return await self.call("SELECT public.product_catalog_admin_read($1::jsonb)", json.dumps(filters,ensure_ascii=False))

    async def write(self, action, identity, revision, value=None):
        return await self.call("SELECT public.product_catalog_write($1,$2,$3,$4::jsonb)",
                               action, identity, revision, json.dumps(value, ensure_ascii=False))

    async def put_draft(self, value, expected_revision):
        return await self.write("save", value["productId"], expected_revision, value)

    async def publish(self, identity, revision):
        return await self.write("publish", identity, revision)

    async def stop(self, identity, revision):
        return await self.write("stop", identity, revision)

    async def source(self, identity):
        return await self.call("SELECT public.product_catalog_source($1)", identity)

    async def import_records(self, products, scenes):
        return await self.call("SELECT public.product_catalog_import($1::jsonb,$2::jsonb)",
                               json.dumps(products, ensure_ascii=False), json.dumps(scenes, ensure_ascii=False))

    async def scene_reference(self, identity):
        return await self.call("SELECT public.product_scene_read('reference',$1)", identity)

    async def scene(self, identity, *, current=False):
        return await self.call("SELECT public.product_scene_read($1,$2)", "current" if current else "draft", identity)

    async def scenes(self, admin=False):
        rows = await self.call("SELECT public.product_scene_read('list',NULL)")
        if admin:
            return rows
        return [{key:value for key,value in row["current"].items() if key != "updatedBy"}
                for row in rows if row["current"] and row["current"]["status"] == "PUBLISHED"]

    async def scene_changes(self, after_revision):
        return await self.call("SELECT public.product_scene_read('changes',$1)",str(after_revision))

    async def save_scene(self, record, expected_revision):
        return await self.call("SELECT public.product_scene_write('save',$1,$2,$3::jsonb)",
                               record["sceneId"], expected_revision, json.dumps(record, ensure_ascii=False))

    async def publish_scene(self, identity, expected_revision):
        return await self.call("SELECT public.product_scene_write('publish',$1,$2,NULL)", identity, expected_revision)

    async def scene_configuration_action(self, action, identity=None, expected_revision=None, value=None):
        return await self.call("SELECT public.product_scene_configuration_action($1,$2,$3,$4::jsonb)",
                               action, identity, expected_revision, json.dumps(value, ensure_ascii=False))

    async def scene_configuration(self, identity, *, current=False):
        return await self.scene_configuration_action("current" if current else "draft", identity)

    async def save_scene_configuration(self, record, expected_revision):
        return await self.scene_configuration_action("save", record["configurationId"], expected_revision, record)

    async def scene_configuration_list(self, *, admin=False, **filters):
        return await self.scene_configuration_action("list", value={"admin": admin, **filters})

    async def scene_admin_list(self, **filters):
        return await self.call("SELECT public.product_scene_admin_list($1::jsonb)", json.dumps(filters, ensure_ascii=False))

    async def scene_admin_private_delete(self, owner, identity, digest=None):
        return await self.call("SELECT public.product_scene_admin_private_delete($1::uuid,$2::uuid,$3)", owner, identity, digest)

    async def scene_reference_list(self, **filters):
        return await self.scene_configuration_action("reference-list", value=filters)

    async def scene_configuration_changes(self, after_revision, *, limit=200, through_revision=None):
        return await self.scene_configuration_action("changes", value={"afterRevision": after_revision,
            "limit":limit, "throughRevision":through_revision})

    async def delete_preview(self, identity):
        return await self.call("SELECT public.product_catalog_delete_preview($1)", identity)

    async def delete(self, identity, digest):
        return await self.call("SELECT public.product_catalog_delete($1,$2)", identity, digest)


class PostgresPrivateProductRepository:
    def __init__(self,url):
        self.url=url

    async def call(self,action,owner,identity,body):
        import asyncpg
        connection=None
        try:
            connection=await pooled_connect(self.url,timeout=5)
            result=await connection.fetchval("SELECT public.product_private_action($1,$2::uuid,$3::uuid,$4::jsonb)",
                                             action,owner,identity,json.dumps(body,ensure_ascii=False),timeout=10)
            return json.loads(result) if isinstance(result,str) else result
        except asyncpg.RaiseError as error:
            code=str(error).splitlines()[0]
            if code in ("PRODUCT_PRIVATE_NOT_FOUND","PRODUCT_PRIVATE_REVISION_CONFLICT","PRODUCT_INPUT_INVALID"):
                raise ProductError(code,404 if code.endswith("NOT_FOUND") else 422 if code.endswith("INPUT_INVALID") else 409) from None
            raise ProductError("PRODUCT_STORAGE_UNAVAILABLE",503) from None
        except Exception:
            raise ProductError("PRODUCT_STORAGE_UNAVAILABLE",503) from None
        finally:
            if connection is not None:
                await connection.close()


class UnavailablePrivateProductRepository:
    async def call(self,*args,**kwargs):
        raise ProductError("PRODUCT_STORAGE_UNAVAILABLE",503)


class PostgresPrivateSceneRepository:
    def __init__(self, url):
        self.url = url

    async def call(self, action, owner, identity, body):
        import asyncpg
        connection = None
        try:
            connection = await pooled_connect(self.url, timeout=5)
            result = await connection.fetchval("SELECT public.product_scene_private_action($1,$2::uuid,$3::uuid,$4::jsonb)",
                                               action, owner, identity, json.dumps(body, ensure_ascii=False), timeout=10)
            return json.loads(result) if isinstance(result, str) else result
        except asyncpg.RaiseError as error:
            code = str(error).splitlines()[0]
            if code in ("SCENE_PRIVATE_NOT_FOUND", "SCENE_PRIVATE_REVISION_CONFLICT", "SCENE_REFERENCE_CONFLICT", "PRODUCT_INPUT_INVALID"):
                raise ProductError(code, 404 if code.endswith("NOT_FOUND") else 422 if code.endswith("INPUT_INVALID") else 409) from None
            raise ProductError("PRODUCT_STORAGE_UNAVAILABLE", 503) from None
        except Exception:
            raise ProductError("PRODUCT_STORAGE_UNAVAILABLE", 503) from None
        finally:
            if connection is not None:
                await connection.close()


class UnavailablePrivateSceneRepository:
    async def call(self,*args,**kwargs):
        raise ProductError("PRODUCT_STORAGE_UNAVAILABLE",503)
