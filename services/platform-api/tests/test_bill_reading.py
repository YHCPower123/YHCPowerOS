import asyncio
import base64
import json
from io import BytesIO

import httpx
import pytest
from fastapi import FastAPI, HTTPException, Request
from PIL import Image

from test_ai_models import ADMIN, ROOT, app_and_transport, configured
from yhcpower_platform import ai_models, bill_reading
from yhcpower_platform.bill_reading import Bill, Bills, answered, better, reviewed, strips
from yhcpower_platform.consumption_billing import ACCOUNT_TOKEN_HEADER, BillingRule, assess, metered_ai_route


def bill(**changes):
    """Four bands whose rows fit, each price made of the four parts."""
    kwh = {"尖": "0", "峰": "700", "平": "300", "谷": "200"}
    rates = {"ENERGY": "0.4", "TRANSMISSION": "0.2", "LINE_LOSS": "0.01", "SYSTEM": "0.03"}
    charges = [{"kind": kind, "band": band, "kwh": amount, "rate": rate, "amount": str(round(float(amount) * float(rate), 2))}
               for band, amount in kwh.items() for kind, rate in rates.items()]
    return {"pages": [1], "meterNumber": "1108023", "assetNumber": None, "start": "2026-03-01", "end": "2026-03-31",
            "billMonth": "2026-04", "totalKwh": "1200", "bandKwh": [*kwh.values(), None], "charges": charges, **changes}


def read(**changes):
    return reviewed(Bill.model_validate(bill(**changes)))


def test_a_bill_whose_sums_fit_needs_no_look():
    result = read()
    assert result["checks"] == []
    assert result["month"] == "2026-03" and result["totalKwh"] == "1200"
    assert result["bandPrices"] == [None, "0.64", "0.64", "0.64", None]


@pytest.mark.parametrize("changes,expected", [
    ({"totalKwh": "1280"}, "各时段电量相加和总电量不一致"),
    ({"bandKwh": ["0", "760", "300", "200", None], "totalKwh": "1260"}, "峰段的电量、电价和电费对不上"),
    ({"meterNumber": None}, "没有读到计量点编号"),
    ({"start": "2026-03-20", "end": "2026-04-19", "billMonth": None}, "账期跨了两个月，票面没有写电费年月"),
    ({"start": "2026-02-01", "end": "2026-03-31"}, "账期超过一个月，请分月录入"),
    ({"start": None, "end": None, "billMonth": None}, "没有读到账期"),
    ({"totalKwh": None, "charges": []}, bill_reading.UNCONFIRMED),
    ({"totalKwh": None, "bandKwh": [None] * 5, "charges": []}, "没有读到电量"),
])
def test_what_does_not_fit_is_named(changes, expected):
    assert expected in read(**changes)["checks"]


def test_flat_rows_bundled_prices_and_missing_parts():
    rows = [{"kind": "ENERGY", "band": band, "kwh": kwh, "rate": "0.5", "amount": str(float(kwh) * .5)} for band, kwh in (("峰", "700"), ("平", "300"), ("谷", "200"))]
    flat = [{"kind": kind, "band": None, "kwh": "1200", "rate": rate, "amount": str(1200 * float(rate))}
            for kind, rate in (("TRANSMISSION", "0.2"), ("LINE_LOSS", "0.01"), ("SYSTEM", "0.03"))]
    assert read(charges=rows + flat)["bandPrices"][1] == "0.74"
    # A price of which a part was not read is no price.
    assert read(charges=rows + flat[:2])["bandPrices"][1] is None
    whole = [{"kind": "BUNDLED", "band": "峰", "kwh": "700", "rate": "0.9234", "amount": "646.38"}]
    assert read(charges=whole)["bandPrices"][1] == "0.9234"


def test_single_rate_bills_and_cross_month_periods():
    row = {"kind": "BUNDLED", "band": None, "kwh": "356", "rate": "0.588", "amount": "209.33"}
    result = read(bandKwh=[None] * 5, totalKwh="356", charges=[row], start="2026-02-26", end="2026-03-25", billMonth="2026-03")
    assert result["checks"] == [] and result["month"] == "2026-03" and result["start"] == "2026-02-26"


def test_values_as_models_write_them():
    result = read(totalKwh=1200, bandKwh=["-", "700", "300", "200", "null"], maxDemandKw="1,085.5", unknown="x")
    assert result["totalKwh"] == "1200" and result["bandKwh"][0] is None and result["maxDemandKw"] == "1085.5"


def test_two_readings_confirm_or_replace_each_other():
    unsure = read(bandKwh=[None] * 5, charges=[])
    assert unsure["checks"] == [bill_reading.UNCONFIRMED]
    chosen, changed = better([unsure], [read(bandKwh=[None] * 5, charges=[])])
    assert chosen[0]["checks"] == [] and not changed
    chosen, changed = better([read(totalKwh="1280")], [read()])
    assert changed and chosen[0]["totalKwh"] == "1200"
    # Nothing found the second time does not undo what was found first.
    assert better([read(totalKwh="1280")], [])[1] is False


def image(width=1600, height=2300):
    output = BytesIO()
    Image.new("RGB", (width, height), "white").save(output, "JPEG")
    return "data:image/jpeg;base64," + base64.b64encode(output.getvalue()).decode()


def test_a_page_is_cut_until_its_print_stays_readable():
    page = bill_reading.picture(image())
    parts = strips(page)
    assert len(parts) == 3 and all(part.width * part.height < 1_700_000 for part in parts)
    assert sum(part.height for part in parts) > page.height
    assert len(strips(bill_reading.picture(image(800, 1000)))) == 1


@pytest.mark.parametrize("data", ["data:application/pdf;base64,JVBERi0=", "data:image/png;base64,ZmFrZQ==", "data:image/png;base64,***"])
def test_other_files_are_refused(data):
    with pytest.raises(HTTPException) as refused:
        bill_reading.picture(data)
    assert refused.value.detail == "AI_BILL_FORMAT"


def test_route_asks_the_second_provider_only_when_numbers_do_not_fit(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        answers, calls = [], []

        async def complete(url, key, payload, timeout=38):
            calls.append((url, payload))
            answer = answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return "```json\n" + json.dumps({"bills": answer}, ensure_ascii=False) + "\n```"

        monkeypatch.setattr(ai_models, "complete", complete)
        member, body = {"x-test-role": "member"}, {"pages": [{"image": image()}, {"text": "第二页"}]}
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.post(ROOT + "/bill", json=body)).status_code == 403
            assert (await client.post(ROOT + "/bill", json=body, headers=member)).status_code == 503
            assert (await client.get(ROOT + "/status", headers=member)).json()["bill"] is False
            assert (await client.put(ADMIN, json=configured(), headers={"x-test-role": "admin"})).status_code == 200
            assert (await client.get(ROOT + "/status", headers=member)).json()["bill"] is True

            answers[:] = [[bill()]]
            good = await client.post(ROOT + "/bill", json=body, headers=member)
            assert good.status_code == 200 and good.json()["provider"] == "qwen"
            assert good.json()["bills"][0]["totalKwh"] == "1200"
            assert "aliyuncs.com" in calls[0][0] and calls[0][1]["vl_high_resolution_images"] is True
            assert len(calls) == 1

            answers[:] = [[bill(totalKwh="1280")], [bill()]]
            second = await client.post(ROOT + "/bill", json=body, headers=member)
            assert second.json()["provider"] == "deepseek" and second.json()["bills"][0]["checks"] == []
            content = calls[-1][1]["messages"][0]["content"]
            assert len([part for part in content if part["type"] == "image_url"]) == 3
            assert calls[-1][1]["model"] == "deepseek-flash" and "vl_high_resolution_images" not in calls[-1][1]

            answers[:] = [HTTPException(504, "AI_PROVIDER_UNAVAILABLE"), [bill()]]
            assert (await client.post(ROOT + "/bill", json=body, headers=member)).json()["provider"] == "deepseek"
            answers[:] = [HTTPException(504, "AI_PROVIDER_UNAVAILABLE"), HTTPException(502, "AI_PROVIDER_LIMIT")]
            failed = await client.post(ROOT + "/bill", json=body, headers=member)
            assert failed.status_code == 504 and failed.json()["detail"] == "AI_PROVIDER_UNAVAILABLE"

            for wrong in ({"pages": []}, {"pages": [{"text": "x", "image": image()}]}, {"pages": [{"text": "x"}] * 7}):
                assert (await client.post(ROOT + "/bill", json=wrong, headers=member)).status_code == 422
    asyncio.run(run())


def test_the_user_pays_for_one_reading_and_never_for_nothing(tmp_path, monkeypatch):
    usage = {"qwen": {"prompt_tokens": 8000, "completion_tokens": 800}, "deepseek": {"prompt_tokens": 6000, "completion_tokens": 700}}
    settled = []

    class Wallet:
        async def begin_chat(self, token, operation):
            return operation

        async def finish_chat(self, hold, calls, *, delivered):
            settled.append((hold, delivered, assess(BillingRule(), calls, [], delivered=delivered, operation=hold)["estimatedPoints"]))

    class Access:
        async def require_platform_subject(self, request):
            return {"subject": {"user": {"userId": "user"}}}

        async def require_platform_administrator(self, request):
            return None

    async def run():
        monkeypatch.setenv("YHCPOWER_AI_SETTINGS_FILE", str(tmp_path / "ai.json"))
        settings = type("Settings", (), {"environment": "dev", "product_web_origin": None, "acceptance_profile": None})()
        app = FastAPI()
        app.include_router(ai_models.create_ai_router(settings, Access(), None, type("Billing", (), {"live_wallet": Wallet()})()))
        answers = []

        async def complete(url, key, payload, timeout=38):
            provider = "qwen" if "aliyuncs" in url else "deepseek"
            ai_models.observe_provider_usage({"usage": {**usage[provider], "prompt_cache_hit_tokens": 0}})
            return json.dumps({"bills": answers.pop(0)})

        monkeypatch.setattr(ai_models, "complete", complete)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test", headers={ACCOUNT_TOKEN_HEADER: "a" * 43}) as client:
            assert (await client.put(ADMIN, json=configured())).status_code == 200
            for given in ([[bill()]], [[bill(totalKwh="1280")], [bill(totalKwh="1280")]], [[bill(totalKwh="1280")], [bill()]], [[], []]):
                answers[:] = given
                assert (await client.post(ROOT + "/bill", json={"pages": [{"text": "电费单"}]})).status_code == 200
    asyncio.run(run())
    # 默认规则：输入 9 元、输出 27 元每百万，乘 2，1 元 1000 点。
    assert settled == [("bill", True, 188), ("bill", True, 188), ("bill", True, 146), ("bill", True, 0)]


def test_what_differs_between_the_provinces():
    # One meter, two kinds of use: the bands are the sum of the rows, confirmed by the printed total.
    shared = [{"kind": "BUNDLED", "band": band, "kwh": kwh, "rate": rate, "amount": amount} for band, kwh, rate, amount in (
        ("峰", "600", "1.0481234567", "628.87"), ("平", "300", "0.6", "180"), ("平", "100", "0.8", "80"))]
    for taken in ([None] * 5, [None, "600", "300", None, None]):
        result = read(meterNumber="3200000000000-1", totalKwh="1000", bandKwh=taken, charges=shared)
        assert result["checks"] == [] and result["bandKwh"] == [None, "600", "400", None, None]
        assert result["bandPrices"][1:3] == ["1.04812346", "0.65"]
    # A later correction inside the amount: the energy stands, the price is left out and named.
    corrected = [{"kind": "BUNDLED", "band": band, "kwh": kwh, "rate": "0.90000", "amount": amount} for band, kwh, amount in (("峰", "700", "600"), ("平", "500", "450"))]
    result = read(bandKwh=[None, "700", "500", None, None], charges=corrected)
    assert result["checks"] == [] and result["notes"] == ["峰段的电价和电费对不上，单价没有采用"]
    assert result["bandPrices"][1:3] == [None, "0.90000"]
    # Part of a month, ending on the first day of the next, belongs to the month printed on the bill.
    result = read(start="2026-04-20", end="2026-05-01", billMonth="2026-04")
    assert (result["month"], result["checks"]) == ("2026-04", [])
    # The demand that is charged stands in a column named capacity.
    result = read(maxDemandKw="2400", basicChargeMethod="CAPACITY", billingCapacityKva="2400.0")
    assert result["basicChargeMethod"] == "DEMAND" and result["billingCapacityKva"] is None


def test_one_odd_value_does_not_cost_the_whole_reading():
    raw = """好的，结果如下：
```json
{"bills":[{"pages":["1",9],"meterNumber":"2100 0000 0000 0001","assetNumber":"0350SG0000 0025","start":"20260401","end":"2026年4月30日","billMonth":"2026/04",
"totalKwh":"约900","bandKwh":{"尖":"0","峰":"400.5","平":"300","谷":"200"},"maxDemandKw":"-","basicChargeMethod":"需量",
"region":"广东省东莞市示例镇金示例工业区示例路 8 号","listedRates":["0.40","0.13","0.02","0.05"],
"charges":[{"kind":"单价","band":"平段","rate":"0.6"},{"kind":"ENERGY","band":"峰段","kwh":"400.50","rate":"1.0200","amount":"408.51"},
{"kind":"ENERGY","band":"平","kwh":"300.00","rate":"0.6000","amount":"180"},{"kind":"ENERGY","band":"低谷","kwh":"200.00","rate":"0.2300","amount":"46"}]}]}
```"""
    bill, = Bills.model_validate_json(answered(raw)).bills
    result = reviewed(bill)
    assert result["checks"] == [] and result["pages"] == [1]
    assert (result["meterNumber"], result["assetNumber"]) == ("2100000000000001", "0350SG00000025")
    assert (result["month"], result["start"], result["end"], result["totalKwh"]) == ("2026-04", "2026-04-01", "2026-04-30", "900.50")
    # The price per band is the sum of the listed parts: it is the whole price, also where the AI called it energy.
    assert result["bandPrices"] == [None, "1.0200", "0.6000", "0.2300", None]
    assert result["region"] == "广东省东莞市"
    assert Bills.model_validate_json(answered('[{"meterNumber":"1001"}]')).bills[0].meterNumber == "1001"


def test_energy_from_another_column_gives_way_to_the_charged_one():
    charged = [{"kind": "BUNDLED", "band": band, "kwh": kwh, "rate": rate, "amount": amount} for band, kwh, rate, amount in (
        ("峰", "480", "1", "480"), ("平", "440", "0.5", "220"))]
    result = read(totalKwh=None, bandKwh=["270", "290", "530", None, None], charges=charged)
    assert "各时段电量按电费明细采用" not in result["notes"], "the peak row is missing, so nothing is replaced"
    result = read(totalKwh=None, bandKwh=["0", "290", "530", None, None], charges=charged)
    assert (result["totalKwh"], result["checks"], result["notes"]) == ("920", [], ["各时段电量按电费明细采用"])


@pytest.mark.parametrize("written,name", [("东莞市示例五金制品有限公司", "东莞市示例五金制品有限公司"), (" 示例 电子：", "示例 电子"), ("东莞**公司", None),
                                          ("（已隐去）", None), ("广东电网有限责任公司", None), (None, None), (12, None)])
def test_the_customer_is_named_as_printed(written, name):
    assert read(customerName=written)["customerName"] == name


def test_a_fund_charged_on_its_own_line_belongs_to_the_price():
    fund = {"kind": "FUND", "band": None, "kwh": None, "rate": "0.02500000", "amount": "30.00"}
    # Four parts, and the fund beside them.
    result = read(charges=[*bill()["charges"], fund])
    assert result["bandPrices"] == [None, "0.66500000", "0.66500000", "0.66500000", None] and result["includedFundCnyPerKwh"] == "0.02500000"
    whole = [{"kind": "BUNDLED", "band": band, "kwh": kwh, "rate": rate, "amount": amount} for band, kwh, rate, amount in (
        ("峰", "700", "1.0200", "714"), ("平", "300", "0.6000", "180"), ("谷", "200", "0.2300", "46"))]
    listed = ["0.40", "0.13", "0.02", "0.05"]
    result = read(charges=[*whole, fund], listedRates=listed)
    assert [float(price) for price in result["bandPrices"][1:4]] == [1.045, 0.625, 0.255] and result["notes"] == []
    # Nothing says that the printed price is without it, or the fund itself does not fit: the price stays as printed.
    for changes in ({"charges": [*whole, fund]}, {"charges": [*whole, {**fund, "amount": "31"}], "listedRates": listed},
                    {"charges": [*whole, fund], "listedRates": ["0.40", "0.12", "0.02", "0.05"]}):
        result = read(**changes)
        assert result["bandPrices"][2] == "0.6000" and result["includedFundCnyPerKwh"] is None
