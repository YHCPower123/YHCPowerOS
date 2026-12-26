"""The published base data of this site for its desktop program: python -m yhcpower_platform.desktop_data <folder> <PROVINCE|ALL> CN …

Runs as a process of its own, because it holds a lot in memory for a minute. It writes the small files into the folder
and `files.json`, the list of everything that belongs into the package; the climate files are listed where they lie.
The desktop reads them at its first start (`portable_catalog.rs`, `weather_resource.rs`), later it only fetches changes.
Pictures, 3D files and lessons come along as well (`desktop_content.py`, `site_content.rs`).
"""
from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys

import asyncpg

from .calculation_rules.repository import PostgresCalculationRuleRepository
from .catalog_distribution.artifacts import ArtifactStore
from .catalog_distribution.cli import DESKTOP_FEATURES, build as build_prices
from .catalog_runtime.repository import PostgresCatalogRepository
from .catalog_runtime.service import CatalogService
from .catalog_runtime.spot_models import compact_spot_record
from .data_recognition.models import PROJECTS
from .data_recognition.repository import PostgresRecognitionRepository
from .data_recognition.service import RecognitionService
from .desktop_content import lesson_files, models_files, published_models
from .financial_capability.repository import PostgresFinancialRepository
from .financial_capability.service import FinancialService
from .knowledge.repository import PostgresKnowledgeRepository
from .knowledge.service import KnowledgeService
from .load_policy.calendar_presets import anchors
from .load_policy.repository import PostgresLoadPolicyRepository
from .load_policy.service import LoadPolicyService
from .models3d.repository import PostgresModelRepository
from .models3d.service import Models3dService
from .optimization_plugin.repository import PostgresOptimizationRepository
from .optimization_plugin.service import OptimizationService
from .product_catalog.distribution import configuration_changes, product_changes, scene_changes
from .product_catalog.repository import PostgresProductRepository
from .proposal_catalog.repository import PostgresProposalCatalogRepository
from .proposal_catalog.service import ProposalCatalogService
from .scene_methods.repository import PostgresSceneMethodsRepository
from .scene_methods.service import SceneMethodsService
from .scene_methods.wind_repository import PostgresWindParametersRepository, content_sha256
from .settings import Settings
from .simulation_presets.repository import PostgresSimulationPresetsRepository
from .simulation_presets.service import SimulationPresetsService
from .simulation_presets.suite_repository import PostgresCoupledParameterSuitesRepository
from .simulation_presets.suites import CoupledParameterSuitesService
from .system_settings.repository import PostgresSimulationPreviewDefaultsRepository
from .system_settings.service import SimulationPreviewDefaultsService
from .weather_resource.artifacts import WeatherArtifactStore
from .weather_resource.object_delivery import WeatherObjectSource
from .weather_resource.query_service import WeatherQueryService, canonical_metadata
from .weather_resource.repository import PostgresWeatherRepository

COUNTRIES = {"CN": "中国", "VN": "越南"}  # the ones that the desktop knows (loopback_access.rs)


async def holdings(database: str) -> list[dict]:
    """The countries of this site, and for which of them it has climate data of the provinces and of the districts.
    What the desktop knows but this site does not have is listed as well, so that the page can say so."""
    connection = await asyncpg.connect(database)
    try:
        names = {row["code"]: row["name"] for row in await connection.fetch(
            "SELECT DISTINCT a.region_code AS code,a.display_name AS name FROM public.admin_region a JOIN public.catalog_release r USING(release_id) "
            "WHERE r.status='PUBLISHED' AND a.region_level='COUNTRY'")}
        levels = {(row["country_code"], row["resource_level"]) for row in await connection.fetch(
            "SELECT DISTINCT country_code,resource_level FROM public.weather_resource_current")}
    finally:
        await connection.close()
    return [{"code": code, "name": name, "supported": code in COUNTRIES, "province": code in names and (code, "PROVINCE") in levels,
             "all": code in names and (code, "COUNTY") in levels}
            for code, name in sorted({**COUNTRIES, **names}.items(), key=lambda row: (row[0] != "CN", row[0]))]


async def export_tariffs(database, countries, month):
    repository = PostgresCatalogRepository(database)
    service = CatalogService(repository)
    result = {}
    for country in countries:
        revision = await service.current_publication_revision()
        rules = await service.read_proxy_tariff_rules(country_code=country, region_object_id=None)
        market = await service.read_market_references(country_code=country)
        geo = await service.list_published_geo_options(country, f"{month}-01T00:00:00Z", business_month=month)
        mechanisms = {}
        for region in geo["regions"]:
            if region["level"] == "PROVINCE":
                region_id = region["regionObjectId"]
                mechanisms[region_id] = await service.read_mechanism(country_code=country, region_object_id=region_id)
        rows = await repository.list_spot_months(country_code=country)
        spot = []
        for row in rows:
            data = row["data"]
            exact = await repository.list_spot_months(
                country_code=country, node_id=data["nodeId"], month=data["billingPeriod"], include_hourly=True,
            )
            if len(exact) != 1 or exact[0]["release"]["releaseId"] != row["release"]["releaseId"]:
                raise RuntimeError("spot release changed")
            spot.append(compact_spot_record(service._spot_consumer_record(exact[0])))
        if await service.current_publication_revision() != revision:
            raise RuntimeError("catalogue revision changed")
        result[country] = dict(formalRevision=revision, spot=spot, rules=rules,
                               mechanisms=mechanisms, marketReferences=market)
    return result


async def export_plugins(database, countries):
    financial = FinancialService(PostgresFinancialRepository(database))
    optimization = OptimizationService(PostgresOptimizationRepository(database))
    recognition = RecognitionService(PostgresRecognitionRepository(database))
    load = LoadPolicyService(PostgresLoadPolicyRepository(database))
    preset_repository = PostgresSimulationPresetsRepository(database)
    presets = SimulationPresetsService(preset_repository)
    suites = CoupledParameterSuitesService(PostgresCoupledParameterSuitesRepository(preset_repository), None)
    scene_methods = SceneMethodsService(PostgresSceneMethodsRepository(database), None)
    wind_parameters = PostgresWindParametersRepository(database)
    defaults = SimulationPreviewDefaultsService(PostgresSimulationPreviewDefaultsRepository(database))
    preview = [await defaults.get(model) for model in ("PV", "STORAGE", "WIND", "CHARGING", "DIESEL")]
    result = {}
    for country in countries:
        snapshots = []
        for category in ("CABLE_LOSS_PROFILE", "PV_FORMAL_DEFAULTS", "COUPLED_SIMULATION_PROFILE"):
            for project in PROJECTS:
                current = await presets.current(country, category, project)
                if current["status"] != "PUBLISHED":
                    continue
                dependencies = set()
                if category == "PV_FORMAL_DEFAULTS":
                    for row in current["items"]:
                        parameters = row["configuration"]["parameters"]
                        for segment in parameters["includedCableSegments"]:
                            key = "baselineDcProfileReleaseId" if segment == "DC" else "baselineAcProfileReleaseId"
                            dependencies.add(parameters[key])
                snapshots.append(dict(snapshot=current, dependencies=[
                    await presets.history(country, "CABLE_LOSS_PROFILE", release)
                    for release in sorted(dependencies)
                ]))
        wind = await change_snapshot(wind_parameters, country, "windRevision")
        await restore_wind_projection(database, country, wind)
        result[country] = dict(
            financial=await financial.current(country),
            optimization=await optimization.current(country),
            recognition={project: await recognition.current(country, project) for project in PROJECTS},
            presets=snapshots,
            suites={project: await suites.current(country, project) for project in PROJECTS},
            load=dict(current=await load.current(country), configurations=await load.configurations(country)),
            loadCalendars={year: await load.calendar_preset(country, int(year)) for year in anchors()} if country == 'CN' else {},
            sceneMethods=await change_snapshot(scene_methods, country, "methodRevision"),
            windParameters=wind,
            previewDefaults=preview if country == "CN" else [],
        )
    return result


async def restore_wind_projection(database, country, snapshot):
    # Older API builds omit the 000077/000078 columns from the DTO. Restore
    # published fields only and require the original version digest afterwards.
    connection = await asyncpg.connect(database)
    try:
        rows = await connection.fetch("""
            SELECT s.parameter_id, s.configuration_version::text, s.content_sha256,
                   p.reference_region_name, p.reference_hours::text, p.reference_statistics_year,
                   p.reference_precision, p.reference_hours_range, p.reference_range_source
            FROM wind_parameter_state s JOIN wind_regional_parameter p USING(country_code,parameter_id)
            WHERE s.country_code=$1 AND p.projection='PUBLISHED'
        """, country)
    finally:
        await connection.close()
    rows = {row["parameter_id"]: row for row in rows}
    fields = {"referenceRegionName": "reference_region_name", "referenceHours": "reference_hours",
              "referenceStatisticsYear": "reference_statistics_year", "referencePrecision": "reference_precision",
              "referenceHoursRange": "reference_hours_range", "referenceRangeSource": "reference_range_source"}
    for change in snapshot["rows"]:
        record = change["record"]
        if record is None:
            continue
        if record["configuration"]["kind"] == "REGIONAL":
            row = rows[change["parameterId"]]
            if (record["configurationVersion"], record["contentSha256"]) != (
                row["configuration_version"], row["content_sha256"],
            ):
                raise RuntimeError("wind release changed")
            record["configuration"].update({key: row[column] for key, column in fields.items() if row[column] is not None})
        if content_sha256(record["configuration"]) != record["contentSha256"]:
            raise RuntimeError(f"wind content hash mismatch: {change['parameterId']}")


async def change_snapshot(service, country, revision_key):
    head = await service.head(country)
    target = head[revision_key]
    after = 0
    items = []
    while after < target:
        page = await service.changes(country, after, target, 200)
        items.extend(page["items"])
        if page["nextRevision"] <= after:
            raise RuntimeError("published change cursor did not advance")
        after = page["nextRevision"]
    if after != target or await service.head(country) != head:
        raise RuntimeError("published change stream changed")
    return {"head": head, "rows": items}


async def export_templates(database, countries):
    service = ProposalCatalogService(PostgresProposalCatalogRepository(database))
    return {country: {**await service.published(country), "companies": []} for country in countries}


async def all_changes(read) -> dict:
    items, after = [], 0
    while True:
        page = await read(after)
        items += page["items"]
        if not page["hasMore"]:
            return {**page, "items": items}
        after = page["nextRevision"]


async def export_products(database):
    repository = PostgresProductRepository(database)
    products = await all_changes(repository.changes)
    scenes = await repository.scene_changes(0)
    configurations = await all_changes(repository.scene_configuration_changes)
    return {"productRevision": products["revision"], "sceneRevision": scenes["revision"],
            "items": product_changes(products)["items"], "scenes": scene_changes(scenes)["items"],
            "references": [row["reference"] for row in await repository.scenes(admin=True)],
            "configurations": configuration_changes(configurations)["items"]}


async def prices(database, artifacts: Path, country: str) -> Path:
    """The folder of the newest price package, the same one that signed-in desktops fetch."""
    store = ArtifactStore(artifacts).for_projection("business-1").scoped(
        {"countryCode": country, "scopeType": "GLOBAL", "ownerOemId": None, "featureCodes": sorted(DESKTOP_FEATURES)})
    connection = await asyncpg.connect(database)
    try:
        revision = await connection.fetchval("SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true")
    finally:
        await connection.close()
    if store.status(revision)["status"] != "READY":
        await build_prices(database, artifacts, country_code=country, feature_codes=list(DESKTOP_FEATURES), projection="business-1")
    return store.root / store.current_manifest()["packageId"]


async def climate(database, settings: Settings, country: str, level: str, month: str) -> tuple[dict, WeatherArtifactStore]:
    """The description of the newest climate data of a country, and where the files of its hours lie."""
    source = settings.weather_object_manifest_path and WeatherObjectSource(
        settings.weather_object_manifest_path, settings.weather_object_manifest_sha256, settings.weather_object_origin)
    repository = PostgresWeatherRepository(database)
    store = WeatherArtifactStore(settings.catalog_artifact_dir / "weather-resource" / "annual", object_source=source)
    service = WeatherQueryService(repository, store, CatalogService(PostgresCatalogRepository(database)))
    year = max(row["year"] for row in (await service.options(country, month))["resources"])
    manifest = await service.distribution(country, month, year)
    rows, sizes = manifest["baseResources"], manifest["artifactByteLengths"]
    if level == "ALL":
        current = {row["regionObjectId"] for row in manifest["regions"]}
        counties = [row for row in await repository.list_county_metadata(country, year) if row["regionObjectId"] in current]
        rows += counties
        sizes.update({row["artifactSha256"]: store.byte_length(row["artifactSha256"]) for row in counties})
        manifest["baseMetadataCanonicalJson"].update({row["regionObjectId"]: canonical_metadata(row) for row in counties})
    if await repository.revision() != manifest["revision"]:
        raise RuntimeError("climate data changed")
    return manifest, store


def digest(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


async def export(settings: Settings, origin: str, folder: Path, level: str, countries: list[str], progress=lambda done, total: None) -> dict[str, Path]:
    """Every file of the base data by its name below `catalog`."""
    database, artifacts = settings.database_url.get_secret_value(), settings.catalog_artifact_dir
    month = (datetime.now(timezone.utc) + timedelta(hours=8)).strftime("%Y-%m")
    files, digests, described, hours = {}, {}, [], {}

    def keep(name: str, value) -> None:
        content = value if isinstance(value, bytes) else json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        files[name], digests[name] = folder / name, digest(content)
        files[name].parent.mkdir(parents=True, exist_ok=True)
        files[name].write_bytes(content)

    for country in countries:
        tariff = await prices(database, artifacts, country)
        for name in ("manifest.json", *(chunk["chunkId"] for chunk in json.loads((tariff / "manifest.json").read_bytes())["chunks"])):
            keep(f"tariff/{country}/{name}", (tariff / name).read_bytes())
        manifest, store = await climate(database, settings, country, level, month)
        keep(f"weather/{country}.json", manifest)
        hours.update({row["artifactSha256"]: store for row in manifest["baseResources"]})
        described.append({"countryCode": country, "tariffManifestSha256": digests[f"tariff/{country}/manifest.json"],
                          "weatherManifestSha256": digests[f"weather/{country}.json"]})
    keep("knowledge-public.json", await KnowledgeService(PostgresKnowledgeRepository(database)).snapshot(False))
    keep("products.json", await export_products(database))
    keep("additions.json", {"environment": settings.environment, "tariffs": await export_tariffs(database, countries, month),
                            "plugins": await export_plugins(database, countries), "proposal_templates": await export_templates(database, countries)})
    with ThreadPoolExecutor(8) as pool:  # Compares each file with its name and gets what is only in the object storage.
        for done, name in enumerate(pool.map(lambda row: row[1].read_bytes(row[0]) and row[0], hours.items()), 1):
            files[f"weather/annual/{name}.json.gz"] = hours[name].root / f"{name}.json.gz"
            if done % 20 == 0 or done == len(hours):
                progress(done, len(hours))
    keep("manifest.json", {"origin": origin, "knowledgeSha256": digests["knowledge-public.json"], "productsSha256": digests["products.json"],
                           "additionsSha256": digests["additions.json"], "countries": described})
    return files


async def content(settings: Settings, folder: Path) -> dict[str, Path]:
    """What the pages show, by its name below `content`: product pictures, 3D files, and the free articles with theirs."""
    database = settings.database_url.get_secret_value()
    models3d = Models3dService(PostgresCalculationRuleRepository(database), PostgresModelRepository(database))
    knowledge = KnowledgeService(PostgresKnowledgeRepository(database))
    knowledge.models3d = models3d
    snapshot = await knowledge.snapshot(True)
    current, published = await published_models(models3d)
    written = {"models-3d/current.json": json.dumps(current, ensure_ascii=False).encode(), **published}
    if snapshot["cards"]:
        written["knowledge-basic.json"] = json.dumps(snapshot, ensure_ascii=False).encode()
    for name, data in written.items():
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        (folder / name).write_bytes(data)
    return {**models_files(), **lesson_files(snapshot), **{name: folder / name for name in written}}


async def main(folder: Path, level: str, countries: list[str]) -> None:
    from . import site_identity
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    settings = Settings.from_environment()
    data = await export(settings, site_identity.ORIGIN, folder / "catalog", level, countries, lambda done, total: print(done, total, flush=True))
    files = {**{f"catalog/{name}": path for name, path in data.items()},
             **{f"content/{name}": path for name, path in (await content(settings, folder / "content")).items()}}
    (folder / "files.json").write_text(json.dumps({name: str(path) for name, path in files.items()}), encoding="utf-8")


if __name__ == "__main__":
    asyncio.run(main(Path(sys.argv[1]), sys.argv[2], sys.argv[3:]))
