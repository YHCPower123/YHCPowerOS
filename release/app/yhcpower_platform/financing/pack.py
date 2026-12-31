"""The content of a 融资资料包 in its canonical form.

The program of the user builds the same text from the same answers of the project's pages (packages/domain/src/financingPack.js).
Here it is built again from the records of the server, so that a code is only given for what the platform had at that moment.
tests/financing_pack.json holds one invented example that both sides must turn into the same text.

Canonical: keys sorted, no spaces, UTF-8, whole numbers only (Wh, W, 分, millionths, basis points), days as YYYY-MM-DD in Beijing time.
No names of persons who did the work, no contacts, no bank accounts, no notes."""
from __future__ import annotations

from datetime import datetime
import hashlib

from ..power_ledger.ledger import text_of
from ..settlement.rules import BEIJING, back

FORMAT, MOST_MONTHS, MILLION = "yhc-financing-pack", 36, 1_000_000
OUT = ("ISSUED", "CONFIRMED", "DISPUTED")   # A bill that the user of the electricity got.


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def day(moment: str | None) -> str | None:
    return datetime.fromisoformat(moment).astimezone(BEIJING).date().isoformat() if moment else None


def milli(value: float | None) -> int:
    """kW to W, kWh to Wh; rounded as in the program of the user."""
    return int((value or 0) * 1000 + 0.5)


def months_between(first: str, last: str) -> list[str]:
    months = [last]
    while months[-1] > first:
        months.append(back(months[-1], 1))
    return months[::-1]


def pick(row: dict, *names: str) -> dict:
    return {name: row[name] for name in names}


def sections(seen: dict, first: str, last: str) -> dict:
    """`seen`: the answers {project, build, upkeep, sale, review, ledger, green}; ledger None: whoever asks may not read it."""
    project, period = seen["project"], months_between(first, last)
    within = lambda rows: sorted((row for row in rows if first <= row["month"] <= last), key=lambda row: row["month"])
    steps = seen["build"]["steps"]
    bills = [{**pick(row, "month", "state", "receivedFen", "byHand"), "billedFen": row["totalFen"], "issued": row["issuedOn"], "due": row["dueOn"]}
             for row in within(seen["sale"]["bills"]) if row["state"] in OUT]
    billed, received = sum(row["billedFen"] for row in bills), sum(row["receivedFen"] for row in bills)
    names = {row["id"]: row["name"] for row in seen["sale"]["parties"]}
    versions = sorted(seen["sale"]["shares"], key=lambda row: row["fromDay"])
    # Those that held at some time of the period.
    held = [row for at, row in enumerate(versions) if row["fromDay"][:7] <= last and (at + 1 == len(versions) or versions[at + 1]["fromDay"] > first + "-01")]
    review = seen["review"]
    forecast = next((row for row in review["forecasts"] if row["id"] == review["forecastId"]), None)
    reviewed = [{**{name: row[name] for name in ("from", "wh", "selfWh", "missingMinutes", "lack", "included", "counts", "forecastWh", "ratio", "verdict", "fen", "fenFrom")}, "month": row["month"][:7]}
                for row in review["months"] if first <= row["month"][:7] <= last]
    ledger = None if seen["ledger"] is None else [{
        "month": row["month"], "days": row["days"], "pvWh": row["sums"]["PV"], "loadWh": row["sums"]["load"], "boughtWh": row["sums"]["IN"], "soldWh": row["sums"]["OUT"], "estimated": row["sums"]["C"],
        "carbon": {"state": row["carbon"]["state"], "revision": row["carbon"]["revision"], "fingerprint": row["carbon"]["fingerprint"], "grams": row["carbon"]["grams"] if row["carbon"]["state"] == "BOOKED" else None}}
        for row in within(seen["ledger"]["months"])]
    source = {row["month"]: row["from"] for row in reviewed if row["from"]}
    for row in ledger or []:
        source.setdefault(row["month"], "LEDGER")
    count = {name: sum(source.get(month) == name for month in period) for name in ("LEDGER", "BILL", "HAND")}
    return {
        "project": {**pick(project, "code", "name", "kind", "place", "regionCode"), "pvW": milli(project["pvKw"]), "windW": milli(project["windKw"]), "storageWh": milli(project["storageKwh"])},
        "stages": [{"stage": row["stage"], "day": day(row["openedAt"]), "late": row["late"]} for row in project["stages"]],
        "build": {"steps": [{"name": row["name"], "mark": row["mark"], "state": row["state"], "done": day(row["doneAt"]), "confirmed": day(row["confirmedAt"]), "files": sum(not file["void"] for file in row["files"])} for row in steps],
                  "grid": [{"name": row["name"], "confirmed": day(row["confirmedAt"]), "files": [pick(file, "name", "bytes", "sha256") for file in row["files"] if not file["void"]]}
                           for row in steps if row["mark"] == "GRID" and row["confirmedAt"]]},
        "devices": [{**pick(row, "kind", "name", "brand", "model", "quantity"), "serials": row["serialCount"], "delivered": row["deliveredOn"], "warranty": row["warrantyUntil"]} for row in seen["upkeep"]["devices"]],
        "bills": {"months": bills, "billedFen": billed, "receivedFen": received, "collected": (2 * received * MILLION + billed) // (2 * billed) if billed else None},
        "shares": [{"from": row["fromDay"], "parties": [{"name": names.get(part["party"], ""), "bps": part["bps"]} for part in row["parties"]],
                    "before": [{"name": part["name"], "fen": part.get("fen"), "bps": part.get("bps")} for part in row["deductions"]]} for row in held],
        "review": {"start": review["startDay"], "forecast": forecast and pick(forecast, "version", "source", "yearWh", "watts"), "months": reviewed,
                   "years": [{**pick(row, "year", "counted", "full", "wh", "forecastWh", "ratio", "verdict", "causes"), "from": row["from"][:7], "to": row["to"][:7]}
                             for row in review["years"] if row["from"][:7] <= last and row["to"][:7] >= first]},
        "ledger": ledger,
        "green": [{**pick(row, "month", "kind", "document", "wh"), "valid": row["validUntil"]} for row in within(seen["green"]["items"]) if not row["void"]],
        "sources": {**count, "NONE": len(period) - sum(count.values()), "bills": len(bills), "billsByHand": sum(row["byHand"] for row in bills)},
    }


def canonical(first: str, last: str, parts: dict) -> str:
    return text_of({"format": FORMAT, "v": 1, "from": first, "to": last, "sections": parts})
