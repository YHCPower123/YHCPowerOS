"""The arithmetic of 后评估: whole numbers only (Wh, 分, millionths).

Rules set here, not by a standard:
- The first year of operation begins with the month of the first day and has twelve calendar months.
- The first month is forecast by its days in operation; the other months are taken whole.
- The forecast of year n is that of year 1 times the figure of year n of the calculation; after its last year the last figure stays.
- A month counts if its generation is known and nothing of it is missing, or if somebody took it in knowingly.
- A year is judged when all of its twelve months count; before that only the figures so far are shown."""
from __future__ import annotations

from calendar import monthrange
from datetime import date

from ..settlement.rules import last_day

MILLION = 1_000_000
CAUSES = ("CURTAILED", "FAULT", "SHADE", "DIRT", "WEATHER", "DATA")
MOST_YEARS = 60


def share(value: int, part: int, whole: int) -> int:
    """value × part ÷ whole, rounded half up."""
    return (2 * value * part + whole) // (2 * whole)


def following(day: date, months: int) -> date:
    at = day.year * 12 + day.month - 1 + months
    return date(at // 12, at % 12 + 1, 1)


def months_from(start: date, open_month: date) -> list[date]:
    """The finished months of operation; `open_month` is the running one."""
    first = start.replace(day=1)
    count = (open_month.year - first.year) * 12 + open_month.month - first.month
    return [following(first, at) for at in range(max(0, min(count, MOST_YEARS * 12)))]


def ran(start: date, month: date) -> tuple[int, int]:
    """Days in operation of a month and all its days."""
    days = monthrange(month.year, month.month)[1]
    return (days - start.day + 1 if (month.year, month.month) == (start.year, start.month) else days), days


def of_year(body: dict, year: int) -> dict:
    return body["years"][min(year, len(body["years"])) - 1]


def month_forecast(body: dict, start: date, month: date, year: int) -> tuple[int, int] | None:
    """Generation and self-used Wh; None for a forecast that only has a yearly figure: its months are not guessed."""
    row = next((row for row in body["months"] if row["month"] == month.month), None)
    if row is None:
        return None
    (days, whole), ppm = ran(start, month), of_year(body, year)["ppm"]
    return tuple(share(value, ppm * days, MILLION * whole) for value in (row["pvWh"] + row["windWh"], row["selfWh"]))


def ratio(real: int, forecast: int | None) -> int | None:
    """In millionths."""
    return share(real, MILLION, forecast) if forecast else None


def verdict(real: int, forecast: int | None, setting: dict) -> str | None:
    if not forecast:
        return None
    off = abs(real - forecast) * 10000
    if off <= setting["nearBps"] * forecast:
        return "SAME"
    side = "HIGH" if real > forecast else "LOW"
    return "MUCH_" + side if off >= setting["farBps"] * forecast else side


def hours(wh: int, watts: int | None) -> int | None:
    """Equivalent hours in thousandths."""
    return share(wh, 1000, watts) if watts else None


def of_ledger(sums: list[dict], start: date, month: date) -> dict:
    """A month from the day sums of the ledger. A day has 96 quarter-hours; those without a record are missing."""
    days, _ = ran(start, month)
    wh, out = (sum(row[key] for row in sums) for key in ("PV", "pvOut"))
    missing = max(0, days * 96 - sum(row["A"] + row["B"] + row["C"] for row in sums)) * 15
    return {"from": "LEDGER", "wh": wh, "selfWh": max(0, wh - out), "missingMinutes": missing, "lack": "HOURS" if missing else None}


def of_bill(body: dict) -> dict | None:
    """A month from an issued electricity bill: what the user got and what went to the grid, if the bill says so."""
    if not body.get("lines"):
        return None
    used, surplus = sum(line["wh"] for line in body["lines"]), body.get("surplus")
    missing = body["energy"].get("missingMinutes") or 0
    return {"from": "BILL", "wh": used + (surplus["wh"] if surplus else 0), "selfWh": used if surplus else None, "missingMinutes": missing,
            "lack": "SURPLUS" if not surplus else "HOURS" if missing else None}


def real_month(ledger: dict | None, bill: dict | None, typed: dict | None, wind: bool) -> dict:
    """Ledger before bill before typed. Where these two cannot tell the whole generation, a typed figure stands in: a bill without
    what went to the grid, and both of them if the forecast has wind (`wind`), which they do not count."""
    found = ledger or bill
    if found and wind:
        found = {**found, "lack": "WIND"}
    if typed and typed["wh"] is not None and (found is None or found["lack"] in ("SURPLUS", "WIND")):
        found = {"from": "HAND", "wh": typed["wh"], "selfWh": typed["selfWh"], "missingMinutes": 0, "lack": None}
    return found or {"from": None, "wh": None, "selfWh": None, "missingMinutes": 0, "lack": None}


def compare(body: dict | None, start: date, rows: list[dict], setting: dict) -> dict:
    """`rows`: the finished months in order, each {month, from, wh, selfWh, lack, included, fen}."""
    watts = body["watts"] if body else None
    months, years = [], []
    for at, row in enumerate(rows):
        year = at // 12 + 1
        planned = month_forecast(body, start, row["month"], year) if body else None
        counts = row["wh"] is not None and (row["lack"] is None or row["included"])
        plan = planned[0] if planned else None
        months.append({**row, "year": year, "counts": counts, "forecastWh": plan, "forecastSelfWh": planned[1] if planned else None,
                       "hours": hours(row["wh"], watts) if row["wh"] is not None else None, "ratio": ratio(row["wh"], plan) if counts else None,
                       "verdict": verdict(row["wh"], plan, setting) if counts else None})
    for at in range(0, len(months), 12):
        years.append(year_of(body, start, months[at:at + 12], setting, watts))
    return {"months": months, "years": years}


def year_of(body: dict | None, start: date, rows: list[dict], setting: dict, watts: int | None) -> dict:
    year, counted = rows[0]["year"], [row for row in rows if row["counts"]]
    full, wh = len(counted) == 12, sum(row["wh"] for row in counted)
    plan = None
    if body and body["months"]:
        plan = sum(row["forecastWh"] for row in counted)
    elif body and full:   # Only a yearly figure: by the days in operation of this year.
        first, end = rows[0]["month"], last_day(rows[-1]["month"].isoformat()[:7])
        whole = (end - first).days + 1
        plan = share(body["yearWh"], of_year(body, year)["ppm"] * (whole - (start.day - 1 if year == 1 else 0)), MILLION * whole)
    own = [row for row in counted if row["selfWh"] is not None]
    made, kept = sum(row["wh"] for row in own), sum(row["selfWh"] for row in own)
    if body and body["months"]:
        own_plan = ratio(sum(row["forecastSelfWh"] for row in own), sum(row["forecastWh"] for row in own))
    else:
        own_plan = body["selfPpm"] if body and own else None
    paid = [row for row in rows if row["fen"] is not None]
    due = of_year(body, year)["revenueFen"] if body else None
    if due is not None and year == 1 and plan is not None and full:   # The first year without the days before the start.
        whole_year = sum(row["pvWh"] + row["windWh"] for row in body["months"]) or body["yearWh"]
        due = share(due, plan, whole_year) if whole_year else due
    elif year == 1:
        due = None if start.day > 1 else due
    fen = sum(row["fen"] for row in paid)
    due = due if len(paid) == 12 else None
    return {"year": year, "from": rows[0]["month"], "to": rows[-1]["month"], "counted": len(counted), "full": full, "wh": wh if counted else None, "forecastWh": plan if counted else None,
            "ratio": ratio(wh, plan) if counted else None, "verdict": verdict(wh, plan, setting) if full else None,
            "hours": hours(wh, watts) if counted else None, "forecastHours": hours(plan, watts) if counted and plan is not None else None,
            "self": ratio(kept, made), "selfMonths": len(own), "forecastSelf": own_plan,
            "fen": fen if paid else None, "paidMonths": len(paid), "forecastFen": due, "moneyRatio": ratio(fen, due), "moneyVerdict": verdict(fen, due, setting)}


def result(body: dict | None, months: list[dict]) -> dict | None:
    """What the summary per region may use: solar or wind alone, calculated with our resource data and its factor."""
    if not body or not body["months"]:
        return None
    kinds = [kind for kind, key in (("PV", "pvWh"), ("WIND", "windWh")) if any(row[key] for row in body["months"])]
    factor = body["factors"].get("pvCorrection" if kinds == ["PV"] else "windCoefficient")
    counted = [row for row in months if row["counts"] and row["forecastWh"]]
    if len(kinds) != 1 or not factor or not counted:
        return None
    return {"kind": kinds[0], "months": len(counted), "realWh": sum(row["wh"] for row in counted), "forecastWh": sum(row["forecastWh"] for row in counted), "factor": factor}
