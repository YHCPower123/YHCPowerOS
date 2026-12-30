"""Upload, compare with what is published, wait for the owner, publish. The same steps for every kind of table."""
from __future__ import annotations

from datetime import datetime, timezone
from hashlib import sha256
import json
import re
from uuid import uuid4

from ..database import connect as pooled_connect
from . import workbook
from .kinds import ImportError_, Kind, lines

PREVIEW, WAITING, PUBLISHED, WITHDRAWN = "PREVIEW", "WAITING", "PUBLISHED", "WITHDRAWN"
NEW, CHANGED, SAME, ERROR = "NEW", "CHANGED", "SAME", "ERROR"
SHOWN_ROWS = 2000


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def compare(kind: Kind, check, parsed: list[dict], current: list[dict]) -> list[dict]:
    """Each uploaded line against the published row with the same identity."""
    published = {kind.key_of(row["values"]): row for row in current}
    names = {c.field: c.header for c in kind.columns}
    seen: dict[tuple, int] = {}
    rows = []
    for item in parsed:
        values = item["values"]
        row = {"line": item["line"], "label": kind.label(values), "values": values, "changes": []}
        key = kind.key_of(values)
        existing = published.get(key)
        # Stored text is compared the way sheet text is read, so re-uploading a download changes nothing.
        before = {field: lines(value) if isinstance(value, str) else value for field, value in existing["values"].items()} if existing else {}
        changes = [{"label": names[field], "before": before.get(field, ""), "after": after}
                   for field, after in values.items() if field in names and before.get(field, "") != after]
        problem = item.get("error")
        if problem is None and key in seen:
            problem = f"和第 {seen[key]} 行是同一条数据，请只保留一行"
        if problem is None and existing is not None and not changes:
            # What is already published as it stands is never a reason to stop an upload.
            seen[key] = item["line"]
            rows.append({**row, "status": SAME, "message": ""})
            continue
        if problem is None and existing is None and kind.unknown is not None:
            problem = kind.unknown
        problem = problem or (existing or {}).get("blocked") or check(values)
        if problem is not None:
            rows.append({**row, "status": ERROR, "message": problem})
            continue
        seen[key] = item["line"]
        if existing is None:
            rows.append({**row, "status": NEW, "message": ""})
        else:
            rows.append({**row, "status": CHANGED, "message": "", "changes": changes,
                         "before": {field: before.get(field, "") for field in values}})
    return rows


def counts(rows: list[dict], current: int) -> dict[str, int]:
    tally = {status: sum(row["status"] == status for row in rows) for status in (NEW, CHANGED, SAME, ERROR)}
    return {"added": tally[NEW], "changed": tally[CHANGED], "same": tally[SAME], "errors": tally[ERROR],
            "untouched": max(0, current - tally[CHANGED] - tally[SAME])}


class InMemoryBatchStore:
    def __init__(self):
        self.batches: dict[str, dict] = {}

    async def save(self, batch: dict) -> None:
        self.batches[batch["batchId"]] = json.loads(json.dumps(batch))

    async def get(self, batch_id: str) -> dict | None:
        value = self.batches.get(batch_id)
        return None if value is None else json.loads(json.dumps(value))

    async def list(self, kind: str | None, limit: int) -> list[dict]:
        values = [b for b in self.batches.values() if kind in (None, b["kind"]) and b["status"] != PREVIEW]
        return sorted(values, key=lambda b: b["uploadedAt"], reverse=True)[:limit]


class PostgresBatchStore:
    def __init__(self, database_url: str):
        self.database_url = database_url

    async def save(self, batch: dict) -> None:
        connection = await pooled_connect(self.database_url)
        try:
            await connection.execute(
                """INSERT INTO data_import_batch(batch_id,kind,page,status,uploaded_at,body) VALUES($1::uuid,$2,$6,$3,$4::timestamptz,$5::jsonb)
                   ON CONFLICT(batch_id) DO UPDATE SET status=EXCLUDED.status,body=EXCLUDED.body""",
                batch["batchId"], batch["kind"], batch["status"], datetime.fromisoformat(batch["uploadedAt"].replace("Z", "+00:00")),
                json.dumps(batch, ensure_ascii=False), batch["page"])
            # Uploads nobody submitted are only scratch paper.
            await connection.execute("DELETE FROM data_import_batch WHERE status='PREVIEW' AND uploaded_at < now() - interval '7 days'")
        finally:
            await connection.close()

    async def get(self, batch_id: str) -> dict | None:
        connection = await pooled_connect(self.database_url)
        try:
            body = await connection.fetchval("SELECT body::text FROM data_import_batch WHERE batch_id=$1::uuid", batch_id)
        finally:
            await connection.close()
        return None if body is None else json.loads(body)

    async def list(self, kind: str | None, limit: int) -> list[dict]:
        connection = await pooled_connect(self.database_url)
        try:
            rows = await connection.fetch(
                """SELECT (body - 'rows')::text AS body FROM data_import_batch
                   WHERE status<>'PREVIEW' AND ($1::text IS NULL OR kind=$1) ORDER BY uploaded_at DESC LIMIT $2""", kind, limit)
        finally:
            await connection.close()
        return [json.loads(row["body"]) for row in rows]


class ImportService:
    def __init__(self, kinds: list[Kind], store):
        self.kinds = {kind.key: kind for kind in kinds}
        self.store = store

    def kind(self, key: str) -> Kind:
        if key not in self.kinds:
            raise ImportError_("IMPORT_KIND_UNKNOWN", "没有这类表格。", 404)
        return self.kinds[key]

    def register(self, kind: Kind) -> None:
        self.kinds[kind.key] = kind

    async def describe(self) -> list[dict]:
        result = []
        for kind in self.kinds.values():
            try:
                offered = await kind.defaults()
            except Exception:
                offered = {}
            result.append({"key": kind.key, "title": kind.title, "page": kind.page, "parameters": [
                {"name": p.name, "label": p.label, "example": p.example, "value": offered.get(p.name, "")} for p in kind.parameters]})
        return result

    def parameters(self, kind: Kind, given: dict[str, str]) -> dict[str, str]:
        result = {}
        for parameter in kind.parameters:
            value = (given.get(parameter.name) or "").strip()
            if re.fullmatch(parameter.pattern, value) is None:
                raise ImportError_("IMPORT_PARAMETER_INVALID", f"请先选择{parameter.label}（例如 {parameter.example}）。")
            result[parameter.name] = value
        return result

    async def workbook(self, key: str, given: dict[str, str], *, filled: bool) -> tuple[str, bytes]:
        kind = self.kind(key)
        parameters = self.parameters(kind, given)
        rows = [row["values"] for row in await kind.current(parameters) if not row.get("blocked")] if filled else []
        rows.sort(key=kind.key_of)
        name = "-".join([kind.title, *parameters.values(), "当前数据" if filled else "空白表格"]) + ".xlsx"
        return name, workbook.write(kind, rows)

    def view(self, batch: dict, *, rows: bool = True) -> dict:
        value = {key: item for key, item in batch.items() if key != "rows"}
        value["kindTitle"] = self.kinds[batch["kind"]].title if batch["kind"] in self.kinds else batch["kind"]
        if rows:
            order = {ERROR: 0, CHANGED: 1, NEW: 2, SAME: 3}
            shown = sorted(batch["rows"], key=lambda row: (order[row["status"]], row["line"]))
            value["rows"] = [{key: row[key] for key in ("line", "label", "status", "message", "changes")} for row in shown[:SHOWN_ROWS]]
            value["moreRows"] = max(0, len(shown) - SHOWN_ROWS)
        return value

    async def preview(self, key: str, given: dict[str, str], raw: bytes, file_name: str, person) -> dict:
        kind = self.kind(key)
        parameters = self.parameters(kind, given)
        parsed = workbook.read(kind, raw)
        if not parsed:
            raise ImportError_("IMPORT_EMPTY", "表格里没有数据行。")
        current = await kind.current(parameters)
        rows = compare(kind, await kind.checker(parameters), parsed, current)
        batch = {"batchId": str(uuid4()), "kind": kind.key, "parameters": parameters, "status": PREVIEW,
                 "fileName": file_name[:200] or kind.title + ".xlsx", "fileSha256": sha256(raw).hexdigest(),
                 "counts": counts(rows, len(current)), "rows": rows, "page": kind.page,
                 "uploadedBy": person.user_id, "uploadedByName": person.name, "uploadedAt": now(),
                 "submittedAt": None, "publishedBy": None, "publishedByName": None, "publishedAt": None, "revertOf": None}
        await self.store.save(batch)
        return self.view(batch)

    async def _batch(self, batch_id: str, *statuses: str) -> dict:
        batch = await self.store.get(batch_id)
        if batch is None:
            raise ImportError_("IMPORT_BATCH_NOT_FOUND", "找不到这次导入，可能已被撤回。", 404)
        if statuses and batch["status"] not in statuses:
            raise ImportError_("IMPORT_BATCH_STATE", "这次导入已经处理过了，请刷新页面。", 409)
        return batch

    async def get(self, batch_id: str) -> dict:
        return self.view(await self._batch(batch_id))

    async def list(self, key: str | None, limit: int = 50) -> list[dict]:
        return [self.view(batch, rows=False) for batch in await self.store.list(key, limit)]

    @staticmethod
    def _ready(batch: dict) -> None:
        if batch["counts"]["errors"]:
            raise ImportError_("IMPORT_HAS_ERRORS", f"还有 {batch['counts']['errors']} 行有问题。请按提示改好表格后重新上传。")
        if not batch["counts"]["added"] and not batch["counts"]["changed"]:
            raise ImportError_("IMPORT_NOTHING_TO_DO", "表格和已发布的数据完全一样，不需要导入。")

    async def submit(self, batch_id: str, person) -> dict:
        """Staff hand the checked upload to the owner; nothing is published yet."""
        batch = await self._batch(batch_id, PREVIEW)
        self._ready(batch)
        batch.update(status=WAITING, submittedAt=now())
        await self.store.save(batch)
        return self.view(batch)

    async def withdraw(self, batch_id: str, person) -> dict:
        batch = await self._batch(batch_id, PREVIEW, WAITING)
        batch.update(status=WITHDRAWN)
        await self.store.save(batch)
        return self.view(batch, rows=False)

    async def publish(self, batch_id: str, person) -> dict:
        batch = await self._batch(batch_id, PREVIEW, WAITING)
        kind = self.kind(batch["kind"])
        # Published data may have moved since the upload: compare again, then write exactly that.
        parsed = [{"line": row["line"], "values": row["values"], **({"error": row["message"]} if row["status"] == ERROR else {})}
                  for row in batch["rows"]]
        current = await kind.current(batch["parameters"])
        refs = {kind.key_of(row["values"]): row.get("ref") for row in current}
        rows = compare(kind, await kind.checker(batch["parameters"]), parsed, current)
        batch.update(rows=rows, counts=counts(rows, len(current)))
        self._ready(batch)
        added = [{"values": row["values"]} for row in rows if row["status"] == NEW]
        changed = [{"values": row["values"], "before": row["before"], "ref": refs[kind.key_of(row["values"])]}
                   for row in rows if row["status"] == CHANGED]
        await kind.apply(batch["parameters"], added, changed, source=f"表格导入：{batch['fileName']}", actor_id=person.user_id)
        batch.update(status=PUBLISHED, publishedBy=person.user_id, publishedByName=person.name, publishedAt=now())
        await self.store.save(batch)
        return self.view(batch)

    async def install(self, key: str, given: dict[str, str], raw: bytes, file_name: str, person) -> dict | None:
        """A sheet that comes with a site update: published once, never again, so later edits in the admin stay."""
        parameters, digest = self.parameters(self.kind(key), given), sha256(raw).hexdigest()
        for earlier in await self.store.list(key, 10000):
            if earlier["fileSha256"] == digest and earlier["parameters"] == parameters and earlier["publishedAt"] and not earlier["revertOf"]:
                return None
        view = await self.preview(key, given, raw, file_name, person)
        if not view["counts"]["errors"] and not view["counts"]["added"] and not view["counts"]["changed"]:
            # Nothing to write, but remembered all the same.
            batch = await self._batch(view["batchId"], PREVIEW)
            batch.update(status=PUBLISHED, publishedBy=person.user_id, publishedByName=person.name, publishedAt=now())
            await self.store.save(batch)
            return self.view(batch)
        return await self.publish(view["batchId"], person)

    async def revert(self, batch_id: str, person) -> dict:
        """A new upload that puts the changed rows back; the owner reviews and publishes it like any other."""
        batch = await self._batch(batch_id, PUBLISHED)
        kind = self.kind(batch["kind"])
        parsed = [{"line": row["line"], "values": row["before"]} for row in batch["rows"]
                  if row["status"] == CHANGED and not kind.skip(row["before"])]
        if not parsed:
            raise ImportError_("IMPORT_NOTHING_TO_REVERT", "这次导入没有可以自动恢复的修改。新增的数据请在对应页面上停用或撤下。")
        current = await kind.current(batch["parameters"])
        rows = compare(kind, await kind.checker(batch["parameters"]), parsed, current)
        again = {**batch, "batchId": str(uuid4()), "status": PREVIEW, "fileName": "撤回：" + batch["fileName"],
                 "counts": counts(rows, len(current)), "rows": rows, "uploadedBy": person.user_id, "uploadedByName": person.name,
                 "uploadedAt": now(), "submittedAt": None, "publishedBy": None, "publishedByName": None, "publishedAt": None,
                 "revertOf": batch["batchId"]}
        await self.store.save(again)
        return self.view(again)
