"""Atomic, content-checked GLOBAL formal-data artifacts, separate from capabilities."""

from __future__ import annotations

import hashlib
import json
import os
import re
from contextlib import contextmanager
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Callable
from uuid import UUID, uuid4

from ..catalog_source_issues import source_issues
from .projection import require_projection, project_snapshot, project_record


CATALOG_TYPES = ("geo-grid", "tou-plans", "proxy-tariffs")
V3_CATALOG_TYPES = (*CATALOG_TYPES, "retail-tou-tariffs")
V4_CATALOG_TYPES = (*V3_CATALOG_TYPES, "realtime-tariffs")
# Immutable-file validation cache is shared by scoped store instances. Stat
# changes always invalidate it; requested chunk bytes still get a fresh SHA.
_VERIFIED_FILES: dict[str, tuple] = {}


def _verify_chunk_file(path: Path, entry: dict[str, Any]) -> None:
    stat = path.stat()
    signature = (stat.st_mtime_ns,stat.st_ctime_ns,stat.st_size,stat.st_ino,entry['sha256'],entry['byteLength'])
    if _VERIFIED_FILES.get(str(path)) == signature: return
    contents = path.read_bytes()
    if len(contents) != entry['byteLength'] or _sha(contents) != entry['sha256']:
        raise ArtifactError('CHECKSUM_MISMATCH')
    if len(_VERIFIED_FILES) > 65536: _VERIFIED_FILES.clear()
    _VERIFIED_FILES[str(path)] = signature


class ArtifactError(RuntimeError):
    pass


def _safe(value: Any) -> Any:
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, float):
        raise ArtifactError("BINARY_FLOAT: money must not pass through binary floating point")
    if isinstance(value, dict):
        return {str(key): _safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_safe(item) for item in value]
    if value is None or isinstance(value, (str, int, bool)):
        return value
    raise ArtifactError(f"UNSUPPORTED_VALUE: {type(value).__name__}")


def _json_bytes(value: Any) -> bytes:
    return (json.dumps(_safe(value), ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def _sha(contents: bytes) -> str:
    return hashlib.sha256(contents).hexdigest()


def _validate_content_scope(scope: dict[str, Any]) -> None:
    from ..catalog_access import FEATURES
    try:
        if set(scope) != {'countryCode', 'scopeType', 'ownerOemId', 'featureCodes'}:
            raise ValueError()
        if not re.fullmatch('[A-Z]{2}', scope['countryCode']):
            raise ValueError()
        features = scope['featureCodes']
        if not features or features != sorted(set(features)) or set(features) - set(FEATURES.values()):
            raise ValueError()
        if scope['scopeType'] == 'OEM':
            UUID(scope['ownerOemId'])
        elif scope['scopeType'] != 'GLOBAL' or scope['ownerOemId'] is not None:
            raise ValueError()
    except (ValueError, TypeError, KeyError, AttributeError) as error:
        raise ArtifactError('INVALID_CONTENT_SCOPE') from error


class ArtifactStore:
    def __init__(self, root: Path, *, projection: str = "legacy") -> None:
        try:
            self.projection = require_projection(projection)
        except ValueError as error:
            raise ArtifactError(str(error)) from error
        self.root = root

    def for_projection(self, projection: str) -> "ArtifactStore":
        try:
            require_projection(projection)
        except ValueError as error:
            raise ArtifactError(str(error)) from error
        if projection == self.projection:
            return self
        if self.projection != "legacy":
            raise ArtifactError("PROJECTION_STORE_ALREADY_SELECTED")
        return ArtifactStore(self.root / 'projections' / projection, projection=projection)

    def _projection_identity(self) -> dict[str, str]:
        return {} if self.projection == 'legacy' else {'projection': self.projection}

    def scoped(self, content_scope: dict[str, Any]) -> "ArtifactStore":
        _validate_content_scope(content_scope)
        return ArtifactStore(self.root / 'scopes' / _sha(_json_bytes(content_scope)), projection=self.projection)

    def register_scope(self, content_scope: dict[str, Any]) -> "ArtifactStore":
        """Called only by the explicit builder, never by consumer HTTP reads."""
        store = self.scoped(content_scope)
        store._write_immutable(store.root / 'scope.json', _json_bytes(content_scope))
        return store

    def _atomic_replace(self, target: Path, contents: bytes) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.parent / f".{target.name}.{uuid4().hex}.tmp"
        try:
            temporary.write_bytes(contents)
            os.replace(temporary, target)
        finally:
            temporary.unlink(missing_ok=True)

    @contextmanager
    def _publish_lock(self):
        """Serialize the current pointer decision across builder processes."""
        self.root.mkdir(parents=True, exist_ok=True)
        with (self.root / "publish.lock").open("a+b") as handle:
            if os.name == "nt":
                import msvcrt
                handle.seek(0)
                if not handle.read(1):
                    handle.seek(0)
                    handle.write(b"\0")
                    handle.flush()
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
                try:
                    yield
                finally:
                    handle.seek(0)
                    msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
                try:
                    yield
                finally:
                    fcntl.flock(handle.fileno(), fcntl.LOCK_UN)

    def _write_immutable(self, target: Path, contents: bytes) -> None:
        if target.exists():
            if target.read_bytes() != contents:
                raise ArtifactError("IMMUTABLE_CONTENT_CHANGED")
            return
        self._atomic_replace(target, contents)

    def record_failure(self, revision: int, error: Exception) -> None:
        # A status code is enough for operators; exception text can contain a DSN.
        self._atomic_replace(self.root / "failure.json", _json_bytes({
            "formalRevision": revision, "message": type(error).__name__,
        }))

    def current_manifest(self) -> dict[str, Any] | None:
        pointer = self.root / "current.json"
        if not pointer.exists():
            return None
        package_id = json.loads(pointer.read_text(encoding="utf-8"))["packageId"]
        if not isinstance(package_id, str) or not re.fullmatch(r"[0-9a-f]{64}", package_id):
            raise ArtifactError("INVALID_PACKAGE_ID")
        manifest = json.loads((self.root / package_id / "manifest.json").read_text(encoding="utf-8"))
        if manifest.get('projection', 'legacy') != self.projection:
            raise ArtifactError('PROJECTION_MISMATCH')
        if self.projection != 'legacy' and 'contentScope' not in manifest:
            raise ArtifactError('CONTENT_SCOPE_REQUIRED')
        if 'contentScope' in manifest:
            scope = manifest['contentScope']
            _validate_content_scope(scope)
            if (manifest['scopeType'], manifest['ownerOemId']) != (scope['scopeType'], scope['ownerOemId']) or self.root.name != _sha(_json_bytes(scope)):
                raise ArtifactError('CONTENT_SCOPE_MISMATCH')
        expected = _sha(_json_bytes({**self._projection_identity(), "contractVersion": manifest["contractVersion"],
                                     "formalRevision": manifest["formalRevision"],
                                     "scopeType": manifest["scopeType"],
                                     "coverage": manifest["coverage"], "chunks": manifest["chunks"],
                                     **({"contentScope": manifest["contentScope"]} if "contentScope" in manifest else {})}))
        if expected != package_id or manifest["packageId"] != package_id:
            raise ArtifactError("MANIFEST_ID_MISMATCH")
        if "contentScope" not in manifest and (manifest["scopeType"] != "GLOBAL" or manifest["ownerOemId"] is not None):
            raise ArtifactError("NON_GLOBAL_MANIFEST")
        if manifest['contractVersion']=='4.0.0':
            chunks=manifest['chunks']
            if (len({entry['chunkId'] for entry in chunks})!=len(chunks)
                or {entry['catalogType'] for entry in chunks}!=set(V4_CATALOG_TYPES)):
                raise ArtifactError('INCOMPLETE_CATALOG_MANIFEST')
            for kind in V3_CATALOG_TYPES:
                entries=[entry for entry in chunks if entry['catalogType']==kind]
                if len(entries)!=1 or entries[0]['chunkId']!=f'{kind}.json':
                    raise ArtifactError('INCOMPLETE_CATALOG_MANIFEST')
            for entry in chunks:
                if entry['catalogType']!='realtime-tariffs':continue
                node=entry.get('nodeId')
                if node is None:
                    if entry['chunkId']!='realtime-tariffs.empty.json' or entry['recordCount']!=0:
                        raise ArtifactError('INVALID_NODE_CHUNK')
                else:
                    try:valid=str(UUID(node))==node
                    except (ValueError,TypeError,AttributeError):valid=False
                    if not valid or entry['chunkId']!=f'realtime-tariffs.{node}.json' or entry['recordCount']<1:
                        raise ArtifactError('INVALID_NODE_CHUNK')
            if any(e.get('nodeId') is None for e in chunks if e['catalogType']=='realtime-tariffs') and len(chunks)!=5:
                raise ArtifactError('INVALID_NODE_CHUNK')
        else:
            catalog_types = V3_CATALOG_TYPES if manifest["contractVersion"] == "3.0.0" else CATALOG_TYPES
            if len(manifest["chunks"]) != len(catalog_types) or {item["chunkId"] for item in manifest["chunks"]} != {
                f"{catalog_type}.json" for catalog_type in catalog_types
            }:
                raise ArtifactError("INCOMPLETE_CATALOG_MANIFEST")
        for item in manifest["chunks"]:
            _verify_chunk_file(self.root / package_id / item["chunkId"],item)
        return manifest

    def publish(self, snapshot: dict[str, Any], *, current_revision: Callable[[], int]) -> dict[str, Any]:
        if snapshot.get('projection', 'legacy') != 'legacy':
            raise ArtifactError('FULL_SNAPSHOT_REQUIRED')
        revision = snapshot["revision"]
        if not isinstance(revision, int) or isinstance(revision, bool) or revision < 1:
            raise ArtifactError("INVALID_FORMAL_REVISION")
        content_scope = snapshot.get("contentScope")
        if content_scope is not None:
            _validate_content_scope(content_scope)
            if self.root.name != _sha(_json_bytes(content_scope)):
                raise ArtifactError('CONTENT_SCOPE_MISMATCH')
        if self.projection != 'legacy':
            if 'contentScope' not in snapshot:
                raise ArtifactError('CONTENT_SCOPE_REQUIRED')
            if 'retail-tou-tariffs' not in snapshot['catalogs']:
                raise ArtifactError('BUSINESS_PROJECTION_REQUIRES_V3')
            try:
                snapshot = project_snapshot(snapshot,self.projection)
            except Exception as error:
                self.record_failure(revision, error)
                raise
        scope_type = content_scope["scopeType"] if content_scope else "GLOBAL"
        owner = content_scope["ownerOemId"] if content_scope else None
        catalogs = snapshot["catalogs"]
        expected_types = V4_CATALOG_TYPES if 'realtime-tariffs' in catalogs else V3_CATALOG_TYPES if "retail-tou-tariffs" in catalogs else CATALOG_TYPES
        if set(catalogs) != set(expected_types):
            raise ArtifactError("INCOMPLETE_CATALOG_SNAPSHOT")
        tou_part = catalogs["tou-plans"]
        geo_part = catalogs["geo-grid"]
        has_v4 = any(record["release"].get("schemaVersion") == "4.0.0"
                     for record in tou_part["records"])
        if has_v4 and "v4Boundaries" not in tou_part:
            raise ArtifactError("MISSING_V4_BOUNDARIES")
        for record in tou_part["records"]:
            release = record["release"]
            if release.get("schemaVersion") == "4.0.0":
                publish_order = release.get("touPublishOrder")
                if type(publish_order) is not int or publish_order < 1:
                    raise ArtifactError("INVALID_TOU_PUBLISH_ORDER")
        if "retail-tou-tariffs" in catalogs:
            if "v4Boundaries" not in tou_part:
                raise ArtifactError("MISSING_V4_BOUNDARIES")
            contract_version = "4.0.0" if 'realtime-tariffs' in catalogs else "3.0.0"
        else:
            contract_version = "2.0.0" if "v4Boundaries" in tou_part else "1.0.0"
        periods: list[str] = []
        for record in catalogs["proxy-tariffs"]["records"]:
            period = record["data"].get("billingPeriod")
            if period is None:
                continue
            if not isinstance(period, str) or not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", period):
                raise ArtifactError("INVALID_TARIFF_BILLING_PERIOD")
            periods.append(period)
        coverage = {"tariffBillingPeriodMin": min(periods) if periods else None,
                    "tariffBillingPeriodMax": max(periods) if periods else None}
        prepared: list[tuple[str, dict[str, Any], dict[str, Any]]] = []
        for catalog_type in expected_types:
            part = catalogs[catalog_type]
            if self.projection == "legacy" and "residentialGroupBindings" in part:
                part = {key:value for key,value in part.items() if key != "residentialGroupBindings"}
            for record in part["records"]:
                if not ((record["release"]["scopeType"] == scope_type and record["release"].get("ownerOemId") == owner) or (content_scope and catalog_type == "geo-grid" and record["release"]["scopeType"] == "GLOBAL" and record["release"].get("ownerOemId") is None)):
                    raise ArtifactError("NON_GLOBAL_RECORD")
            if self.projection == "legacy" and contract_version == "3.0.0" and catalog_type == "tou-plans":
                records = []
                for record in part["records"]:
                    issues = source_issues(record["release"].get("sourceRefs", []))
                    records.append({**record, "sourceIssues": issues} if issues else record)
                part = {**part, "records": records}
            parts = [(f'{catalog_type}.json',part,{})]
            if catalog_type=='realtime-tariffs':
                by_node = {}
                for record in part['records']:
                    node = record['data']['nodeId']
                    try:valid=str(UUID(node))==node
                    except (ValueError,TypeError,AttributeError):valid=False
                    if not valid or record['release']['objectId']!=node:raise ArtifactError('INVALID_NODE_CHUNK')
                    by_node.setdefault(node,[]).append(record)
                parts = [(f'realtime-tariffs.{node}.json',{'records':records},{'nodeId':node})
                    for node,records in sorted(by_node.items())] if by_node else [('realtime-tariffs.empty.json',{'records':[]},{'nodeId':None})]
            for chunk_id,piece,extra in parts:
                content={**self._projection_identity(),'contractVersion':contract_version,'formalRevision':revision,
                         'catalogType':catalog_type,**piece,**extra}
                body=self._chunk_bytes(content)
                prepared.append((chunk_id,content,{'catalogType':catalog_type,'chunkId':chunk_id,**extra,
                    'sha256':_sha(body),'byteLength':len(body),'recordCount':len(piece['records'])}))
        chunks = [item[2] for item in prepared]
        package_id = _sha(_json_bytes({**self._projection_identity(), "contractVersion": contract_version, "formalRevision": revision,
                                       "scopeType": scope_type, "coverage": coverage,
                                       "chunks": chunks, **({"contentScope": content_scope} if content_scope else {})}))
        artifact_dir = self.root / package_id
        with self._publish_lock():
            try:
                for chunk_id, content, entry in prepared:
                    body=self._chunk_bytes(content)
                    if _sha(body)!=entry['sha256']:raise ArtifactError('IMMUTABLE_CONTENT_CHANGED')
                    self._write_immutable(artifact_dir / chunk_id, body)
                manifest = {**self._projection_identity(), "contractVersion": contract_version, "packageId": package_id,
                            "formalRevision": revision, "scopeType": scope_type, "ownerOemId": owner,
                            **({"contentScope": content_scope} if content_scope else {}),
                            "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                            "coverage": coverage,
                            "chunks": chunks}
                existing_manifest = artifact_dir / "manifest.json"
                if existing_manifest.exists():
                    retained = json.loads(existing_manifest.read_text(encoding="utf-8"))
                    if {key: retained.get(key) for key in manifest if key != "generatedAt"} != {
                        key: value for key, value in manifest.items() if key != "generatedAt"
                    }:
                        raise ArtifactError("IMMUTABLE_CONTENT_CHANGED")
                    manifest = retained
                self._write_immutable(artifact_dir / "manifest.json", _json_bytes(manifest))
                from .updates import prepare_update_heads
                self._write_immutable(artifact_dir / "update-heads.json", _json_bytes(
                    prepare_update_heads(manifest,prepared,self._chunk_bytes)))
                for chunk in chunks:
                    _verify_chunk_file(artifact_dir / chunk['chunkId'],chunk)
                prior = self.current_manifest()
                if prior is not None and prior["formalRevision"] > revision:
                    raise ArtifactError("STALE_ARTIFACT_REVISION")
                if prior is not None and prior["formalRevision"] == revision:
                    if prior["packageId"] != package_id:
                        raise ArtifactError("SAME_REVISION_CONTENT_CONFLICT")
                    if current_revision() != revision:
                        raise ArtifactError("FORMAL_REVISION_CHANGED")
                    return prior
                if current_revision() != revision:
                    raise ArtifactError("FORMAL_REVISION_CHANGED")
                self._atomic_replace(self.root / "current.json", _json_bytes({"packageId": package_id}))
                (self.root / "failure.json").unlink(missing_ok=True)
                return manifest
            except Exception as error:
                self.record_failure(revision, error)
                raise

    def _chunk_bytes(self, content: dict[str, Any]) -> bytes:
        if self.projection=='business-2' and content['catalogType']=='realtime-tariffs':
            content={**content,'records':[project_record(record,'business-2') for record in content['records']]}
        return _json_bytes(content)

    def chunk(self, package_id: str, chunk_id: str) -> bytes:
        manifest = self.current_manifest()
        if manifest is None or manifest["packageId"] != package_id:
            raise ArtifactError("PACKAGE_NOT_CURRENT")
        listed = next((item for item in manifest["chunks"] if item["chunkId"] == chunk_id), None)
        if listed is None:
            raise ArtifactError("CHUNK_NOT_LISTED")
        contents = (self.root / package_id / chunk_id).read_bytes()
        if _sha(contents) != listed["sha256"] or len(contents) != listed["byteLength"]:
            raise ArtifactError("CHECKSUM_MISMATCH")
        return contents

    def status(self, formal_revision: int) -> dict[str, Any]:
        try:
            manifest = self.current_manifest()
        except (ArtifactError, OSError, ValueError, KeyError, TypeError):
            return {**self._projection_identity(), "formalRevision": formal_revision, "readyRevision": None,
                    "packageId": None, "status": "FAILED", "chunks": [],
                    "coverage": None, "error": "ARTIFACT_STORE_INVALID"}
        ready_revision = None if manifest is None else manifest["formalRevision"]
        result: dict[str, Any] = {**self._projection_identity(), "formalRevision": formal_revision, "readyRevision": ready_revision,
                                  "packageId": None if manifest is None else manifest["packageId"],
                                  "status": "READY" if ready_revision == formal_revision else "PENDING",
                                  "chunks": [] if manifest is None else manifest["chunks"],
                                  "coverage": None if manifest is None else manifest["coverage"], "error": None}
        failure = self.root / "failure.json"
        if result["status"] != "READY" and failure.exists():
            detail = json.loads(failure.read_text(encoding="utf-8"))
            if detail["formalRevision"] == formal_revision:
                result.update(status="FAILED", error=detail["message"])
        return result
