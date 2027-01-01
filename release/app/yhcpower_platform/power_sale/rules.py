"""The arithmetic of the electricity bills: whole Wh and 分, prices as exact decimals. No database and no clock in here."""
from __future__ import annotations

from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from ..settlement.rules import fee, last_day, next_month

TIERS = ("SHARP", "PEAK", "FLAT", "VALLEY", "DEEP_VALLEY")
ALL = "ALL"          # Electricity that is not divided into periods.
DIGIT_WH = 1000      # Two good meters may contradict each other in their last digit.


def split(amount: int, weights: list[tuple[str, int]]) -> list[tuple[str, int]]:
    """In proportion to the weights and adding up exactly; the largest remainders get what is left."""
    whole, sign, amount = sum(weight for _, weight in weights), -1 if amount < 0 else 1, abs(amount)
    parts = [[key, amount * weight // whole, amount * weight % whole] for key, weight in weights]
    left = amount - sum(part[1] for part in parts)
    for part in sorted(parts, key=lambda part: -part[2])[:left]:
        part[1] += 1
    return [(key, sign * value) for key, value, _ in parts]


def money(wh: int, price: Decimal, bps: int = 10000) -> int:
    """分 for so many Wh at yuan per kWh, half up. Rounded once, at the end."""
    return int((Decimal(wh) * price * bps / 100000).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def version_on(versions, day: date):
    """What holds on a day: the last start until then, and of several for one start the one written last."""
    return max((row for row in versions if row["from_day"] <= day), key=lambda row: (row["from_day"], row["id"]), default=None)


def agreement_for(versions, month: str):
    """A month follows the version of its first day; the month in which everything begins follows the first one."""
    first, last = date.fromisoformat(month + "-01"), last_day(month)
    found = version_on(versions, first)
    if found is None:
        start = min((row["from_day"] for row in versions if row["from_day"] <= last), default=None)
        found = version_on(versions, start) if start else None
    return found


def months_between(first: str, last: str) -> list[str]:
    result = []
    while first <= last:
        result.append(first)
        first = next_month(first)
    return result


def day_tiers(periods: list[dict], month: int) -> list[str] | None:
    """The period of every minute of a day, or None if the published table does not say it plainly for all of them."""
    minutes: list[str | None] = [None] * 1440
    for period in periods:
        if period["month"] != month:
            continue
        if period["dayTypeCode"] != "ALL_DAYS":
            return None
        for minute in range(period["startMinute"], period["endMinute"]):
            if minutes[minute] not in (None, period["tierCode"]):
                return None
            minutes[minute] = period["tierCode"]
    return None if None in minutes else minutes


def month_energy(records: list[dict], tiers: list[str] | None, start: int, end: int) -> dict | None:
    """Self-used (PV less sold) and sold Wh of a month from its valid records; `start` and `end` in seconds, at midnight in China.

    A record over the border of two periods is divided by minutes. None if there is no PV meter. `unclear` says that more was sold
    than made in some period, as with a battery that sells: these records alone do not tell what the user got."""
    if not records or not all("PV" in record["meters"] for record in records):
        return None
    used, sold, spread, covered = {}, 0, 0, 0
    for record in records:
        made, out = (b - a for a, b in (record["meters"]["PV"], record["meters"].get("OUT", (0, 0))))
        sold, covered = sold + out, covered + (record["to"] - record["from"]) // 60
        if tiers is None:
            used[ALL] = used.get(ALL, 0) + made - out
            continue
        weights: dict[str, int] = {}
        for minute in range((record["from"] - start) // 60 % 1440, (record["from"] - start) // 60 % 1440 + (record["to"] - record["from"]) // 60):
            weights[tiers[minute]] = weights.get(tiers[minute], 0) + 1
        if len(weights) > 1:
            spread += abs(made - out)
        for tier, wh in split(made - out, list(weights.items())):
            used[tier] = used.get(tier, 0) + wh
    unclear = any(wh < -DIGIT_WH for wh in used.values())
    return {"used": {tier: max(0, wh) for tier, wh in used.items()}, "surplus": sold, "spreadWh": spread, "unclear": unclear,
            "missingMinutes": max(0, (end - start) // 60 - covered), "records": len(records), "lastSeq": max(record["seq"] for record in records)}


def discount_of(discounts: dict, tier: str) -> int | None:
    if tier in discounts:
        return discounts[tier]
    if ALL in discounts:
        return discounts[ALL]
    # Electricity as one total can only be discounted if every period has the same discount.
    return next(iter(set(discounts.values()))) if tier == ALL and len(set(discounts.values())) == 1 else None


def price_of(prices: dict, tier: str):
    """A price typed for this period, else the published one; a price list without periods has one price for everything."""
    typed, published = prices.get("hand", {}), prices.get("published", {})
    if tier in typed:
        return Decimal(typed[tier]), "HAND"
    if tier in published:
        return Decimal(published[tier]), "PUBLISHED"
    if len(published) == 1:
        return Decimal(next(iter(published.values()))), "PUBLISHED"
    return None, None


def work_out(terms: dict, used: dict[str, int] | None, surplus: int | None, prices: dict) -> dict:
    """The lines of a bill and its total, or what is still missing for one."""
    lines, missing, mode = [], [], terms["mode"]
    if not used:
        missing.append("KWH")
        used = {}
    if mode == "FIXED" and used:   # One price: the periods make no difference and are rounded once.
        price = Decimal(terms["fixedPrice"])
        lines.append({"tier": ALL, "wh": sum(used.values()), "price": str(price), "priceFrom": "AGREEMENT", "fen": money(sum(used.values()), price)})
    elif used:
        for tier in (*TIERS, ALL):
            if tier not in used or not used[tier] and len(used) > 1:
                continue
            price, source = price_of(prices, tier)
            bps = discount_of(terms["discounts"], tier) if mode == "DISCOUNT" else 10000
            if price is None:
                missing.append("PRICE:" + tier)
            if bps is None:
                missing.append("PERIODS")
            lines.append({"tier": tier, "wh": used[tier], "price": None if price is None else str(price), "priceFrom": source, **({"bps": bps} if mode == "DISCOUNT" else {}),
                          "fen": None if price is None or bps is None else money(used[tier], price, bps)})
    known = not missing
    energy = sum(line["fen"] for line in lines) if known else None
    result = {"lines": lines, "missing": missing, "savedFen": None, "surplus": None, "totalFen": None}
    if known and mode == "SAVING":
        result["savedFen"], energy = energy, fee(energy, terms["savingBps"])
    if terms.get("surplusPrice") is not None:
        if surplus is None:
            missing.append("SURPLUS")
            known = False
        else:
            price = Decimal(terms["surplusPrice"])
            result["surplus"] = {"wh": surplus, "price": str(price), "fen": money(surplus, price)}
    if known:
        result["energyFen"] = energy
        result["totalFen"] = max(0, energy + (result["surplus"]["fen"] if result["surplus"] else 0))
    return result


def allot(amount: int, parties: list[dict], deductions: list[dict], taken: dict[str, int]) -> list[tuple[str | None, str | None, int]]:
    """What one receipt brings: (party, deduction, 分). First the deductions, a fixed one until it is reached in its month (`taken`: what earlier
    receipts of the month already gave), a relative one from this receipt; what is left goes to the parties by their shares."""
    lines, left = [], amount
    for row in deductions:
        want = max(0, row["fen"] - taken.get(row["name"], 0)) if row.get("fen") is not None else fee(amount, row["bps"])
        take = min(left, want)
        if take:
            lines.append((None, row["name"], take))
            left -= take
    if left:
        lines += [(party, None, fen) for party, fen in split(left, [(row["party"], row["bps"]) for row in parties]) if fen]
    return lines
