"""Two made-up stations that show the ledger without any equipment. Their curves are computed, their companies invented.

The same moment always gives the same energy, so records can be added at any time later and still fit.
"""
from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256
from json import loads
from math import pi, sin

from .carbon import ANNOUNCED, SOLD, USED, factor_text
from .ledger import STEP, day_of, write


def chance(*parts) -> float:
    return int.from_bytes(sha256("|".join(map(str, parts)).encode()).digest()[:4], "big") / 2 ** 32


@dataclass(frozen=True)
class Sample:
    code: str
    name: str
    kind: str
    place: str
    pv_kw: int
    storage_kwh: int
    meters: tuple[tuple[str, str, str, int], ...]  # role, name, number, ratio
    companies: tuple[str, ...]
    grams_per_mwh: int
    efficiency: int = 1000

    @property
    def factor(self) -> str:
        return factor_text(self.place.split()[0], "AVERAGE", self.grams_per_mwh, **ANNOUNCED)


FACTORY = Sample("SL00000001", "示例工厂光储", "CI", "浙江省 宁波市", 1200, 1000, (
    ("PV", "光伏并网电表", "SL-0001-01", 400), ("IN", "电网关口表（买入）", "SL-0001-02", 2000), ("OUT", "电网关口表（卖出）", "SL-0001-02", 2000),
    ("CHARGE", "储能电表（充电）", "SL-0001-03", 200), ("DISCHARGE", "储能电表（放电）", "SL-0001-03", 200)),
    ("示例新能源投资有限公司", "示例精密制造有限公司"), 497_400, 880)
GROUND = Sample("SL00000002", "示例 100 兆瓦光伏电站", "GROUND", "甘肃省 酒泉市", 100_000, 0, (
    ("PV", "光伏发电侧电表", "SL-0002-01", 60000), ("IN", "升压站关口表（买入）", "SL-0002-02", 220000), ("OUT", "升压站关口表（卖出）", "SL-0002-02", 220000)),
    ("示例能源开发有限公司", "示例绿色基金管理有限公司", "示例装备制造有限公司"), 447_100)
SAMPLES = (FACTORY, GROUND)


def green(sample: Sample, month: str, total: dict) -> tuple[str, int, str]:
    """The factory covers a part of what it buys with certificates; the large station has sold those of a part of its electricity."""
    kind, wh = (USED, total["IN"] // 5) if sample is FACTORY else (SOLD, total["pvOut"] * 3 // 5)
    return kind, wh // 1_000_000 * 1_000_000, f"示例绿证 {sample.code}-{month}"


def first_readings(sample: Sample) -> dict[str, int]:
    return {role: int(chance(sample.code, role) * 4e6 + 2e6) * 1000 * max(1, sample.pv_kw // 1200) for role, *_ in sample.meters}


def rights(sample: Sample, company: list[str], start: int, this_month: int) -> list[tuple[int, dict]]:
    """From when on who owns what; the large station takes in a third owner at the start of this month."""
    if sample is FACTORY:
        contract = "示例：能源管理合同（投资方建设并持有，工厂按约定价格用电）"
        return [(start, {"PV": {"basis": contract, "parties": [[company[0], 10000]]}, "STORAGE": {"basis": contract, "parties": [[company[0], 10000]]},
                         "LOAD": {"basis": "示例：供用电合同", "parties": [[company[1], 10000]]}})]
    split = lambda basis, *parts: {"PV": {"basis": basis, "parties": [list(part) for part in parts]}, "LOAD": {"basis": "示例：供用电合同", "parties": [[company[0], 10000]]}}
    return [(start, split("示例：股东协议", (company[0], 6000), (company[1], 4000))),
            (this_month, split("示例：股权转让协议", (company[0], 4500), (company[1], 3500), (company[2], 2000)))]


def energy(sample: Sample, start: int) -> dict[str, int]:
    """Wh of each meter in the 15 minutes from `start`."""
    day, minute = day_of(start), (start + 8 * 3600) % 86400 // 60
    hour, noise = minute / 60 + .125, lambda what: chance(sample.code, what, start)
    sky = (.25 if chance(sample.code, "sky", day) < .2 else .6) + .4 * chance(sample.code, "light", day)
    sun = max(0.0, sin((hour - 7.1) / 10.4 * pi)) if 7.1 < hour < 17.5 else 0.0
    pv = int(sample.pv_kw * 250 * .82 * min(1, sky) * sun ** 1.25 * (1 - .18 * noise("cloud")))
    if sample is GROUND:
        own = int(150 * 250 * (1 + .2 * noise("own")))
        return {"PV": pv, "IN": max(0, own - pv), "OUT": max(0, pv - own)}
    work = day.weekday() < 6
    base = (780 if 8 <= hour < 12 or 13 <= hour < 18 else 520 if 18 <= hour < 22 else 210) if work else 160
    load = int(base * 250 * (.92 + .16 * noise("load")))
    charge = discharge = 0
    if hour < 4 or 11 <= hour < 13:
        charge = int((200 if hour < 4 else 100) * 250 * (.99 + .01 * noise("battery")))
    elif 15 <= hour < 17 or 18 <= hour < 21:
        discharge = int(176 * 250 * (.99 + .01 * noise("battery")))
    net = load + charge - pv - discharge
    # Clouds pass: within one record a little is sold while a little is bought.
    both = int(min(pv, load) * .02 * noise("both")) if pv else 0
    return {"PV": pv, "IN": max(0, net) + both, "OUT": max(0, -net) + both, "CHARGE": charge, "DISCHARGE": discharge}


def periods(start: int, end: int):
    """(from, to, how) of the records. Once a month the line was down for two hours, and once a total was estimated."""
    at = start
    while at < end:
        day, second = day_of(at).day, (at + 8 * 3600) % 86400
        if day == 8 and second == 13 * 3600:
            if at + 7200 > end:
                return
            yield at, at + 7200, "LATE"
            at += 7200
            continue
        yield at, at + STEP, "GUESS" if day == 12 and second == 10 * 3600 else "READ"
        at += STEP


def records(sample: Sample, key, *, right_of, start: int, end: int, recent: dict[int, dict]):
    """New records of a station from the last one on. `recent` holds the valid records of the last two days by start.

    An estimated total is put right on the next day by two corrections: the record that ends with it and the one after."""
    last = max(recent.values(), key=lambda body: body["seq"], default=None)
    seq, previous = (last["seq"], last["fingerprint"]) if last else (0, "0" * 64)
    line = max(recent.values(), key=lambda body: body["from"], default=None)
    totals = {role: pair[1] for role, pair in line["meters"].items()} if line else first_readings(sample)
    store = tuple(line["storeAfter"]) if line else (0, 0)
    missing = {role: wh - wh * 9 // 10 for role, wh in energy(sample, line["from"]).items()} if line and line["how"] == "GUESS" else {}
    at = line["to"] if line else start

    def add(**value):
        nonlocal seq, previous
        entry = write(key, project=sample.code, seq=seq + 1, efficiency=sample.efficiency, capacity=sample.storage_kwh * 1000, previous=previous, **value)
        seq, previous = entry.seq, entry.fingerprint
        return entry

    keep = lambda entry: recent.__setitem__(entry.start, {**loads(entry.body), "fingerprint": entry.fingerprint})
    for begin, finish, how in periods(at, end):
        guess = recent.get(begin - 14 * 3600)
        if guess and guess["how"] == "GUESS" and not guess["replaces"]:
            after = recent[begin - 14 * 3600 + STEP]
            true = energy(sample, guess["from"])
            middle = {role: pair[0] + true[role] for role, pair in guess["meters"].items()}
            kept = tuple(guess["storeBefore"])
            for old, pair in ((guess, lambda role: (guess["meters"][role][0], middle[role])), (after, lambda role: (middle[role], after["meters"][role][1]))):
                entry = add(start=old["from"], end=old["to"], readings={role: pair(role) for role in middle}, store=kept,
                            right=old["right"], replaces=old["seq"], how="LATE")
                kept = tuple(loads(entry.body)["storeAfter"])
                keep(entry)
                yield entry
        used: dict[str, int] = {role: 0 for role in totals}
        for moment in range(begin, finish, STEP):
            for role, wh in energy(sample, moment).items():
                used[role] += wh
        real = {role: totals[role] + used[role] + missing.get(role, 0) for role in totals}
        missing = {role: used[role] - used[role] * 9 // 10 for role in totals} if how == "GUESS" else {}
        ends = {role: real[role] - missing.get(role, 0) for role in totals}
        entry = add(start=begin, end=finish, readings={role: (totals[role], ends[role]) for role in totals}, store=store,
                    right=right_of(begin), how=how)
        totals, store = ends, tuple(loads(entry.body)["storeAfter"])
        keep(entry)
        yield entry
