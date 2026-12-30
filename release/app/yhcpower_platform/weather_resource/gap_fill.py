"""Fills hours that the source left empty: python -m yhcpower_platform.weather_resource.gap_fill

The source year is counted in local time, so counties west or east of Beijing lack the first or the last
hours of the Beijing-time year. A single missing hour takes the average of the hours before and after it;
two or three in a row pass evenly from one to the other. The year is a typical year that repeats, so the
hour before 1 January 00:00 is the last known hour of 31 December.

Observed values are never touched. A filled year is a new file and a new version; the earlier file stays,
and the earlier version stays readable for projects that adopted it. Every missing hour lies at night: the
radiation filled in is 0, as calculations already assumed, so reference tilts, resource hours and
correction coefficients remain valid and only follow the new file name. Running it again changes nothing.
"""
from __future__ import annotations

import asyncio
import gzip
import json

from .artifacts import WeatherArtifactStore
from .irradiance_correction import seal_metadata
from .models import AnnualSeries, FIELDS
from .service import _summary

RULE = "NEIGHBOUR_HOURS_LINEAR_CYCLIC_YEAR_V1"
LONGEST = 3
RADIATION = ("ghi_w_m2", "dhi_w_m2", "dni_w_m2")
# The author the base data of a new site is published under; no signed-in person does this.
SITE = "00000000-0000-4000-8000-000000000001"


def gaps(values) -> list[tuple[int, int]]:
    """Runs of missing hours as (first index, length); a run may continue from December into January."""
    size = len(values)
    missing = [index for index, value in enumerate(values) if value is None]
    if len(missing) == size:
        return [(0, size)] if size else []
    runs = []
    for index in missing:
        if values[index - 1] is None:  # index -1 is the last hour of the year
            continue
        length = 1
        while values[(index + length) % size] is None:
            length += 1
        runs.append((index, length))
    return runs


def fill(series: AnnualSeries) -> tuple[AnnualSeries, list[dict]]:
    """The series without its short gaps, and what was filled."""
    values, coverage, filled = dict(series.values), dict(series.coverage), {}
    size = len(series.hours)
    for field in FIELDS:
        numbers, known = list(series.values[field]), list(series.coverage[field])
        for start, length in gaps(series.values[field]):
            before, after = (start - 1) % size, (start + length) % size
            if length > LONGEST or field in RADIATION and (numbers[before] or numbers[after]):
                continue
            step = (numbers[after] - numbers[before]) / (length + 1)
            for offset in range(length):
                index = (start + offset) % size
                numbers[index] = round(numbers[before] + step * (offset + 1), 4)
                known[index] = known[after]
            filled.setdefault((start, length), []).append(field)
        values[field], coverage[field] = tuple(numbers), tuple(known)
    notes = [dict(start=series.hours[start].isoformat(timespec="minutes"), hours=length, fields=fields, rule=RULE)
             for (start, length), fields in sorted(filled.items())]
    if not notes:
        return series, []
    return AnnualSeries(series.location_key, series.level, series.year, series.hours, values, coverage, series.leaf_keys), notes


def incomplete(row: dict) -> bool:
    return any(row["summary"][field]["validHours"] < row["summary"][field]["expectedHours"] for field in FIELDS)


def _prepare(source: WeatherArtifactStore, target: WeatherArtifactStore, digest: str):
    series = source.read(digest)
    completed, notes = fill(series)
    if not notes:
        return None
    proofs = json.loads(gzip.decompress(source.read_bytes(digest)))["proofHashes"]
    return target.write(completed, proof_hashes=proofs), _summary(completed), notes


def _follow(value, names: dict[str, str]):
    """Derived facts name the file they were calculated from."""
    if isinstance(value, dict):
        return {key: names.get(item, item) if key == "sourceArtifactSha256" else _follow(item, names) for key, item in value.items()}
    return [_follow(item, names) for item in value] if isinstance(value, list) else value


def completed_rows(rows: list[dict], source: WeatherArtifactStore, target: WeatherArtifactStore) -> list[dict]:
    """The rows that change. Their new files are written to the target; no file is changed or removed."""
    done = {}
    for row in filter(incomplete, rows):
        try:
            result = _prepare(source, target, row["artifactSha256"])
        except FileNotFoundError:  # not on this server yet; a later run fills it
            continue
        if result:
            done[row["artifactSha256"]] = result
    names = {digest: result[0] for digest, result in done.items()}
    changed = []
    for row in rows:
        new = _follow(row, names)
        if row["artifactSha256"] in done:
            artifact, summary, notes = done[row["artifactSha256"]]
            new.update(artifactSha256=artifact, summary=summary, filledHours=notes, boundaryGaps=[])
        if new != row:
            changed.append(seal_metadata(new))
    return changed


async def _publish(repository, geo, changed: list[dict], country: str, year: int, revision: int) -> None:
    for attempt in range(5):
        try:
            # Regions stay as they are, so the latest region revision is the right one at any moment.
            await repository.publish_batch(changed, country_code=country, year=year, actor_id=SITE, expected_weather_revision=revision,
                                           expected_catalog_revision=await geo.current_publication_revision())
            return
        except ValueError as error:
            if str(error) != "GEO_REVISION_CHANGED_BEFORE_PUBLICATION" or attempt == 4:
                raise


async def run(repository, geo, source: WeatherArtifactStore, target: WeatherArtifactStore, *, country: str = "CN", year: int = 2024) -> int:
    """Publishes the completed years in one step; returns how many regions changed."""
    for attempt in range(3):
        revision = await repository.revision()
        rows = [*await repository.list_base_metadata(country, year), *await repository.list_county_metadata(country, year)]
        changed = await asyncio.to_thread(completed_rows, rows, source, target)
        if not changed:
            return 0
        try:
            await _publish(repository, geo, changed, country, year, revision)
            return len(changed)
        except ValueError as error:
            # Someone published climate data meanwhile: start again from what is there now.
            if str(error) != "WEATHER_REVISION_CHANGED_BEFORE_PUBLICATION" or attempt == 2:
                raise
    return 0


def main() -> None:
    from ..main import create_app
    weather = create_app().state.weather
    if weather.artifact_store is None:
        raise SystemExit("没有配置气候文件的位置")
    changed = asyncio.run(run(weather.repository, weather.geo_service, weather.artifact_store, weather.artifact_store))
    print(f"已补齐缺失的小时，更新 {changed} 个地区" if changed else "气候数据没有需要补的小时", flush=True)


if __name__ == "__main__":
    main()
