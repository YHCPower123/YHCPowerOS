"""Puts one part that was received into the database and leaves alone whatever this site's own people changed.

For every unit the digest of what was put in last time is kept. If the unit in the database still has that digest,
nobody touched it and the new content replaces it. Otherwise it belongs to this site now.
"""
from __future__ import annotations

from dataclasses import dataclass
import json
from uuid import UUID

from ..weather_resource.reference_hours import with_reference
from .kinds import ANCHORS, BY_KEY, CLIMATE_TABLE, EXPERIENCE, EXPERIENCE_TABLE, FIRST, Kind, Places, Releases, Rows, digest, dumps, read_units

SYSTEM = UUID("00000000-0000-4000-8000-000000000001")  # The author of base data that no signed-in person made.
BATCH = 2000
NUMBERED = ("simulation_preview_defaults", "storage_threshold_settings")  # A parameter suite quotes these with their revision.


class NeedsUpdate(Exception):
    """The data has columns this program does not know yet."""


@dataclass
class Outcome:
    added: int = 0
    changed: int = 0
    same: int = 0
    removed: int = 0
    kept: int = 0


def as_installed(unit: dict) -> bool:
    """A default that came with the program and that nobody ever saved."""
    authors = [row[name] for rows in unit.values() for row in rows for name in ("updated_by", "published_by") if name in row]
    return bool(authors) and not any(authors)


def plan(shipped: dict[str, str], local: dict[str, str], recorded: dict[str, str], overwrite: bool) -> dict[str, str]:
    """unit -> ADD, REPLACE, SAME or KEEP."""
    result = {}
    for unit, new in shipped.items():
        now, before = local.get(unit), recorded.get(unit)
        if now is None:
            # Removed here on purpose, unless it never was here.
            result[unit] = "ADD" if before is None or overwrite else "KEEP"
        elif now == new:
            result[unit] = "SAME"
        else:
            result[unit] = "REPLACE" if overwrite or now == before else "KEEP"
    return result


def outdated(mine: dict[str, dict], units: dict[str, dict], steps: dict[str, str]) -> dict[str, dict]:
    """Defaults that stay as this site saved them, although the new parameter suites were published with a later revision.
    Desktops take a record that is newer than its suite and stop at an older one, so it gets the next number."""
    found = {}
    for unit, step in steps.items():
        for table in NUMBERED if step == "KEEP" and unit in mine else ():
            for here, new in zip(mine[unit].get(table, ()), units[unit].get(table, ())):
                if here["revision"] <= new["revision"]:
                    found[unit] = {table: [{**here, "revision": new["revision"] + 1}]}
    return found


def key_columns(kind: Kind) -> dict[str, str]:
    """The column by which the rows of a unit are found in each table."""
    found = {"catalog_release": "release_id", "catalog_release_source": "release_id", "catalog_release_business_month": "release_id",
             "catalog_tou_monthly_stop": "target_release_id", "simulation_preset_value": "release_id", "coupled_parameter_suite": "release_id"}
    for part in kind.parts:
        if isinstance(part, Releases):
            found.update({table: "release_id" for table in (part.payload, *part.tables)})
        else:
            found.update(dict(part.tables))
    return found


async def erase(connection, columns: dict[str, str], units) -> None:
    ids: dict[tuple, set] = {}
    for unit in units:
        for table, rows in unit.items():
            if table not in ANCHORS:
                for row in rows:
                    value = row[columns[table]]
                    # Another country may have a rule of the same name.
                    ids.setdefault((table, row.get("country_code")), set()).add(str(value).lower() if isinstance(value, bool) else str(value))
    for (table, country), wanted in ids.items():
        await connection.fetchval("SELECT public.data_supply_erase($1,$2,$3::text[],$4)", table, columns[table], sorted(wanted), country)


async def write(connection, units) -> None:
    rows: dict[str, list] = {}
    for unit in units:
        for table, given in unit.items():
            rows.setdefault(table, []).extend(given)
    for table in sorted(rows, key=lambda name: (name not in ANCHORS, name)):
        # Several units name the same object.
        distinct = list({dumps(row, sort_keys=True): row for row in rows[table]}.values()) if table in ANCHORS else rows[table]
        # An empty column may be one that this program does not have; then it keeps its default.
        columns = sorted({name for row in distinct for name, value in row.items() if value is not None})
        for start in range(0, len(distinct), BATCH):
            await connection.fetchval("SELECT public.data_supply_write($1,$2::text[],$3::jsonb)", table, columns,
                                      dumps(distinct[start:start + BATCH]))


async def number_taken(connection, units: dict[str, dict]) -> set[str]:
    """Units whose version number a release made at this site already has."""
    owner = {(row["object_id"], row["version"]): (unit, row["release_id"]) for unit, tables in units.items() for row in tables.get("catalog_release", ())}
    if not owner:
        return set()
    rows = await connection.fetch("SELECT object_id::text,version,release_id::text FROM public.catalog_release WHERE object_id=ANY($1::uuid[])",
                                  sorted({key[0] for key in owner}))
    return {owner[key][0] for row in rows if (key := (row["object_id"], row["version"])) in owner and owner[key][1] != row["release_id"]}


async def write_climate(connection, units: dict[str, dict | None]) -> set[str]:
    """Weather and the reference values lie in one row; each kind leaves the other's half as it is. None takes the values away.
    Returns the units that have no weather here to go with."""
    plain = lambda value: json.loads(dumps(value))
    rows, missing = [], set()
    for unit, tables in units.items():
        region, year = unit.split("|")
        text = await connection.fetchval("SELECT metadata::text FROM public.weather_resource_current WHERE region_object_id=$1 AND source_year=$2",
                                         UUID(region), int(year))
        here = json.loads(text) if text else None
        if tables and CLIMATE_TABLE in tables:
            row, values = plain(tables[CLIMATE_TABLE][0]), here or {}
        elif here is None:
            missing.add(unit)
            continue
        else:
            row, values = here, plain(tables[EXPERIENCE_TABLE][0]) if tables else {}
        rows.append(with_reference(row, *(values.get(name) for name in EXPERIENCE)))
    # Through the table's own rules: a version that saved projects use stays readable.
    await connection.executemany(
        "INSERT INTO public.weather_resource_current(country_code,region_object_id,source_year,resource_level,resource_version,artifact_sha256,metadata,updated_by) "
        "VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8) ON CONFLICT(country_code,region_object_id,source_year) DO UPDATE SET resource_level=EXCLUDED.resource_level,"
        "resource_version=EXCLUDED.resource_version,artifact_sha256=EXCLUDED.artifact_sha256,metadata=EXCLUDED.metadata,updated_by=EXCLUDED.updated_by,updated_at=clock_timestamp()",
        [(row["countryCode"], UUID(row["regionObjectId"]), row["year"], row["level"], row["resourceVersion"], row["artifactSha256"], dumps(row), SYSTEM)
         for row in rows])
    return missing


async def apply_part(connection, part: dict, sha256: str, *, overwrite: bool = False) -> Outcome:
    """All of one part or nothing of it."""
    kind, province, units = BY_KEY[part["kind"]], part["province"], part["units"]
    async with connection.transaction():
        await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended('data-supply',0))")
        places = await Places.read(connection)
        mine = await read_units(connection, kind, places, province if kind.regional and places.names else None, own=True)
        rows = await connection.fetch("SELECT unit,digest,provinces FROM public.data_supply_unit WHERE kind=$1", kind.key)
        recorded = {row["unit"]: row["digest"] for row in rows}
        for unit, tables in mine.items():
            if unit not in recorded and as_installed(tables):
                recorded[unit] = digest(tables)
        shipped = {unit: digest(tables) for unit, tables in units.items()}
        steps = plan(shipped, {unit: digest(tables) for unit, tables in mine.items()}, recorded, overwrite)
        # No longer given out: goes away here too, unless it was changed here or belongs to another province as well.
        gone, shared = [], []
        for row in rows:
            if province in row["provinces"] and row["unit"] not in units:
                if len(row["provinces"]) > 1:
                    shared.append(row["unit"])
                else:
                    gone.append(row["unit"])
        remove = [unit for unit in gone if unit in mine and digest(mine[unit]) == recorded[unit]]
        replace = [unit for unit, step in steps.items() if step == "REPLACE"]
        if kind.key in ("climate", "experience"):
            for unit in await write_climate(connection, {unit: units[unit] for unit, step in steps.items() if step in ("ADD", "REPLACE")}):
                del steps[unit]
            if kind.key == "experience":
                await write_climate(connection, dict.fromkeys(remove))
            for unit in remove if kind.key == "climate" else ():
                region, year = unit.split("|")
                await connection.execute("DELETE FROM public.weather_resource_current WHERE region_object_id=$1 AND source_year=$2",
                                         UUID(region), int(year))
        else:
            await erase(connection, key_columns(kind), [mine[unit] for unit in (*remove, *replace) if unit in mine])
            for unit in await number_taken(connection, {unit: units[unit] for unit, step in steps.items() if step in ("ADD", "REPLACE")}):
                if steps[unit] == "REPLACE":
                    await write(connection, [{table: rows for table, rows in mine[unit].items() if table not in ANCHORS}])
                steps[unit] = "KEEP"
            # A release that was replaced or stopped here is still in the database, only not published.
            await erase(connection, key_columns(kind), [units[unit] for unit, step in steps.items() if step in ("ADD", "REPLACE") and "catalog_release" in units[unit]])
            try:
                async with connection.transaction():
                    await write(connection, [units[unit] for unit, step in steps.items() if step in ("ADD", "REPLACE")])
            except Exception as error:
                if "DATA_SUPPLY_COLUMN" in str(error) or "DATA_SUPPLY_TABLE" in str(error):
                    raise NeedsUpdate() from error
                raise
            renumbered = outdated(mine, units, steps)
            await erase(connection, key_columns(kind), [mine[unit] for unit in renumbered])
            await write(connection, list(renumbered.values()))
            changed = [unit for unit, step in steps.items() if step in ("ADD", "REPLACE")]
            for source in kind.parts:
                if isinstance(source, Rows) and source.clock:
                    for names, removed in ((changed, False), (remove, True)):
                        listed: dict[str, list] = {}
                        for name in sorted(names):
                            if name.startswith(source.name + ":"):
                                *country, key = name.removeprefix(source.name + ":").split(":", 1) if source.countries else (name.removeprefix(source.name + ":"),)
                                listed.setdefault(country[0] if country else FIRST, []).append(key)
                        for country, keys in listed.items():
                            await connection.execute("SELECT public.data_supply_changed($1,$2::text[],$3,$4)", source.clock, keys, removed, country)
        await connection.execute("DELETE FROM public.data_supply_unit WHERE kind=$1 AND unit=ANY($2::text[])", kind.key, gone)
        await connection.execute("UPDATE public.data_supply_unit SET provinces=array_remove(provinces,$3) WHERE kind=$1 AND unit=ANY($2::text[])", kind.key, shared, province)
        await connection.executemany(
            "INSERT INTO public.data_supply_unit(kind,unit,provinces,digest) VALUES($1,$2,ARRAY[$3],$4) ON CONFLICT(kind,unit) DO UPDATE SET "
            "provinces=CASE WHEN $3=ANY(data_supply_unit.provinces) THEN data_supply_unit.provinces ELSE data_supply_unit.provinces||$3 END,"
            "digest=EXCLUDED.digest,received_at=now()",
            # A unit that stays with this site keeps the old digest, so it is still recognised as changed next time.
            [(kind.key, unit, province, recorded.get(unit, "0" * 64) if step == "KEEP" else shipped[unit]) for unit, step in steps.items()])
        count = lambda step: sum(value == step for value in steps.values())
        outcome = Outcome(count("ADD"), count("REPLACE"), count("SAME"), len(remove), count("KEEP"))
        await connection.execute(
            "INSERT INTO public.data_supply_part(kind,province,sha256,kept) VALUES($1,$2,$3,$4) ON CONFLICT(kind,province) DO UPDATE SET "
            "sha256=EXCLUDED.sha256,kept=EXCLUDED.kept,received_at=now()", kind.key, province, sha256, outcome.kept)
        if outcome.added or outcome.changed or outcome.removed:
            await connection.execute("UPDATE public.data_supply_state SET state=jsonb_set(state,'{pending}',coalesce(state->'pending','[]'::jsonb)||to_jsonb($1::text[]))",
                                     list(kind.published))
    return outcome


async def publish(connection) -> None:
    """Tells desktops and web pages, once for everything that came in. What was not told before a restart is told after it."""
    async with connection.transaction():
        pending = await connection.fetchval(
            "SELECT ARRAY(SELECT DISTINCT jsonb_array_elements_text(coalesce(state->'pending','[]'::jsonb))) FROM public.data_supply_state FOR UPDATE")
        if pending:
            await connection.execute("SELECT public.data_supply_published($1::text[])", pending)
            await connection.execute("UPDATE public.data_supply_state SET state=state-'pending'")
