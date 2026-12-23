"""Build the versioned, historical reference from installed catalog files (offline)."""
import gzip
import hashlib
import json
from pathlib import Path
import sys


def exactly(seq):
    obj, = seq
    return obj


def build(root: Path):
    def sha(raw):
        return hashlib.sha256(raw).hexdigest()
    weather = root / "weather"
    manifest = json.loads((weather / "manifest.json").read_bytes())
    area = "43a6624e-2c9b-5f72-9a89-9c16f304b897"
    resource = exactly(x for x in manifest["baseResources"] if x["regionObjectId"] == area)
    digest = resource["artifactSha256"]
    if digest != "08c937e56bf4d38bd783c78400acaec29babb29d538948741e80dda023923bd5":
        raise ValueError("recheck reference revision")
    raw = (weather / "annual" / (digest + ".json.gz")).read_bytes()
    if sha(raw) != digest:
        raise ValueError("weather checksum")
    src = json.loads(gzip.decompress(raw))
    assert src["year"] == 2024 and src["timeStandard"] == "BJT" and src["hourLabelConvention"] == "START_0_23"
    assert src["locationKey"] == area and not resource["boundaryGaps"]
    keys = ["ghi_w_m2", "temp_c", "wind_10m_m_s"]
    fields = [src["values"][k] for k in keys]
    assert all(len(x)==8784 and None not in x for x in fields)
    ref = dict(region="广东省中山市", calendar=2024, weather=digest, units=[src["units"][k] for k in keys],
               hours=list(zip(*fields)), tariff={}, periods={}, releases={}, edition=manifest["revision"])
    base = root/"tariff"
    checks = {x["chunkId"]:x["sha256"] for x in json.loads((base/"manifest.json").read_bytes())["chunks"]}
    def read(name):
        file = name+".json"
        raw = (base/file).read_bytes()
        if sha(raw)!=checks[file]:
            raise ValueError("catalog checksum")
        data = json.loads(raw)
        assert data["formalRevision"]==19074
        return [x for x in data["records"] if x["release"]["status"]=="PUBLISHED"]
    binding = exactly(x for x in read("geo-grid") if x["data"].get("regionObjectId")=="1bd58b71-c969-518a-9ffe-29c032cc163a"
                      and x["release"]["businessMonth"]<="2024-01" and (x["release"]["businessEndMonth"] or "9999")>"2024-12")
    prices = read("proxy-tariffs")
    tou = exactly(x for x in read("tou-plans") if x["data"]["priceAreaObjectId"]=="640da67d-072d-5d18-a48e-8dc2de27c2be")
    assert "GD-2023-A" in tou["data"]["displayName"] and "两部制" in tou["data"]["applicableUserTypes"]
    ref.update(tou=tou["release"]["releaseId"], area=binding["data"]["priceAreaObjectId"], tariffEdition=19074)
    for m in range(1,13):
        p = exactly(x for x in prices if all(x["data"].get(k)==v for k,v in dict(priceAreaObjectId=ref["area"],
            billingPeriod=f"2024-{m:02}",userCategory="工商业用电",userType="常规代理购电",currency="CNY",
            priceComponent="TOTAL_RETAIL_TOU",voltageLevel="1-10(20)千伏",billingMode="两部制").items()))
        rates = {y["tierCode"]:float(y["energyPrice"]) for y in p["data"]["rates"]}
        plan = [None]*96
        for span in tou["data"]["periods"]:
            if span["month"]!=m:
                continue
            assert span["dayTypeCode"]=="ALL_DAYS" and span["startMinute"]%15==span["endMinute"]%15==0
            for i in range(span["startMinute"]//15,span["endMinute"]//15):
                assert plan[i] is None and span["tierCode"] in rates
                plan[i]=span["tierCode"]
        assert None not in plan
        ref["tariff"][m]=rates
        ref["periods"][m]=plan
        ref["releases"][m]=p["release"]["releaseId"]
    return ref


if __name__=="__main__":
    r=build(Path(sys.argv[1]))
    data=gzip.compress(json.dumps(r,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode(),mtime=0)
    dest=Path(sys.argv[2])
    dest.write_bytes(data)
    print(len(data),hashlib.sha256(data).hexdigest(),r['units'],r['tariff'][7])
