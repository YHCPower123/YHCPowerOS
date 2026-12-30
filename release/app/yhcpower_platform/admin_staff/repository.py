from __future__ import annotations
from ..database import connect as pooled_connect

import asyncpg

from .overview import read_business, read_overview
from .health import read_database, read_machine
from .policy import Person


class StaffError(Exception):
    def __init__(self, code: str, status: int):
        super().__init__(code)
        self.code, self.status = code, status


class PostgresStaffRepository:
    def __init__(self, database_url: str):
        self.database_url = database_url

    async def _run(self, action):
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=10)
            return await action(connection)
        except asyncpg.ForeignKeyViolationError:
            raise StaffError("ADMIN_STAFF_ACCOUNT_NOT_FOUND", 404) from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise StaffError("ADMIN_STAFF_STORAGE_UNAVAILABLE", 503) from None
        finally:
            if connection is not None:
                await connection.close()

    async def member(self, app_id, open_id) -> bool:
        """An unreadable staff list admits nobody; the owner does not depend on it."""
        try:
            return bool(await self._run(lambda c: c.fetchval("SELECT public.admin_staff_member($1,$2)", app_id, open_id)))
        except StaffError:
            return False

    async def person(self, user_id) -> Person | None:
        row = await self._run(lambda c: c.fetchrow(
            "SELECT display_name,roles FROM public.admin_staff WHERE user_id=$1::uuid AND active", str(user_id)))
        return Person(str(user_id), row["display_name"], roles=tuple(row["roles"])) if row else None

    async def people(self):
        rows = await self._run(lambda c: c.fetch(
            "SELECT user_id,display_name,roles,active,created_at,"
            "(SELECT max(occurred_at) FROM public.admin_operation_log l WHERE l.user_id=s.user_id AND kind='LOGIN') AS last_login "
            "FROM public.admin_staff s ORDER BY active DESC,created_at"))
        return [{"userId": str(row["user_id"]), "displayName": row["display_name"], "roles": row["roles"], "active": row["active"],
                 "createdAt": row["created_at"].isoformat(),
                 "lastLoginAt": row["last_login"].isoformat() if row["last_login"] else None} for row in rows]

    async def save(self, user_id, name, roles, active, actor):
        await self._run(lambda c: c.execute(
            "INSERT INTO public.admin_staff(user_id,display_name,roles,active,created_by) VALUES($1::uuid,$2,$3,$4,$5::uuid) "
            "ON CONFLICT(user_id) DO UPDATE SET display_name=$2,roles=$3,active=$4,updated_at=now()",
            str(user_id), name, roles, active, str(actor)))

    async def record(self, kind, person: Person, module, action, target, succeeded):
        await self._run(lambda c: c.execute(
            "INSERT INTO public.admin_operation_log(kind,user_id,person_name,module,action,target,succeeded) "
            "VALUES($1,$2::uuid,$3,$4,$5,$6,$7)", kind, person.user_id, person.name, module, action, target, succeeded))

    async def logs(self, kind, search, before, limit):
        rows = await self._run(lambda c: c.fetch(
            "SELECT * FROM public.admin_operation_log WHERE kind=$1 AND ($2::text='' OR strpos(person_name,$2)>0 "
            "OR strpos(module,$2)>0 OR strpos(action,$2)>0) AND ($3::bigint IS NULL OR log_id<$3) ORDER BY log_id DESC LIMIT $4",
            kind, search, before, limit + 1))
        return {"items": [self._log(row) for row in rows[:limit]], "next": rows[limit - 1]["log_id"] if len(rows) > limit else None}

    async def overview(self):
        return await self._run(read_overview)

    async def business(self):
        return await self._run(read_business)

    async def health(self):
        """A database that cannot be reached is an answer here, not a failure."""
        try:
            database = await self._run(read_database)
        except StaffError:
            database = {"ready": False, "answerMs": None, "sizeBytes": None}
        return {"database": database, **read_machine()}

    @staticmethod
    def _log(row):
        return {"id": row["log_id"], "at": row["occurred_at"].isoformat(), "person": row["person_name"], "module": row["module"],
                "action": row["action"], "target": row["target"], "succeeded": row["succeeded"]}
