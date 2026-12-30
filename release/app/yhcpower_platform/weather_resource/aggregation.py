from __future__ import annotations

from math import fsum
from collections.abc import Sequence
from .models import AnnualSeries, Coverage, FIELDS, Level


def aggregate_children(location_key: str, level: Level, children: Sequence[AnnualSeries], *,
                       expected_members: int, expected_leaves: int) -> AnnualSeries:
    if level not in ("CITY", "PROVINCE") or any(c.level != ("COUNTY" if level == "CITY" else "CITY") for c in children):
        raise ValueError("aggregation level must be county to city or city to province")
    if not children:
        raise ValueError("at least one explicit member is needed for the time axis")
    if len({c.location_key for c in children}) != len(children):
        raise ValueError("duplicate aggregation member")
    leaves: set[str] = set()
    for child in children:
        if leaves.intersection(child.leaf_keys):
            raise ValueError("duplicate descendant county across member paths")
        leaves.update(child.leaf_keys)
    if (type(expected_members) is not int or type(expected_leaves) is not int or expected_members < len(children)
            or expected_leaves < len(leaves)):
        raise ValueError("expected membership cannot be smaller than supplied members")
    first = children[0]
    if any((c.year, c.hours, c.time_standard, c.hour_label_convention) !=
           (first.year, first.hours, "BJT", "START_0_23") for c in children):
        raise ValueError("children must have the same BJT year and hour axis")
    if any(c.coverage[f][i].expected_leaves > expected_leaves for c in children for f in FIELDS for i in range(len(first.hours))):
        raise ValueError("expected leaf coverage exceeds the parent")
    values, coverages = {}, {}
    for field in FIELDS:
        field_values, field_coverages = [], []
        for i in range(len(first.hours)):
            valid = [c.values[field][i] for c in children if c.values[field][i] is not None]
            valid_leaves = sum(c.coverage[field][i].valid_leaves for c in children)
            if sum(c.coverage[field][i].expected_leaves for c in children) > expected_leaves:
                raise ValueError("expected leaf membership exceeds the parent")
            field_values.append(fsum(valid) / len(valid) if valid else None)
            field_coverages.append(Coverage(len(valid), expected_members, valid_leaves, expected_leaves))
        values[field], coverages[field] = tuple(field_values), tuple(field_coverages)
    return AnnualSeries(location_key, level, first.year, first.hours, values, coverages, frozenset(leaves))
