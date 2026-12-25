"""Explicit offline builder for the read-only GLOBAL catalog artifact."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path

import asyncpg

from .artifacts import ArtifactStore, ArtifactError
from .snapshot import read_formal_snapshot, restrict_snapshot
from .projection import PROJECTIONS


# What every desktop asks for (`Profile::scope` and `available_scopes` in the desktop's loopback_access.rs).
# On a new server nobody has built these packages yet; without them each update check fails.
DESKTOP_FEATURES = ("GEO_GRID", "PROXY_TARIFF", "RETAIL_TOU_TARIFF", "TOU_PERIOD")
DESKTOP_COUNTRIES = ("CN", "VN")


async def _revision(database_url: str) -> int:
    connection = await asyncpg.connect(database_url)
    try:
        value = await connection.fetchval(
            "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true"
        )
        if not isinstance(value, int) or value < 1:
            raise RuntimeError("FORMAL_REVISION_UNAVAILABLE")
        return value
    finally:
        await connection.close()


async def build(database_url: str, artifact_dir: Path, *, country_code: str | None = None,
                feature_codes: list[str] | None = None, scope_type: str = "GLOBAL",
                owner_oem_id: str | None = None, projection: str = "legacy") -> dict[str, object]:
    # Reject before registering a scope or opening the database. Existing RT
    # artifacts remain immutable until the reviewed asset retirement step.
    if 'REALTIME_TARIFF' in (feature_codes or []):
        raise ArtifactError('REALTIME_BULK_DISTRIBUTION_RETIRED')
    content_scope = ({"countryCode": country_code, "scopeType": scope_type, "ownerOemId": owner_oem_id,
                      "featureCodes": sorted(set(feature_codes or []))} if country_code else None)
    store = ArtifactStore(artifact_dir).for_projection(projection)
    if projection != "legacy" and content_scope is None:
        raise ArtifactError("CONTENT_SCOPE_REQUIRED")
    if content_scope:
        store = store.register_scope(content_scope)
    try:
        connection = await asyncpg.connect(database_url)
        try:
            snapshot = (await read_formal_snapshot(connection, scope_type=scope_type, owner_oem_id=owner_oem_id, include_country_index=True,
                         **({"country_code": country_code, "feature_codes": feature_codes} if projection != "legacy" else {}))
                        if content_scope else await read_formal_snapshot(connection))
            if content_scope:
                snapshot = restrict_snapshot(snapshot, country_code=country_code, feature_codes=feature_codes or [],
                                             scope_type=scope_type, owner_oem_id=owner_oem_id)
        finally:
            await connection.close()
    except Exception as error:
        try:
            observed_revision = await _revision(database_url)
        except Exception:
            raise error
        await asyncio.to_thread(store.record_failure, observed_revision, error)
        raise

    # The blocking write runs outside the event loop; each revision check uses
    # a new committed read, not the older MVCC snapshot used for row extraction.
    return await asyncio.to_thread(
        store.publish, snapshot,
        current_revision=lambda: asyncio.run(_revision(database_url)),
    )


async def reconcile_once(database_url: str, artifact_dir: Path) -> bool:
    """Refresh the offline root and each explicitly seeded, verified scope."""
    formal_revision = await _revision(database_url)
    root = ArtifactStore(artifact_dir)
    targets = [(root, {})]
    # Legacy remains the default. New projections are reconciled only after
    # an explicit builder has registered a scope; HTTP never seeds a target.
    for projection in PROJECTIONS:
        projected_root = root.for_projection(projection)
        directories = {p.parent for pattern in ('*/current.json', '*/scope.json')
                       for p in (projected_root.root / 'scopes').glob(pattern)}
        for directory in sorted(directories):
            store = ArtifactStore(directory, projection=projection)
            try:
                descriptor = directory / 'scope.json'
                if descriptor.exists():
                    scope = json.loads(descriptor.read_text(encoding='utf-8'))
                else:
                    manifest = await asyncio.to_thread(store.current_manifest)
                    scope = manifest['contentScope']
                if projected_root.scoped(scope).root != store.root:
                    continue
                # Do not silently narrow the identity, mark it READY, or retry a
                # retired RT bulk target after every formal revision change.
                if 'REALTIME_TARIFF' in scope['featureCodes']:
                    continue
                targets.append((store, dict(country_code=scope['countryCode'],
                    feature_codes=scope['featureCodes'], scope_type=scope['scopeType'],
                    owner_oem_id=scope['ownerOemId'],
                    **({'projection': projection} if projection != 'legacy' else {}))))
            except (ArtifactError, OSError, ValueError, KeyError, TypeError):
                continue
    changed = False
    first_error = None
    for store, scope_args in targets:
        state = await asyncio.to_thread(store.status, formal_revision)
        if state['status'] == 'READY' or state['error'] == 'ARTIFACT_STORE_INVALID':
            continue
        try:
            await build(database_url, artifact_dir, **scope_args)
            changed = True
        except Exception as error:
            first_error = first_error or error
    if first_error is not None:
        raise first_error
    return changed


def register_desktop_scopes(artifact_dir: Path) -> None:
    store = ArtifactStore(artifact_dir).for_projection("business-1")
    for country in DESKTOP_COUNTRIES:
        store.register_scope({"countryCode": country, "scopeType": "GLOBAL", "ownerOemId": None,
                              "featureCodes": list(DESKTOP_FEATURES)})


async def auto_build_loop(database_url: str, artifact_dir: Path, stop: asyncio.Event,
                          *, interval_seconds: float = 5.0) -> None:
    """Reconcile committed changes in dev/staging; failures remain visible and retryable."""
    while not stop.is_set():
        try:
            await asyncio.to_thread(register_desktop_scopes, artifact_dir)
            await reconcile_once(database_url, artifact_dir)
        except asyncio.CancelledError:
            raise
        except Exception:
            # build() records a revision-scoped failure. A later pass can retry.
            pass
        try:
            await asyncio.wait_for(stop.wait(), timeout=interval_seconds)
        except TimeoutError:
            pass


def main() -> None:
    parser = argparse.ArgumentParser(description="Build one GLOBAL formal catalog artifact")
    parser.add_argument("--artifact-dir", type=Path, required=True)
    parser.add_argument("--country-code")
    parser.add_argument("--feature-code", action="append")
    parser.add_argument("--scope-type", choices=["GLOBAL", "OEM"], default="GLOBAL")
    parser.add_argument("--owner-oem-id")
    parser.add_argument("--projection", choices=PROJECTIONS, default="legacy")
    args = parser.parse_args()
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        parser.error("DATABASE_URL is required; credentials are not accepted as CLI arguments")
    if not args.artifact_dir.is_absolute():
        parser.error("--artifact-dir must be an absolute path")
    manifest = asyncio.run(build(database_url, args.artifact_dir, country_code=args.country_code, feature_codes=args.feature_code,
                                 scope_type=args.scope_type, owner_oem_id=args.owner_oem_id, projection=args.projection))
    print(json.dumps({"packageId": manifest["packageId"],
                      "formalRevision": manifest["formalRevision"],
                      "chunkCount": len(manifest["chunks"])}, ensure_ascii=False))


if __name__ == "__main__":
    main()
