"""Deterministic V5 source-key partitioning; no competing source value is chosen here."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Any


MAIN_PRICE_FIELDS = (
    "sharp_cny_kwh", "peak_cny_kwh", "flat_cny_kwh", "valley_cny_kwh",
    "deep_valley_cny_kwh", "capacity_cny_kva_month", "demand_cny_kw_month",
)


@dataclass(frozen=True)
class SourceKeyGroup:
    business_key: str
    source_rows: tuple[dict[str, str], ...]
    selected_row: dict[str, str] | None
    clear_components: dict[str, str]
    pending_component_codes: tuple[str, ...]
    component_options: dict[str, tuple[dict[str, str], ...]]


def partition_source_rows(
    rows: list[dict[str, str]], components: list[dict[str, str]],
) -> dict[str, SourceKeyGroup]:
    """Partition by the frozen source key while preserving every raw alternative.

    A duplicate with identical main prices is one deterministic business value;
    a cleaner-marked CONFLICT stays unresolved even if only one parsed row remains.
    Component alternatives are assessed across *all* rows of a business key.
    """
    grouped_rows: dict[str, list[dict[str, str]]] = defaultdict(list)
    row_to_key: dict[str, str] = {}
    for row in rows:
        row_key, business_key = row["row_key"], row["business_key"]
        if row_key in row_to_key:
            raise ValueError(f"Duplicate source row key: {row_key}")
        row_to_key[row_key] = business_key
        grouped_rows[business_key].append(row)
    grouped_components: dict[str, dict[str, list[dict[str, str]]]] = defaultdict(lambda: defaultdict(list))
    for component in components:
        business_key = row_to_key.get(component["row_key"])
        if business_key is None:
            raise ValueError("Component references an unknown source row")
        grouped_components[business_key][component["component_code"]].append(component)

    result: dict[str, SourceKeyGroup] = {}
    for business_key, source_rows in grouped_rows.items():
        source_rows.sort(key=lambda row: row["row_key"])
        distinct_main_prices = {tuple(row.get(field, "") for field in MAIN_PRICE_FIELDS) for row in source_rows}
        main_conflict = len(distinct_main_prices) > 1 or any(
            row.get("cleaning_status") == "CONFLICT" for row in source_rows
        )
        options = {code: tuple(values) for code, values in grouped_components[business_key].items()}
        clear_components: dict[str, str] = {}
        pending: list[str] = []
        for code, values in options.items():
            nonempty = {item["price_cny_kwh"] for item in values if item["price_cny_kwh"] != ""}
            if len(nonempty) == 1:
                clear_components[code] = next(iter(nonempty))
            elif len(nonempty) > 1:
                pending.append(code)
        result[business_key] = SourceKeyGroup(
            business_key=business_key,
            source_rows=tuple(source_rows),
            selected_row=None if main_conflict else source_rows[0],
            clear_components=clear_components,
            pending_component_codes=tuple(sorted(pending)),
            component_options=options,
        )
    return result


def project_key_values(group: SourceKeyGroup) -> dict[str, Any]:
    """Project only source-determined prices into the formal v3 shape."""
    if group.selected_row is None:
        raise ValueError("A disputed main tariff row requires administrator selection")
    row = group.selected_row
    tier_fields = (
        ("SHARP", "sharp_cny_kwh"), ("PEAK", "peak_cny_kwh"),
        ("FLAT", "flat_cny_kwh"), ("VALLEY", "valley_cny_kwh"),
        ("DEEP_VALLEY", "deep_valley_cny_kwh"),
    )
    return {
        "rates": [
            {"tierCode": tier, "energyPrice": row[field]}
            for tier, field in tier_fields if row.get(field, "") != ""
        ],
        "capacityPriceCnyPerKvaMonth": row.get("capacity_cny_kva_month") or None,
        "demandPriceCnyPerKwMonth": row.get("demand_cny_kw_month") or None,
        "components": [
            {"componentCode": code, "energyPrice": value}
            for code, value in sorted(group.clear_components.items())
        ],
        "pendingComponentCodes": list(group.pending_component_codes),
    }
