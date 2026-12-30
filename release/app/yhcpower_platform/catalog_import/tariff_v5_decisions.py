"""Administrator choices for disputed V5 proxy-tariff business keys.

The source candidate stays immutable. Each confirmed choice makes a new,
release-pinned v3 record for exactly one business key; no province-wide write.
"""

from __future__ import annotations
from ..database import connect as pooled_connect

from dataclasses import replace
from datetime import datetime, timezone
from decimal import Decimal
import json
from typing import Any
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5
from zoneinfo import ZoneInfo

import asyncpg
from fastapi import APIRouter, Depends, Header, Query
from ..catalog_access import CatalogAccessGate
from pydantic import BaseModel, ConfigDict, Field

from ..catalog_runtime.models import CatalogRuntimeError
from .tariff_v5_publication import SourceKeyGroup, partition_source_rows, project_key_values


V5_SOURCE_VERSION = "V5-20260925"
V5_WORKBOOK_SHA256 = "36c5e25705cae33b2ef87d3c77e6007b854095cf45140181448ef3b2442c0724"


def _error(code: str, message: str, status: int = 422) -> CatalogRuntimeError:
    return CatalogRuntimeError(code, message, status_code=status)


def _month_bounds(value: str) -> tuple[datetime, datetime]:
    year, month = map(int, value.split("-"))
    following = (year + 1, 1) if month == 12 else (year, month + 1)
    local = ZoneInfo("Asia/Shanghai")
    return (datetime(year, month, 1, tzinfo=local).astimezone(timezone.utc),
            datetime(*following, 1, tzinfo=local).astimezone(timezone.utc))


def _source_groups(payload: dict[str, Any]) -> tuple[dict[str, SourceKeyGroup], dict[str, dict[str, Any]]]:
    mapped_rows = payload.get("rows") or []
    if not isinstance(mapped_rows, list):
        raise _error("V5_SOURCE_INVALID", "The frozen V5 candidate has no row collection.")
    raw_rows, components, mapped_by_key = [], [], {}
    for mapped in mapped_rows:
        if not isinstance(mapped, dict) or not isinstance(mapped.get("sourceRecord"), dict):
            raise _error("V5_SOURCE_INVALID", "A source row cannot be reconstructed from the V5 candidate.")
        raw = mapped["sourceRecord"]
        if mapped.get("rowKey") != raw.get("row_key"):
            raise _error("V5_SOURCE_INVALID", "A V5 row identity differs from its immutable source.")
        raw_rows.append(raw)
        mapped_by_key[raw["row_key"]] = mapped
        components.extend(mapped.get("componentSourceRows") or [])
    return partition_source_rows(raw_rows, components), mapped_by_key


def _decision_item(group: SourceKeyGroup, mapped_by_key: dict[str, dict[str, Any]],
                   revision: int, published_row_key: str | None) -> dict[str, Any]:
    first = mapped_by_key[group.source_rows[0]["row_key"]]
    return {
        "businessKey": group.business_key,
        "billingPeriod": first["billingPeriod"],
        "priceAreaCode": first["priceAreaCode"],
        "priceAreaName": first["priceAreaName"],
        "mainPriceConflict": group.selected_row is None,
        "pendingComponentCodes": list(group.pending_component_codes),
        "publicationRevision": revision,
        "publishedRowKey": published_row_key,
        "rowOptions": [{
            "rowKey": row["row_key"], "sourceLocator": row["source_locator"],
            "pricesCnyPerKwh": mapped_by_key[row["row_key"]]["pricesCnyPerKwh"],
            "capacityPriceCnyPerKvaMonth": mapped_by_key[row["row_key"]]["capacityPriceCnyPerKvaMonth"],
            "demandPriceCnyPerKwMonth": mapped_by_key[row["row_key"]]["demandPriceCnyPerKwMonth"],
            "priceComponent": mapped_by_key[row["row_key"]]["priceComponent"],
            "gridZone": mapped_by_key[row["row_key"]]["gridZone"],
        } for row in group.source_rows],
        "componentOptions": {
            code: [{"index": index, "rowKey": option["row_key"],
                    "energyPrice": option["price_cny_kwh"], "sourceLocator": option["source_locator"]}
                   for index, option in enumerate(group.component_options[code])]
            for code in group.pending_component_codes
        },
    }


def _select_values(group: SourceKeyGroup, selected_row_key: str | None,
                   component_choices: dict[str, int]) -> tuple[dict[str, str], dict[str, Any], list[tuple[str, int, dict[str, str]]]]:
    if group.selected_row is None:
        selected = next((row for row in group.source_rows if row["row_key"] == selected_row_key), None)
        if selected is None:
            raise _error("V5_ROW_CHOICE_REQUIRED", "Choose one source row for the disputed main price.")
    else:
        selected = group.selected_row
        if selected_row_key not in (None, selected["row_key"]):
            raise _error("V5_ROW_CHOICE_INVALID", "This key has a determined main price; the row cannot be changed here.")
    if not component_choices and group.selected_row is not None:
        raise _error("V5_COMPONENT_CHOICE_REQUIRED", "Choose at least one disputed component value.")
    if any(code not in group.pending_component_codes for code in component_choices):
        raise _error("V5_COMPONENT_CHOICE_INVALID", "Only disputed component codes may be selected.")
    chosen: list[tuple[str, int, dict[str, str]]] = []
    clear = dict(group.clear_components)
    for code, ordinal in component_choices.items():
        if not isinstance(ordinal, int) or isinstance(ordinal, bool) or not 0 <= ordinal < len(group.component_options[code]):
            raise _error("V5_COMPONENT_CHOICE_INVALID", "The selected component source option does not exist.")
        option = group.component_options[code][ordinal]
        if option["price_cny_kwh"] == "":
            raise _error("V5_COMPONENT_CHOICE_INVALID", "A disputed component must use an explicit source value.")
        clear[code] = option["price_cny_kwh"]
        chosen.append((code, ordinal, option))
    selected_group = replace(group, selected_row=selected, clear_components=clear,
                             pending_component_codes=tuple(code for code in group.pending_component_codes
                                                           if code not in component_choices))
    return selected, project_key_values(selected_group), chosen


class V5TariffDecisionService:
    def __init__(self, database_url: str, *, allowed_database: str = "yhcpower_rebuild_dev") -> None:
        self.database_url = database_url
        self.allowed_database = allowed_database

    async def _candidate(self, connection: asyncpg.Connection, candidate_id: str, *, lock: bool = False) -> dict[str, Any]:
        row = await connection.fetchrow(
            "SELECT candidate_id,province_code,source_version,source_sha256,candidate_status,revision,raw_payload "
            "FROM catalog_import_candidate WHERE candidate_id=$1::uuid" + (" FOR UPDATE" if lock else ""),
            candidate_id,
        )
        if row is None:
            raise _error("NO_EFFECTIVE_RELEASE", "The V5 province candidate does not exist.", 404)
        if (row["source_version"] != V5_SOURCE_VERSION or row["source_sha256"] != V5_WORKBOOK_SHA256
                or row["candidate_status"] != "ACTIVE"):
            raise _error("V5_CANDIDATE_CHANGED", "The selected candidate is not the active frozen V5 source.", 409)
        candidate = dict(row)
        if isinstance(candidate["raw_payload"], str):
            candidate["raw_payload"] = json.loads(candidate["raw_payload"])
        return candidate

    async def list_choices(self, candidate_id: str, *, page: int, page_size: int,
                           year: int | None, month: int | None) -> dict[str, Any]:
        connection = await pooled_connect(self.database_url)
        try:
            async with connection.transaction(readonly=True, isolation="repeatable_read"):
                candidate = await self._candidate(connection, candidate_id)
                groups, mapped = _source_groups(candidate["raw_payload"])
                published = {row["business_key"]: row for row in await connection.fetch(
                    "SELECT DISTINCT ON (business_key) business_key,publication_revision,selected_row_key,pending_component_codes "
                    "FROM proxy_tariff_v5_key_publication WHERE candidate_id=$1::uuid "
                    "ORDER BY business_key,publication_revision DESC", candidate_id)}
                disputed = []
                for group in groups.values():
                    current = published.get(group.business_key)
                    if current is None and (group.selected_row is None or group.pending_component_codes):
                        disputed.append(group)
                    elif current is not None and current["pending_component_codes"]:
                        published_row = next((row for row in group.source_rows
                                              if row["row_key"] == current["selected_row_key"]), None)
                        if published_row is None:
                            raise _error("V5_SOURCE_CHANGED", "A published source row is absent from the frozen candidate.", 409)
                        disputed.append(replace(group, selected_row=published_row,
                                                pending_component_codes=tuple(current["pending_component_codes"])))
                disputed.sort(key=lambda group: (mapped[group.source_rows[0]["row_key"]]["billingPeriod"],
                                                 mapped[group.source_rows[0]["row_key"]]["priceAreaName"],
                                                 group.business_key))
                if year is not None:
                    disputed = [group for group in disputed if mapped[group.source_rows[0]["row_key"]]["billingPeriod"].startswith(f"{year:04d}-")]
                if month is not None:
                    disputed = [group for group in disputed if mapped[group.source_rows[0]["row_key"]]["billingPeriod"].endswith(f"-{month:02d}")]
                total = len(disputed)
                selected = disputed[(page - 1) * page_size:page * page_size]
                return {"candidateId": candidate_id, "candidateRevision": candidate["revision"],
                        "page": page, "pageSize": page_size, "total": total,
                        "items": [_decision_item(group, mapped,
                                                 published[group.business_key]["publication_revision"]
                                                 if group.business_key in published else 0,
                                                 published[group.business_key]["selected_row_key"]
                                                 if group.business_key in published else None)
                                  for group in selected]}
        finally:
            await connection.close()


    async def publish_choice(self, candidate_id: str, *, candidate_revision: int, business_key: str,
                             expected_publication_revision: int, selected_row_key: str | None,
                             component_choices: dict[str, int], actor_id: str) -> dict[str, Any]:
        connection = await pooled_connect(self.database_url)
        try:
            if await connection.fetchval("SELECT current_database()") != self.allowed_database:
                raise _error("V5_DEV_ONLY", "This decision endpoint is enabled only for the local development catalog.", 403)
            async with connection.transaction():
                await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
                                         f"V5-TARIFF-KEY:{business_key}")
                candidate = await self._candidate(connection, candidate_id, lock=True)
                if candidate["revision"] != candidate_revision:
                    raise _error("V5_CANDIDATE_CHANGED", "The province source revision changed; refresh before publishing.", 409)
                groups, mapped = _source_groups(candidate["raw_payload"])
                group = groups.get(business_key)
                if group is None or not (group.selected_row is None or group.pending_component_codes):
                    raise _error("V5_KEY_NOT_DISPUTED", "This business key is not an active V5 dispute.", 404)
                previous = await connection.fetchrow(
                    "SELECT p.publication_revision,p.release_id,p.selected_row_key,p.pending_component_codes,r.object_id FROM proxy_tariff_v5_key_publication p "
                    "JOIN catalog_release r USING(release_id) WHERE p.candidate_id=$1::uuid AND p.business_key=$2 "
                    "ORDER BY p.publication_revision DESC LIMIT 1", candidate_id, business_key)
                current_revision = 0 if previous is None else previous["publication_revision"]
                if current_revision != expected_publication_revision:
                    raise _error("V5_PUBLICATION_CHANGED", "This key was published while you were reviewing it; refresh first.", 409)
                if previous is not None:
                    if not previous["pending_component_codes"]:
                        raise _error("V5_KEY_ALREADY_RESOLVED", "All source disputes for this key are already resolved.", 409)
                    previous_row = next((row for row in group.source_rows
                                         if row["row_key"] == previous["selected_row_key"]), None)
                    if previous_row is None:
                        raise _error("V5_SOURCE_CHANGED", "The published source row is absent from the frozen candidate.", 409)
                    existing_components = await connection.fetch(
                        "SELECT component_code,energy_price FROM proxy_tariff_component_v3 WHERE release_id=$1",
                        previous["release_id"])
                    group = replace(group, selected_row=previous_row,
                                    clear_components={item["component_code"]: str(item["energy_price"])
                                                      for item in existing_components},
                                    pending_component_codes=tuple(previous["pending_component_codes"]))
                selected, values, chosen = _select_values(group, selected_row_key, component_choices)
                row = mapped[selected["row_key"]]
                start, end = _month_bounds(row["billingPeriod"])
                area_rows = await connection.fetch(
                    "SELECT r.release_id,r.object_id,r.version FROM price_area a JOIN catalog_release r USING(release_id) "
                    "WHERE a.price_area_code=$1 AND r.status='PUBLISHED' AND r.valid_from<=$2 "
                    "AND (r.valid_to IS NULL OR $2<r.valid_to) ORDER BY r.version DESC",
                    row["priceAreaCode"], start)
                if not area_rows:
                    raise _error("V5_AREA_NOT_PUBLISHED", "No approved actual price area covers this billing month.", 409)
                area = area_rows[0]
                if any(item["object_id"] != area["object_id"] for item in area_rows):
                    raise _error("V5_AREA_AMBIGUOUS", "Multiple actual price-area objects cover this month.", 409)
                if str(area["object_id"]) != row["priceAreaObjectId"]:
                    raise _error("V5_AREA_CHANGED", "The frozen source points to a different actual price-area identity.", 409)
                province_prefix = str(candidate["province_code"])[-2:]
                bindings = await connection.fetch(
                    "SELECT b.price_area_object_id,ar.region_code FROM region_price_area_binding_v2 b "
                    "JOIN catalog_release br ON br.release_id=b.release_id "
                    "JOIN catalog_release rr ON rr.object_id=b.region_object_id AND rr.status='PUBLISHED' "
                    "JOIN admin_region ar ON ar.release_id=rr.release_id "
                    "WHERE b.price_area_object_id=$1::uuid AND br.status='PUBLISHED' "
                    "AND br.valid_from<=$2 AND (br.valid_to IS NULL OR $2<br.valid_to)", area["object_id"], start)
                if not any(item["region_code"] == f"CN_P_{province_prefix}" or
                           item["region_code"].startswith((f"CN_C_{province_prefix}", f"CN_D_{province_prefix}"))
                           for item in bindings):
                    raise _error("V5_AREA_NOT_APPLICABLE", "The approved area is not bound to this province and month.", 409)
                object_id = uuid5(NAMESPACE_URL, f"yhcpower:V5:{V5_WORKBOOK_SHA256}:tariff-object:{business_key}")
                if previous is not None and previous["object_id"] != object_id:
                    raise _error("V5_OBJECT_CHANGED", "The existing formal key belongs to another object.", 409)
                if previous is None and await connection.fetchval("SELECT EXISTS(SELECT 1 FROM catalog_object WHERE object_id=$1)", object_id):
                    raise _error("V5_OBJECT_CHANGED", "An untracked formal object already uses this key.", 409)
                if previous is None:
                    await connection.execute("INSERT INTO catalog_object(object_id,category_code,scope_type,owner_oem_id,created_at,created_by) "
                                             "VALUES($1,'PROXY_TARIFF','GLOBAL',NULL,now(),$2::uuid)", object_id, actor_id)
                release_id, now, next_revision = uuid4(), datetime.now(timezone.utc), current_revision + 1
                await connection.execute(
                    "INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,schema_version) "
                    "VALUES($1,$2,$3,'DRAFT',$4,$5,$6,$7::uuid,'3.0.0')",
                    release_id, object_id, next_revision, start, end, now, actor_id)
                for source in group.source_rows:
                    await connection.execute(
                        "INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator,source_version,sha256) "
                        "VALUES($1,$2,'CLEANED_TARIFF_ROW',$3,$4,$5)", uuid4(), release_id,
                        source["source_locator"], V5_SOURCE_VERSION, V5_WORKBOOK_SHA256)
                await connection.execute(
                    "INSERT INTO proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,city,grid_zone,"
                    "user_category,user_type,voltage_level,billing_mode,capacity_band,billing_period,tou_plan_release_id,"
                    "currency,energy_unit,tax_included,capacity_price_cny_per_kva_month,demand_price_cny_per_kw_month,"
                    "price_component,data_status,source_level,source_name,source_url,publish_date,collect_date,pending_component_codes) "
                    "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULL,'CNY','CNY/kWh',$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)",
                    release_id, area["object_id"], area["release_id"], row["city"], row["gridZone"],
                    row["userCategory"], row["userType"], row["voltageLevel"], row["billingMode"],
                    row["capacityBand"], row["billingPeriod"], row["taxIncluded"],
                    None if values["capacityPriceCnyPerKvaMonth"] is None else Decimal(values["capacityPriceCnyPerKvaMonth"]),
                    None if values["demandPriceCnyPerKwMonth"] is None else Decimal(values["demandPriceCnyPerKwMonth"]),
                    row["priceComponent"], row["dataStatus"], row["sourceLevel"], row["sourceName"],
                    row["sourceUrl"], row["publishDate"], row["collectDate"], values["pendingComponentCodes"])
                if values["rates"]:
                    await connection.copy_records_to_table("proxy_tariff_rate_v3", records=[
                        (release_id, item["tierCode"], Decimal(item["energyPrice"])) for item in values["rates"]],
                        columns=("release_id", "tier_code", "energy_price"))
                if values["components"]:
                    await connection.copy_records_to_table("proxy_tariff_component_v3", records=[
                        (release_id, item["componentCode"], Decimal(item["energyPrice"])) for item in values["components"]],
                        columns=("release_id", "component_code", "energy_price"))
                if previous is not None:
                    # One formal value per business key. The exact prior release
                    # remains readable by ID until the separately approved purge.
                    await connection.execute(
                        "UPDATE catalog_release SET status='INACTIVE' WHERE release_id=$1::uuid AND status='PUBLISHED'",
                        previous["release_id"],
                    )
                await connection.execute("UPDATE catalog_release SET status='PUBLISHED',published_at=$2,published_by=$3::uuid "
                                         "WHERE release_id=$1", release_id, now, actor_id)
                await connection.execute(
                    "INSERT INTO proxy_tariff_v5_key_publication(release_id,candidate_id,business_key,publication_revision,"
                    "selected_row_key,workbook_sha256,pending_component_codes,published_at,published_by) "
                    "VALUES($1,$2::uuid,$3,$4,$5,$6,$7,$8,$9::uuid)", release_id, candidate_id, business_key,
                    next_revision, selected["row_key"], V5_WORKBOOK_SHA256, values["pendingComponentCodes"], now, actor_id)
                decisions = ([('ROW', None, selected["row_key"], None)] if group.selected_row is None else []) + [
                    ('COMPONENT', code, option["row_key"], ordinal) for code, ordinal, option in chosen]
                for kind, code, source_row_key, ordinal in decisions:
                    decision_key = f"{business_key}:{kind}:{code or 'MAIN'}:r{next_revision}"
                    await connection.execute(
                        "INSERT INTO proxy_tariff_v5_decision(decision_id,candidate_id,business_key,decision_key,"
                        "decision_kind,component_code,selected_row_key,selected_component_ordinal,candidate_revision,"
                        "source_sha256,decided_at,decided_by) VALUES($1,$2::uuid,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::uuid)",
                        uuid4(), candidate_id, business_key, decision_key, kind, code, source_row_key,
                        ordinal, candidate_revision, V5_WORKBOOK_SHA256, now, actor_id)
                await connection.fetch("SELECT * FROM bump_catalog_ui_generation(ARRAY['proxy-tariffs']::text[])")
                return {"businessKey": business_key, "releaseId": str(release_id),
                        "publicationRevision": next_revision, "status": "PUBLISHED",
                        "pendingComponentCodes": values["pendingComponentCodes"]}
        finally:
            await connection.close()


class PublishV5ChoiceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    candidate_revision: int = Field(alias="candidateRevision", ge=1)
    business_key: str = Field(alias="businessKey", pattern=r"^[0-9a-f]{64}$")
    expected_publication_revision: int = Field(alias="expectedPublicationRevision", ge=0)
    selected_row_key: str | None = Field(default=None, alias="selectedRowKey", pattern=r"^[0-9a-f]{64}$")
    component_choices: dict[str, int] = Field(default_factory=dict, alias="componentChoices")


def create_v5_tariff_decision_router(service: V5TariffDecisionService, *, access_gate: CatalogAccessGate | None = None) -> APIRouter:
    router = APIRouter(prefix="/api/v1/admin/catalog-import/candidates", tags=["catalog-v5-tariff-decisions"], dependencies=[Depends((access_gate or CatalogAccessGate(None)).reject_unscoped_legacy)])

    @router.get("/{candidate_id}/v5-tariff-choices")
    async def list_choices(candidate_id: UUID, actor_id: UUID = Header(alias="X-YHCPower-Actor-Id"),
                           page: int = Query(1, ge=1), page_size: int = Query(25, alias="pageSize", ge=1, le=50),
                           year: int | None = Query(None, ge=2023, le=2026),
                           month: int | None = Query(None, ge=1, le=12)):
        return await service.list_choices(str(candidate_id), page=page, page_size=page_size, year=year, month=month)

    @router.post("/{candidate_id}/v5-tariff-choices/publish")
    async def publish_choice(candidate_id: UUID, payload: PublishV5ChoiceRequest,
                             actor_id: UUID = Header(alias="X-YHCPower-Actor-Id")):
        try:
            return await service.publish_choice(
                str(candidate_id), candidate_revision=payload.candidate_revision,
                business_key=payload.business_key,
                expected_publication_revision=payload.expected_publication_revision,
                selected_row_key=payload.selected_row_key,
                component_choices=payload.component_choices,
                actor_id=str(actor_id),
            )
        except asyncpg.UniqueViolationError as error:
            if error.message == "CURRENT_FORMAL_VALUE_CONFLICT":
                raise _error("CURRENT_FORMAL_VALUE_CONFLICT", "A current formal value already exists for this business key.", 409) from error
            raise

    return router
