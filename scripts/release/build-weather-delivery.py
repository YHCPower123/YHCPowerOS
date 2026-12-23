"""Derive a pinned object index and base-only trial from an approved weather release.

No upload, credential, database write, data transformation or county regeneration.
The source manifest hash must come from the reviewed release evidence.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import zipfile
import os
import tempfile


def canonical(value):
    return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(",",":"),allow_nan=False).encode()


def prepare(source, output, expected_manifest_sha256, *, selected_counties=()):
    source,output=Path(source),Path(output)
    if output.exists(): raise FileExistsError("delivery destination already exists")
    with (source/"manifest.json").open("rb") as stream: raw=stream.read(64*1024*1024+1)
    if len(raw)>64*1024*1024:raise ValueError("weather release manifest exceeds limit")
    if hashlib.sha256(raw).hexdigest()!=expected_manifest_sha256:
        raise ValueError("source weather manifest SHA-256 differs")
    manifest=json.loads(raw)
    if (manifest.get("contractVersion")!="1.0.0" or manifest.get("scope")!={"scopeType":"GLOBAL","ownerOemId":None}
            or not re.fullmatch(r"[A-Z]{2}",manifest.get("countryCode",""))
            or type(manifest.get("sourceYear")) is not int or type(manifest.get("revision")) is not int):
        raise ValueError("unsupported weather release identity")
    country,year=manifest["countryCode"],manifest["sourceYear"]
    regions={r["regionObjectId"]:r for r in manifest["regions"]}
    rows=sorted(manifest["baseResources"],key=lambda r:r["regionObjectId"])
    if len({r["regionObjectId"] for r in rows})!=len(rows):raise ValueError("duplicate region")
    objects={};locks=[];base=[];counties={};total=0
    for row in rows:
        identity=row["regionObjectId"];region=regions[identity]
        if (row["countryCode"],row["year"],row["level"],row["regionReleaseId"])!=(country,year,region["level"],region["regionReleaseId"]):
            raise ValueError("weather metadata scope differs")
        body=canonical({k:v for k,v in row.items() if k!="resourceVersion"})
        if (hashlib.sha256(body).hexdigest()!=row["resourceVersion"]
                or manifest["baseMetadataCanonicalJson"].get(identity)!=body.decode()):
            raise ValueError("weather metadata resource lock differs")
        digest=row["artifactSha256"]
        if not re.fullmatch(r"[0-9a-f]{64}",digest):raise ValueError("invalid annual hash")
        path=source/"annual"/(digest+".json.gz")
        length=manifest["artifactByteLengths"][digest]
        if type(length) is not int or not 0<length<=2_000_000 or path.stat().st_size!=length:
            raise ValueError("weather annual byte length differs")
        with path.open("rb") as stream:data=stream.read(2_000_001)
        if hashlib.sha256(data).hexdigest()!=digest:raise ValueError("weather annual hash differs")
        objects[digest]={"artifactSha256":digest,"byteLength":length,"key":f"weather/{country}/{year}/{digest}.json.gz"}
        locks.append({k:row[k] for k in ("countryCode","regionObjectId","year","resourceVersion","artifactSha256")}|{"byteLength":length})
        if row["level"] in ("PROVINCE","CITY"):base.append(row)
        elif row["level"]=="COUNTY":counties[identity]=row
        else:raise ValueError("unsupported resource level")
        total+=length
    selected=sorted(set(selected_counties))
    if not set(selected)<=counties.keys():raise ValueError("requested county is not published in this release")
    index={"schemaVersion":1,"countryCode":country,"year":year,"revision":manifest["revision"],
           "sourceManifestSha256":expected_manifest_sha256,"objects":[objects[k] for k in sorted(objects)]}
    index_bytes=canonical(index)+b"\n";index_hash=hashlib.sha256(index_bytes).hexdigest()
    lock={"schemaVersion":1,"sourceManifestSha256":expected_manifest_sha256,"objectManifestSha256":index_hash,
          "revision":manifest["revision"],"scope":manifest["scope"],"resources":locks}
    base_ids={row["regionObjectId"] for row in base};base_hashes={row["artifactSha256"] for row in base}
    slim={**manifest,"baseResources":base,
          "baseMetadataCanonicalJson":{key:manifest["baseMetadataCanonicalJson"][key] for key in sorted(base_ids)},
          "artifactByteLengths":{key:manifest["artifactByteLengths"][key] for key in sorted(base_hashes)}}
    # All navigation/descriptors remain visible. Only province/city annuals ship in the base.
    slim["deliveryMode"]="BASE_WITH_ON_DEMAND_COUNTIES_V1"
    slim["objectManifestSha256"]=index_hash
    slim_bytes=canonical(slim)+b"\n"
    destination=output
    destination.parent.mkdir(parents=True,exist_ok=True)
    output=Path(tempfile.mkdtemp(prefix=destination.name+".partial-",dir=destination.parent))
    def checked_annual(digest):
        with (source/"annual"/(digest+".json.gz")).open("rb") as stream:data=stream.read(2_000_001)
        if len(data)!=objects[digest]["byteLength"] or hashlib.sha256(data).hexdigest()!=digest:
            raise ValueError("actual packaged weather object integrity differs")
        return data
    (output/"objects.json").write_bytes(index_bytes)
    (output/"delivery-lock.json").write_bytes(canonical(lock)+b"\n")
    def add(archive,name,body):
        entry=zipfile.ZipInfo(name,date_time=(1980,1,1,0,0,0));entry.compress_type=zipfile.ZIP_STORED
        entry.external_attr=0o100644<<16;archive.writestr(entry,body)
    archive_path=output/"weather-base-trial.zip"
    with zipfile.ZipFile(archive_path,"w") as archive:
        add(archive,"resources/first-release/weather/manifest.json",slim_bytes)
        for digest in sorted(base_hashes):add(archive,f"resources/first-release/weather/annual/{digest}.json.gz",checked_annual(digest))
    for identity in selected:
        digest=counties[identity]["artifactSha256"];target=output/"objects"/objects[digest]["key"]
        target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(checked_annual(digest))
    result={"sourceManifestSha256":expected_manifest_sha256,"objectManifestSha256":index_hash,
        "baseManifestSha256":hashlib.sha256(slim_bytes).hexdigest(),"trialZipSha256":file_sha256(archive_path),
        "resourceCount":len(rows),"objectCount":len(objects),"baseAnnualCount":len(base_hashes),"countyCount":len(counties),
        "sourceAnnualBytes":total,"baseAnnualBytes":sum(objects[d]["byteLength"] for d in base_hashes),
        "selectedCountyCount":len(selected),"trialZipBytes":archive_path.stat().st_size}
    (output/"receipt.json").write_bytes(canonical(result)+b"\n")
    publish_directory(output,destination)
    return result

def file_sha256(path):
    digest=hashlib.sha256()
    with Path(path).open("rb") as stream:
        while block:=stream.read(1024*1024):digest.update(block)
    return digest.hexdigest()

def publish_directory(source,target):
    if os.name=="nt":os.rename(source,target);return
    import ctypes
    libc=ctypes.CDLL(None,use_errno=True);rename=getattr(libc,"renameat2",None)
    if rename is None:raise OSError("create-only directory rename unavailable")
    rename.argtypes=[ctypes.c_int,ctypes.c_char_p,ctypes.c_int,ctypes.c_char_p,ctypes.c_uint]
    if rename(-100,os.fsencode(source),-100,os.fsencode(target),1):
        code=ctypes.get_errno();raise OSError(code,os.strerror(code),str(target))

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source",type=Path);parser.add_argument("output",type=Path)
    parser.add_argument("--manifest-sha256",required=True)
    parser.add_argument("--county",action="append",default=[])
    args=parser.parse_args()
    print(json.dumps(prepare(args.source,args.output,args.manifest_sha256,selected_counties=args.county),sort_keys=True))
