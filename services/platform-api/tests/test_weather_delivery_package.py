import hashlib
import importlib.util
import json
from pathlib import Path
import zipfile
import pytest

SPEC=importlib.util.spec_from_file_location("weather_delivery_builder",Path(__file__).resolve().parents[3]/"scripts/release/build-weather-delivery.py")
builder=importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(builder)

def fixture(root):
    annual=root/"annual"; annual.mkdir(parents=True)
    rows=[]; regions=[]; sizes={}; canonical={}
    for level,identity in [("PROVINCE","p"),("CITY","c"),("COUNTY","d")]:
        data=("public-"+identity).encode(); digest=hashlib.sha256(data).hexdigest(); (annual/(digest+".json.gz")).write_bytes(data)
        row={"countryCode":"CN","regionObjectId":identity,"regionReleaseId":"r-"+identity,"year":2024,"level":level,"artifactSha256":digest}
        body=builder.canonical(row); row["resourceVersion"]=hashlib.sha256(body).hexdigest()
        rows.append(row); canonical[identity]=body.decode(); sizes[digest]=len(data)
        regions.append({"regionObjectId":identity,"regionReleaseId":"r-"+identity,"level":level})
    m={"contractVersion":"1.0.0","countryCode":"CN","sourceYear":2024,"revision":23,
       "scope":{"scopeType":"GLOBAL","ownerOemId":None},"regions":regions,"resources":[{"regionObjectId":r["regionObjectId"]} for r in rows],
       "baseResources":rows,"baseMetadataCanonicalJson":canonical,"artifactByteLengths":sizes}
    (root/"manifest.json").write_bytes(builder.canonical(m))
    return hashlib.sha256((root/"manifest.json").read_bytes()).hexdigest(),rows

def test_reproducible_manifest_exact_locks_and_base_only_trial(tmp_path):
    root=tmp_path/"input"; pin,rows=fixture(root)
    a=builder.prepare(root,tmp_path/"a",pin,selected_counties=["d"])
    b=builder.prepare(root,tmp_path/"b",pin,selected_counties=["d"])
    assert a==b
    for name in ["objects.json","delivery-lock.json","weather-base-trial.zip"]:
        assert (tmp_path/"a"/name).read_bytes()==(tmp_path/"b"/name).read_bytes()
    objects=json.loads((tmp_path/"a/objects.json").read_bytes()); assert len(objects["objects"])==3
    lock=json.loads((tmp_path/"a/delivery-lock.json").read_bytes())
    assert {r["resourceVersion"] for r in lock["resources"]}=={r["resourceVersion"] for r in rows}
    with zipfile.ZipFile(tmp_path/"a/weather-base-trial.zip") as z:
        assert len(z.namelist())==3
        m=json.loads(z.read("resources/first-release/weather/manifest.json")); assert [r["level"] for r in m["baseResources"]]==["CITY","PROVINCE"]
        assert rows[-1]["artifactSha256"] not in " ".join(z.namelist())
    assert len(list((tmp_path/"a/objects").rglob("*.gz")))==1
    assert len(list(root.rglob("*.gz")))==3

@pytest.mark.parametrize("failure",["pin","metadata","annual","selection"])
def test_source_integrity_and_selection_fail_closed(tmp_path,failure):
    root=tmp_path/"input"; pin,rows=fixture(root)
    if failure=="pin":pin="0"*64
    if failure=="metadata":
        m=json.loads((root/"manifest.json").read_bytes());m["baseResources"][-1]["year"]=2025
        (root/"manifest.json").write_bytes(builder.canonical(m));pin=hashlib.sha256((root/"manifest.json").read_bytes()).hexdigest()
    if failure=="annual":(root/"annual"/(rows[-1]["artifactSha256"]+".json.gz")).write_bytes(b"corrupt")
    with pytest.raises(ValueError):builder.prepare(root,tmp_path/"out",pin,selected_counties=["unknown" if failure=="selection" else "d"])


def test_source_changes_during_packaging_are_not_published(tmp_path,monkeypatch):
    root=tmp_path/"input";pin,rows=fixture(root);original=zipfile.ZipFile.writestr
    def mutate(archive,*args,**kwargs):
        result=original(archive,*args,**kwargs)
        (root/"annual"/(rows[-1]["artifactSha256"]+".json.gz")).write_bytes(b"changed")
        return result
    monkeypatch.setattr(zipfile.ZipFile,"writestr",mutate)
    with pytest.raises(ValueError):builder.prepare(root,tmp_path/"out",pin,selected_counties=["d"])
    assert not (tmp_path/"out").exists()

def test_existing_distribution_is_never_overwritten(tmp_path):
    root=tmp_path/"input";pin,rows=fixture(root);out=tmp_path/"out";out.mkdir();(out/"keep").write_bytes(b"keep")
    with pytest.raises(FileExistsError):builder.prepare(root,out,pin)
    assert (out/"keep").read_bytes()==b"keep"
