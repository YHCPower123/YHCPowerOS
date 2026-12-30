"""Example stations, checked with made-up curves: the real ones are not in the repository."""
import datetime as dt
import gzip, hashlib, json
import pytest
from yhcpower_platform.energy_fleet import sample_sites as sites

BASE = "plant-c5b87ce1a9604e0f8d3a6b7214f0e0"


@pytest.fixture
def examples(tmp_path, monkeypatch):
    def clear():
        for cached in (sites.stations, sites.sunshine, sites.station, sites.parts, sites.factory, sites.reading):
            cached.cache_clear()
    hours = [0] * 7 + [500, 2000, 4000, 6000, 8000, 9000, 8000, 6000, 4000, 1500, 200] + [0] * 6
    battery = [-3000] * 16 + [0] * 24 + [2900] * 16 + [0] * 40
    common = {"park": "示例", "first": "2026-12-01", "days": 7}
    raw = gzip.compress(json.dumps({"v": 1, "sites": [
        {**common, "id": BASE + "11", "name": "光伏", "kind": "pv", "factory": 1, "hours": hours * 7},
        {**common, "id": BASE + "21", "name": "储能", "kind": "storage", "factory": 1, "power": battery * 7, "soc": [500] * 672},
        {**common, "id": BASE + "31", "name": "充电", "kind": "charging", "factory": .5, "power": [1000] * 672}]}).encode())
    monkeypatch.setattr(sites, "HERE", tmp_path)
    monkeypatch.setattr(sites, "SHA", hashlib.sha256(raw).hexdigest())
    clear()
    yield tmp_path / "sites.gz", raw, clear
    clear()


def at(day, hour=0):
    return int(dt.datetime(2026, 12, day, hour, tzinfo=sites.LOCAL).timestamp())


def test_without_the_curves_there_are_no_extra_examples(examples):
    path, raw, clear = examples
    assert sites.directory() == {}
    path.write_bytes(b"")
    clear()
    assert sites.directory() == {}
    path.write_bytes(raw + b"x")
    clear()
    with pytest.raises(ValueError):
        sites.directory()


def test_replay_keeps_the_metered_energy_and_the_weekday(examples):
    path, raw, _ = examples
    path.write_bytes(raw)
    pv = BASE + "11"
    assert sum(sites.station(pv, at(2) + q * 900)[0] for q in range(96)) / 4 == pytest.approx(4920)
    assert sites.station(pv, at(2, 12)) == sites.station(pv, at(9, 12)) == sites.station(pv, at(30, 12))
    seconds = sites.project(pv, at(2, 12), at(2, 12) + 900)["samples"]
    assert sum(x["rows"][0][1] for x in seconds) / 900 == pytest.approx(sites.station(pv, at(2, 12))[0])


def test_every_meter_balances_and_the_factory_never_feeds_in(examples):
    path, raw, _ = examples
    path.write_bytes(raw)
    assert list(sites.directory())[0] == sites.FACTORY and len(sites.directory()) == 4
    for key in sites.directory():
        for t in range(at(6), at(8), 450):
            for grid, pv, battery, soc, ev, water, air, compressor, process, carbon in sites.reading(key, t):
                assert min(grid, pv, soc, ev, compressor, process) >= 0
                assert grid + pv + battery == pytest.approx(ev + compressor + process)
