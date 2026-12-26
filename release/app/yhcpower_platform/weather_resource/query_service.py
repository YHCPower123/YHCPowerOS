"""Application reads: explicit current GEO navigation plus exact formal weather values."""
from __future__ import annotations
from fastapi import HTTPException
import asyncio
from concurrent.futures import ThreadPoolExecutor
import json

def canonical_metadata(row):
    return json.dumps({k:v for k,v in row.items() if k != "resourceVersion"},sort_keys=True,separators=(",",":"),ensure_ascii=False,allow_nan=False)
from ..catalog_runtime.region_scope import scope_regions
from .models import FIELDS,UNITS
from .repository import PostgresWeatherRepository


# One bounded I/O executor per process, shared across requests. No data cache.
_ARTIFACT_READS = ThreadPoolExecutor(max_workers=8, thread_name_prefix='weather-file-read')

class WeatherQueryService:
    def __init__(self,repository,artifact_store,geo_service):
        self.repository,self.artifact_store,self.geo_service=repository,artifact_store,geo_service
        self._kept_descriptors={}

    def keeps_published_reads(self):
        return isinstance(self.repository,PostgresWeatherRepository) and self.geo_service.keeps_published_reads()

    async def publication_revisions(self):
        """Everything this service shows changes only together with one of the two."""
        return await self.repository.revision(),await self.geo_service.current_publication_revision()

    async def head(self,country_code,relation_month,year):
        # Both revisions are GLOBAL invalidation signals, not per-country deltas.
        # No national GEO/options, weather metadata or annual artifact is read.
        weather_before=await self.repository.revision()
        geo_before=await self.geo_service.current_publication_revision()
        if (type(weather_before) is not int or weather_before<0 or type(geo_before) is not int or geo_before<0):
            raise RuntimeError('weather head revision is unavailable')
        if weather_before!=await self.repository.revision() or geo_before!=await self.geo_service.current_publication_revision():
            raise HTTPException(409,detail='WEATHER_RESOURCE_REVISION_CHANGED')
        return {'contractVersion':'1.0.0','countryCode':country_code,'sourceYear':year,
                'relationBusinessMonth':relation_month,'scope':{'scopeType':'GLOBAL','ownerOemId':None},
                'revisionKind':'GLOBAL_INVALIDATION','weatherRevision':weather_before,'geoFormalRevision':geo_before}

    async def options(self,country_code: str,relation_month: str):
        geo=await self.geo_service.list_published_geo_options(country_code,relation_month+"-01T00:00:00Z",business_month=relation_month,include_current_bindings=True)
        resources=await self._descriptors(country_code)
        current_ids={r["regionObjectId"] for r in geo["regions"]}
        return {"countryCode":country_code,"status":geo["status"],"relationBusinessMonth":relation_month,
                "countries":geo.get("countries",[]),"regions":geo["regions"],"priceAreas":geo["priceAreas"],
                "currentPriceAreaBindings":geo["currentPriceAreaBindings"],
                "resources":[r for r in resources if r["regionObjectId"] in current_ids],
                "fields":[{"code":f,"unit":UNITS[f]} for f in FIELDS],"revision":await self.repository.revision()}

    async def _descriptors(self, country_code):
        # Formal rows only change together with the weather revision.
        revision = await self.repository.revision()
        kept = self._kept_descriptors.get(country_code)
        if kept is not None and kept[0] == revision:
            return kept[1]
        rows = await self.repository.list_descriptors(country_code)
        if revision == await self.repository.revision():
            self._kept_descriptors[country_code] = (revision, rows)
        return rows

    async def admin_options(self, country_code: str, relation_month: str, *, provinces_only: bool = False,
                            province_object_id: str | None = None):
        options = await self.options(country_code, relation_month)
        years = sorted({resource["year"] for resource in options["resources"]}, reverse=True)
        regions = scope_regions(options["regions"], provinces_only=provinces_only, province_object_id=province_object_id)
        region_indexes = {region["regionObjectId"]: index for index, region in enumerate(regions)}
        return {
            "countryCode": country_code,
            "relationBusinessMonth": relation_month,
            "countries": [
                {"countryCode": country["countryCode"], "displayName": country["displayName"]}
                for country in options["countries"]
            ],
            "regions": [
                [region["regionObjectId"], region_indexes.get(region["parentRegionObjectId"]),
                 region["regionCode"], region["displayName"], region["level"]]
                for region in regions
            ],
            "years": years,
            "resources": [
                [region_indexes[resource["regionObjectId"]], resource["year"], resource["resourceVersion"]]
                for resource in options["resources"] if resource["regionObjectId"] in region_indexes
            ],
        }

    async def navigation(self,country_code,relation_month,province_object_id,price_area_object_id):
        return await self.geo_service.resource_price_area_navigation(country_code=country_code,business_month=relation_month,
            province_object_id=province_object_id,requested_price_area_object_id=price_area_object_id)

    async def _artifact_lengths(self, rows):
        digests = [row['artifactSha256'] for row in rows]
        loop = asyncio.get_running_loop()
        futures = [loop.run_in_executor(_ARTIFACT_READS,self.artifact_store.byte_length,digest) for digest in digests]
        try:
            lengths = await asyncio.gather(*futures)
        except BaseException:
            # Cancel queued work on missing files or a cancelled request.
            # Already-running reads remain bounded by the shared executor.
            for future in futures: future.cancel()
            await asyncio.gather(*futures,return_exceptions=True)
            raise
        return dict(zip(digests,lengths))

    async def distribution(self, country_code, relation_month, year, *, navigation_only=False):
        # A coherent current projection; no historical candidate or other-country fallback.
        before = await self.repository.revision()
        options = await self.options(country_code, relation_month)
        view = {"contractVersion":"1.0.0", "countryCode":country_code, "sourceYear":year,
                "scope":{"scopeType":"GLOBAL","ownerOemId":None}, "revision":before,
                "relationBusinessMonth":relation_month, "regions":options["regions"],
                "resources":[row for row in options["resources"] if row["year"] == year], "fields":options["fields"]}
        if navigation_only:
            # The browser edition reads the metadata of a chosen region on its own.
            if before != await self.repository.revision():
                raise HTTPException(409, detail="WEATHER_RESOURCE_REVISION_CHANGED")
            return view
        current_ids = {row["regionObjectId"] for row in options["regions"]}
        rows = [row for row in await self.repository.list_base_metadata(country_code, year) if row["regionObjectId"] in current_ids]
        sizes = await self._artifact_lengths(rows)
        if before != await self.repository.revision():
            raise HTTPException(409, detail="WEATHER_RESOURCE_REVISION_CHANGED")
        return {**view, "baseResources":rows, "baseMetadataCanonicalJson":{row["regionObjectId"]:canonical_metadata(row) for row in rows},
                "artifactByteLengths":sizes}

    async def exact_metadata(self, country_code, region_object_id, year, resource_version):
        row = await self.repository.get(country_code, region_object_id, year)
        if row is None: raise HTTPException(404, detail="WEATHER_RESOURCE_NOT_PUBLISHED")
        if row["resourceVersion"] != resource_version:
            # A saved project keeps the version it adopted, also after newer climate data was published.
            row = await self.repository.get_superseded(country_code, region_object_id, year, resource_version)
            if row is None: raise HTTPException(409, detail="WEATHER_RESOURCE_VERSION_CHANGED")
        return row

    async def metadata(self, country_code, region_object_id, year, resource_version):
        row = await self.exact_metadata(country_code, region_object_id, year, resource_version)
        return {"contractVersion":"1.0.0", "metadata":row, "canonicalMetadataJson":canonical_metadata(row),
                "artifactByteLength":self.artifact_store.byte_length(row["artifactSha256"])}

    async def annual(self, country_code, region_object_id, year, resource_version):
        row = await self.exact_metadata(country_code, region_object_id, year, resource_version)
        annual = await asyncio.get_running_loop().run_in_executor(_ARTIFACT_READS, self.artifact_store.read, row["artifactSha256"])
        if (annual.location_key, annual.year, annual.level) != (region_object_id, year, row["level"]):
            raise RuntimeError("weather metadata and annual identity disagree")
        data = await asyncio.get_running_loop().run_in_executor(_ARTIFACT_READS, self.artifact_store.read_bytes, row["artifactSha256"])
        return row["artifactSha256"], data

    async def series(self,country_code,region_object_id,year,month,field,resource_version):
        row=await self.repository.get(country_code,region_object_id,year)
        if row is None:raise HTTPException(404,detail="WEATHER_RESOURCE_NOT_PUBLISHED")
        if row["resourceVersion"]!=resource_version:raise HTTPException(409,detail="WEATHER_RESOURCE_VERSION_CHANGED")
        if self.artifact_store is None:raise RuntimeError("weather artifact storage is not configured")
        annual=await asyncio.get_running_loop().run_in_executor(_ARTIFACT_READS, self.artifact_store.read, row["artifactSha256"])
        if (annual.location_key,annual.year,annual.level)!=(region_object_id,year,row["level"]):
            raise RuntimeError("weather formal metadata and annual artifact identity disagree")
        result=await asyncio.get_running_loop().run_in_executor(_ARTIFACT_READS, self.artifact_store.read_month, row["artifactSha256"],month,field)
        keys=("countryCode","regionObjectId","displayName","level","year","resourceVersion","evidenceLevel","aggregationRule","normalizationRule","coordinates","coordinateSource","lstUtcOffsetHours","lstUtcOffsetHoursByField","expectedMembers","expectedLeaves","pvReferenceTilt","pvReferenceTiltSource","pvIrradianceCorrection","pvGenerationReference")
        return {**result,"resource":{k:row[k] for k in keys if k in row},"annualSummary":row["summary"][field],
                "timeProofCount":len(row["proofHashes"]),"boundaryGaps":row.get("boundaryGaps",[])}
