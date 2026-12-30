"""SPOT_BANDING_V1 pure business arithmetic, shared byte-for-byte with Desktop.

No I/O, timezone conversion, publication rule or year-completeness gate lives here.
Raw decimal text is retained; presentation and stored summaries round HALF_UP to
six places. Identical *original* prices form indivisible duration groups.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext
from typing import Any, Iterable, Mapping
import re

POLICY_VERSION = "SPOT_BANDING_V1"
PRICE_QUANTUM = Decimal("0.000001")
_HOUR = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:00:00\Z")
_PRICE = re.compile(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\Z")


class SpotPriceError(ValueError):
    pass


def exact_price(value: Any) -> Decimal:
    # Never accept a binary float that may already have changed the source value.
    if isinstance(value, bool) or not isinstance(value, (str, int, Decimal)):
        raise SpotPriceError("INVALID_PRICE: price must be exact decimal text")
    text = str(value).strip()
    if len(text) > 128 or not _PRICE.fullmatch(text):
        raise SpotPriceError("INVALID_PRICE: expected finite decimal")
    try:
        result = Decimal(text)
        if not result.is_finite() or abs(result.adjusted()) > 64:
            raise SpotPriceError("INVALID_PRICE: decimal exponent outside supported bounds")
        return result
    except InvalidOperation as error:
        raise SpotPriceError("INVALID_PRICE: expected finite decimal") from error


def fixed6(value: Decimal) -> str:
    with localcontext() as context:
        context.prec = 160
        rounded = value.quantize(PRICE_QUANTUM, rounding=ROUND_HALF_UP)
    # One canonical zero; a real negative nonzero value still remains negative.
    return format(abs(rounded) if rounded.is_zero() else rounded, ".6f")


def _summary(assignments: list[dict[str, Any]], period: str) -> dict[str, Any]:
    present = [row for row in assignments if row["band"] is not None]
    bands = []
    with localcontext() as context:
        context.prec = 160
        for band in range(1, 6):
            values = [row["_exact"] for row in present if row["band"] == band]
            mean = sum(values, Decimal(0)) / len(values) if values else None
            bands.append({"band": band, "sourceHourCount": len(values),
                          "durationMinutes": len(values) * 60,
                          "averagePriceCnyPerKwh": fixed6(mean) if mean is not None else None})
    values = [row["_exact"] for row in present]
    return {"yearMonth": period, "sourceHourCount": len(present),
            "missingHourCount": len(assignments) - len(present), "bands": bands,
            "minimumPriceCnyPerKwh": fixed6(min(values)) if values else None,
            "maximumPriceCnyPerKwh": fixed6(max(values)) if values else None}


def derive_spot_price_bands(hourly: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
    days: dict[str, list[dict[str, Any]]] = defaultdict(list)
    seen: set[str] = set()
    for source in hourly:
        stamp = source.get("timestamp")
        if not isinstance(stamp, str) or not _HOUR.fullmatch(stamp):
            raise SpotPriceError("INVALID_HOUR: expected local YYYY-MM-DDTHH:00:00")
        try:
            datetime.fromisoformat(stamp)
        except ValueError as error:
            raise SpotPriceError(f"INVALID_HOUR: {stamp}") from error
        if stamp in seen:
            raise SpotPriceError(f"DUPLICATE_HOUR: {stamp}")
        seen.add(stamp)
        value = source.get("priceCnyPerKwh")
        raw = source.get("sourcePriceText")
        exact = exact_price(value if raw is None else raw) if value is not None else None
        row = dict(source, priceCnyPerKwh=fixed6(exact) if exact is not None else None,
                   _exact=exact, band=None, durationMinutes=60)
        days[stamp[:10]].append(row)

    daily = []
    months: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for date, unsorted in sorted(days.items()):
        rows = sorted(unsorted, key=lambda row: row["timestamp"])
        counts: dict[Decimal, int] = defaultdict(int)
        for row in rows:
            if row["_exact"] is not None:
                counts[row["_exact"]] += 60
        prices = sorted(counts)
        if not prices:
            mapping = {}
        elif len(prices) < 5:
            mapping = dict(zip(prices, {1: (3,), 2: (1, 5), 3: (1, 3, 5), 4: (1, 2, 4, 5)}[len(prices)]))
        else:
            cumulative = [0]
            for price in prices:
                cumulative.append(cumulative[-1] + counts[price])
            total = cumulative[-1]
            boundaries = [min(range(len(cumulative)),
                              key=lambda j: (abs(5 * cumulative[j] - k * total), -j))
                          for k in range(1, 5)]
            mapping = {price: 1 + sum(group > edge for edge in boundaries)
                       for group, price in enumerate(prices, 1)}
        for row in rows:
            row["band"] = mapping.get(row["_exact"])
        months[date[:7]].extend(rows)
        daily.append({"date": date, "assignments": [
            {key: value for key, value in row.items() if key != "_exact"} for row in rows]})
    return {"policyVersion": POLICY_VERSION, "rounding": "HALF_UP_6",
            "daily": daily, "monthly": [_summary(rows, month) for month, rows in sorted(months.items())]}
