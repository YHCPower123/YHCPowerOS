"""Weather application workflow: source reception, verified normalization, precomputation."""
from __future__ import annotations

from collections import defaultdict
from dataclasses import replace
import hashlib
import json
from math import fsum
from pathlib import Path
from typing import Callable

from .aggregation import aggregate_children
from .artifacts import WeatherArtifactStore
from .importer import SourceCounty, read_source_counties, source_array_sha256
from .models import FIELDS
from .time_axis import TimeEvidence, normalize_bjt,evidence_from_proof, verify_power_pair, verify_request_urls, boundary_gaps_from_proof


def canonical_bytes(payload) -> bytes:
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def _summary(series):
    result = {}
    for field in FIELDS:
        values = [v for v in series.values[field] if v is not None]
        result[field] = {"validHours": len(values), "expectedHours": len(series.hours),
            "min": min(values) if values else None, "max": max(values) if values else None,
            "mean": fsum(values) / len(values) if values else None,
            "expectedMembers": series.coverage[field][0].expected_members,
            "expectedLeaves": series.coverage[field][0].expected_leaves,
            "minValidMembers": min(c.valid_members for c in series.coverage[field]),
            "maxValidMembers": max(c.valid_members for c in series.coverage[field]),
            "minValidLeaves": min(c.valid_leaves for c in series.coverage[field]),
            "maxValidLeaves": max(c.valid_leaves for c in series.coverage[field]),
            "partialCoverageHours": sum(c.valid_members < c.expected_members or c.valid_leaves < c.expected_leaves for c in series.coverage[field])}
        result[field]["quality"] = "WARNING" if result[field]["partialCoverageHours"] else "INFO"
    return result


def prepare_workbook(path: Path, *, year: int, country_code: str, geo_options: dict,
                     output: Path, pair_fetcher: Callable[[SourceCounty], tuple[bytes, bytes, dict]],
                     progress: Callable[[dict], None] | None = None) -> dict:
    """Create validated candidate files; no DB access or publication occurs here.

    GEO is an explicit current formal projection, never guessed from workbook names.
    Full-array aliases retain their representative proof and are labeled accordingly.
    """
    if geo_options.get("countryCode") != country_code or geo_options.get("status") != "RESOLVED":
        raise ValueError("explicit resolved current country GEO is required")
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    proof_dir = output / "proofs"
    proof_dir.mkdir(exist_ok=True)
    store = WeatherArtifactStore(output / "annual")
    regions = {r["regionObjectId"]: r for r in geo_options["regions"]}
    by_code = {r["regionCode"]: r for r in regions.values()}
    if len(by_code) != len(regions): raise ValueError("current GEO region codes are not unique")
    geo_hash = hashlib.sha256(canonical_bytes(geo_options)).hexdigest()
    sources = list(read_source_counties(path, year))
    groups = defaultdict(list)
    for source in sources: groups[source_array_sha256(source)].append(source)
    prepared, proof_sets, resources, gaps = {}, {}, [], []
    def report(event):
        if progress: progress(event)
    report({"event": "SOURCE_QC_COMPLETE", "counties": len(sources), "equivalentGroups": len(groups), "source": str(path)})
    for array_hash, members in groups.items():
        representative = members[0]
        try:
            utc, lst, requests = pair_fetcher(representative)
            proof = verify_power_pair(utc, lst, source=representative,
                request_latitude=requests["latitude"], request_longitude=requests["longitude"])
            verify_request_urls(requests.get("urls"),source=representative,start=proof["start"],end=proof["end"])
            proof["requestUrlsVerified"] = True
            proof["requests"] = requests
            proof["sourceArraySha256"] = array_hash
            body = canonical_bytes(proof)
            representative_proof_hash = hashlib.sha256(body).hexdigest()
            (proof_dir / (representative_proof_hash + ".json")).write_bytes(body)
            for standard, response in (("UTC", utc), ("LST", lst)):
                (proof_dir / (hashlib.sha256(response).hexdigest() + ".json")).write_bytes(response)
        except (OSError, ValueError, KeyError, TypeError) as error:
            for source in members: gaps.append({"adminCode": source.admin_code, "reason": "TIME_UNVERIFIED", "detail": str(error), "severity": "WARNING"})
            report({"event": "TIME_GROUP_NOT_VERIFIED", "representative": representative.admin_code, "members": len(members), "reason": type(error).__name__})
            continue
        for source in members:
            region = by_code.get(f"{country_code}_D_{source.admin_code}")
            if region is None or region["level"] not in ("COUNTY", "DISTRICT"):
                gaps.append({"adminCode": source.admin_code, "reason": "FORMAL_GEO_COUNTY_NOT_MAPPED", "severity": "WARNING"})
                continue
            parent = regions.get(region.get("parentRegionObjectId"))
            if parent is None or parent["level"] not in ("CITY", "PROVINCE"):
                gaps.append({"adminCode": source.admin_code, "reason": "FORMAL_GEO_PARENT_NOT_MAPPED", "severity": "WARNING"})
                continue
            if parent["level"] == "CITY":
                province = regions.get(parent.get("parentRegionObjectId"))
                if province is None or province["level"] != "PROVINCE":
                    gaps.append({"adminCode": source.admin_code, "reason": "FORMAL_GEO_PROVINCE_NOT_MAPPED", "severity": "WARNING"})
                    continue
            target_proof_hash = representative_proof_hash
            method = "EXACT_POINT_SHORT_PAIR_AND_SOURCE_SLICE"
            if source.admin_code != representative.admin_code:
                # Exact full-year values/nulls/time/units were grouped, not geographic proximity.
                alias = {"schemaVersion": 1, "locationKey": source.admin_code, "sourceSha256": source.source_sha256,
                         "sourceArraySha256": array_hash, "sourceYear": year, "offsetHours": proof["offsetHours"],
                         "representativeLocationKey": representative.admin_code,
                         "representativeProofSha256": representative_proof_hash,
                         "evidenceLevel": "FULL_YEAR_ARRAY_EQUIVALENCE_GROUP_REPRESENTATIVE_PROOF"}
                if proof.get("offsetHoursByField") is not None:alias["offsetHoursByField"]=proof["offsetHoursByField"]
                body = canonical_bytes(alias)
                target_proof_hash = hashlib.sha256(body).hexdigest()
                (proof_dir / (target_proof_hash + ".json")).write_bytes(body)
                method = alias["evidenceLevel"]
            standard = normalize_bjt(year, source.admin_code, source.rows,
                evidence_from_proof(source.admin_code,target_proof_hash,proof))
            identity = region["regionObjectId"]
            standard = replace(standard, location_key=identity, leaf_keys=frozenset((identity,)))
            prepared[identity], proof_sets[identity] = standard, [target_proof_hash]
            metadata = {"regionObjectId": identity, "regionReleaseId": region["regionReleaseId"],
                "displayName": region["displayName"], "level": "COUNTY", "sourceAdminCode": source.admin_code,
                "sourceSha256": source.source_sha256, "sourceArraySha256": array_hash,
                "coordinates": [source.latitude, source.longitude], "coordinateSource": source.coord_source,
                "proofHashes": [target_proof_hash], "evidenceLevel": method, "lstUtcOffsetHours": proof["offsetHours"],
                "expectedMembers": 1, "expectedLeaves": 1, "formalParentObjectId": parent["regionObjectId"],
                "boundaryGaps": boundary_gaps_from_proof(year,proof)}
            if proof.get("offsetHoursByField") is not None:metadata["lstUtcOffsetHoursByField"]=proof["offsetHoursByField"]
            metadata["artifactSha256"] = store.write(standard, proof_hashes=[target_proof_hash])
            metadata["summary"] = _summary(standard)
            resources.append(metadata)
        report({"event": "TIME_GROUP_VERIFIED", "representative": representative.admin_code, "offset": proof["offsetHours"], "members": len(members)})
    cities = defaultdict(list)
    for identity, series in prepared.items():
        parent_id = regions[identity]["parentRegionObjectId"]
        if regions[parent_id]["level"] == "PROVINCE":
            # A statistical singleton, not a newly created GEO administrative CITY.
            key = "STAT_SINGLETON:" + identity
            singleton = aggregate_children(key, "CITY", [series], expected_members=1, expected_leaves=1)
            cities[parent_id].append((singleton, proof_sets[identity]))
            continue
        cities[parent_id].append((series, proof_sets[identity]))
    province_members = defaultdict(list)
    for identity, members in cities.items():
        region = regions[identity]
        if region["level"] == "PROVINCE":
            province_members[identity].extend(members)
            continue
        expected = sum(r["level"] in ("COUNTY", "DISTRICT") and r.get("parentRegionObjectId") == identity for r in regions.values())
        aggregate = aggregate_children(identity, "CITY", [s for s, p in members], expected_members=expected, expected_leaves=expected)
        proofs = sorted({p for s, ps in members for p in ps})
        province_members[region["parentRegionObjectId"]].append((aggregate, proofs))
        resources.append({"regionObjectId": identity, "regionReleaseId": region["regionReleaseId"],
            "displayName": region["displayName"], "level": "CITY", "expectedMembers": expected, "expectedLeaves": expected,
            "proofHashes": proofs, "evidenceLevel": "HIERARCHICAL_VALID_COUNTY_MEAN",
            "artifactSha256": store.write(aggregate, proof_hashes=proofs), "summary": _summary(aggregate)})
    for identity, members in province_members.items():
        region = regions[identity]
        direct_cities = {r["regionObjectId"] for r in regions.values() if r["level"] == "CITY" and r.get("parentRegionObjectId") == identity}
        direct_counties = {r["regionObjectId"] for r in regions.values() if r["level"] in ("COUNTY", "DISTRICT") and r.get("parentRegionObjectId") == identity}
        expected = len(direct_cities) + len(direct_counties)
        leaves = sum(r["level"] in ("COUNTY", "DISTRICT") and (r.get("parentRegionObjectId") in direct_cities or r["regionObjectId"] in direct_counties) for r in regions.values())
        aggregate = aggregate_children(identity, "PROVINCE", [s for s, p in members], expected_members=expected, expected_leaves=leaves)
        proofs = sorted({p for s, ps in members for p in ps})
        resources.append({"regionObjectId": identity, "regionReleaseId": region["regionReleaseId"],
            "displayName": region["displayName"], "level": "PROVINCE", "expectedMembers": expected, "expectedLeaves": leaves,
            "proofHashes": proofs, "evidenceLevel": "HIERARCHICAL_EQUAL_CITY_MEAN",
            "artifactSha256": store.write(aggregate, proof_hashes=proofs), "summary": _summary(aggregate)})
    county_boundaries = {r["regionObjectId"]:r.get("boundaryGaps",[]) for r in resources if r["level"]=="COUNTY"}
    mixed_counties={r["regionObjectId"] for r in resources if r["level"]=="COUNTY" and r.get("lstUtcOffsetHoursByField")}
    for metadata in resources:
        mixed=metadata["regionObjectId"] in mixed_counties
        if metadata["level"]!="COUNTY":
            aggregate=store.read(metadata["artifactSha256"])
            mixed=bool(aggregate.leaf_keys & mixed_counties)
            metadata["boundaryGaps"]=[{**gap,"countyRegionObjectId":identity} for identity in sorted(aggregate.leaf_keys) for gap in county_boundaries.get(identity,[])]
        metadata.update({"countryCode": country_code, "year": year, "formalGeoSnapshotSha256": geo_hash,
            "sourceWorkbookSha256": sources[0].source_sha256, "normalizationRule": "LST_FIELD_VERIFIED_TO_BJT_START_0_23_V2" if mixed else "LST_VERIFIED_TO_BJT_START_0_23_V1",
            "aggregationRule": "VALID_COUNTY_MEAN_THEN_EQUAL_VALID_CITY_MEAN_V1"})
        metadata["resourceVersion"] = hashlib.sha256(canonical_bytes(metadata)).hexdigest()
    result = {"status": "PREPARED_NOT_PUBLISHED", "countryCode": country_code, "year": year,
        "source": str(path), "sourceCountyCount": len(sources), "sourceEquivalentGroups": len(groups),
        "formalGeoSnapshotSha256": geo_hash, "resources": resources, "gaps": gaps}
    (output / "prepared-manifest.json").write_bytes(canonical_bytes(result))
    report({"event": "PREPARATION_COMPLETE", "resources": len(resources), "gaps": len(gaps), "formalPublication": False})
    return result


async def publish_prepared(prepared_root: Path, current_geo: dict, *, repository,
                           country_code: str, year: int, actor_id: str, source_index: dict, expected_catalog_revision: int, progress: Callable[[dict],None] | None = None) -> dict:
    """Validate exact prepared bytes and current GEO before one formal transaction.

    The engineering caller supplies the current authoritative GEO Boundary result
    and an explicitly writable repository. No HTTP maintenance grant is introduced.
    """
    from .repository import validate_batch
    import gzip
    if type(expected_catalog_revision) is not int or expected_catalog_revision<0:raise ValueError("snapshot-bound catalog revision is required")
    root=Path(prepared_root)
    manifest=json.loads((root/"prepared-manifest.json").read_bytes())
    if manifest.get("status")!="PREPARED_NOT_PUBLISHED" or manifest.get("countryCode")!=country_code or manifest.get("year")!=year:
        raise ValueError("prepared publication scope differs")
    if current_geo.get("countryCode")!=country_code or current_geo.get("status")!="RESOLVED":
        raise ValueError("current formal country GEO is required")
    geo_hash=hashlib.sha256(canonical_bytes(current_geo)).hexdigest()
    if manifest.get("formalGeoSnapshotSha256")!=geo_hash:
        raise ValueError("current formal GEO differs from preparation")
    regions={r["regionObjectId"]:r for r in current_geo["regions"]}
    if len(regions)!=len(current_geo["regions"]):raise ValueError("duplicate current GEO identity")
    rows=validate_batch(manifest["resources"],country_code=country_code,year=year,actor_id=actor_id)
    counties={r["regionObjectId"]:r for r in rows if r["level"]=="COUNTY"}
    from .national import _checked_source
    from functools import lru_cache
    if source_index.get("status")!="SOURCE_QC_COMPLETE_NOT_PUBLISHED":raise ValueError("completed source reception is required")
    records={r["adminCode"]:r for r in source_index["counties"]}
    if len(records)!=len(source_index["counties"]):raise ValueError("duplicate source county identity")
    @lru_cache(maxsize=16)
    def checked_source(admin_code):
        if admin_code not in records:raise ValueError("publication source county absent from reception")
        return _checked_source(records[admin_code])
    store=WeatherArtifactStore(root/"annual");proofs={};by_id={r["regionObjectId"]:r for r in rows}
    def check_proof(digest):
        if digest in proofs:return proofs[digest]
        body=(root/"proofs"/(digest+".json")).read_bytes()
        if hashlib.sha256(body).hexdigest()!=digest:raise ValueError("publication time proof hash differs")
        proof=json.loads(body)
        if proof.get("sourceYear")!=year:raise ValueError("publication proof source year differs")
        source=checked_source(proof["locationKey"]);record=records[source.admin_code]
        if proof.get("sourceSha256")!=source.source_sha256 or proof.get("sourceArraySha256")!=record["sourceArraySha256"]:
            raise ValueError("publication proof differs from integrity-checked source cache")
        evidence_from_proof(proof["locationKey"],digest,proof)
        if proof.get("evidenceLevel")=="FULL_YEAR_ARRAY_EQUIVALENCE_GROUP_REPRESENTATIVE_PROOF":
            representative=check_proof(proof["representativeProofSha256"])
            if proof.get("representativeLocationKey")!=representative["locationKey"] or proof.get("sourceArraySha256")!=representative.get("sourceArraySha256") or proof.get("offsetHours")!=representative.get("offsetHours") or proof.get("offsetHoursByField")!=representative.get("offsetHoursByField"):
                raise ValueError("publication alias differs from exact-array representative")
        elif proof.get("evidenceLevel")=="EXACT_POINT_SHORT_PAIR_AND_SOURCE_SLICE":
            responses=[]
            for key in ("utcResponseSha256","lstResponseSha256"):
                response=(root/"proofs"/(proof[key]+".json")).read_bytes()
                if hashlib.sha256(response).hexdigest()!=proof[key]:raise ValueError("publication raw response hash differs")
                responses.append(response)
            requests=proof["requests"]
            verified=verify_power_pair(*responses,source=source,request_latitude=requests["latitude"],request_longitude=requests["longitude"])
            verify_request_urls(requests.get("urls"),source=source,start=verified["start"],end=verified["end"])
            # JSON decoding makes integer candidate keys comparable with retained JSON keys.
            if proof.get("requestUrlsVerified") is not True or {k:v for k,v in proof.items() if k not in ("requests","requestUrlsVerified","sourceArraySha256")}!=json.loads(canonical_bytes(verified)):
                raise ValueError("publication proof differs from offline source-response verification")
        else:raise ValueError("unsupported publication proof evidence")
        proofs[digest]=proof;return proof
    def province_for(identity):
        parent=regions.get(regions[identity].get("parentRegionObjectId"))
        if parent and parent["level"]=="CITY":parent=regions.get(parent.get("parentRegionObjectId"))
        if not parent or parent["level"]!="PROVINCE":raise ValueError("publication county has no formal province parent chain")
        return parent["regionObjectId"]
    order={"COUNTY":0,"CITY":1,"PROVINCE":2}
    for index,row in enumerate(sorted(rows,key=lambda r:(order[r["level"]],r["regionObjectId"])),1):
        identity=row["regionObjectId"];region=regions.get(identity)
        expected_level="COUNTY" if region and region["level"]=="DISTRICT" else region.get("level") if region else None
        if not region or (row["regionReleaseId"],row["level"],row["displayName"])!=(region["regionReleaseId"],expected_level,region["displayName"]) or row["formalGeoSnapshotSha256"]!=geo_hash:
            raise ValueError("publication resource identity differs from current formal GEO")
        annual=store.read(row["artifactSha256"])
        if (annual.location_key,annual.level,annual.year)!=(identity,row["level"],year) or _summary(annual)!=row["summary"]:
            raise ValueError("publication artifact identity or summary differs")
        payload=json.loads(gzip.decompress((root/"annual"/(row["artifactSha256"]+".json.gz")).read_bytes()))
        if set(payload["proofHashes"])!=set(row["proofHashes"]):raise ValueError("publication artifact proof set differs")
        for digest in row["proofHashes"]:check_proof(digest)
        if row["level"]=="COUNTY":
            if len(row["proofHashes"])!=1 or annual.leaf_keys!=frozenset((identity,)) or region["regionCode"]!=f"{country_code}_D_{row.get('sourceAdminCode')}":
                raise ValueError("publication county source is not bound to its formal GEO identity")
            proof=proofs[row["proofHashes"][0]]
            if row.get("formalParentObjectId")!=region.get("parentRegionObjectId") or proof.get("locationKey")!=row.get("sourceAdminCode") or proof.get("sourceSha256")!=row.get("sourceSha256") or proof.get("sourceArraySha256")!=row.get("sourceArraySha256"):
                raise ValueError("publication county source identity differs")
            if row.get("lstUtcOffsetHours")!=proof.get("offsetHours") or row.get("lstUtcOffsetHoursByField")!=proof.get("offsetHoursByField"):
                raise ValueError("publication county time offsets differ from proof")
            source=checked_source(row["sourceAdminCode"])
            if row.get("coordinates")!=[source.latitude,source.longitude] or row.get("coordinateSource")!=source.coord_source or row.get("sourceWorkbookSha256")!=source.source_sha256 or row.get("sourceCacheSha256")!=records[source.admin_code]["sourceCacheSha256"]:
                raise ValueError("publication county source metadata differs from verified cache")
            expected=normalize_bjt(year,source.admin_code,source.rows,evidence_from_proof(source.admin_code,row["proofHashes"][0],proof))
            expected=replace(expected,location_key=identity,leaf_keys=frozenset((identity,)))
            expected_boundaries=boundary_gaps_from_proof(year,proof)
            province_for(identity)
        else:
            if row["level"]=="CITY":
                leaves={k for k in counties if regions[k].get("parentRegionObjectId")==identity}
                formal_leaves={k for k,r in regions.items() if r["level"] in ("COUNTY","DISTRICT") and r.get("parentRegionObjectId")==identity}
                children=[store.read(counties[k]["artifactSha256"]) for k in sorted(leaves)]
                expected_members=len(formal_leaves)
            else:
                leaves={k for k in counties if province_for(k)==identity}
                formal_leaves={k for k,r in regions.items() if r["level"] in ("COUNTY","DISTRICT") and province_for(k)==identity}
                direct_cities={k for k,r in regions.items() if r["level"]=="CITY" and r.get("parentRegionObjectId")==identity}
                direct_counties={k for k,r in regions.items() if r["level"] in ("COUNTY","DISTRICT") and r.get("parentRegionObjectId")==identity}
                expected_members=len(direct_cities)+len(direct_counties)
                children=[store.read(by_id[k]["artifactSha256"]) for k in sorted(direct_cities) if k in by_id]
                children.extend(aggregate_children("STAT_SINGLETON:"+k,"CITY",[store.read(counties[k]["artifactSha256"])],expected_members=1,expected_leaves=1) for k in sorted(direct_counties & counties.keys()))
            if annual.leaf_keys!=frozenset(leaves) or set(row["proofHashes"])!={p for k in leaves for p in counties[k]["proofHashes"]}:
                raise ValueError("publication aggregate leaf ancestry or proof union differs")
            expected=aggregate_children(identity,row["level"],children,expected_members=expected_members,expected_leaves=len(formal_leaves))
            expected_boundaries=[{**gap,"countyRegionObjectId":k} for k in sorted(leaves) for gap in counties[k].get("boundaryGaps",[])]
        if annual!=expected or row.get("expectedMembers")!=expected.coverage[FIELDS[0]][0].expected_members or row.get("expectedLeaves")!=expected.coverage[FIELDS[0]][0].expected_leaves:
            raise ValueError("publication values or coverage differ from verified source and formal hierarchy")
        if sorted(canonical_bytes(g) for g in row.get("boundaryGaps",[]))!=sorted(canonical_bytes(g) for g in expected_boundaries):
            raise ValueError("publication boundary evidence differs")
        mixed=any(counties[k].get("lstUtcOffsetHoursByField") for k in annual.leaf_keys)
        rule="LST_FIELD_VERIFIED_TO_BJT_START_0_23_V2" if mixed else "LST_VERIFIED_TO_BJT_START_0_23_V1"
        if row.get("normalizationRule")!=rule:raise ValueError("publication time rule differs from county evidence")
        if progress and (index%32==0 or index==len(rows)):progress({"status":"PUBLICATION_OFFLINE_VALIDATING","validatedResources":index,"expectedResources":len(rows),"verifiedProofs":len(proofs)})
    # Derived reference metadata is published only after all original source proofs
    # pass. Annual bytes and seven observed fields remain content-addressed unchanged.
    rows=[_with_reference_tilt(row,store) if row['level']=='COUNTY' else row for row in rows]
    revision=await repository.publish_batch(rows,country_code=country_code,year=year,actor_id=actor_id,expected_catalog_revision=expected_catalog_revision)
    return {"status":"PUBLISHED","countryCode":country_code,"year":year,"revision":revision,
            "publishedResources":len(rows),"levels":{level:sum(r["level"]==level for r in rows) for level in ("COUNTY","CITY","PROVINCE")},
            "preparedManifestSha256":hashlib.sha256((root/"prepared-manifest.json").read_bytes()).hexdigest(),
            "formalGeoSnapshotSha256":geo_hash,"catalogRevision":expected_catalog_revision,"gaps":manifest.get("gaps",[]),"uncoveredFormalCounties":manifest.get("uncoveredFormalCounties",[])}


def _with_reference_tilt(row,store):
    from .reference_tilt import reference_tilt
    annual=store.read(row['artifactSha256'])
    if (annual.location_key,annual.level,annual.year)!=(row['regionObjectId'],row['level'],row['year']):
        raise ValueError('reference tilt artifact identity differs from published resource')
    enriched={**row,'pvReferenceTilt':reference_tilt(annual,coordinates=row.get('coordinates'),artifact_sha256=row['artifactSha256'])}
    enriched.pop('resourceVersion')
    enriched['resourceVersion']=hashlib.sha256(canonical_bytes(enriched)).hexdigest()
    return enriched


async def refresh_reference_tilts(*,repository,artifact_store,country_code,year,actor_id,expected_catalog_revision,progress=None):
    """Derived metadata only; old observations/versions are never a fallback.

    One transaction checks the weather revision read before calculation, so a
    concurrent source publication cannot be overwritten with our stale snapshot.
    """
    if year!=2024:raise ValueError('reference tilt requires the explicit 2024 weather year')
    from .repository import validate_batch
    before=await repository.revision()
    rows=await repository.list_county_metadata(country_code,year)
    if not rows:return {'status':'NO_PUBLISHED_COUNTIES','revision':before,'changedResources':0,'gaps':[],'uncoveredFormalCounties':[]}
    rows=validate_batch(rows,country_code=country_code,year=year,actor_id=actor_id)
    updated=[];statuses={};changed=0
    for index,row in enumerate(rows,1):
        value=_with_reference_tilt(row,artifact_store);updated.append(value)
        changed+=value['resourceVersion']!=row['resourceVersion']
        status=value['pvReferenceTilt']['status'];statuses[status]=statuses.get(status,0)+1
        if progress and (index%32==0 or index==len(rows)):progress({'status':'REFERENCE_TILT_PREPARING','completed':index,'expected':len(rows)})
    revision=await repository.publish_batch(updated,country_code=country_code,year=year,actor_id=actor_id,
        expected_catalog_revision=expected_catalog_revision,expected_weather_revision=before)
    return {'status':'PUBLISHED_REFERENCE_METADATA','countryCode':country_code,'year':year,'revision':revision,
        'changedResources':changed,'referenceStatuses':statuses,'annualArtifactsChanged':False,'gaps':[],'uncoveredFormalCounties':[]}
