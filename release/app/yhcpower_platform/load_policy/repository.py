from __future__ import annotations
from ..database import connect as pooled_connect

import asyncio
from copy import deepcopy
import hashlib
import json
from uuid import uuid4

import asyncpg

from .models import LoadPolicyError


def missing_current(country, revision=0):
    return {"contractVersion": "1.0.0", "countryCode": country,
            "scope": {"scopeType": "GLOBAL", "ownerOemId": None}, "status": "MISSING",
            "revision": revision, "policySnapshot": None, "defaultParameters": None}


class UnavailableLoadPolicyRepository:
    async def published_heads(self, country):
        raise LoadPolicyError("LOAD_POLICY_STORAGE_UNAVAILABLE", 503)

    async def current(self, country, policy_id=None):
        raise LoadPolicyError("LOAD_POLICY_STORAGE_UNAVAILABLE", 503)

    admin_state = current
    delete_preview = current

    async def configurations(self, country, admin=False):
        raise LoadPolicyError("LOAD_POLICY_STORAGE_UNAVAILABLE", 503)

    async def write(self, *args):
        raise LoadPolicyError("LOAD_POLICY_STORAGE_UNAVAILABLE", 503)


class InMemoryLoadPolicyRepository:
    """Explicit test dependency only; never selected by the runtime factory."""
    def __init__(self):
        self.rows = {}
        self.lock = asyncio.Lock()

    async def published_heads(self, country):
        async with self.lock:
            return sorted([{"policyId":identity,"publishedRevision":row["publishedRevision"],
                            "systemDefault":row["systemDefault"]}
                           for (code,identity),row in self.rows.items()
                           if code==country and row["published"] is not None], key=lambda row:row["policyId"])

    def _row(self, country, policy_id=None):
        rows = [row for (code, _), row in self.rows.items() if code == country]
        if policy_id is not None:
            return next((row for row in rows if row["policyId"] == policy_id), None)
        return next((row for row in rows if row["systemDefault"]), None)

    def _current(self, country, policy_id=None):
        row = self._row(country, policy_id)
        if not row or row["published"] is None:
            return missing_current(country, row["publishedRevision"] if row else 0)
        return {**missing_current(country, row["publishedRevision"]), "status": "PUBLISHED",
                **deepcopy(row["published"])}

    def _state(self, country, policy_id=None):
        row = self._row(country, policy_id)
        result = {"countryCode": country, "policyId": row["policyId"] if row else None,
                "revision": row["revision"] if row else 0,
                "draft": deepcopy(row["draft"]) if row else None, "current": self._current(country, policy_id)}
        if row and row["named"]:
            result.update(name=row["name"], systemDefault=row["systemDefault"])
        return result

    def _preview(self, country, policy_id=None):
        state = self._state(country, policy_id)
        if state["policyId"] is None:
            raise LoadPolicyError("LOAD_POLICY_NOT_FOUND", 404)
        digest = hashlib.sha256(json.dumps(state, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        return {**state, "previewDigest": digest}

    async def current(self, country, policy_id=None):
        async with self.lock:
            return self._current(country, policy_id)

    async def admin_state(self, country, policy_id=None):
        async with self.lock:
            return self._state(country, policy_id)

    async def delete_preview(self, country, policy_id=None):
        async with self.lock:
            return self._preview(country, policy_id)

    async def configurations(self, country, admin=False):
        async with self.lock:
            items = []
            for (code, policy_id), row in self.rows.items():
                if code == country and (admin or row["published"] is not None):
                    items.append({"policyId": policy_id, "name": row["name"],
                                  "systemDefault": row["systemDefault"],
                                  "current": self._current(country, policy_id),
                                  **({"revision": row["revision"], "draft": deepcopy(row["draft"])} if admin else {})})
            default = self._row(country)
            return {"countryCode": country, "systemDefaultId": default["policyId"] if default and default["published"] else None,
                    "items": items}

    async def write(self, action, country, body, actor):
        async with self.lock:
            policy_id = body.get("expectedPolicyId")
            row = self._row(country, policy_id)
            if action == "create":
                named = "name" in body
                if not named and any(code == country for code, _ in self.rows):
                    raise LoadPolicyError("LOAD_POLICY_EXISTS")
                policy_id = str(uuid4())
                self.rows[country, policy_id] = {"policyId": policy_id, "revision": 1, "publishedRevision": 0,
                    "draft": deepcopy(body), "published": None, "name": body.get("name", "系统默认配置"),
                    "systemDefault": not named, "named": named}
                return self._state(country, policy_id)
            if not row:
                raise LoadPolicyError("LOAD_POLICY_NOT_FOUND", 404)
            if row["policyId"] != body["expectedPolicyId"] or row["revision"] != body["expectedRevision"]:
                raise LoadPolicyError("LOAD_POLICY_REVISION_CONFLICT")
            if action == "save":
                row["draft"] = {k: deepcopy(v) for k, v in body.items() if k not in ("expectedPolicyId", "expectedRevision")}
            elif action == "publish":
                if row["draft"] is None:
                    raise LoadPolicyError("LOAD_POLICY_DRAFT_MISSING")
                row["name"] = row["draft"].get("name", row["name"])
                designate = row["draft"].get("systemDefault", row["systemDefault"])
                if designate:
                    for (code, _), other in self.rows.items():
                        if code == country:
                            other["systemDefault"] = False
                row["systemDefault"] = designate
                row["publishedRevision"] += 1
                row["published"] = {"policySnapshot": {**deepcopy(row["draft"]["policy"]),
                    "policyId": row["policyId"], "policyVersion": str(row["publishedRevision"])},
                    "defaultParameters": deepcopy(row["draft"]["defaultParameters"])}
                row["draft"] = None
            elif action == "stop":
                if row["published"] is not None:
                    row["publishedRevision"] += 1
                row["published"] = None
            elif action == "delete":
                if body["previewDigest"] != self._preview(country, policy_id)["previewDigest"]:
                    raise LoadPolicyError("LOAD_POLICY_DELETE_PREVIEW_CHANGED")
                del self.rows[country, policy_id]
                return self._state(country, policy_id)
            else:
                raise LoadPolicyError("LOAD_POLICY_ACTION_INVALID", 422)
            row["revision"] += 1
            return self._state(country, policy_id)


class PostgresLoadPolicyRepository:
    """Owned state/SQL entry points only; no candidate or alternate DSN."""
    def __init__(self, database_url):
        self.database_url = database_url

    async def _call(self, sql, *args):
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=10)
            value = await connection.fetchval(sql, *args)
            return json.loads(value) if isinstance(value, str) else value
        except asyncpg.PostgresError as error:
            code = str(error).splitlines()[0]
            if code in {"LOAD_POLICY_EXISTS", "LOAD_POLICY_REVISION_CONFLICT",
                        "LOAD_POLICY_DELETE_PREVIEW_CHANGED", "LOAD_POLICY_DRAFT_MISSING"}:
                raise LoadPolicyError(code) from None
            if code == "LOAD_POLICY_NOT_FOUND":
                raise LoadPolicyError(code, 404) from None
            if code in {"LOAD_POLICY_INPUT_INVALID", "LOAD_POLICY_COUNTRY_INVALID", "LOAD_POLICY_ACTION_INVALID"}:
                raise LoadPolicyError(code, 422) from None
            raise LoadPolicyError("LOAD_POLICY_STORAGE_UNAVAILABLE", 503) from None
        except (OSError, TimeoutError, ValueError, TypeError):
            raise LoadPolicyError("LOAD_POLICY_STORAGE_UNAVAILABLE", 503) from None
        finally:
            if connection is not None:
                await connection.close()

    async def current(self, country, policy_id=None):
        if policy_id is None:
            return await self._call("SELECT public.load_policy_current($1)", country)
        return await self._call("SELECT public.load_policy_current($1,$2::uuid)", country, policy_id)

    async def published_heads(self, country):
        return await self._call("""SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'policyId',item->'policyId','publishedRevision',item#>'{current,revision}',
            'systemDefault',item->'systemDefault') ORDER BY item->>'policyId'),'[]'::jsonb)
            FROM jsonb_array_elements(public.load_policy_configurations($1,false)->'items') AS item""",country)

    async def admin_state(self, country, policy_id=None):
        result = await self._call("SELECT public.load_policy_admin_state($1)", country) if policy_id is None else await self._call("SELECT public.load_policy_admin_state($1,$2::uuid)", country, policy_id)
        return {k: v for k, v in result.items() if k != "previewDigest"}

    async def delete_preview(self, country, policy_id=None):
        result = await self._call("SELECT public.load_policy_admin_state($1)", country) if policy_id is None else await self._call("SELECT public.load_policy_admin_state($1,$2::uuid)", country, policy_id)
        if result["policyId"] is None:
            raise LoadPolicyError("LOAD_POLICY_NOT_FOUND", 404)
        return result

    async def configurations(self, country, admin=False):
        return await self._call("SELECT public.load_policy_configurations($1,$2)", country, admin)

    async def write(self, action, country, body, actor):
        result = await self._call("SELECT public.load_policy_write($1,$2,$3::jsonb,$4::uuid)",
                                  action, country, json.dumps(body), actor)
        return {k: v for k, v in result.items() if k != "previewDigest"}
