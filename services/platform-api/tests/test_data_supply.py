import asyncio
import gzip
import hashlib
import json

import httpx
import pytest

from yhcpower_platform.admin_staff.policy import Person, refusal
from yhcpower_platform.data_supply.apply import plan
from yhcpower_platform.data_supply.issuer import CODE, code_digest, gives_out, granted_parts, new_code
from yhcpower_platform.data_supply.kinds import digest, dumps, loads
from yhcpower_platform.data_supply.receiver import Failed, Receiver, Source


def test_prices_arrive_digit_for_digit():
    text = '{"a":0.4500,"b":1,"c":[1.10,"x"]}'
    assert dumps(loads(text), separators=(",", ":")) == text
    assert digest({"t": [loads('{"a":0.45}')]}) != digest({"t": [loads('{"a":0.450}')]})
    # A newer program may have one column more; empty, it changes nothing.
    assert digest({"t": [{"a": 1}]}) == digest({"t": [{"a": 1, "new": None}]})


def test_what_people_changed_here_stays():
    shipped = {"new": "n", "same": "s", "untouched": "u2", "edited": "e2", "stopped": "x"}
    local = {"same": "s", "untouched": "u1", "edited": "mine"}
    recorded = {"same": "s", "untouched": "u1", "edited": "e1", "stopped": "x"}
    assert plan(shipped, local, recorded, False) == {"new": "ADD", "same": "SAME", "untouched": "REPLACE", "edited": "KEEP", "stopped": "KEEP"}
    assert plan(shipped, local, recorded, True) == {"new": "ADD", "same": "SAME", "untouched": "REPLACE", "edited": "REPLACE", "stopped": "ADD"}


def test_a_licence_covers_its_kinds_and_provinces():
    index = {"parts": {name: name for name in ("base/CN", "prices/CN_P_37", "prices/CN_P_44", "climate/CN_P_37", "experience/CN_P_37", "products/CN", "knowledge/CN")}}
    assert set(granted_parts(index, ["prices", "products"], ["CN_P_37"])) == {"base/CN", "prices/CN_P_37", "products/CN"}
    assert set(granted_parts(index, ["prices"], ["CN"])) == {"base/CN", "prices/CN_P_37", "prices/CN_P_44"}
    # Weather may be given without the values from real projects.
    assert "experience/CN_P_37" not in granted_parts(index, ["prices", "market", "climate", "products"], ["CN_P_37"])


def test_codes_and_who_gives_data_out():
    code = new_code()
    assert CODE.fullmatch(code) and code != new_code() and code not in code_digest(code)
    assert gives_out({"YHCPOWER_WECHAT_LOGIN_ORIGIN": "https://staging.example.com"})
    assert not gives_out({"YHCPOWER_WECHAT_LOGIN_ORIGIN": "https://yhcpower.com.example.org"})
    assert not gives_out({"YHCPOWER_WECHAT_LOGIN_ORIGIN": "https://yhcpower.com", "YHCPOWER_DATA_ISSUER": "0"})
    staff = Person("2", "业务人员", roles=("DATA", "OPERATIONS"))
    assert refusal(staff, "GET", "/api/v2/admin/data-grants") == refusal(staff, "POST", "/api/v2/admin/data-updates/run") == "ADMIN_OWNER_REQUIRED"


@pytest.mark.parametrize("name", ["knowledge-v2/../../secrets/key", "web/models3d/.htaccess", "/etc/passwd", "web/index.html", "web/visual-v62/application.js", "knowledge-v2/runtime/other.js", "interior/a.glbz", "climate/x.json.gz"])
def test_a_file_can_only_go_where_its_kind_belongs(tmp_path, name):
    receiver = Receiver("", tmp_path / "in", tmp_path, roots={})
    with pytest.raises(Failed):
        receiver._place("knowledge", {"path": name, "sha256": "0" * 64, "bytes": 1})
    assert receiver._place("knowledge", {"path": "knowledge-v2/demos/01-a.html", "sha256": "0" * 64, "bytes": 1}) == tmp_path / "knowledge-v2/demos/01-a.html"


def test_nothing_incomplete_or_different_is_accepted(tmp_path, monkeypatch):
    async def at_once(_):
        return None
    monkeypatch.setattr("yhcpower_platform.data_supply.receiver.asyncio.sleep", at_once)
    body = gzip.compress(b"{}")
    sha, received = hashlib.sha256(body).hexdigest(), []

    async def load(answer, status=200):
        client = httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(status, stream=httpx.ByteStream(answer))))
        async with Source("https://data.test", "YHC-X", "https://own.test", client=client) as source:
            await source.load("parts", sha, len(body), tmp_path / "part", received.append)
    for wrong in (body[:-1], body + b"x", b"x" * len(body)):
        with pytest.raises(Failed, match="没有装入"):
            asyncio.run(load(wrong))
        assert list(tmp_path.iterdir()) == [] and sum(received) == 0
    with pytest.raises(Failed, match="到期"):
        asyncio.run(load(json.dumps({"detail": "DATA_GRANT_EXPIRED"}).encode(), 403))
    asyncio.run(load(body))
    assert (tmp_path / "part").read_bytes() == body and sum(received) == len(body)
