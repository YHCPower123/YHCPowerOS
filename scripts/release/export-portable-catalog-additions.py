"""Export consumer DTOs from the published catalogue. Run in the API container."""
import argparse
import asyncio
import json
import os

from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService
from yhcpower_platform.catalog_runtime.spot_models import compact_spot_record
from yhcpower_platform.data_recognition.models import PROJECTS
from yhcpower_platform.data_recognition.repository import PostgresRecognitionRepository
from yhcpower_platform.data_recognition.service import RecognitionService
from yhcpower_platform.financial_capability.repository import PostgresFinancialRepository
from yhcpower_platform.financial_capability.service import FinancialService
from yhcpower_platform.optimization_plugin.repository import PostgresOptimizationRepository
from yhcpower_platform.optimization_plugin.service import OptimizationService
from yhcpower_platform.load_policy.calendar_presets import anchors
from yhcpower_platform.load_policy.repository import PostgresLoadPolicyRepository
from yhcpower_platform.load_policy.service import LoadPolicyService
from yhcpower_platform.simulation_presets.repository import PostgresSimulationPresetsRepository
from yhcpower_platform.simulation_presets.service import SimulationPresetsService
from yhcpower_platform.simulation_presets.suite_repository import PostgresCoupledParameterSuitesRepository
from yhcpower_platform.simulation_presets.suites import CoupledParameterSuitesService
from yhcpower_platform.scene_methods.repository import PostgresSceneMethodsRepository
from yhcpower_platform.scene_methods.service import SceneMethodsService
from yhcpower_platform.scene_methods.wind_repository import PostgresWindParametersRepository
from yhcpower_platform.proposal_catalog.repository import PostgresProposalCatalogRepository
from yhcpower_platform.proposal_catalog.service import ProposalCatalogService
from yhcpower_platform.system_settings.repository import PostgresSimulationPreviewDefaultsRepository
from yhcpower_platform.system_settings.service import SimulationPreviewDefaultsService


async def export_tariffs(database):
    repository = PostgresCatalogRepository(database)
    service = CatalogService(repository)
    result = {}
    for country in ("CN", "VN"):
        revision = await service.current_publication_revision()
        rules = await service.read_proxy_tariff_rules(country_code=country, region_object_id=None)
        market = await service.read_market_references(country_code=country)
        geo = await service.list_published_geo_options(country, "2026-11-01T00:00:00Z", business_month="2026-11")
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


async def export_plugins(database):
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
    for country in ("CN", "VN"):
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
    import asyncpg
    from yhcpower_platform.scene_methods.wind_repository import content_sha256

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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=("tariffs", "plugins", "templates"))
    args = parser.parse_args()
    database = os.environ.get("DATABASE_URL")
    if not database:
        with open("/proc/1/environ", "rb") as process:
            database = next(entry.split(b"=", 1)[1].decode() for entry in process.read().split(b"\0")
                            if entry.startswith(b"DATABASE_URL="))
    async def templates(database):
        service = ProposalCatalogService(PostgresProposalCatalogRepository(database))
        result = {}
        for country in ("CN", "VN"):
            published = await service.published(country)
            published["companies"] = []
            result[country] = published
        return result

    export = {"tariffs": export_tariffs, "plugins": export_plugins, "templates": templates}
    print(json.dumps(asyncio.run(export[args.kind](database)), ensure_ascii=True, separators=(",", ":")))
