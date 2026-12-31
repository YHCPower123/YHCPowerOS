"""The rules of the electricity ledger. No database and no clock in here.

A record covers 15 minutes and holds the running totals of the meters at its start and end, in whole Wh. A kWh is
therefore identified by project, meter and running total, and can be found in exactly one valid record.
Every record names the fingerprint of the record before it and is signed; the text that was signed is kept as it is,
so anybody can check it without this program. The same check in the browser: packages/domain/src/powerLedger.js.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
import json

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

STEP = 900
RULE = "R1"
START = "0" * 64
SIGNED = b"YHC-POWER-LEDGER-1\n"
ROLES = ("PV", "IN", "OUT", "CHARGE", "DISCHARGE", "LOAD")
FLOWS = ("pvLoad", "pvCharge", "pvOut", "disLoad", "disOut", "gridLoad", "gridCharge")
BEIJING = timezone(timedelta(hours=8))


class LedgerError(Exception):
    def __init__(self, code: str, status: int = 422):
        super().__init__(code)
        self.code, self.status = code, status


def text_of(value: dict) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def fingerprint(text: str) -> str:
    return sha256(text.encode()).hexdigest()


def day_of(at: int) -> date:
    return datetime.fromtimestamp(at, BEIJING).date()


def start_of(day: date) -> int:
    return int(datetime(day.year, day.month, day.day, tzinfo=BEIJING).timestamp())


def allocate(energy: dict[str, int], store: tuple[int, int], efficiency: int, capacity: int) -> dict:
    """Rule R1: where the electricity of one record went, in Wh.

    PV serves the load first, then the battery, the rest is sold; the battery serves the load before it sells. When the
    meters show more sold than that, some was sold while some was bought within the same 15 minutes; the load then got
    less from PV. What the battery gives back has the mix of PV and grid that it holds. `efficiency` is per mille,
    `capacity` what the battery can hold in Wh: small errors of the count must not pile up beyond it.
    """
    pv, bought, sold, charge, discharge = (energy.get(role, 0) for role in ("PV", "IN", "OUT", "CHARGE", "DISCHARGE"))
    balance = pv + bought + discharge - sold - charge
    load = max(0, balance)
    pv_load = min(pv, load)
    pv_charge = min(pv - pv_load, charge)
    dis_load = min(discharge, load - pv_load)
    pv_out, dis_out = pv - pv_load - pv_charge, discharge - dis_load
    more = max(0, sold - pv_out - dis_out)
    from_pv = min(more, pv_load)
    from_battery = min(more - from_pv, dis_load)
    pv_load, pv_out, dis_load, dis_out = pv_load - from_pv, pv_out + from_pv, dis_load - from_battery, dis_out + from_battery
    grid_charge = charge - pv_charge
    held_pv, held_grid = store[0] + pv_charge * efficiency // 1000, store[1] + grid_charge * efficiency // 1000
    if held_pv + held_grid > capacity:
        held_pv = capacity * held_pv // (held_pv + held_grid)
        held_grid = capacity - held_pv
    # More than the battery holds by this count came from an unknown source and is never called PV.
    given_pv = min(held_pv, discharge * held_pv // (held_pv + held_grid)) if held_pv + held_grid else 0
    given_grid = min(held_grid, discharge - given_pv)
    return {
        "flows": {"pvLoad": pv_load, "pvCharge": pv_charge, "pvOut": pv_out, "disLoad": dis_load, "disOut": dis_out,
                  "gridLoad": load - pv_load - dis_load, "gridCharge": grid_charge},
        "load": load, "disPv": given_pv, "store": [held_pv - given_pv, held_grid - given_grid],
        # Meters that contradict each other, beyond the last digit.
        "fits": balance >= 0 and pv_out + dis_out == sold,
    }


@dataclass(frozen=True)
class Written:
    seq: int
    start: int
    end: int
    replaces: int | None
    body: str
    fingerprint: str
    signature: str
    readings: dict[str, tuple[int, int]]

    @property
    def day(self) -> date:
        return day_of(self.start)


def write(key: Ed25519PrivateKey, *, project: str, seq: int, start: int, end: int, readings: dict[str, tuple[int, int]],
          store: tuple[int, int], efficiency: int, capacity: int, right: str, previous: str, how: str = "READ", replaces: int | None = None) -> Written:
    """`how`: READ on time from the meter, LATE read afterwards over a longer gap, GUESS an estimated total."""
    if end <= start or start % STEP or end % STEP or day_of(start) != day_of(end - 1):
        raise LedgerError("POWER_LEDGER_PERIOD_INVALID")
    if not readings or any(role not in ROLES or not 0 <= a <= b for role, (a, b) in readings.items()):
        raise LedgerError("POWER_LEDGER_READING_INVALID")
    split = allocate({role: b - a for role, (a, b) in readings.items()}, store, efficiency, capacity)
    grade = "C" if how == "GUESS" or not split["fits"] else "B" if how == "LATE" else "A"
    body = text_of({
        "v": 1, "project": project, "seq": seq, "from": start, "to": end, "how": how, "grade": grade,
        "meters": {role: list(pair) for role, pair in readings.items()},
        "rule": RULE, "efficiency": efficiency, "capacity": capacity, "storeBefore": list(store), "storeAfter": split["store"],
        "flows": split["flows"], "load": split["load"], "disPv": split["disPv"],
        "right": right, "replaces": replaces, "previous": previous})
    return Written(seq, start, end, replaces, body, fingerprint(body), key.sign(SIGNED + body.encode()).hex(), dict(readings))


def signed(public_key: str, body: str, signature: str) -> bool:
    try:
        Ed25519PublicKey.from_public_bytes(bytes.fromhex(public_key)).verify(bytes.fromhex(signature), SIGNED + body.encode())
        return True
    except (InvalidSignature, ValueError):
        return False


def key_id(public_key: str) -> str:
    return sha256(bytes.fromhex(public_key)).hexdigest()[:16]


def root(fingerprints: list[str]) -> str:
    """One fingerprint over all records of a day (the tree of RFC 6962), so one record can be shown without the others."""
    def over(leaves: list[bytes]) -> bytes:
        if len(leaves) == 1:
            return sha256(b"\0" + leaves[0]).digest()
        half = 1
        while half * 2 < len(leaves):
            half *= 2
        return sha256(b"\1" + over(leaves[:half]) + over(leaves[half:])).digest()
    if not fingerprints:
        raise LedgerError("POWER_LEDGER_DAY_EMPTY")
    return over([bytes.fromhex(value) for value in fingerprints]).hex()


def valid_only(bodies: list[dict]) -> list[dict]:
    """The records that count, in the order of time: a corrected one gives way to its correction."""
    replaced = {body["replaces"] for body in bodies if body["replaces"]}
    return sorted((body for body in bodies if body["seq"] not in replaced), key=lambda body: body["from"])


def sums(bodies: list[dict]) -> dict:
    """What the valid records add up to. Of the battery's share for the load, `greenLoad` counts only what came from PV."""
    total = {role: 0 for role in ROLES} | {flow: 0 for flow in FLOWS} | {"load": 0, "greenLoad": 0, "A": 0, "B": 0, "C": 0}
    for body in valid_only(bodies):
        for role, (a, b) in body["meters"].items():
            total[role] += b - a
        for flow in FLOWS:
            total[flow] += body["flows"][flow]
        given = body["flows"]["disLoad"] + body["flows"]["disOut"]
        total["load"] += body["load"]
        total["greenLoad"] += body["flows"]["pvLoad"] + (body["disPv"] * body["flows"]["disLoad"] // given if given else 0)
        total[body["grade"]] += (body["to"] - body["from"]) // STEP
    return total


# Which quantity belongs to the owners of what.
OWNED = {"PV": "PV", "STORAGE": "DISCHARGE", "LOAD": "load"}


def right_text(project: str, start: int, energy: dict[str, dict]) -> str:
    """`energy`: PV, STORAGE and LOAD, each with the document it rests on and its parties [company, share of 10000]."""
    if day_of(start) == day_of(start - 1):
        raise LedgerError("POWER_RIGHT_START_INVALID")
    if not energy or set(energy) - set(OWNED):
        raise LedgerError("POWER_RIGHT_INVALID")
    for part in energy.values():
        parties = part["parties"]
        if not parties or sum(share for _, share in parties) != 10000 or any(share <= 0 for _, share in parties) \
                or len({company for company, _ in parties}) != len(parties):
            raise LedgerError("POWER_RIGHT_SHARES_INVALID")
    return text_of({"v": 1, "project": project, "from": start, "energy": energy})


def shared(amount: int, parties: list) -> list[tuple[str, int]]:
    """Splits whole Wh so that the parts add up exactly; the largest remainders get the last ones."""
    parts = [[company, amount * share // 10000, amount * share % 10000] for company, share in parties]
    left = amount - sum(part[1] for part in parts)
    for part in sorted(parts, key=lambda part: (-part[2], part[0]))[:left]:
        part[1] += 1
    return [(company, wh) for company, wh, _ in parts]


def owned(days: list[tuple[int, dict]], rights: list[dict]) -> dict[str, dict[str, int]]:
    """Whose electricity it was: days as (start, sums), rights as their decoded bodies. Rights only change at midnight."""
    order = sorted(rights, key=lambda right: right["from"])
    amounts: dict[tuple[int, str], int] = {}
    for start, total in days:
        index = max((i for i, right in enumerate(order) if right["from"] <= start), default=None)
        if index is not None:
            for kind in order[index]["energy"]:
                amounts[index, kind] = amounts.get((index, kind), 0) + total[OWNED[kind]]
    result: dict[str, dict[str, int]] = {}
    for (index, kind), amount in amounts.items():
        for company, wh in shared(amount, order[index]["energy"][kind]["parties"]):
            result.setdefault(kind, {})[company] = result.get(kind, {}).get(company, 0) + wh
    return result


def compared(measured: int, billed: int) -> dict:
    """The meters against the grid company's bill. Up to 0.5 percent is within what two good meters may differ."""
    per_mille = abs(measured - billed) * 1000 / billed if billed else (0.0 if not measured else 1000.0)
    return {"measured": measured, "billed": billed, "difference": measured - billed, "fits": per_mille <= 5}
