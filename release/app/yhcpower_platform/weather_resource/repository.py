"""Module-owned current weather metadata; immutable annual bytes live in the artifact store."""
from __future__ import annotations
from ..database import connect as pooled_connect

import asyncio
from copy import deepcopy
import hashlib
import json
import re
from typing import Protocol
from uuid import UUID

import asyncpg

from .models import FIELDS


def validate_batch(rows: list[dict], *, country_code: str, year: int, actor_id: str) -> list[dict]:
    if not re.fullmatch(r"[A-Z]{2}", country_code) or type(year) is not int or not 1900 <= year <= 2200:
        raise ValueError("explicit weather country and source year are required")
    UUID(actor_id)
    if not rows:
        raise ValueError("a nonempty weather publication batch is required")
    validated, seen = [], set()
    for original in rows:
        row = deepcopy(original)
        if row.get("countryCode") != country_code or row.get("year") != year:
            raise ValueError("weather publication exceeds its explicit country/year scope")
        identity = str(UUID(row["regionObjectId"]))
        if identity != row["regionObjectId"] or identity in seen:
            raise ValueError("weather region identities must be canonical and unique")
        seen.add(identity)
        UUID(row["regionReleaseId"])
        if row.get("level") not in ("COUNTY", "CITY", "PROVINCE") or not row.get("displayName"):
            raise ValueError("weather level and display identity are required")
        for key in ("artifactSha256", "formalGeoSnapshotSha256", "resourceVersion"):
            if not isinstance(row.get(key), str) or not re.fullmatch(r"[0-9a-f]{64}", row[key]):
                raise ValueError("canonical weather hashes are required")
        if not row.get("proofHashes") or any(not isinstance(h,str) or not re.fullmatch(r"[0-9a-f]{64}",h) for h in row["proofHashes"]):
            raise ValueError("weather proof identities are required")
        if set(row.get("summary", {})) != set(FIELDS) or any(row["summary"][f].get("quality") not in ("BLOCK", "WARNING", "INFO") for f in FIELDS):
            raise ValueError("seven field quality summaries are required")
        if 'pvIrradianceCorrection' in row:
            from .irradiance_correction import validate_correction
            validate_correction(row['pvIrradianceCorrection'])
        if 'pvGenerationReference' in row:
            from .reference_hours import validate_reference
            validate_reference(row['pvGenerationReference'])
            managed=row['pvGenerationReference'];correction=row.get('pvIrradianceCorrection',{})
            if managed['status']=='PUBLISHED' and (correction.get('methodVersion')!='PV_IRRADIANCE_PUBLIC_REFERENCE_V1'
                    or correction.get('ratio')!=managed['correctionRatio']
                    or correction.get('baseline',{}).get('generationHours')!=managed['resourceHours']
                    or correction.get('reference',{}).get('hours')!=managed['hours']
                    or correction.get('reference',{}).get('regionId')!=managed['regionId']):
                raise ValueError('weather reference facts disagree with calibration')

        version = row.pop("resourceVersion")
        body = json.dumps(row, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")
        if hashlib.sha256(body).hexdigest() != version:
            raise ValueError("weather resource version does not match its exact metadata")
        row["resourceVersion"] = version
        validated.append(row)
    return validated


def descriptor(row: dict) -> dict:
    result = {k: row[k] for k in ("regionObjectId", "year", "level", "resourceVersion", "displayName")}
    result["quality"] = "BLOCK" if any(row["summary"][f]["quality"] == "BLOCK" for f in FIELDS) else "WARNING" if any(row["summary"][f]["quality"] == "WARNING" for f in FIELDS) else "INFO"
    return result


class WeatherRepository(Protocol):
    async def get(self, country_code: str, region_object_id: str, year: int) -> dict | None: ...
    async def get_superseded(self, country_code: str, region_object_id: str, year: int, resource_version: str) -> dict | None: ...
    async def list_descriptors(self, country_code: str) -> list[dict]: ...
    async def list_base_metadata(self, country_code: str, year: int) -> list[dict]: ...
    async def list_county_metadata(self, country_code: str, year: int) -> list[dict]: ...
    async def revision(self) -> int: ...
    async def publish_batch(self, rows: list[dict], *, country_code: str, year: int, actor_id: str, expected_catalog_revision: int | None = None, expected_weather_revision: int | None = None) -> int: ...


class InMemoryWeatherRepository:
    """Explicit test dependency; never selected as a normal runtime fallback."""
    def __init__(self):
        self._rows = {}
        self._superseded = {}
        self._revision = 0
        self._catalog_revision = 0
        self._lock = asyncio.Lock()

    async def get(self, country_code, region_object_id, year):
        async with self._lock:
            return deepcopy(self._rows.get((country_code, region_object_id, year)))

    async def get_superseded(self, country_code, region_object_id, year, resource_version):
        async with self._lock:
            return deepcopy(self._superseded.get((country_code, region_object_id, year, resource_version)))

    async def list_descriptors(self, country_code):
        async with self._lock:
            return [descriptor(row) for key, row in sorted(self._rows.items()) if key[0] == country_code]

    async def list_base_metadata(self, country_code, year):
        async with self._lock:
            return [deepcopy(row) for key, row in sorted(self._rows.items()) if key[0] == country_code and key[2] == year and row["level"] in ("PROVINCE", "CITY")]

    async def revision(self):
        return self._revision

    async def list_county_metadata(self, country_code, year):
        async with self._lock:
            return [deepcopy(row) for key,row in sorted(self._rows.items()) if key[0]==country_code and key[2]==year and row['level']=='COUNTY']

    async def publish_batch(self, rows, *, country_code, year, actor_id, expected_catalog_revision=None, expected_weather_revision=None):
        validated = validate_batch(rows, country_code=country_code, year=year, actor_id=actor_id)
        async with self._lock:
            if expected_catalog_revision is not None and expected_catalog_revision!=self._catalog_revision:raise ValueError("GEO_REVISION_CHANGED_BEFORE_PUBLICATION")
            if expected_weather_revision is not None and expected_weather_revision!=self._revision:raise ValueError('WEATHER_REVISION_CHANGED_BEFORE_PUBLICATION')
            changed = any(self._rows.get((country_code,r["regionObjectId"],year)) != r for r in validated)
            if changed:
                for row in validated:
                    old = self._rows.get(key := (country_code, row["regionObjectId"], year))
                    if old and old != row: self._superseded[(*key, old["resourceVersion"])] = old
                self._rows.update({(country_code,r["regionObjectId"],year): r for r in validated})
                self._revision += 1
            return self._revision


class UnavailableWeatherRepository:
    async def get(self, *args): raise RuntimeError("weather storage is not configured")
    async def get_superseded(self, *args): raise RuntimeError("weather storage is not configured")
    async def list_descriptors(self, *args): raise RuntimeError("weather storage is not configured")
    async def list_base_metadata(self, *args): raise RuntimeError("weather storage is not configured")
    async def list_county_metadata(self, *args): raise RuntimeError("weather storage is not configured")
    async def revision(self): raise RuntimeError("weather storage is not configured")
    async def publish_batch(self, *args, **kwargs): raise RuntimeError("weather storage is not configured")


class PostgresWeatherRepository:
    def __init__(self, database_url: str):
        self.database_url = database_url

    async def get(self, country_code, region_object_id, year):
        identity = UUID(region_object_id)
        connection = await pooled_connect(self.database_url)
        try:
            value = await connection.fetchval("SELECT metadata FROM public.weather_resource_current WHERE country_code=$1 AND region_object_id=$2 AND source_year=$3", country_code, identity, year)
            return json.loads(value) if isinstance(value,str) else value
        finally: await connection.close()

    async def get_superseded(self, country_code, region_object_id, year, resource_version):
        connection = await pooled_connect(self.database_url)
        try:
            value = await connection.fetchval("SELECT metadata FROM public.weather_resource_superseded WHERE country_code=$1 AND region_object_id=$2 AND source_year=$3 AND resource_version=$4", country_code, UUID(region_object_id), year, resource_version)
            return json.loads(value) if isinstance(value,str) else value
        finally: await connection.close()

    async def list_descriptors(self, country_code):
        connection = await pooled_connect(self.database_url)
        try:
            # Unpack each metadata value once; the wire descriptor and ordering
            # remain identical to descriptor(), without transferring full rows.
            rows = await connection.fetch("""
                SELECT jsonb_build_object(
                    'regionObjectId',m."regionObjectId",'year',m.year,'level',m.level,
                    'resourceVersion',m."resourceVersion",'displayName',m."displayName",
                    'quality',CASE WHEN q.block THEN 'BLOCK' WHEN q.warning THEN 'WARNING' ELSE 'INFO' END
                ) AS descriptor,
                (jsonb_typeof(m."regionObjectId")='string' AND jsonb_typeof(m.year)='number'
                 AND jsonb_typeof(m.level)='string' AND jsonb_typeof(m."resourceVersion")='string'
                 AND jsonb_typeof(m."displayName")='string' AND q.valid) AS descriptor_valid
                FROM public.weather_resource_current w
                CROSS JOIN LATERAL jsonb_to_record(w.metadata) AS m(
                    "regionObjectId" jsonb,year jsonb,level jsonb,"resourceVersion" jsonb,
                    "displayName" jsonb,summary jsonb)
                CROSS JOIN LATERAL (
                    SELECT bool_or(s.value->>'quality'='BLOCK') AS block,
                           bool_or(s.value->>'quality'='WARNING') AS warning,
                           coalesce(count(*)=cardinality($2::text[]) AND bool_and(
                               jsonb_typeof(s.value)='object' AND s.value ? 'quality'
                               AND s.value->>'quality'=ANY(ARRAY['BLOCK','WARNING','INFO'])),false) AS valid
                    FROM jsonb_each(m.summary) s WHERE s.key=ANY($2::text[])
                ) q
                WHERE w.country_code=$1 ORDER BY w.region_object_id,w.source_year
            """, country_code, list(FIELDS))
            result = []
            for row in rows:
                if row['descriptor_valid'] is not True:
                    raise RuntimeError('weather descriptor metadata is incomplete')
                value = json.loads(row['descriptor']) if isinstance(row['descriptor'],str) else row['descriptor']
                result.append({key:value[key] for key in ('regionObjectId','year','level','resourceVersion','displayName','quality')})
            return result
        finally: await connection.close()

    async def list_base_metadata(self, country_code, year):
        connection = await pooled_connect(self.database_url)
        try:
            rows = await connection.fetch("SELECT metadata FROM public.weather_resource_current WHERE country_code=$1 AND source_year=$2 AND resource_level IN ('PROVINCE','CITY') ORDER BY region_object_id", country_code, year)
            return [json.loads(r["metadata"]) if isinstance(r["metadata"],str) else r["metadata"] for r in rows]
        finally: await connection.close()

    async def revision(self):
        connection = await pooled_connect(self.database_url)
        try: return await connection.fetchval("SELECT revision FROM public.weather_resource_revision WHERE singleton=true")
        finally: await connection.close()

    async def list_county_metadata(self, country_code, year):
        connection=await pooled_connect(self.database_url)
        try:
            rows=await connection.fetch("SELECT metadata FROM public.weather_resource_current WHERE country_code=$1 AND source_year=$2 AND resource_level='COUNTY' ORDER BY region_object_id",country_code,year)
            return [json.loads(r['metadata']) if isinstance(r['metadata'],str) else r['metadata'] for r in rows]
        finally: await connection.close()

    async def publish_batch(self, rows, *, country_code, year, actor_id, expected_catalog_revision=None, expected_weather_revision=None):
        validated = validate_batch(rows, country_code=country_code, year=year, actor_id=actor_id)
        connection = await pooled_connect(self.database_url)
        try:
            async with connection.transaction():
                from ..catalog_runtime.publication_revision import lock_expected_publication_revision
                await lock_expected_publication_revision(connection,expected_catalog_revision)
                revision = await connection.fetchval("SELECT revision FROM public.weather_resource_revision WHERE singleton=true FOR UPDATE")
                if expected_weather_revision is not None and expected_weather_revision!=revision:raise ValueError('WEATHER_REVISION_CHANGED_BEFORE_PUBLICATION')
                existing = await connection.fetch("SELECT region_object_id,resource_version FROM public.weather_resource_current WHERE country_code=$1 AND source_year=$2 AND region_object_id=ANY($3::uuid[])",country_code,year,[UUID(r["regionObjectId"]) for r in validated])
                versions = {str(r["region_object_id"]): r["resource_version"] for r in existing}
                changed = [r for r in validated if versions.get(r["regionObjectId"]) != r["resourceVersion"]]
                if changed:
                    await connection.executemany("""INSERT INTO public.weather_resource_current(country_code,region_object_id,source_year,resource_level,resource_version,artifact_sha256,metadata,updated_by)
                        VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
                        ON CONFLICT(country_code,region_object_id,source_year) DO UPDATE SET resource_level=EXCLUDED.resource_level,resource_version=EXCLUDED.resource_version,artifact_sha256=EXCLUDED.artifact_sha256,metadata=EXCLUDED.metadata,updated_by=EXCLUDED.updated_by,updated_at=clock_timestamp()""",[(country_code,UUID(r["regionObjectId"]),year,r["level"],r["resourceVersion"],r["artifactSha256"],json.dumps(r,ensure_ascii=False,allow_nan=False),UUID(actor_id)) for r in changed])
                    revision = await connection.fetchval("UPDATE public.weather_resource_revision SET revision=revision+1 WHERE singleton=true RETURNING revision")
                return revision
        finally: await connection.close()
