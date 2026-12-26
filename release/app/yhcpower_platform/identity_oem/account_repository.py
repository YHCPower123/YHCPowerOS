from ..database import connect as pooled_connect
import json
from uuid import UUID

from .account_service import AccountError
from .wechat_identity import WechatIdentity


class PostgresAccountRepository:
    def __init__(self,url):
        self.url=url

    async def call(self,action,body):
        import asyncpg
        connection=None
        try:
            connection=await pooled_connect(self.url,timeout=5)
            result=await connection.fetchval("SELECT public.product_account_action($1,$2::jsonb)",action,json.dumps(body),timeout=10)
            return json.loads(result) if isinstance(result,str) else result
        except asyncpg.RaiseError as error:
            code=str(error).splitlines()[0]
            if code in ("ACCOUNT_NAME_EXISTS","ACCOUNT_CREDENTIAL_INVALID","ACCOUNT_SESSION_REQUIRED","ACCOUNT_INPUT_INVALID"):
                raise AccountError(code,409 if code.endswith("EXISTS") else 422 if code.endswith("INPUT_INVALID") else 401) from None
            raise AccountError("ACCOUNT_STORAGE_UNAVAILABLE",503) from None
        except Exception:
            raise AccountError("ACCOUNT_STORAGE_UNAVAILABLE",503) from None
        finally:
            if connection is not None:
                await connection.close()

    async def provision(self,name,display,digest):
        return await self.call("provision",{"loginName":name,"displayName":display,"activationHash":digest})

    async def public_accounts(self, filters):
        import asyncpg
        connection = None
        try:
            connection = await pooled_connect(self.url, timeout=5)
            result = await connection.fetchval("SELECT public.product_account_admin_read($1::jsonb)",
                                               json.dumps(filters, ensure_ascii=False), timeout=10)
            return json.loads(result) if isinstance(result, str) else result
        except asyncpg.RaiseError as error:
            if str(error).splitlines()[0] == 'ACCOUNT_INPUT_INVALID':
                raise AccountError('ACCOUNT_INPUT_INVALID',422) from None
            raise AccountError('ACCOUNT_STORAGE_UNAVAILABLE',503) from None
        except Exception:
            raise AccountError('ACCOUNT_STORAGE_UNAVAILABLE',503) from None
        finally:
            if connection is not None:
                await connection.close()

    async def activate(self,name,digest,password_hash):
        return await self.call("activate",{"loginName":name,"activationHash":digest,"passwordHash":password_hash})

    async def credentials(self,name):
        return await self.call("credentials",{"loginName":name})

    async def create_session(self,user_id,digest,password_hash):
        return await self.call("login",{"userId":user_id,"tokenHash":digest,"passwordHash":password_hash})

    async def session(self,digest):
        return await self.call("session",{"tokenHash":digest})

    async def logout(self,digest):
        return await self.call("logout",{"tokenHash":digest})

    async def rename(self, digest, display_name):
        import asyncpg

        connection = None
        try:
            connection = await pooled_connect(self.url, timeout=5)
            result = await connection.fetchval(
                "SELECT public.product_account_rename($1, $2)", digest, display_name, timeout=10,
            )
            return json.loads(result) if result is not None else None
        except asyncpg.RaiseError as error:
            if error.message == "ACCOUNT_INPUT_INVALID":
                raise AccountError(error.message, 422) from None
            raise AccountError("ACCOUNT_STORAGE_UNAVAILABLE", 503) from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise AccountError("ACCOUNT_STORAGE_UNAVAILABLE", 503) from None
        finally:
            if connection is not None:
                await connection.close()

    async def create_wechat_session(self, identity, digest, verified_digest):
        import asyncpg

        connection = None
        try:
            connection = await pooled_connect(self.url, timeout=5)
            result = await connection.fetchval(
                "SELECT public.product_mini_web_session($1, $2, $3, $4, $5)",
                identity.app_id, identity.open_id, identity.union_id, digest, verified_digest, timeout=10,
            )
            return json.loads(result) if result is not None else None
        except asyncpg.RaiseError as error:
            status = {"WECHAT_IDENTITY_CONFLICT": 409, "ACCOUNT_SESSION_REQUIRED": 401}.get(error.message)
            raise AccountError(error.message if status else "ACCOUNT_STORAGE_UNAVAILABLE", status or 503) from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise AccountError("ACCOUNT_STORAGE_UNAVAILABLE", 503) from None
        finally:
            if connection is not None:
                await connection.close()

    async def resolve_wechat_identity(self, identity: WechatIdentity, verified_owner: UUID | None = None) -> UUID | None:
        """Look up a verified provider identity, or link it to a separately verified owner."""
        import asyncpg

        connection = None
        try:
            connection = await pooled_connect(self.url, timeout=5)
            return await connection.fetchval(
                "SELECT public.product_wechat_identity($1, $2, $3, $4)",
                identity.app_id, identity.open_id, identity.union_id, verified_owner, timeout=10,
            )
        except asyncpg.RaiseError as error:
            code = error.message
            status = {"WECHAT_IDENTITY_CONFLICT": 409, "WECHAT_IDENTITY_INPUT_INVALID": 422,
                      "ACCOUNT_SESSION_REQUIRED": 401}.get(code)
            raise AccountError(code if status else "ACCOUNT_STORAGE_UNAVAILABLE", status or 503) from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise AccountError("ACCOUNT_STORAGE_UNAVAILABLE", 503) from None
        finally:
            if connection is not None:
                await connection.close()


    async def record_verified_phone(self, owner: UUID, phone: str) -> bool:
        import asyncpg

        try:
            connection = await pooled_connect(self.url, timeout=5)
            try:
                return await connection.fetchval("SELECT public.product_record_verified_phone($1, $2)", owner, phone, timeout=10)
            finally:
                await connection.close()
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise AccountError("ACCOUNT_STORAGE_UNAVAILABLE", 503) from None
