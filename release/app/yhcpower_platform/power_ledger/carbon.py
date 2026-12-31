"""The rules of the carbon ledger: whole grams of CO2, worked out from the electricity ledger and a fixed factor.

A month is booked once it is complete and fits the grid company's bill. The text names the fingerprint of every day and
of both factors, so anybody can work it out again (packages/domain/src/powerLedger.js) and it needs no signature. A
newer factor never changes a booked month; corrected electricity or a green certificate gives it a new revision.
These are results of accounting, not credits: nothing in here can be sold or handed on.
"""
from __future__ import annotations

import json

from . import ledger
from .ledger import LedgerError, text_of

RULE = "C1"
MWH = 1_000_000
SOLD, USED = "CERT_SOLD", "CERT_USED"
ANNOUNCED = {"year": 2023, "source": "生态环境部、国家统计局、国家能源局公告 2025 年第 47 号", "published": "2025-12-31"}
# Amount: which electricity of a day, and to whom it belongs. Self-used PV takes its green attribute to the consumer.
AMOUNTS = {"use": ("IN", "LOAD"), "market": ("IN", "LOAD"), "onSite": ("greenLoad", "LOAD"), "sold": ("pvOut", "PV")}


def factor_text(area: str, scope: str, grams_per_mwh: int, *, year: int | None, source: str, published: str | None = None, release: str | None = None) -> str:
    """`scope`: AVERAGE of all electricity in the area, or MARKET, the rest once traded green electricity is taken out."""
    if scope not in ("AVERAGE", "MARKET") or not 0 < grams_per_mwh < 5_000_000:
        raise LedgerError("POWER_CARBON_FACTOR_INVALID")
    return text_of({"v": 1, "area": area, "scope": scope, "gramsPerMwh": grams_per_mwh, "year": year, "source": source, "published": published, "release": release})


# Everything bought beyond the certificates counts with this one; it exists only for the whole country.
NATIONAL_MARKET = factor_text("全国", "MARKET", 609_600, **ANNOUNCED)


def certified(uses: list[tuple[str, int, str]]) -> tuple[int, int]:
    """Wh of the certificates sold and used."""
    sold, used = (sum(wh for kind, wh, _ in uses if kind == which) for which in (SOLD, USED))
    return sold, used


def green_fits(total: dict, uses: list[tuple[str, int, str]]) -> bool:
    sold, used = certified(uses)
    return sold <= total["pvOut"] and used <= total["IN"]


def waits(days: list[tuple[int, dict]], next_month: int, bill: dict | None, uses: list[tuple[str, int, str]]) -> str | None:
    """Why a finished month cannot be booked yet. Days as (start, sums) in order."""
    if any(b[0] - a[0] != 86400 for a, b in zip(days, days[1:])) or days[-1][0] + 86400 != next_month \
            or any(total["A"] + total["B"] + total["C"] != 96 for _, total in days):
        return "GAPS"
    if any(total["C"] for _, total in days):
        return "ESTIMATES"
    if bill is None:
        return "BILL"
    if not bill["bought"]["fits"] or not bill["sold"]["fits"]:
        return "BILL_DIFFERS"
    return None if green_fits({key: sum(total[key] for _, total in days) for key in ("IN", "pvOut")}, uses) else "GREEN"


def grams(total: dict, average: int, market: int, uses: list[tuple[str, int, str]]) -> dict[str, int]:
    """`total` of the month in Wh. Electricity whose certificate was sold is no longer the owner's to count."""
    sold, used = certified(uses)
    return {"use": total["IN"] * average // MWH, "market": max(0, total["IN"] - used) * market // MWH,
            "onSite": total["greenLoad"] * average // MWH, "sold": max(0, total["pvOut"] - sold) * average // MWH}


def month_text(project: str, month: str, revision: int, replaces: str | None, days: list[tuple[str, str, dict]], average: str, market: str,
               uses: list[tuple[str, int, str]]) -> str:
    """`days` as (day, root, sums); `average` and `market` are the texts of the factors."""
    total = {key: sum(sums[key] for _, _, sums in days) for key in ("IN", "greenLoad", "pvOut")}
    return text_of({
        "v": 1, "project": project, "month": month, "revision": revision, "replaces": replaces, "rule": RULE,
        "average": ledger.fingerprint(average), "market": ledger.fingerprint(market),
        "days": [[day, root, sums["IN"], sums["greenLoad"], sums["pvOut"]] for day, root, sums in days],
        "green": [list(use) for use in sorted(uses)],
        "grams": grams(total, json.loads(average)["gramsPerMwh"], json.loads(market)["gramsPerMwh"], uses)})


def split(amount: int, weights: dict[str, int]) -> dict[str, int]:
    """Whole grams by whole Wh, adding up exactly."""
    whole = sum(weights.values())
    if not whole:
        return {}
    parts = {who: amount * wh // whole for who, wh in weights.items()}
    left = amount - sum(parts.values())
    for who in sorted(weights, key=lambda who: (-(amount * weights[who] % whole), who))[:left]:
        parts[who] += 1
    return parts


def owned(days: list[tuple[int, dict]], rights: list[dict], amounts: dict[str, int]) -> list[tuple[str, str, int]]:
    """(amount, company, grams) for everything that has an owner."""
    result = []
    for name, (what, kind) in AMOUNTS.items():
        base = {role: 0 for role in ledger.OWNED.values()}
        weights = ledger.owned([(start, base | {ledger.OWNED[kind]: total[what]}) for start, total in days], rights).get(kind, {})
        result += [(name, company, part) for company, part in split(amounts[name], weights).items()]
    return result
