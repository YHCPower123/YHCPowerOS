"""Bounded national preparation from verified local reception caches; no runtime fallback."""
from __future__ import annotations
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor,as_completed
from dataclasses import replace
import hashlib,json
from pathlib import Path
import time

from .aggregation import aggregate_children
from .artifacts import WeatherArtifactStore
from .importer import source_array_sha256
from .service import canonical_bytes,_summary
from .source_cache import read_source_cache
from .time_axis import TimeEvidence,normalize_bjt,evidence_from_proof,verify_power_pair,verify_request_urls,boundary_gaps_from_proof


def save_json(path,payload):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    body=canonical_bytes(payload)
    import tempfile
    with tempfile.NamedTemporaryFile(dir=path.parent,prefix="weather-",suffix=".tmp",delete=False) as stream:
        stream.write(body);temporary=Path(stream.name)
    try:temporary.replace(path)
    finally:
        if temporary.exists():temporary.unlink()
    return hashlib.sha256(body).hexdigest()


def save_bytes(path,body):
    import tempfile
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    if path.exists():
        if path.read_bytes()!=body:raise ValueError("existing raw response hash mismatch")
        return
    with tempfile.NamedTemporaryFile(dir=path.parent,prefix="weather-response-",suffix=".tmp",delete=False) as stream:
        stream.write(body);temporary=Path(stream.name)
    try:temporary.replace(path)
    finally:
        if temporary.exists():temporary.unlink()


def _checked_source(record):
    path=Path(record["sourceCachePath"])
    if path.name!=record["sourceCacheSha256"]+".source.json.gz":
        raise ValueError("source cache descriptor hash/path differ")
    source=read_source_cache(path)
    facts={"adminCode":source.admin_code,"sourceSha256":source.source_sha256,"year":source.year,
           "sourceArraySha256":source_array_sha256(source),"latitude":source.latitude,"longitude":source.longitude,
           "province":source.province,"sourceCityGroup":source.source_city_group,"district":source.district,
           "coordinateSource":source.coord_source,"sourceSheet":source.source_sheet}
    if source.year!=2024 or any(record.get(k)!=value for k,value in facts.items()):
        raise ValueError("source cache descriptor identity differs from received bytes")
    return source


def _load_proof(root,digest):
    body=(root/(digest+".json")).read_bytes()
    if hashlib.sha256(body).hexdigest()!=digest:raise ValueError("time proof hash mismatch")
    return json.loads(body)


def prepare_group(records,*,country_code,geo_regions,geo_hash,output,pair_fetcher):
    records=sorted(records,key=lambda r:r["adminCode"])
    if not records:raise ValueError("empty source group")
    output=Path(output);proof_dir=output/"proofs";proof_dir.mkdir(parents=True,exist_ok=True)
    store=WeatherArtifactStore(output/"annual")
    group_hash=records[0]["sourceArraySha256"]
    if any(r["sourceArraySha256"]!=group_hash for r in records):raise ValueError("source group differs")
    identity=hashlib.sha256(canonical_bytes({"algorithm":"VERIFIED_REQUEST_GEOMETRY_V2","country":country_code,"geo":geo_hash,
        "members":[{k:r[k] for k in ("adminCode","sourceArraySha256","sourceCacheSha256")} for r in records]})).hexdigest()
    receipt=output/"group-receipts"/(group_hash+".json")
    representative=_checked_source(records[0])
    if source_array_sha256(representative)!=group_hash:raise ValueError("representative source differs")
    previous=None
    if receipt.exists():
        old=json.loads(receipt.read_bytes())
        if old.get("inputSha256")==identity and old.get("status")=="TIME_GROUP_PREPARED":previous=old
    if previous:
        for record in records[1:]:_checked_source(record)
        old_proof=_load_proof(proof_dir,previous["representativeProofSha256"])
        utc=(proof_dir/(old_proof["utcResponseSha256"]+".json")).read_bytes()
        lst=(proof_dir/(old_proof["lstResponseSha256"]+".json")).read_bytes()
        requests=old_proof["requests"]
    else:utc,lst,requests=pair_fetcher(representative)
    proof=verify_power_pair(utc,lst,source=representative,request_latitude=requests["latitude"],request_longitude=requests["longitude"])
    verify_request_urls(requests.get("urls"),source=representative,start=proof["start"],end=proof["end"])
    proof.update(requests=requests,requestUrlsVerified=True,sourceArraySha256=group_hash)
    proof_hash=hashlib.sha256(canonical_bytes(proof)).hexdigest()
    if previous:
        if proof_hash!=previous["representativeProofSha256"]:raise ValueError("resume time proof differs")
        for row in previous["resources"]:
            annual=store.read(row["artifactSha256"])
            if (annual.location_key,annual.year,annual.level)!=(row["regionObjectId"],row["year"],row["level"]):raise ValueError("resume artifact identity differs")
            for h in row["proofHashes"]:_load_proof(proof_dir,h)
        return {**previous,"resumed":True}
    save_json(proof_dir/(proof_hash+".json"),proof)
    for body in (utc,lst):
        digest=hashlib.sha256(body).hexdigest();target=proof_dir/(digest+".json")
        save_bytes(target,body)
    by_code={r.get("regionCode"):r for r in geo_regions.values() if r.get("regionCode")}
    resources=[];gaps=[]
    for record in records:
        source=representative if record is records[0] else _checked_source(record)
        if source_array_sha256(source)!=group_hash:raise ValueError("alias does not have exact full-year equality")
        region=by_code.get(country_code+"_D_"+source.admin_code)
        if not region or region["level"] not in ("COUNTY","DISTRICT"):
            gaps.append({"adminCode":source.admin_code,"reason":"FORMAL_GEO_COUNTY_NOT_MAPPED","severity":"WARNING"});continue
        parent=geo_regions.get(region.get("parentRegionObjectId"))
        if not parent or parent["level"] not in ("CITY","PROVINCE"):
            gaps.append({"adminCode":source.admin_code,"reason":"FORMAL_GEO_PARENT_NOT_MAPPED","severity":"WARNING"});continue
        if parent["level"]=="CITY" and geo_regions.get(parent.get("parentRegionObjectId"),{}).get("level")!="PROVINCE":
            gaps.append({"adminCode":source.admin_code,"reason":"FORMAL_GEO_PROVINCE_NOT_MAPPED","severity":"WARNING"});continue
        target_proof=proof_hash;method="EXACT_POINT_SHORT_PAIR_AND_SOURCE_SLICE"
        if source.admin_code!=representative.admin_code:
            method="FULL_YEAR_ARRAY_EQUIVALENCE_GROUP_REPRESENTATIVE_PROOF"
            alias={"schemaVersion":1,"locationKey":source.admin_code,"sourceSha256":source.source_sha256,"sourceArraySha256":group_hash,
                   "sourceYear":source.year,"offsetHours":proof["offsetHours"],"representativeLocationKey":representative.admin_code,
                   "representativeProofSha256":proof_hash,"evidenceLevel":method,"groupAlgorithm":"EXACT_SOURCE_ARRAY_V2"}
            if proof.get("offsetHoursByField") is not None:alias["offsetHoursByField"]=proof["offsetHoursByField"]
            target_proof=hashlib.sha256(canonical_bytes(alias)).hexdigest();save_json(proof_dir/(target_proof+".json"),alias)
        standard=normalize_bjt(source.year,source.admin_code,source.rows,evidence_from_proof(source.admin_code,target_proof,proof))
        standard=replace(standard,location_key=region["regionObjectId"],leaf_keys=frozenset((region["regionObjectId"],)))
        row={"countryCode":country_code,"regionObjectId":region["regionObjectId"],"regionReleaseId":region["regionReleaseId"],"year":source.year,
             "displayName":region["displayName"],"level":"COUNTY","sourceAdminCode":source.admin_code,"sourceSha256":source.source_sha256,
             "sourceWorkbookSha256":source.source_sha256,"sourceArraySha256":group_hash,"sourceCacheSha256":record["sourceCacheSha256"],
             "coordinates":[source.latitude,source.longitude],"coordinateSource":source.coord_source,"proofHashes":[target_proof],"evidenceLevel":method,
             "lstUtcOffsetHours":proof["offsetHours"],"expectedMembers":1,"expectedLeaves":1,"formalParentObjectId":parent["regionObjectId"],
             "boundaryGaps":boundary_gaps_from_proof(source.year,proof),"artifactSha256":store.write(standard,proof_hashes=[target_proof]),
             "summary":_summary(standard),"formalGeoSnapshotSha256":geo_hash,"normalizationRule":"LST_VERIFIED_TO_BJT_START_0_23_V1",
             "aggregationRule":"VALID_COUNTY_MEAN_THEN_EQUAL_VALID_CITY_MEAN_V1"}
        if proof.get("offsetHoursByField") is not None:
            row["lstUtcOffsetHoursByField"]=proof["offsetHoursByField"];row["normalizationRule"]="LST_FIELD_VERIFIED_TO_BJT_START_0_23_V2"
        row["resourceVersion"]=hashlib.sha256(canonical_bytes(row)).hexdigest();resources.append(row)
    result={"status":"TIME_GROUP_PREPARED","inputSha256":identity,"sourceArraySha256":group_hash,
            "representativeProofSha256":proof_hash,"resources":resources,"gaps":gaps,"resumed":False}
    save_json(receipt,result);return result


def aggregate_formal_hierarchy(counties,*,country_code,year,geo_regions,geo_hash,output):
    """Only one city or province's direct members are decoded at a time."""
    store=WeatherArtifactStore(Path(output)/"annual");resources=list(counties)
    by_parent=defaultdict(list)
    for row in counties:by_parent[row["formalParentObjectId"]].append(row)
    province_members=defaultdict(list)
    def metadata(region,annual,children,method):
        proofs=sorted({p for row in children for p in row["proofHashes"]})
        boundaries=[{**gap,"countyRegionObjectId":row["regionObjectId"]} if row["level"]=="COUNTY" else gap
                    for row in children for gap in row.get("boundaryGaps",[])]
        row={"countryCode":country_code,"regionObjectId":region["regionObjectId"],"regionReleaseId":region["regionReleaseId"],
             "displayName":region["displayName"],"level":annual.level,"year":year,"proofHashes":proofs,"evidenceLevel":method,
             "expectedMembers":annual.coverage[next(iter(annual.coverage))][0].expected_members,
             "expectedLeaves":annual.coverage[next(iter(annual.coverage))][0].expected_leaves,
             "artifactSha256":store.write(annual,proof_hashes=proofs),"summary":_summary(annual),"boundaryGaps":boundaries,
             "formalGeoSnapshotSha256":geo_hash,"normalizationRule":"LST_FIELD_VERIFIED_TO_BJT_START_0_23_V2" if any(r["normalizationRule"]=="LST_FIELD_VERIFIED_TO_BJT_START_0_23_V2" for r in children) else "LST_VERIFIED_TO_BJT_START_0_23_V1",
             "aggregationRule":"VALID_COUNTY_MEAN_THEN_EQUAL_VALID_CITY_MEAN_V1"}
        row["resourceVersion"]=hashlib.sha256(canonical_bytes(row)).hexdigest();return row
    for identity,rows in sorted(by_parent.items()):
        region=geo_regions[identity]
        if region["level"]=="PROVINCE":
            # Existing direct county contributes as one statistical singleton.
            for row in rows:
                province_members[identity].append((row,"STAT_SINGLETON"))
            continue
        expected=sum(r["level"] in ("COUNTY","DISTRICT") and r.get("parentRegionObjectId")==identity for r in geo_regions.values())
        annual=aggregate_children(identity,"CITY",[store.read(r["artifactSha256"]) for r in rows],expected_members=expected,expected_leaves=expected)
        city=metadata(region,annual,rows,"HIERARCHICAL_VALID_COUNTY_MEAN");resources.append(city)
        province_members[region["parentRegionObjectId"]].append((city,None))
    for identity,members in sorted(province_members.items()):
        direct_cities={r["regionObjectId"] for r in geo_regions.values() if r["level"]=="CITY" and r.get("parentRegionObjectId")==identity}
        direct_counties={r["regionObjectId"] for r in geo_regions.values() if r["level"] in ("COUNTY","DISTRICT") and r.get("parentRegionObjectId")==identity}
        leaves=sum(r["level"] in ("COUNTY","DISTRICT") and (r.get("parentRegionObjectId") in direct_cities or r["regionObjectId"] in direct_counties) for r in geo_regions.values())
        annual=aggregate_children(identity,"PROVINCE",[aggregate_children("STAT_SINGLETON:"+row["regionObjectId"],"CITY",[store.read(row["artifactSha256"])],expected_members=1,expected_leaves=1)
                                  if singleton=="STAT_SINGLETON" else store.read(row["artifactSha256"]) for row,singleton in members],
                                 expected_members=len(direct_cities)+len(direct_counties),expected_leaves=leaves)
        resources.append(metadata(geo_regions[identity],annual,[r for r,_ in members],"HIERARCHICAL_EQUAL_CITY_MEAN"))
    return resources


def prepare_national(source_index,geo_options,*,country_code,output,pair_fetcher,workers=3,progress=None):
    if source_index["status"]!="SOURCE_QC_COMPLETE_NOT_PUBLISHED" or geo_options["countryCode"]!=country_code or geo_options["status"]!="RESOLVED":
        raise ValueError("completed reception and explicit current formal GEO are required")
    if source_index.get("duplicateSourceCountyCodes"):raise ValueError("duplicate source county identities")
    if not 1<=workers<=4:raise ValueError("time proof concurrency must be bounded")
    output=Path(output);output.mkdir(parents=True,exist_ok=True)
    marker=output/"weather-national-owner.json";identity={"task":"WEATHER_RESOURCE_20261007","countryCode":country_code,"year":2024}
    if marker.exists():
        if json.loads(marker.read_bytes())!=identity:raise ValueError("preparation output belongs to another task")
    else:
        if any(output.iterdir()):raise ValueError("preparation output must be empty and owned")
        save_json(marker,identity)
    geo_hash=hashlib.sha256(canonical_bytes(geo_options)).hexdigest();regions={r["regionObjectId"]:r for r in geo_options["regions"]}
    if len(regions)!=len(geo_options["regions"]):raise ValueError("duplicate GEO identities")
    codes=[r["regionCode"] for r in regions.values()]
    if len(set(codes))!=len(codes):raise ValueError("duplicate formal GEO region codes")
    groups=defaultdict(list)
    for record in source_index["counties"]:groups[record["sourceArraySha256"]].append(record)
    rows=[];gaps=[];done=0;start=time.perf_counter()
    def report(status):
        state={"status":status,"completedGroups":done,"expectedGroups":len(groups),"preparedCounties":len(rows),"gaps":gaps,
               "elapsedSeconds":round(time.perf_counter()-start,3),"formalPublication":False}
        save_json(output/"national-preparation-progress.json",state)
        if progress:progress(state)
    report("TIME_PROOF_RUNNING")
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures={pool.submit(prepare_group,members,country_code=country_code,geo_regions=regions,geo_hash=geo_hash,output=output,pair_fetcher=pair_fetcher):members for members in groups.values()}
        for future in as_completed(futures):
            members=futures[future]
            try:
                result=future.result();rows.extend(result["resources"]);gaps.extend(result["gaps"])
            except (OSError,ValueError,KeyError,TypeError) as error:
                gaps.extend({"adminCode":r["adminCode"],"reason":"TIME_UNVERIFIED","errorType":type(error).__name__,"detail":str(error),"severity":"WARNING"} for r in members)
            done+=1
            if done%8==0 or done==len(groups):report("TIME_PROOF_RUNNING")
    report("HIERARCHY_PRECOMPUTING")
    resources=aggregate_formal_hierarchy(rows,country_code=country_code,year=2024,geo_regions=regions,geo_hash=geo_hash,output=output)
    formal_counties={r["regionObjectId"] for r in regions.values() if r["level"] in ("COUNTY","DISTRICT")}
    covered={r["regionObjectId"] for r in rows}
    result={"status":"PREPARED_NOT_PUBLISHED","countryCode":country_code,"year":2024,"sourceCountyCount":source_index["sourceCountyCount"],
            "sourceEquivalentGroups":len(groups),"formalGeoSnapshotSha256":geo_hash,"resources":resources,"gaps":gaps,
            "uncoveredFormalCounties":sorted(formal_counties-covered),"receptionFailures":source_index.get("failedWorkbooks",[]),
            "manifestCountMismatches":source_index.get("manifestCountMismatches",[])}
    save_json(output/"prepared-manifest.json",result);report("PREPARED_NOT_PUBLISHED");return result
