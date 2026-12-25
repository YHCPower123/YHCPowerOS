from __future__ import annotations

import asyncpg

from ..database import connect as pooled_connect
from .files import ModelFileError


class PostgresModelRepository:
    def __init__(self, database_url: str):
        self.database_url = database_url

    async def _run(self, action):
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=30)
            return await action(connection)
        except asyncpg.RaiseError as error:
            raise ModelFileError(error.message, 409) from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise ModelFileError("MODEL_3D_STORAGE_UNAVAILABLE", 503) from None
        finally:
            if connection is not None:
                await connection.close()

    async def keep(self, file: str, data: bytes, actor: str) -> None:
        await self._run(lambda c: c.execute(
            "INSERT INTO public.model3d_file(file_id,data,created_by) VALUES($1,$2,$3::uuid) ON CONFLICT DO NOTHING",
            file, data, actor))

    async def file(self, file: str) -> bytes | None:
        return await self._run(lambda c: c.fetchval("SELECT data FROM public.model3d_file WHERE file_id=$1", file))

    async def missing(self, files: list[str]) -> list[str]:
        rows = await self._run(lambda c: c.fetch(
            "SELECT wanted FROM unnest($1::text[]) wanted WHERE NOT EXISTS("
            "SELECT 1 FROM public.model3d_file WHERE file_id=wanted)", files))
        return [row["wanted"] for row in rows]

    # The models of one user. Every statement names the owner.
    OWN = "model_id,name,product_ids,file_id,length(data) AS bytes,size_m,floor_m,encode(thumb,'base64') AS thumb,updated_at"

    @staticmethod
    def _own(row):
        return {"id": str(row["model_id"]), "name": row["name"], "products": list(row["product_ids"]), "file": row["file_id"],
                "bytes": row["bytes"], "size": list(row["size_m"]), "floor": row["floor_m"],
                "thumb": "data:image/webp;base64," + row["thumb"].replace("\n", ""), "updatedAt": row["updated_at"].isoformat()}

    async def own(self, owner: str) -> list[dict]:
        rows = await self._run(lambda c: c.fetch(
            f"SELECT {self.OWN} FROM public.user_model3d WHERE owner_user_id=$1::uuid ORDER BY updated_at DESC", owner))
        return [self._own(row) for row in rows]

    async def own_file(self, owner: str, model: str) -> bytes | None:
        return await self._run(lambda c: c.fetchval(
            "SELECT data FROM public.user_model3d WHERE owner_user_id=$1::uuid AND model_id=$2::uuid", owner, model))

    async def save_own(self, owner: str, model: str, name: str, products: list[str], new=None) -> dict | None:
        """`new` is (file id, data, thumb, size, floor); without it only the name and the products change."""
        async def write(connection):
            async with connection.transaction():
                # A product shows one model: the newest choice takes it from the user's other models.
                await connection.execute(
                    "UPDATE public.user_model3d SET product_ids=ARRAY(SELECT p FROM unnest(product_ids) p WHERE p<>ALL($3::text[])) "
                    "WHERE owner_user_id=$1::uuid AND model_id<>$2::uuid AND product_ids && $3::text[]", owner, model, products)
                if new is None:
                    return await connection.fetchrow(
                        "UPDATE public.user_model3d SET name=$3,product_ids=$4,updated_at=now() "
                        f"WHERE owner_user_id=$1::uuid AND model_id=$2::uuid RETURNING {self.OWN}", owner, model, name, products)
                return await connection.fetchrow(
                    "INSERT INTO public.user_model3d(owner_user_id,model_id,name,product_ids,file_id,data,thumb,size_m,floor_m) "
                    "VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(owner_user_id,model_id) DO UPDATE SET "
                    "name=excluded.name,product_ids=excluded.product_ids,file_id=excluded.file_id,data=excluded.data,"
                    f"thumb=excluded.thumb,size_m=excluded.size_m,floor_m=excluded.floor_m,updated_at=now() RETURNING {self.OWN}",
                    owner, model, name, products, *new)
        row = await self._run(write)
        return self._own(row) if row else None

    async def remove_own(self, owner: str, model: str) -> None:
        await self._run(lambda c: c.execute(
            "DELETE FROM public.user_model3d WHERE owner_user_id=$1::uuid AND model_id=$2::uuid", owner, model))
