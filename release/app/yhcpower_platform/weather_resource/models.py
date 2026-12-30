from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from math import isfinite
from types import MappingProxyType
from typing import Literal, Mapping

FIELDS = ("ghi_w_m2", "dhi_w_m2", "dni_w_m2", "temp_c", "wind_10m_m_s", "rh_pct", "pressure_kpa")
UNITS = MappingProxyType(dict(zip(FIELDS, ("W/m2", "W/m2", "W/m2", "degC", "m/s", "%", "kPa"))))
Level = Literal["COUNTY", "CITY", "PROVINCE"]


@dataclass(frozen=True, slots=True)
class Coverage:
    valid_members: int
    expected_members: int
    valid_leaves: int
    expected_leaves: int

    def __post_init__(self):
        numbers = (self.valid_members, self.expected_members, self.valid_leaves, self.expected_leaves)
        if any(type(n) is not int or n < 0 for n in numbers):
            raise ValueError("coverage counts must be nonnegative integers")
        if self.valid_members > self.expected_members or self.valid_leaves > self.expected_leaves:
            raise ValueError("valid coverage exceeds expected coverage")


@dataclass(frozen=True, slots=True)
class AnnualSeries:
    location_key: str
    level: Level
    year: int
    hours: tuple[datetime, ...]
    values: Mapping[str, tuple[float | None, ...]]
    coverage: Mapping[str, tuple[Coverage, ...]]
    leaf_keys: frozenset[str]
    time_standard: Literal["BJT"] = "BJT"
    hour_label_convention: Literal["START_0_23"] = "START_0_23"

    def __post_init__(self):
        if not self.location_key or self.level not in ("COUNTY", "CITY", "PROVINCE"):
            raise ValueError("invalid location or level")
        if set(self.values) != set(FIELDS) or set(self.coverage) != set(FIELDS):
            raise ValueError("seven weather fields are required")
        if not self.leaf_keys:
            raise ValueError("leaf identity is required")
        size = len(self.hours)
        for field in FIELDS:
            values, coverage = self.values[field], self.coverage[field]
            if len(values) != size or len(coverage) != size:
                raise ValueError("values and coverage must share the hour axis")
            for value, cov in zip(values, coverage):
                if value is not None and (isinstance(value, bool) or not isfinite(value)):
                    raise ValueError("weather values must be finite or missing")
                if (value is None) != (cov.valid_members == 0):
                    raise ValueError("missing value and valid coverage disagree")
        object.__setattr__(self, "values", MappingProxyType({f: tuple(self.values[f]) for f in FIELDS}))
        object.__setattr__(self, "coverage", MappingProxyType({f: tuple(self.coverage[f]) for f in FIELDS}))


@dataclass(frozen=True, slots=True)
class CalculationSeries:
    hours: tuple[datetime, ...]
    values: Mapping[str, tuple[float, ...]]
    missing_flags: Mapping[str, tuple[bool, ...]]
