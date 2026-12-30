"""Administrator revisions of approved V22 tariff rows."""

from __future__ import annotations
from ..database import connect as pooled_connect

from contextlib import asynccontextmanager
from decimal import Decimal
import json
from typing import Any, AsyncContextManager, Callable
from typing import Literal, Self
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel
from fastapi import APIRouter, Depends, Header
from ..catalog_access import CatalogAccessGate
from typing import Annotated

from .models import CatalogRuntimeError
from .local_delete_auth import LocalCatalogDeleteGate
from .v22_projection import hydrate_v22_catalog_record
from .tou_selection import _month_bounds
from .monthly_catalog import plan_publication, select_month, next_month


TIERS = ("sharp", "peak", "flat", "valley", "deepValley")
COMPONENTS = (
    "TRANSMISSION_DISTRIBUTION_FEE", "LINE_LOSS_FEE", "SYSTEM_OPERATION_FEE",
    "GOVERNMENT_FUND_SURCHARGE", "COAL_CAPACITY_FEE", "PUMPED_STORAGE_CAPACITY_FEE",
    "RENEWABLE_ENERGY_FEE", "ANCILLARY_SERVICE_FEE", "DEVIATION_FEE",
    "CROSS_SUBSIDY_ADJUSTMENT", "LINE_LOSS_PURCHASE_ADJUSTMENT",
)


class V22EditValues(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=False, extra="forbid")

    price_area_object_id: UUID
    billing_period: str = Field(pattern=r"^20[0-9]{2}-(0[1-9]|1[0-2])$")
    source_price_area_name: str = Field(min_length=1, pattern=r"\S")
    province_code: str = Field(pattern=r"^CN_P_[0-9]{2}$")
    user_category: Literal["工商业用电", "大工业用电"]
    user_type: Literal["常规代理购电", "1.5倍代理购电"]
    billing_mode: Literal["单一制", "两部制"]
    voltage_level: str = Field(min_length=1, pattern=r"\S")
    agency_purchase_price_cny_per_kwh: Decimal | None
    pending_agency_price_text: str | None
    prices_cny_per_kwh: dict[str, Decimal | None]
    components_cny_per_kwh: dict[str, Decimal | None]
    other_area_month_category_text: str | None
    demand_price_cny_per_kw_month: Decimal | None
    capacity_price_cny_per_kva_month: Decimal | None
    tax_included: bool

    @field_validator("prices_cny_per_kwh")
    @classmethod
    def exact_tiers(cls, values: dict[str, Decimal | None]) -> dict[str, Decimal | None]:
        if set(values) != set(TIERS):
            raise ValueError("All five V22 tier fields are required; each may be null.")
        return values

    @field_validator("components_cny_per_kwh")
    @classmethod
    def exact_components(cls, values: dict[str, Decimal | None]) -> dict[str, Decimal | None]:
        if set(values) != set(COMPONENTS):
            raise ValueError("All eleven V22 component fields are required; each may be null.")
        return values

    @model_validator(mode="after")
    def agency_choice(self) -> Self:
        if self.agency_purchase_price_cny_per_kwh is not None and self.pending_agency_price_text:
            raise ValueError("A numeric agency price and pending agency text cannot coexist.")
        return self


class V22SaveRequest(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=False, extra="forbid")
    expected_revision: int = Field(ge=1)
    values: V22EditValues


class V22PublishRequest(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=False, extra="forbid")
    expected_revision: int = Field(ge=1)


class V22DeleteRequest(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=False, extra="forbid")
    expected_fingerprint: str = Field(pattern=r"^[0-9a-f]{32}$")


class V22TariffRevisionService:
    """V22 editing DTO over the common current catalog maintenance transaction."""

    def __init__(self, connection_context: Callable[[], AsyncContextManager[Any]],
                 delete_connection_context: Callable[[], AsyncContextManager[Any]] | None = None) -> None:
        self._connection_context = connection_context
        self._delete_connection_context = delete_connection_context
        from .repository import PostgresCatalogRepository
        # The adapter executes on this service's caller-owned connection; it
        # never opens another database session or stores a second catalog.
        self._repository = PostgresCatalogRepository("")

    @classmethod
    def from_database_url(cls, database_url: str,
                          local_delete_database_url: str | None = None) -> V22TariffRevisionService:
        @asynccontextmanager
        async def connect_to(url: str):
            import asyncpg

            connection = await pooled_connect(url)
            try:
                yield connection
            finally:
                await connection.close()

        @asynccontextmanager
        async def connection_context():
            async with connect_to(database_url) as connection:
                yield connection

        if local_delete_database_url is None:
            return cls(connection_context)

        @asynccontextmanager
        async def delete_connection_context():
            async with connect_to(local_delete_database_url) as connection:
                yield connection

        return cls(connection_context, delete_connection_context)

    _record = staticmethod(hydrate_v22_catalog_record)
    async def get(self, release_id: str) -> dict[str, Any]:
        async with self._connection_context() as connection:
            return await self._record(connection, release_id)

    async def preview_delete(self, release_id: str) -> dict[str, Any]:
        if self._delete_connection_context is None:
            raise CatalogRuntimeError("NOT_AVAILABLE", "Local catalog deletion is not configured.", status_code=503)
        async with self._delete_connection_context() as connection:
            value = await connection.fetchval(
                "SELECT public.catalog_proxy_v22_delete_preview($1::uuid)", UUID(release_id))
        if value is None:
            raise CatalogRuntimeError("NOT_FOUND", "The published V22 price was not found.", status_code=404)
        return json.loads(value) if isinstance(value, str) else value

    async def delete_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        if self._delete_connection_context is None:
            raise CatalogRuntimeError("NOT_AVAILABLE", "Local catalog deletion is not configured.", status_code=503)
        async with self._delete_connection_context() as connection:
            try:
                value = await connection.fetchval(
                    "SELECT public.catalog_delete_proxy_v22_exact($1::uuid,$2::text,$3::uuid)",
                    UUID(release_id), fingerprint, UUID(actor_id))
            except Exception as error:
                code = str(error).splitlines()[0]
                if code == "CATALOG_DELETE_TARGET_NOT_FOUND":
                    raise CatalogRuntimeError("NOT_FOUND", "The published V22 price was not found.", status_code=404) from error
                if code in {"CATALOG_DELETE_SELECTION_CHANGED", "CATALOG_DELETE_MIXED_HISTORY"}:
                    raise CatalogRuntimeError(code, "The deletion set changed; reopen the preview before confirming.", status_code=409) from error
                raise
        return json.loads(value) if isinstance(value, str) else value

    async def create_draft(self, base_release_id: str, actor_id: str, *,
                           require_new: bool = False, expected_base_record: dict[str, Any] | None = None) -> dict[str, Any]:
        base_id, actor = UUID(base_release_id), UUID(actor_id)
        async with self._connection_context() as connection:
            async with connection.transaction():
                # Formal publish/delete acquire this lock before object/release.
                # Clone must use the same order; it does not advance revision.
                await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
                base = await connection.fetchrow("""SELECT cr.object_id,cr.status,cr.schema_version
                    FROM catalog_release cr JOIN proxy_tariff_v22_detail d USING(release_id)
                    WHERE cr.release_id=$1::uuid FOR UPDATE OF cr""", base_id)
                if base is None:
                    raise CatalogRuntimeError("NOT_FOUND", "Published V22 row was not found.", status_code=404)
                await connection.fetchrow("SELECT object_id FROM catalog_object WHERE object_id=$1::uuid FOR UPDATE", base["object_id"])
                if base["status"] not in ("PUBLISHED", "INACTIVE") or base["schema_version"] != "3.0.0":
                    raise CatalogRuntimeError("VERSION_CONFLICT", "This is not the current published V22 row.", status_code=409)
                if expected_base_record is not None and await self._record(connection,str(base_id)) != expected_base_record:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "The reviewed original changed; prepare a new preview.", status_code=409)
                existing = await connection.fetchval("""SELECT d.release_id FROM proxy_tariff_v22_detail d
                    JOIN catalog_release cr USING(release_id) WHERE d.base_release_id=$1::uuid AND cr.status='DRAFT'
                    ORDER BY cr.version DESC LIMIT 1""", base_id)
                if existing is not None:
                    if require_new:
                        raise CatalogRuntimeError("EXISTING_DRAFT_PROTECTED", "An existing draft must be reviewed by its owner; automatic correction cannot reuse it.", status_code=409)
                    return await self._record(connection, str(existing))
                release_id = uuid4()
                version = await connection.fetchval("SELECT COALESCE(MAX(version),0)+1 FROM catalog_release WHERE object_id=$1::uuid", base["object_id"])
                await connection.execute("""INSERT INTO catalog_release
                    (release_id,object_id,version,status,valid_from,valid_to,created_at,created_by,published_at,published_by,schema_version)
                    SELECT $1::uuid,object_id,$2,'DRAFT',valid_from,valid_to,now(),$3::uuid,NULL,NULL,schema_version
                    FROM catalog_release WHERE release_id=$4::uuid""", release_id, version, actor, base_id)
                await connection.execute("""INSERT INTO catalog_release_business_month
                    (release_id,business_month,business_end_month,stopped_from_month)
                    SELECT $1::uuid,business_month,business_end_month,stopped_from_month
                    FROM catalog_release_business_month WHERE release_id=$2::uuid""", release_id, base_id)
                sources = await connection.fetch("""SELECT source_type_code,locator,source_version,sha256
                    FROM catalog_release_source WHERE release_id=$1::uuid""", base_id)
                for source in sources:
                    await connection.execute("""INSERT INTO catalog_release_source
                        (source_id,release_id,source_type_code,locator,source_version,sha256)
                        VALUES($1::uuid,$2::uuid,$3,$4,$5,$6)""", uuid4(), release_id,
                        source["source_type_code"], source["locator"], source["source_version"], source["sha256"])
                await connection.execute("""INSERT INTO proxy_tariff_v3
                    SELECT $1::uuid,price_area_object_id,price_area_release_id,city,grid_zone,user_category,user_type,
                        voltage_level,billing_mode,capacity_band,billing_period,tou_plan_release_id,currency,energy_unit,
                        tax_included,capacity_price_cny_per_kva_month,demand_price_cny_per_kw_month,price_component,
                        data_status,source_level,source_name,source_url,publish_date,collect_date,pending_component_codes
                    FROM proxy_tariff_v3 WHERE release_id=$2::uuid""", release_id, base_id)
                await connection.execute("""INSERT INTO proxy_tariff_rate_v3
                    SELECT $1::uuid,tier_code,energy_price FROM proxy_tariff_rate_v3 WHERE release_id=$2::uuid""", release_id, base_id)
                await connection.execute("""INSERT INTO proxy_tariff_component_v3
                    SELECT $1::uuid,component_code,energy_price FROM proxy_tariff_component_v3 WHERE release_id=$2::uuid""", release_id, base_id)
                await connection.execute("""INSERT INTO proxy_tariff_v22_detail
                    (release_id,source_price_area_name,province_code,agency_price_cny_kwh,
                    pending_agency_price_text,other_area_month_category_text,workbook_sha256,sheet_row,
                    source_locator,base_release_id,draft_revision)
                    SELECT $1::uuid,source_price_area_name,province_code,agency_price_cny_kwh,
                        pending_agency_price_text,other_area_month_category_text,workbook_sha256,sheet_row,
                        source_locator,$2::uuid,1 FROM proxy_tariff_v22_detail WHERE release_id=$2::uuid""", release_id, base_id)
                return await self._record(connection, str(release_id))

    async def save_draft(self, draft_release_id: str, expected_revision: int, values: V22EditValues) -> dict[str, Any]:
        draft_id = UUID(draft_release_id)
        month_start, month_end = _month_bounds(values.billing_period)
        async with self._connection_context() as connection:
            async with connection.transaction():
                draft = await connection.fetchrow("""SELECT cr.status,d.draft_revision,p.price_area_object_id,p.price_area_release_id
                    FROM catalog_release cr JOIN proxy_tariff_v22_detail d USING(release_id)
                    JOIN proxy_tariff_v3 p USING(release_id) WHERE cr.release_id=$1::uuid FOR UPDATE OF cr""", draft_id)
                if draft is None:
                    raise CatalogRuntimeError("NOT_FOUND", "V22 review draft was not found.", status_code=404)
                if draft["status"] != "DRAFT" or draft["draft_revision"] != expected_revision:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "The V22 review draft changed; reload before saving.", status_code=409)
                if draft["price_area_object_id"] == values.price_area_object_id:
                    # Keep the explicitly selected reference, even if its
                    # shared record was stopped/deleted. Do not guess another.
                    area_release = draft["price_area_release_id"]
                else:
                    areas = await self._repository.publication_records(connection, "geo-grid", str(draft_id))
                    selected = select_month([item for item in areas if item["release"]["categoryCode"] == "PRICE_AREA"
                        and item["release"]["objectId"] == str(values.price_area_object_id)], values.billing_period)
                    if selected["record"] is None:
                        raise CatalogRuntimeError("PRICE_AREA_REFERENCE_REQUIRED", "The selected new area has no exact reference for this month.", status_code=422)
                    area_release = UUID(selected["record"]["release"]["releaseId"])
                await connection.execute("""UPDATE catalog_release SET valid_from=$2::timestamptz,valid_to=$3::timestamptz
                    WHERE release_id=$1::uuid AND status='DRAFT'""", draft_id, month_start, month_end)
                await connection.execute("""INSERT INTO catalog_release_business_month
                    (release_id,business_month,business_end_month,stopped_from_month) VALUES($1::uuid,$2,$3,NULL)
                    ON CONFLICT(release_id) DO UPDATE SET business_month=excluded.business_month,
                        business_end_month=excluded.business_end_month,stopped_from_month=NULL""",
                    draft_id, values.billing_period, next_month(values.billing_period))
                await connection.execute("""UPDATE proxy_tariff_v3 SET price_area_object_id=$2::uuid,
                    price_area_release_id=$3::uuid,billing_period=$4,user_category=$5,user_type=$6,
                    billing_mode=$7,voltage_level=$8,tax_included=$9,demand_price_cny_per_kw_month=$10,
                    capacity_price_cny_per_kva_month=$11 WHERE release_id=$1::uuid""", draft_id,
                    values.price_area_object_id, area_release, values.billing_period, values.user_category,
                    values.user_type, values.billing_mode, values.voltage_level, values.tax_included,
                    values.demand_price_cny_per_kw_month, values.capacity_price_cny_per_kva_month)
                await connection.execute("""UPDATE proxy_tariff_v22_detail SET source_price_area_name=$2,
                    province_code=$3,agency_price_cny_kwh=$4,pending_agency_price_text=$5,
                    other_area_month_category_text=$6,draft_revision=draft_revision+1
                    WHERE release_id=$1::uuid""", draft_id, values.source_price_area_name,
                    values.province_code, values.agency_purchase_price_cny_per_kwh,
                    values.pending_agency_price_text, values.other_area_month_category_text)
                await connection.execute("DELETE FROM proxy_tariff_rate_v3 WHERE release_id=$1::uuid", draft_id)
                for name, tier in (("sharp", "SHARP"), ("peak", "PEAK"), ("flat", "FLAT"), ("valley", "VALLEY"), ("deepValley", "DEEP_VALLEY")):
                    number = values.prices_cny_per_kwh[name]
                    if number is not None:
                        await connection.execute("INSERT INTO proxy_tariff_rate_v3 VALUES($1::uuid,$2,$3)", draft_id, tier, number)
                await connection.execute("DELETE FROM proxy_tariff_component_v3 WHERE release_id=$1::uuid", draft_id)
                for code in COMPONENTS:
                    number = values.components_cny_per_kwh[code]
                    if number is not None:
                        await connection.execute("INSERT INTO proxy_tariff_component_v3 VALUES($1::uuid,$2,$3)", draft_id, code, number)
                return await self._record(connection, str(draft_id))


    async def publish(self, draft_release_id: str, expected_revision: int, actor_id: str) -> dict[str, Any]:
        draft_id, actor = UUID(draft_release_id), UUID(actor_id)
        async with self._connection_context() as connection:
            async with connection.transaction():
                revision = await connection.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
                draft = await connection.fetchrow("""SELECT cr.object_id,cr.status,d.base_release_id,d.draft_revision
                    FROM catalog_release cr JOIN proxy_tariff_v22_detail d USING(release_id)
                    WHERE cr.release_id=$1::uuid FOR UPDATE OF cr""", draft_id)
                if draft is None:
                    raise CatalogRuntimeError("NOT_FOUND", "V22 review draft was not found.", status_code=404)
                if draft["status"] != "DRAFT" or draft["draft_revision"] != expected_revision or draft["draft_revision"] < 2 or draft["base_release_id"] is None:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "The V22 review draft changed; reload before publishing.", status_code=409)
                records = await self._repository.publication_records(connection, "proxy-tariffs", str(draft_id))
                expected = next(item for item in records if item["release"]["releaseId"] == str(draft_id))
                plan = plan_publication(expected, records, correction_release_id=str(draft["base_release_id"]))
                from .service import _now
                plan["record"]["release"].update(status="PUBLISHED", publishedAt=_now(), publishedBy=str(actor))
                return await self._repository.apply_publication_in_transaction(connection, "proxy-tariffs", plan, expected, revision)


ActorId = Annotated[UUID, Header(alias="X-YHCPower-Actor-Id", description="Local audit reference only; not authentication.")]


def create_v22_tariff_revision_router(
    service: V22TariffRevisionService,
    delete_gate: LocalCatalogDeleteGate | None = None,
    *, access_gate: CatalogAccessGate | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/v2/admin/catalog/proxy-tariffs/v22", dependencies=[Depends((access_gate or CatalogAccessGate(None)).reject_unscoped_legacy)])
    guarded_delete = Depends(delete_gate or LocalCatalogDeleteGate("production", None))

    @router.get("/{release_id}")
    async def exact_record(release_id: UUID, actor_id: ActorId):
        return await service.get(str(release_id))

    @router.get("/{release_id}/delete-preview", dependencies=[guarded_delete])
    async def delete_preview(release_id: UUID, actor_id: ActorId):
        return await service.preview_delete(str(release_id))

    @router.delete("/{release_id}", dependencies=[guarded_delete])
    async def delete_release(release_id: UUID, payload: V22DeleteRequest, actor_id: ActorId):
        return await service.delete_exact(str(release_id), payload.expected_fingerprint, str(actor_id))

    @router.post("/{base_release_id}/draft", status_code=201)
    async def create_draft(base_release_id: UUID, actor_id: ActorId):
        return await service.create_draft(str(base_release_id), str(actor_id))

    @router.put("/drafts/{draft_release_id}")
    async def save_draft(draft_release_id: UUID, payload: V22SaveRequest, actor_id: ActorId):
        return await service.save_draft(str(draft_release_id), payload.expected_revision, payload.values)

    @router.post("/drafts/{draft_release_id}/publish")
    async def publish_draft(draft_release_id: UUID, payload: V22PublishRequest, actor_id: ActorId):
        try:
            return await service.publish(str(draft_release_id), payload.expected_revision, str(actor_id))
        except Exception as error:
            from .repository import _raise_current_formal_conflict
            _raise_current_formal_conflict(error)
            raise

    return router
