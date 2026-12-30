"""What can be given out, and how it is read from the database.

Everything is read in units: the smallest piece that has one owner, for example the purchase prices of one price area
in one month, or one product. A unit that a site changed itself is never replaced (apply.py), so a unit has to hold
everything that is edited together. A unit is {table: [rows]}, with rows as the database names their columns.
"""
from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
import json
import re

from ..weather_resource.reference_hours import with_reference

# Data is given out by scope: a province (its region code), a country (two letters: what holds for all of it), or
# EVERYONE: what has no country, such as products and articles.
EVERYONE = "ALL"
FIRST = "CN"  # The country of licences and data that were made before there was a choice.
SCOPE = r"(?:ALL|[A-Z]{2}(?:_[A-Za-z0-9_-]{1,60})?)"
CLIMATE_TABLE = "weather_resource_current"
EXPERIENCE_TABLE = "weather_resource_experience"  # not a table: two parts of a climate row
EXPERIENCE = ("pvGenerationReference", "pvIrradianceCorrection")
# Rows that other rows point at. They are added when missing, never changed and never removed.
ANCHORS = ("catalog_object", "catalog_reference_object", "catalog_reference_release")
REFERENCES = ("price_area_release_id", "tou_plan_release_id", "base_release_id", "region_release_id")
RELEASE_TABLES = ("catalog_release", "catalog_release_source", "catalog_release_business_month")


@dataclass(frozen=True)
class Releases:
    """Published catalog releases of one category."""
    category: str
    payload: str
    unit: str              # SQL: names the unit; p = payload, m = month row, o = object
    place: str = "NULL"    # SQL: the region or price area it is about
    tables: tuple[str, ...] = ()
    country: str = "NULL"  # SQL: the country, where there is no place


@dataclass(frozen=True)
class Rows:
    """Rows with a key of their own. `tables`: (table, key column); the first one names the units.
    Which rows are published is decided in the database, by data_supply_keys(name) of migration 000173."""
    name: str
    tables: tuple[tuple[str, str], ...]
    # Unpublished work of the issuing site stays there: the column is emptied, or takes the published column named here.
    # The receiving site reads its own drafts, so that an update never overwrites one.
    blank: dict[tuple[str, str], str | None] = field(default_factory=dict)
    clock: str | None = None
    countries: bool = False  # the key includes a country


@dataclass(frozen=True)
class Kind:
    key: str
    title: str
    text: str
    parts: tuple = ()
    regional: bool = False         # licensed per province or country
    always: bool = False           # every site needs it, licensed or not
    published: tuple[str, ...] = ()  # names in the publication clock
    files: tuple[str, ...] = ()    # folders of the site content that belong to it


def _presets(name: str) -> Rows:
    return Rows(name, (("simulation_preset_key", "object_id"),), blank={("simulation_preset_key", "draft_release_id"): None})


def _rules(name: str) -> Rows:
    return Rows(name, (("calculation_rule_state", "rule_key"), ("calculation_rule_release", "rule_key")), blank={("calculation_rule_state", "draft"): None})


KINDS: tuple[Kind, ...] = (
    Kind("base", "地区和测算规则", "行政区、电价区域、测算规则和默认参数。每个网站都需要，授权时自动包含。", always=True, parts=(
        Releases("ADMIN_REGION", "admin_region", "r.object_id", "r.object_id"),
        Releases("PRICE_AREA", "price_area", "r.object_id", "r.object_id"),
        Rows("area-country", (("catalog_price_area_country", "price_area_object_id"),)),
        Releases("REGION_PRICE_AREA_BINDING", "region_price_area_binding_v2", "r.object_id", "p.region_object_id"),
        Releases("PROXY_TARIFF_RULE", "proxy_tariff_rule", "p.payload->>'areaKey'", country="p.country_code"),
        _presets("preset"),
        _rules("rule"),
        Rows("load", (("load_policy_state", "policy_id"),), blank={("load_policy_state", "draft_payload"): None}),
        Rows("defaults", (("simulation_preview_defaults", "model_code"),)),
        Rows("storage-threshold", (("storage_threshold_settings", "singleton"),)),
    ), published=("ADMIN_REGION", "PRICE_AREA", "REGION_PRICE_AREA_BINDING", "PROXY_TARIFF_RULE", "CALCULATION_RULE", "DEVICE_TEMPLATES", "LOAD_POLICY",
                  "SIMULATION_PREVIEW_DEFAULTS", "STORAGE_THRESHOLD", "CABLE_LOSS_PROFILE", "PV_FORMAL_DEFAULTS", "COUPLED_SIMULATION_PROFILE",
                  "FINANCIAL_CALCULATION_PLUGIN", "OPTIMIZATION_ANALYSIS_PLUGIN", "DATA_RECOGNITION_PLUGIN")),
    Kind("prices", "电价", "分时时段、代理购电价、居民电价和实时电价", regional=True, parts=(
        # A price area keeps its periods, stops and borrowed periods together.
        Releases("TOU_PLAN", "tou_plan_v3", "p.price_area_object_id", "p.price_area_object_id", ("tou_period_v3",)),
        Releases("TOU_PLAN", "tou_plan_v4", "p.price_area_object_id", "p.price_area_object_id", ("tou_period_v4",)),
        Rows("tou-source", (("tou_price_area_source", "target_price_area_object_id"),)),
        Releases("PROXY_TARIFF", "proxy_tariff_v3", "p.price_area_object_id||'|'||coalesce(m.business_month,p.billing_period,'')", "p.price_area_object_id",
                 ("proxy_tariff_rate_v3", "proxy_tariff_component_v3", "proxy_tariff_v22_detail")),
        Releases("RETAIL_TOU_TARIFF", "residential_tariff", "r.object_id", "(p.payload->>'priceAreaObjectId')::uuid"),
        Rows("residential-scope", (("residential_tariff_geo_scope", "object_id"),)),
        Releases("REALTIME_TARIFF", "realtime_price_month", "r.object_id||'|'||coalesce(m.business_month,'')",
                 "coalesce(p.payload->>'regionObjectId',p.payload->>'priceAreaObjectId',p.payload->>'nodeId')::uuid"),
    ), published=("TOU_PLAN", "PROXY_TARIFF", "RETAIL_TOU_TARIFF", "REALTIME_TARIFF")),
    Kind("market", "上网与收益参考", "机制电价、上网参考价、碳排放因子和储能收益参考", regional=True, parts=(
        Releases("MECHANISM_PRICE", "mechanism_price", "p.payload->>'regionObjectId'", "(p.payload->>'regionObjectId')::uuid"),
        Releases("ESG_MARKET_REFERENCE", "esg_market_reference", "r.object_id", "p.region_object_id", country="p.country_code"),
        Releases("PROVINCE_CARBON_REFERENCE", "province_carbon_reference", "r.object_id", "p.region_object_id"),
        Releases("STORAGE_REVENUE_REFERENCE", "storage_revenue_reference", "r.object_id", "p.region_object_id"),
    ), published=("MECHANISM_PRICE", "ESG_MARKET_REFERENCE", "PROVINCE_CARBON_REFERENCE", "STORAGE_REVENUE_REFERENCE")),
    Kind("climate", "气候资源", "全年逐小时太阳辐射、风速和气温", regional=True, published=("WEATHER_RESOURCE",)),
    # Years of real projects. A kind of its own, so that a licence can leave it out.
    Kind("experience", "光伏参考值和修正系数", "多年项目积累的光伏参考小时、修正系数和上调比例，和气候资源一起使用", regional=True, published=("WEATHER_RESOURCE",)),
    Kind("products", "产品、场景和 3D 模型", "产品参数、应用场景、风机参数和 3D 模型库", parts=(
        Rows("product", (("product_catalog_state", "product_id"), ("product_catalog_source_evidence", "product_id")),
             blank={("product_catalog_state", "draft_record"): "current_record"}, clock="product"),
        Rows("scene", (("product_scene_state", "scene_id"), ("product_scene_reference", "scene_id")),
             blank={("product_scene_state", "draft_record"): "current_record"}, clock="scene"),
        Rows("scene-configuration", (("product_scene_configuration_state", "configuration_id"),),
             blank={("product_scene_configuration_state", "draft_record"): "current_record"}, clock="configuration"),
        Rows("scene-method", (("scene_method_state", "scene_id"),), blank={("scene_method_state", "draft"): None}, clock="method", countries=True),
        Rows("wind", (("wind_parameter_state", "parameter_id"), ("wind_regional_parameter", "parameter_id"), ("wind_product_curve", "parameter_id"),
                      ("wind_product_profile", "parameter_id")), clock="wind", countries=True),
        _rules("rule-3d"),
        Rows("model-file", (("model3d_file", "file_id"),)),
    ), published=("CALCULATION_RULE", "MODELS_3D"), files=("web/models3d", "web/visual-v62", "interior")),
    Kind("knowledge", "知识库", "知识文章、配图和演示", parts=(
        Rows("article", (("platform_knowledge_article", "id"), ("platform_knowledge_version", "article_id"))),
        Rows("category", (("platform_knowledge_category", "id"),)),
    ), published=("KNOWLEDGE",), files=("knowledge-v2",)),
)
BY_KEY = {kind.key: kind for kind in KINDS}
CHOICES = tuple(kind for kind in KINDS if not kind.always)


# Prices must arrive digit for digit. Python would turn 0.4500 into 0.45, so such numbers travel as marked text.
MARK = "\ue000"
_MARKED = re.compile('"' + MARK + '([^"]*)"')


def loads(text: str | bytes):
    return json.loads(text, parse_float=lambda number: MARK + number)


def dumps(value, **options) -> str:
    return _MARKED.sub(r"\1", json.dumps(value, ensure_ascii=False, **options))


def digest(unit: dict) -> str:
    """The same content gives the same digest at both sites. Empty columns do not count: a newer program may add some."""
    plain = {table: sorted(dumps({key: value for key, value in row.items() if value is not None}, sort_keys=True) for row in rows)
             for table, rows in unit.items() if table not in ANCHORS and rows}
    return hashlib.sha256(json.dumps(plain, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


class Places:
    """Which provinces a region or a price area lies in. What belongs to a country as a whole has the country instead."""

    def __init__(self, regions, areas, countries=()):
        by_release = {row["release_id"]: row for row in regions}

        def above(row, level):
            for _ in range(8):
                if row is None or row["region_level"] == level:
                    break
                row = by_release.get(row["parent"])
            return row["region_code"] if row else None
        self.of, self.country = {}, {}
        for row in regions:
            country = above(row, "COUNTRY")
            if found := above(row, "PROVINCE") or country:
                self.of[row["object_id"]] = {found}
                self.country[found] = country or found[:2]
        for row in areas:
            self.of.setdefault(row["area"], set()).update(self.of.get(row["region"], ()))
        for row in countries:  # An area that no region uses yet.
            if not self.of.get(row["area"]):
                self.of[row["area"]] = {row["country"]}
        self.names = {row["region_code"]: row["display_name"] for row in regions if row["region_level"] == "PROVINCE"}
        self.countries = {row["region_code"]: row["display_name"] for row in regions if row["region_level"] == "COUNTRY"}

    def scopes(self, place: str | None, country: str | None, regional: bool) -> set[str]:
        """Where something is given out. Regional data whose place cannot be named is given to nobody."""
        found = self.of.get(place, set()) if place else {country} if country else set()
        if regional:
            return found
        return {self.country.get(item, item) for item in found} or {EVERYONE}

    @classmethod
    async def read(cls, connection) -> "Places":
        regions = await connection.fetch(
            "SELECT a.release_id::text,r.object_id::text,a.region_code,a.display_name,a.region_level,a.parent_region_release_id::text AS parent "
            "FROM public.admin_region a JOIN public.catalog_release r USING(release_id) WHERE r.status='PUBLISHED' ORDER BY a.region_code")
        areas = await connection.fetch(
            "SELECT b.price_area_object_id::text AS area,b.region_object_id::text AS region FROM public.region_price_area_binding_v2 b "
            "JOIN public.catalog_release r USING(release_id) WHERE r.status='PUBLISHED'")
        countries = await connection.fetch("SELECT price_area_object_id::text AS area,country_code AS country FROM public.catalog_price_area_country")
        return cls(regions, areas, countries)


async def table_rows(connection, table: str, column: str, ids) -> list[dict]:
    if not ids:
        return []
    found = await connection.fetch("SELECT given::text AS row FROM public.data_supply_read($1,$2,$3::text[]) AS given", table, column, sorted(ids))
    return [loads(row["row"]) for row in found]


async def _releases(connection, part: Releases, places: Places, scope: str | None, regional: bool) -> dict[str, str]:
    """release id -> unit"""
    rows = await connection.fetch(
        f"SELECT r.release_id::text AS id,({part.unit})::text AS unit,({part.place})::text AS place,({part.country})::text AS country "
        "FROM public.catalog_release r JOIN public.catalog_object o USING(object_id) "
        f"JOIN public.{part.payload} p USING(release_id) LEFT JOIN public.catalog_release_business_month m USING(release_id) "
        "WHERE o.category_code=$1 AND o.scope_type='GLOBAL' AND r.status='PUBLISHED'", part.category)
    found = {}
    for row in rows:
        if scope is None or scope in places.scopes(row["place"], row["country"], regional):
            found[row["id"]] = f"{part.category}:{row['unit']}"
    return found


def _add(units: dict, unit: str, table: str, rows) -> None:
    units.setdefault(unit, {}).setdefault(table, []).extend(rows)


async def _climate(connection, places: Places, scope: str | None, experience: bool) -> dict[str, dict]:
    rows = await connection.fetch(
        "SELECT region_object_id::text AS region,metadata FROM public.weather_resource_current")
    units = {}
    for row in rows:
        if scope is not None and scope not in places.of.get(row["region"], set()):
            continue
        value = json.loads(row["metadata"]) if isinstance(row["metadata"], str) else row["metadata"]
        unit = f"{row['region']}|{value['year']}"
        if not experience:
            units[unit] = {CLIMATE_TABLE: [with_reference(value, None, None)]}
        elif given := {name: value[name] for name in EXPERIENCE if value.get(name) is not None}:
            units[unit] = {EXPERIENCE_TABLE: [given]}
    return units


async def read_units(connection, kind: Kind, places: Places, scope: str | None = None, *, own: bool = False) -> dict[str, dict]:
    """unit -> {table: rows}. With a scope only what is given out for it; `own` includes this site's unpublished work."""
    if kind.key in ("climate", "experience"):
        return await _climate(connection, places, scope, kind.key == "experience")
    units: dict[str, dict] = {}
    for part in kind.parts:
        if isinstance(part, Releases):
            chosen = await _releases(connection, part, places, scope, kind.regional)
            objects: dict[str, set] = {}
            points: dict[str, set] = {}
            for table in (*RELEASE_TABLES, part.payload, *part.tables, *(("catalog_tou_monthly_stop",) if part.category == "TOU_PLAN" else ())):
                column = "target_release_id" if table == "catalog_tou_monthly_stop" else "release_id"
                for row in await table_rows(connection, table, column, chosen):
                    unit = chosen[row[column]]
                    _add(units, unit, table, [row])
                    if table == "catalog_release":
                        objects.setdefault(row["object_id"], set()).add(unit)
                        points.setdefault(row["release_id"], set()).add(unit)
                    for name in REFERENCES:
                        if row.get(name):
                            points.setdefault(row[name], set()).add(unit)
            await _anchors(connection, units, objects, points)
        else:
            await _keyed(connection, part, places, scope, units, own, kind.regional)
    return units


async def _anchors(connection, units, objects, points) -> None:
    for table, column, wanted in (("catalog_object", "object_id", objects), ("catalog_reference_object", "object_id", objects),
                                  ("catalog_reference_release", "release_id", points)):
        for row in await table_rows(connection, table, column, wanted):
            for unit in wanted[row[column]]:
                _add(units, unit, table, [row])


async def _keyed(connection, part: Rows, places: Places, scope: str | None, units: dict, own: bool, regional: bool) -> None:
    rows = await connection.fetch("SELECT id,place,country FROM public.data_supply_keys($1)", part.name)
    # Two countries may use the same name for a rule, so the country is part of the key.
    wanted = {(row["country"], row["id"]) for row in rows if scope is None or scope in places.scopes(row["place"], row["country"], regional)}
    ids = {key for _, key in wanted}
    for table, key in part.tables:
        for row in await table_rows(connection, table, key, ids):
            name = str(row[key]).lower() if isinstance(row[key], bool) else str(row[key])
            country = row.get("country_code")
            if (country, name) not in wanted or row.get("projection", "PUBLISHED") != "PUBLISHED":
                continue
            unit = f"{part.name}:{country}:{name}" if country else f"{part.name}:{name}"
            for (blank_table, column), source in part.blank.items():
                if blank_table == table and not own:
                    row[column] = row[source] if source else None
            if table == "scene_method_state":
                row["distribution_revision"] = None  # Each site counts its own changes.
            if table == "platform_knowledge_version":
                article = units.get(unit, {}).get("platform_knowledge_article", [{}])[0]
                if article.get("active_version") != row["version"]:
                    continue
                if not own:
                    article["draft"] = row["content"]
            if table == "simulation_preset_key":
                await _preset(connection, units, unit, row)
            _add(units, unit, table, [row])


async def _preset(connection, units, unit, row) -> None:
    """A parameter set is a key, its current release and the values of that release."""
    release = row["current_release_id"]
    for table in (*RELEASE_TABLES, "simulation_preset_value", "coupled_parameter_suite"):
        _add(units, unit, table, await table_rows(connection, table, "release_id", [release]))
    await _anchors(connection, units, {row["object_id"]: {unit}}, {release: {unit}})
