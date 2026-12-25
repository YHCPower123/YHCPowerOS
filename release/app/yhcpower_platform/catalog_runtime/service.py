from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import re
from typing import Any
from collections.abc import Awaitable,Callable
from uuid import UUID, NAMESPACE_URL, uuid4, uuid5

from pydantic import ValidationError

from ..proxy_tariff_rules import ProxyTariffRuleRecord, ProxyTariffMainRuleRecord, rule_coverage, plan_rule_publication, current_heads, select_rule
from ..catalog_core import ReleaseStatus
from ..mechanism_price import MechanismPriceRecord, MechanismPriceRecordV2, MechanismPriceRecordV3, MechanismPriceRecordV4, MechanismPriceRecordV5, plan_mechanism_publication, select_mechanism, select_effective_mechanism
from ..province_carbon_reference import ProvinceCarbonReferenceRecord, ProvinceCarbonReferenceRecordV2, plan_carbon_publication
from ..esg_market_reference import EsgMarketReferenceRecord, EsgMarketReferenceRecordV2, current_market_records, plan_market_publication
from ..storage_revenue_reference import StorageRevenueReferenceRecord, select_storage_revenue_reference, plan_storage_publication
from ..catalog_source_issues import source_issues
from ..geo_grid import CountryAdminRegionReleaseRecordV2, GeoGridReleaseRecord, RegionPriceAreaBindingReleaseRecordV2, resolve_actual_price_area
from ..proxy_tariff import ProxyTariffReleaseRecord, ProxyTariffReleaseRecordV2, ProxyTariffReleaseRecordV3, validate_proxy_tariff
from ..retail_tou_tariff import RetailTouTariffReleaseRecord
from ..residential_tariff import ResidentialTariffReleaseRecord, plan_residential_publication, normalize_residential_draft, residential_consumer_record
from ..tou_period import CatalogValidationIssue, TouPlanReleaseRecord, TouPlanReleaseRecordV2, TouPlanReleaseRecordV3, TouPlanReleaseRecordV4, validate_tou_plan
from .models import CATALOG_TYPES, CATEGORY_TYPES, CatalogDraftRequest, CatalogMonthRangeRequest, CatalogPolicyPublicationContext, CatalogRuntimeError
from .monthly_catalog import apply_month_data_patch, business_key, locate_month_targets, next_month, normalize_draft_month, plan_month_creation, plan_month_draft_publication, plan_month_maintenance, plan_month_restore, plan_month_stop, plan_publication, plan_stop, require_month, select_month
from .repository import CatalogRepository, _choose_current_geo_revision
from .revision_cache import RevisionCache
from .spot_models import SpotPriceReleaseRecord
from .tou_selection import _instant, _month_bounds, select_tou_for_month
from .v22_projection import v22_proxy_validation_record
from ..catalog_import.ui_snapshot import CatalogUiSnapshotCache


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")


class CatalogService:
    async def read_proxy_tariff_rules(self, *, country_code, region_object_id, scope_type='GLOBAL', owner_oem_id=None, include_drafts=False):
        if region_object_id is not None and (await self.repository.get_region_country_code(region_object_id)!=country_code or not self._mechanism_province(await self.repository.get_latest_published_geo_object(region_object_id))):
            raise CatalogRuntimeError('REGION_SCOPE_CONFLICT','请选择本国家的已发布省份。',status_code=409)
        before=await self.current_publication_revision()
        records=await self.repository.proxy_tariff_rule_records(country_code=country_code,region_object_id=region_object_id,scope_type=scope_type,owner_oem_id=owner_oem_id,include_drafts=include_drafts)
        if before!=await self.current_publication_revision():raise CatalogRuntimeError('VERSION_CONFLICT','规则已变化，请重新读取。',status_code=409)
        if not include_drafts:records=[r for r in current_heads(records) if r['release']['status']=='PUBLISHED']
        return dict(contractVersion='1.0.0',countryCode=country_code,regionObjectId=region_object_id,formalRevision=before,records=records)

    async def proxy_rule_archive_preview(self,release_id):
        record=await self._required('proxy-tariff-rules',str(UUID(release_id)))
        revision=await self.current_publication_revision()
        value=dict(record=record,revision=revision)
        return dict(fingerprint=sha256(json.dumps(value,sort_keys=True,separators=(',',':')).encode()).hexdigest(),record=record,revision=revision)

    async def archive_proxy_rule(self,release_id,fingerprint,actor_id):
        preview=await self.proxy_rule_archive_preview(release_id)
        if preview['fingerprint']!=fingerprint:raise CatalogRuntimeError('VERSION_CONFLICT','规则已变化，请重新读取。',status_code=409)
        await self.repository.archive_proxy_tariff_rule(preview['record'],preview['revision'],str(UUID(actor_id)))
        return dict(removedFromCurrentList=True,historyRetained=True)

    async def resolve_proxy_tariff_rule(self, *, country_code,region_object_id,business_month,dimensions,scope_type='GLOBAL',owner_oem_id=None):
        require_month(business_month)
        value=await self.read_proxy_tariff_rules(country_code=country_code,region_object_id=region_object_id,scope_type=scope_type,owner_oem_id=owner_oem_id)
        selected=select_rule(value.pop('records'),country=country_code,province=region_object_id,month=business_month,dimensions=dimensions,scope_type=scope_type,owner_oem_id=owner_oem_id)
        return {**value,'businessMonth':business_month,**selected,**(rule_coverage(selected['record']) if selected['record'] is not None else {})}

    async def read_model_reference_head(self, *, country_code, scope_type='GLOBAL', owner_oem_id=None):
        # The catalog revision already changes on publication, stopping and deletion.
        # A global head deliberately invalidates conservatively; it is not a new authority.
        return dict(contractVersion='1.0.0', countryCode=country_code, scopeType=scope_type,
                    ownerOemId=owner_oem_id, formalRevision=await self.current_publication_revision())

    async def _storage_maintenance_preview(self, release_id, operation, effective_month):
        state=await self.repository.storage_maintenance_state(str(UUID(release_id)))
        record=state['record']; release=record['release']; data=record['data']
        if operation not in ('STOP','DELETE'):
            raise CatalogRuntimeError('SCHEMA_INVALID','Unsupported storage maintenance operation.')
        if operation=='STOP':
            require_month(effective_month)
            end=release.get('businessEndMonth') or data.get('effectiveToMonthExclusive')
            if release['status']!='PUBLISHED' or effective_month<data['effectiveFromMonth'] or end is not None and effective_month>=end:
                raise CatalogRuntimeError('SCHEMA_INVALID','Stop month must be within this published rule period.')
        elif effective_month is not None:
            raise CatalogRuntimeError('SCHEMA_INVALID','Exact deletion does not infer or change a month range.')
        receipt=dict(state=state,operation=operation,effectiveMonth=effective_month)
        fingerprint=sha256(json.dumps(receipt,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()
        preview=dict(targetReleaseId=release_id,provinceObjectId=data['regionObjectId'],
            effectiveFromMonth=data['effectiveFromMonth'],effectiveMonth=effective_month,operation=operation,
            formalRevision=state['revision'],fingerprint=fingerprint,blockingReferences=state.get('blockingReferences',[]))
        return state,preview

    async def set_stopped_month(self, catalog_type, record, month, actor_id):
        """Stop a published record from a month on, or restore it (month is None). Nothing is deleted."""
        release, data = record['release'], record['data']
        stopped = release.get('stoppedFromMonth')
        if release['status'] != 'PUBLISHED' or (stopped is None) == (month is None):
            raise CatalogRuntimeError('VERSION_CONFLICT', 'The record changed; read it again.', status_code=409)
        if month is not None:
            require_month(month)
            start = release.get('businessMonth') or data.get('effectiveFromMonth')
            end = release.get('businessEndMonth') or data.get('effectiveToMonthExclusive')
            if start is None or month < start or end is not None and month >= end:
                raise CatalogRuntimeError('CATALOG_STOP_INVALID_MONTH', 'The month must be within the published period.', status_code=422)
        await self.repository.set_stopped_month(catalog_type, record, month, str(UUID(actor_id)))
        return {'targetReleaseId': release['releaseId'], 'stoppedFromMonth': month}

    async def preview_storage_revenue_maintenance(self, release_id, operation, effective_month=None):
        return (await self._storage_maintenance_preview(release_id,operation,effective_month))[1]

    async def apply_storage_revenue_maintenance(self, release_id, operation, effective_month, fingerprint, actor_id):
        state,preview=await self._storage_maintenance_preview(release_id,operation,effective_month)
        if fingerprint!=preview['fingerprint']:
            raise CatalogRuntimeError('VERSION_CONFLICT','Storage rule changed; preview it again.',status_code=409)
        if operation=='DELETE' and preview['blockingReferences']:
            raise CatalogRuntimeError('REFERENCE_IN_USE','Storage rule is referenced and cannot be deleted.',status_code=409)
        return await self.repository.apply_storage_maintenance(state,operation,effective_month,str(UUID(actor_id)))

    async def read_storage_revenue_references(self, *, country_code, region_object_id, business_month,
            project_type='UTILITY_SCALE', include_drafts=False, scope_type='GLOBAL', owner_oem_id=None):
        require_month(business_month)
        if project_type not in ('UTILITY_SCALE','COMMERCIAL_INDUSTRIAL'):
            raise CatalogRuntimeError('PROJECT_SCOPE_CONFLICT','Storage service scope is invalid.',status_code=422)
        # Commercial response consumes only the published provincial peak-service
        # fee. The source identity and independent-storage entitlements stay intact.
        source_project_type='UTILITY_SCALE'
        before=await self.current_publication_revision()
        if await self.repository.get_region_country_code(region_object_id) != country_code:
            raise CatalogRuntimeError('COUNTRY_SCOPE_CONFLICT','Select a region in the requested country.',status_code=409)
        path=await self._mechanism_region_path(region_object_id,country_code)
        province=path[-1]
        if not self._mechanism_province(await self.repository.get_latest_published_geo_object(province)):
            raise CatalogRuntimeError('REGION_SCOPE_CONFLICT','Select a current published province.',status_code=409)
        rows=[r for r in await self.repository.list('storage-revenue-references')
            if r['data']['countryCode']==country_code and r['data']['regionObjectId']==province
            and r['data']['projectType']==source_project_type and r['release']['scopeType']==scope_type
            and r['release'].get('ownerOemId')==owner_oem_id]
        selected=select_storage_revenue_reference(rows,country=country_code,region=province,month=business_month,
            project_type=source_project_type,scope_type=scope_type,owner_oem_id=owner_oem_id)
        if before != await self.current_publication_revision():
            raise CatalogRuntimeError('VERSION_CONFLICT','Storage revenue rules changed during read.',status_code=409)
        return dict(contractVersion='1.1.0' if project_type=='COMMERCIAL_INDUSTRIAL' else '1.0.0',countryCode=country_code,regionObjectId=region_object_id,
            actualRegionObjectId=province,projectType=project_type,businessMonth=business_month,
            formalRevision=before,**selected,**({'applicableFields':['peakServicePriceCnyPerKwh']} if project_type=='COMMERCIAL_INDUSTRIAL' else {}),**({'records':rows} if include_drafts else {}))

    async def read_market_references(self, *, country_code, region_object_id=None, include_drafts=False, scope_type='GLOBAL', owner_oem_id=None):
        if region_object_id is not None:
            if await self.repository.get_region_country_code(region_object_id) != country_code or not self._mechanism_province(await self.repository.get_latest_published_geo_object(region_object_id)):
                raise CatalogRuntimeError('REGION_SCOPE_CONFLICT','Select a published province in the requested country.',status_code=409)
        revision=await self.current_publication_revision()
        rows=await self.repository.list('esg-market-references')
        if not include_drafts: rows=current_market_records(rows)
        rows=[r for r in rows if r['data']['countryCode']==country_code and r['release']['scopeType']==scope_type and r['release'].get('ownerOemId')==owner_oem_id and (region_object_id is None or r['data']['regionObjectId'] in (None,region_object_id))]
        if revision != await self.current_publication_revision():
            raise CatalogRuntimeError('VERSION_CONFLICT','Market references changed during read.',status_code=409)
        return dict(contractVersion='1.0.0',formalRevision=revision,records=rows)

    async def read_carbon(self, *, country_code, region_object_id, scope_type='GLOBAL', owner_oem_id=None, include_drafts=False):
        if await self.repository.get_region_country_code(region_object_id) != country_code:
            raise CatalogRuntimeError('COUNTRY_SCOPE_CONFLICT','Select a province in the requested country.',status_code=409)
        if not self._mechanism_province(await self.repository.get_latest_published_geo_object(region_object_id)):
            raise CatalogRuntimeError('REGION_SCOPE_CONFLICT','Select a current published province.',status_code=409)
        revision=await self.current_publication_revision()
        records=await self.repository.carbon_records(country_code=country_code,region_object_id=region_object_id,
            scope_type=scope_type,owner_oem_id=owner_oem_id,include_drafts=include_drafts)
        if revision != await self.current_publication_revision():
            raise CatalogRuntimeError('VERSION_CONFLICT','Carbon references changed during the read.',status_code=409)
        return dict(contractVersion='1.0.0',formalRevision=revision,records=records)

    async def read_mechanism(self, *, country_code, region_object_id, scope_type="GLOBAL", owner_oem_id=None,
                             include_drafts=False, model_code=None, project_type=None, project_batch=None, month=None,
                             price_area_object_id=None, installation_scope=None, competition_category=None):
        before = await self.current_publication_revision()
        actual = await self.repository.get_region_country_code(region_object_id)
        if actual != country_code:
            raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "Select a published region in the requested country.", status_code=409)
        automatic = model_code is not None and project_batch is None
        path = await self._mechanism_region_path(region_object_id, country_code) if automatic else [region_object_id]
        province_id = path[-1]
        province = await self.repository.get_latest_published_geo_object(province_id)
        if not self._mechanism_province(province):
            raise CatalogRuntimeError("REGION_SCOPE_CONFLICT", "Select a current published province.", status_code=409)
        if automatic and price_area_object_id is not None:
            area = await self.repository.get_latest_published_geo_object(price_area_object_id)
            countries = await self.repository.get_price_area_countries([price_area_object_id])
            if not self._mechanism_price_area(area) or countries.get(price_area_object_id) != country_code:
                raise CatalogRuntimeError('REGION_SCOPE_CONFLICT','Select a current published price area in the requested country.',status_code=409)
        records = await self.repository.mechanism_records(country_code=country_code, region_object_id=province_id,
            scope_type=scope_type, owner_oem_id=owner_oem_id, include_drafts=include_drafts)
        if before != await self.current_publication_revision():
            raise CatalogRuntimeError("VERSION_CONFLICT", "Mechanism records changed during the read.", status_code=409)
        if model_code is not None:
            require_month(month)
            if automatic:
                result = select_effective_mechanism(records,country_code=country_code,region_object_id=province_id,
                    region_path=path,model_code=model_code,project_type=project_type,month=month,
                    price_area_object_id=price_area_object_id,installation_scope=installation_scope,
                    competition_category=competition_category,scope_type=scope_type,owner_oem_id=owner_oem_id)
            else:
                result = select_mechanism(records, country_code=country_code, region_object_id=province_id,
                scope_type=scope_type, owner_oem_id=owner_oem_id, model_code=model_code,
                project_type=project_type, project_batch=project_batch, month=month)
        else:
            result = {"records": records}
        return {"contractVersion": "1.0.0", "formalRevision": before, **result}

    async def _mechanism_region_path(self, identity, country_code):
        path = []
        while identity not in path and len(path) < 4:
            record = await self.repository.get_latest_published_geo_object(identity)
            if (not record or record['release']['status'] != 'PUBLISHED'
                    or record['release']['scopeType'] != 'GLOBAL' or record['release'].get('ownerOemId') is not None
                    or record['data'].get('active') is not True
                    or await self.repository.get_region_country_code(identity) != country_code):
                break
            path.append(identity)
            if record['data'].get('level') == 'PROVINCE': return path
            if record['data'].get('level') not in ('CITY','COUNTY','DISTRICT'): break
            parent_id = record['data'].get('parentRegionReleaseId')
            found = await self.repository.get(parent_id) if parent_id else None
            if not found or found[1]['release']['categoryCode'] != 'ADMIN_REGION': break
            identity = found[1]['release']['objectId']
        raise CatalogRuntimeError('REGION_SCOPE_CONFLICT','Select an active region with a published province hierarchy.',status_code=409)

    @staticmethod
    def _mechanism_price_area(record):
        return bool(record and record['release'].get('categoryCode') == 'PRICE_AREA'
            and record['release']['status'] == 'PUBLISHED' and record['release']['scopeType'] == 'GLOBAL'
            and record['release'].get('ownerOemId') is None)

    @staticmethod
    def _mechanism_province(record):
        return bool(record and record["release"]["status"] == "PUBLISHED"
                    and record["release"]["scopeType"] == "GLOBAL"
                    and record["release"].get("ownerOemId") is None
                    and record["data"].get("level") == "PROVINCE"
                    and record["data"].get("active") is True)

    async def current_publication_revision(self):
        return await self.repository.current_publication_revision()

    async def spot_head(self, *, country_code,scope_type='GLOBAL',owner_oem_id=None):
        if not isinstance(country_code,str) or re.fullmatch('[A-Z]{2}',country_code) is None:
            raise CatalogRuntimeError('SCHEMA_INVALID','Explicit country is required.',status_code=422)
        before=await self.current_publication_revision()
        rows=await self.repository.published_spot_heads(country_code=country_code,scope_type=scope_type,owner_oem_id=owner_oem_id)
        if before!=await self.current_publication_revision():
            raise CatalogRuntimeError('VERSION_CONFLICT','Published realtime identities changed during the read.',status_code=409)
        value={'countryCode':country_code,'scope':{'scopeType':scope_type,'ownerOemId':owner_oem_id},'months':rows}
        digest=sha256(json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()
        return {**value,'formalRevision':before,'contentDigest':digest}

    @staticmethod
    def _spot_consumer_record(record):
        # Read-only DTO compatibility, not a republish or a second stored truth.
        return {**record, "data": {key: value for key, value in record["data"].items() if key != "priceAreaObjectIds"}}

    async def list_spot_nodes(self, *, country_code, year, region_object_id=None,
                              month=None, scope_type="GLOBAL", owner_oem_id=None):
        """Admin navigation metadata only; hourly values require one node/month."""
        if not 1 <= year <= 9998: raise CatalogRuntimeError("SCHEMA_INVALID","Invalid year.")
        if month is not None:
            require_month(month)
            if int(month[:4]) != year: raise CatalogRuntimeError("SCHEMA_INVALID","Month and year must match.")
        regions = await self._spot_regions(country_code)
        descendants = None
        if region_object_id is not None:
            if region_object_id not in regions:
                raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT","Select a region in the requested country.")
            descendants = []
            for identity in regions:
                current = identity; seen = set()
                while current is not None and current not in seen and current in regions:
                    if current == region_object_id:
                        descendants.append(identity); break
                    seen.add(current); current = regions[current]["parentId"]
        records = await self.repository.list_spot_months(country_code=country_code,region_ids=descendants,year=year,
            month=month,admin_view=True,scope_type=scope_type,owner_oem_id=owner_oem_id)
        nodes = {}
        for record in records:
            data = record["data"]
            identity = data["nodeId"]
            info = nodes.setdefault(identity,{"nodeId":identity,"displayName":data["displayName"],
                "regionObjectId":data["regionObjectId"],"level":regions.get(data["regionObjectId"],{}).get("level"),
                "sourceKind":data["sourceKind"],"months":[]})
            info["months"].append({"businessMonth":data["billingPeriod"],"releaseId":record["release"]["releaseId"],
                "status":record["release"]["status"],"stoppedFromMonth":record["release"].get("stoppedFromMonth")})
        return {"countryCode":country_code,"year":year,"nodes":sorted(nodes.values(),key=lambda row:(row["displayName"],row["nodeId"]))}

    async def read_spot_admin(self, *, country_code,node_id,year=None,month=None,scope_type="GLOBAL",owner_oem_id=None):
        if (year is None)==(month is None): raise CatalogRuntimeError("SCHEMA_INVALID","Select one year or one month.")
        if month is not None: require_month(month)
        if year is not None and not 1 <= year <= 9998: raise CatalogRuntimeError("SCHEMA_INVALID","Invalid year.")
        records = await self.repository.list_spot_months(country_code=country_code,node_id=node_id,year=year,month=month,
            admin_view=True,include_hourly=month is not None,scope_type=scope_type,owner_oem_id=owner_oem_id)
        records = [self._spot_consumer_record(record) for record in records]
        if month is not None: return {"countryCode":country_code,"nodeId":node_id,"businessMonth":month,"records":records}
        return {"countryCode":country_code,"nodeId":node_id,"year":year,"months":[
            {"businessMonth":f"{year:04d}-{number:02d}","records":[r for r in records if r["data"]["billingPeriod"]==f"{year:04d}-{number:02d}"]}
            for number in range(1,13)]}

    async def _spot_regions(self, country_code):
        if re.fullmatch(r"[A-Z]{2}", country_code) is None:
            raise CatalogRuntimeError("SCHEMA_INVALID", "An explicit country is required.")
        now = _now()
        if not self.keeps_published_reads():
            return await self._read_spot_regions(country_code,now)
        # Regions also start and stop by the clock, so a stored list serves one hour at most.
        return await self._published_reads.get(("spot-regions",country_code,str(now)[:13]),
                                               lambda: self._read_spot_regions(country_code,now))

    async def _read_spot_regions(self, country_code, now):
        options = await self.list_published_geo_options(country_code,now,metadata_only=True)
        regions = {row["regionObjectId"]: {"parentId": row["parentRegionObjectId"], "level": row["level"],
            "displayName": row["displayName"], "countryCode": country_code} for row in options["regions"]}
        for row in options["countries"]:
            if row["countryCode"] == country_code:
                regions[row["regionObjectId"]] = {"parentId": None,"level":"COUNTRY",
                    "displayName": row["displayName"],"countryCode":country_code}
        return regions

    async def save_spot_upload(self, request, actor_id):
        """Admin upload only. Desktop personal content never calls this method."""
        import base64
        import binascii
        from .spot_xlsx import read_spot_xlsx, SpotFileError
        from .spot_models import prepare_spot_months
        regions = await self._spot_regions(request.country_code)
        province = str(request.province_object_id)
        city = None if request.city_object_id is None else str(request.city_object_id)
        county = None if request.county_object_id is None else str(request.county_object_id)
        if not request.display_name.strip():
            raise CatalogRuntimeError("SCHEMA_INVALID", "A node name is required.")
        node_id = str(request.node_id or uuid4())
        owner = None if request.owner_oem_id is None else str(request.owner_oem_id)
        existing = []
        if request.node_id is not None:
            existing = await self.repository.list_spot_months(country_code=request.country_code,node_id=node_id,
                admin_view=True,scope_type=request.scope_type,owner_oem_id=owner)
            if not existing:
                raise CatalogRuntimeError("NOT_FOUND", "Select the exact existing node for an edit.",status_code=404)
        region_id = county or city or province
        if (province not in regions or regions[province]["level"] != "PROVINCE"
            or city is not None and (city not in regions or regions[city]["level"] != "CITY" or regions[city]["parentId"] != province)
            or county is not None and (city is None or county not in regions or regions[county]["level"] not in ("COUNTY","DISTRICT") or regions[county]["parentId"] != city)):
            raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "Select the exact administrative parent chain.")
        if any(row["data"]["regionObjectId"] != region_id or row["data"]["sourceKind"] != existing[0]["data"]["sourceKind"] for row in existing):
            raise CatalogRuntimeError("SPOT_NODE_REGION_CONFLICT", "An existing node keeps its administrative identity.")
        try:
            blob = base64.b64decode(request.file_base64,validate=True)
            parsed = read_spot_xlsx(blob)
        except (ValueError,binascii.Error) as error:
            if isinstance(error,SpotFileError):
                raise CatalogRuntimeError(error.code,str(error),issues=(CatalogValidationIssue(severity="BLOCK",code=error.code,
                    message=str(error),fieldPath=f"/file/row/{error.row}/column/{error.column}"),)) from None
            raise CatalogRuntimeError("INVALID_FILE", "The uploaded file could not be read.") from None
        metadata = {"nodeId":node_id,"countryCode":request.country_code,"regionObjectId":region_id,
            "displayName":request.display_name.strip(),"sourceKind":existing[0]["data"]["sourceKind"] if existing else "USER_UPLOADED",
            "sourceSha256":parsed["sourceSha256"]}
        months = prepare_spot_months(metadata,parsed["series"][0]["hourly"])
        return {"nodeId":node_id,"records":await self.save_spot_months(months,actor_id,
            scope_type=request.scope_type,owner_oem_id=owner)}

    async def save_spot_months(self, months, actor_id, *, scope_type="GLOBAL", owner_oem_id=None):
        """The same Workflow handles explicit D9 reference metadata and Admin files."""
        if not months or len({(m["nodeId"],m["countryCode"],m["regionObjectId"]) for m in months}) != 1:
            raise CatalogRuntimeError("SCHEMA_INVALID", "One upload must describe one exact node.")
        if len({m["billingPeriod"] for m in months}) != len(months):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Duplicate node month.")
        existing = await self.repository.list_spot_months(country_code=months[0]["countryCode"],node_id=months[0]["nodeId"],
            admin_view=True,scope_type=scope_type,owner_oem_id=owner_oem_id)
        mutable = {}
        for row in existing:
            if row["release"]["status"] != "DRAFT": continue
            period = row["data"]["billingPeriod"]
            if period in mutable:
                raise CatalogRuntimeError("VERSION_CONFLICT","Select the exact draft before saving.",status_code=409)
            mutable[period] = row["release"]["releaseId"]
        records = []
        expected = []
        for data in months:
            draft = CatalogDraftRequest.model_validate({"categoryCode":"REALTIME_TARIFF","objectId":data["nodeId"],
                "scopeType":scope_type,"ownerOemId":owner_oem_id,"validFrom":data["billingPeriod"]+"-01T00:00:00Z",
                "validTo":None,"businessMonth":data["billingPeriod"],"sourceRefs":[{"sourceId":str(uuid4()),
                "sourceTypeCode":"SPOT_SOURCE_FILE","locator":"sha256:"+data["sourceSha256"],"sha256":data["sourceSha256"]}],"data":data})
            record = self._draft_record("realtime-tariffs",draft,actor_id,"1.0.0")
            if data["billingPeriod"] in mutable:
                original = (await self.repository.get(mutable[data["billingPeriod"]]))[1]
                record["release"] = {**original["release"],"sourceRefs":record["release"]["sourceRefs"]}
                expected.append(original)
            blocks = tuple(issue for issue in await self._issues(self._parse(record)) if issue.severity=="BLOCK")
            if blocks: raise CatalogRuntimeError("SCHEMA_INVALID","Invalid node upload.",issues=blocks)
            records.append(record)
        return await self.repository.save_spot_drafts(records,expected_drafts=expected)

    async def publish_spot_node(self, country_code, node_id, actor_id, *, scope_type="GLOBAL",owner_oem_id=None):
        candidates = await self.repository.list_spot_months(country_code=country_code,node_id=node_id,
            admin_view=True,scope_type=scope_type,owner_oem_id=owner_oem_id)
        drafts = []
        plans = []
        revision = None
        draft_months = set()
        for candidate in candidates:
            if candidate["release"]["status"] != "DRAFT": continue
            period = candidate["data"]["billingPeriod"]
            if period in draft_months:
                raise CatalogRuntimeError("VERSION_CONFLICT", "More than one draft exists for this node/month; choose the exact draft.",status_code=409)
            draft_months.add(period)
            state = await self.repository.publication_snapshot("realtime-tariffs",candidate["release"]["releaseId"])
            if revision is not None and revision != state["revision"]:
                raise CatalogRuntimeError("VERSION_CONFLICT","Formal catalog changed.",status_code=409)
            revision = state["revision"]
            draft = next(row for row in state["records"] if row["release"]["releaseId"]==candidate["release"]["releaseId"])
            plan = plan_publication(draft,state["records"])
            blocks = tuple(issue for issue in await self._issues(self._parse(plan["record"])) if issue.severity=="BLOCK")
            if blocks: raise CatalogRuntimeError("SCHEMA_INVALID","Invalid node publication.",issues=blocks)
            plan["record"]["release"].update(status="PUBLISHED",publishedAt=_now(),publishedBy=str(UUID(actor_id)))
            drafts.append(draft); plans.append(plan)
        if not plans:
            raise CatalogRuntimeError("NOT_FOUND","No node draft is selected.",status_code=404)
        return {"nodeId":node_id,"records":await self.repository.publish_spot_batch(plans,drafts,revision)}

    async def _spot_selection_inputs(self,country_code,region_object_id,year,scope_type,owner_oem_id):
        regions = await self._spot_regions(country_code)
        chain = []
        current = region_object_id
        while current is not None:
            if current in chain or current not in regions:
                raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT","Invalid administrative parent chain.")
            chain.append(current); current = regions[current]["parentId"]
        records = await self.repository.list_spot_months(country_code=country_code,region_ids=chain,year=year,
            scope_type=scope_type,owner_oem_id=owner_oem_id)
        return regions, [self._spot_consumer_record(record) for record in records]

    def _spot_month_selection(self,country_code,region_object_id,period,regions,records,node_id):
        from .spot_models import select_month_nodes,SpotSelectionError
        nodes = [{"nodeId":r["data"]["nodeId"],"regionId":r["data"]["regionObjectId"],"sourceKind":r["data"]["sourceKind"],
            "availableMonths":[r["data"]["billingPeriod"]] if r["data"]["summary"]["sourceHourCount"]>0 else []} for r in records]
        try:
            candidates = select_month_nodes(country_code,region_object_id,period,regions,nodes,explicit_node_id=node_id)
        except SpotSelectionError as error:
            raise CatalogRuntimeError("SCHEMA_INVALID",str(error)) from None
        selected = [row for row in records if row["data"]["billingPeriod"]==period
                    and row["data"]["nodeId"] in {candidate["nodeId"] for candidate in candidates}]
        if len(selected)>1:
            return {"businessMonth":period,"status":"NODE_SELECTION_REQUIRED","record":None,
                "nodes":[{"nodeId":r["data"]["nodeId"],"displayName":r["data"]["displayName"],"regionObjectId":r["data"]["regionObjectId"],
                          "sourceKind":r["data"]["sourceKind"]} for r in selected]}
        if not selected: return {"businessMonth":period,"status":"MISSING","record":None,"nodes":[]}
        record = selected[0]
        actual = record["data"]["regionObjectId"]
        return {"businessMonth":period,"status":"RESOLVED","record":record,"nodes":[],"source":{
            "selectedRegionObjectId":region_object_id,"regionObjectId":actual,"level":regions[actual]["level"],
            "displayName":regions[actual]["displayName"],"sourceKind":record["data"]["sourceKind"],
            "inherited":actual != region_object_id}}

    async def select_spot_year(self, *, country_code,region_object_id,year,node_id=None,scope_type="GLOBAL",owner_oem_id=None,include_navigation=False):
        if not 1 <= year <= 9998: raise CatalogRuntimeError("SCHEMA_INVALID","Invalid year.")
        regions, records = await self._spot_selection_inputs(country_code,region_object_id,None if include_navigation else year,scope_type,owner_oem_id)
        result = {"countryCode":country_code,"regionObjectId":region_object_id,"year":year,"months":[
            self._spot_month_selection(country_code,region_object_id,f"{year:04d}-{month:02d}",regions,records,node_id) for month in range(1,13)]}
        if include_navigation:
            result.update(records=records,availableYears=sorted({int(row["data"]["billingPeriod"][:4]) for row in records},reverse=True))
        return result

    async def select_spot_month(self, *, country_code,region_object_id,business_month,node_id=None,scope_type="GLOBAL",owner_oem_id=None):
        require_month(business_month)
        regions, records = await self._spot_selection_inputs(country_code,region_object_id,int(business_month[:4]),scope_type,owner_oem_id)
        selection = self._spot_month_selection(country_code,region_object_id,business_month,regions,records,node_id)
        if selection["record"] is not None:
            exact = await self.repository.list_spot_months(country_code=country_code,node_id=selection["record"]["data"]["nodeId"],
                month=business_month,include_hourly=True,scope_type=scope_type,owner_oem_id=owner_oem_id)
            if len(exact) != 1 or exact[0]["release"]["releaseId"] != selection["record"]["release"]["releaseId"]:
                raise CatalogRuntimeError("VERSION_CONFLICT","The selected price changed; query again.",status_code=409)
            selection["record"] = self._spot_consumer_record(exact[0])
        return selection

    async def _spot_maintenance_plan(self,country_code,node_id,operation,from_month,scope_type,owner_oem_id):
        if operation not in ("STOP","DELETE") or operation=="STOP" and from_month is None:
            raise CatalogRuntimeError("SCHEMA_INVALID","Select an exact maintenance action and stop month.")
        if from_month is not None: require_month(from_month)
        state = await self.repository.read_spot_node_state(country_code=country_code,node_id=node_id,
            scope_type=scope_type,owner_oem_id=owner_oem_id)
        steps = []
        for record in state["records"]:
            period = record["data"]["billingPeriod"]
            if from_month is not None and period < from_month: continue
            if operation=="DELETE": steps.append({"releaseId":record["release"]["releaseId"]})
            elif record["release"]["status"]=="PUBLISHED" and (record["release"].get("stoppedFromMonth") is None
                  or period < record["release"]["stoppedFromMonth"]):
                proposed = plan_stop(record,period)
                steps.append({"releaseId":record["release"]["releaseId"],"stoppedFromMonth":proposed["release"]["stoppedFromMonth"]})
        if not steps: raise CatalogRuntimeError("NOT_FOUND","No node records match the maintenance action.",status_code=404)
        plan = {"operation":operation,"fromMonth":from_month,"steps":steps}
        fingerprint = sha256(json.dumps({"plan":plan,"state":state},sort_keys=True,separators=(",",":"),ensure_ascii=False).encode()).hexdigest()
        return plan,state,fingerprint

    async def preview_spot_maintenance(self,country_code,node_id,operation, *,from_month=None,scope_type="GLOBAL",owner_oem_id=None):
        plan,state,fingerprint = await self._spot_maintenance_plan(country_code,node_id,operation,from_month,scope_type,owner_oem_id)
        targets = {step["releaseId"] for step in plan["steps"]}
        return {"nodeId":node_id,"operation":operation,"fromMonth":from_month,"targetCount":len(plan["steps"]),
            "businessMonths":sorted({record["data"]["billingPeriod"] for record in state["records"]
                if record["release"]["releaseId"] in targets}),"formalRevision":state["revision"],"fingerprint":fingerprint}

    async def maintain_spot_node(self,country_code,node_id,operation,fingerprint,actor_id, *,from_month=None,scope_type="GLOBAL",owner_oem_id=None):
        plan,state,actual = await self._spot_maintenance_plan(country_code,node_id,operation,from_month,scope_type,owner_oem_id)
        if actual != fingerprint:
            raise CatalogRuntimeError("VERSION_CONFLICT","The maintenance selection changed; confirm it again.",status_code=409)
        return await self.repository.apply_spot_maintenance(plan,state,str(UUID(actor_id)))

    async def rename_spot_node(self,country_code,node_id,display_name,actor_id, *,scope_type="GLOBAL",owner_oem_id=None):
        """Name-only catalog maintenance; no price publication or release replacement."""
        if not isinstance(display_name,str) or not 1<=len(display_name.strip())<=200:
            raise CatalogRuntimeError("SCHEMA_INVALID","Choose a nonempty node name of at most 200 characters.")
        node_id=str(UUID(node_id));actor_id=str(UUID(actor_id))
        state=await self.repository.read_spot_node_state(country_code=country_code,node_id=node_id,
            scope_type=scope_type,owner_oem_id=owner_oem_id)
        if not state['records']:
            raise CatalogRuntimeError("NOT_FOUND","No node belongs to the explicit country and scope.",status_code=404)
        return await self.repository.rename_spot_node(display_name.strip(),state,actor_id)

    def __init__(self, repository: CatalogRepository, ui_snapshot_cache: CatalogUiSnapshotCache | None = None,
                 region_seats: Callable[[str], Awaitable[dict[str, str]]] | None = None) -> None:
        """`region_seats`: a country's provinces and cities, each with the county its government sits in."""
        self.repository = repository
        self.region_seats = region_seats
        self.ui_snapshot_cache = ui_snapshot_cache
        self._published_reads = RevisionCache(self.current_publication_revision)
        self._price_areas = RevisionCache(self.current_publication_revision, size=512)
        self._geo_reads = RevisionCache(self.current_publication_revision, size=8)
        # One entry is about 20 KB: every province for two years, and the places that projects ask for.
        self._price_books = RevisionCache(self.current_publication_revision, size=256)

    async def _month_range_state(self, catalog_type: str, request: CatalogMonthRangeRequest) -> dict[str, Any]:
        self._check_type(catalog_type)
        if catalog_type == "geo-grid":
            raise CatalogRuntimeError("SCHEMA_INVALID", "GEO object maintenance is not a monthly price action.")
        metadata = await self.repository.month_range_keys(catalog_type, request.country_code)
        located = locate_month_targets(metadata, catalog_type, country_code=request.country_code,
            month=request.month, scope_type=request.scope_type.value,
            owner_oem_id=None if request.owner_oem_id is None else str(request.owner_oem_id),
            price_area_ids=[str(area) for area in request.price_area_object_ids], dimensions=request.dimensions)
        values = await self.repository.month_range_values(catalog_type, located["targetReleaseIds"], metadata["revision"])
        return {"metadata": metadata, "located": located, "records": values}

    async def month_records(self, catalog_type: str, request: CatalogMonthRangeRequest) -> list[dict[str, Any]]:
        """The formal rows of one month, for table export and import comparison."""
        return (await self._month_range_state(catalog_type, request))["records"]

    def _draft_group_response(self, group: dict[str, Any]) -> dict[str, Any]:
        response = deepcopy(group)
        response["fingerprint"] = sha256(json.dumps(group, sort_keys=True, separators=(",", ":"),
                                                   ensure_ascii=False).encode()).hexdigest()
        return response

    async def get_month_range_draft(self, catalog_type: str, group_id: str) -> dict[str, Any]:
        self._check_type(catalog_type)
        group = await self.repository.get_maintenance_draft_group(str(UUID(group_id)))
        if group is None or group["catalogType"] != catalog_type:
            raise CatalogRuntimeError("NOT_FOUND", "Maintenance draft group was not found.", status_code=404)
        return self._draft_group_response(group)

    async def abandon_month_range_draft(self, catalog_type: str, group_id: str, fingerprint: str) -> None:
        group = await self.get_month_range_draft(catalog_type, group_id)
        if group.pop("fingerprint") != fingerprint:
            raise CatalogRuntimeError("VERSION_CONFLICT", "Saved draft values changed; reload the group.", status_code=409)
        # Abandon needs only owned mutable identities, never live source values.
        await self.repository.abandon_maintenance_draft_group(group)

    async def _saved_month_group_state(self, catalog_type: str, group: dict[str, Any]) -> dict[str, Any]:
        request = CatalogMonthRangeRequest.model_validate(group["range"])
        metadata = await self.repository.month_range_keys(catalog_type, request.country_code)
        if group["operation"] == "CREATE":
            proposed = [deepcopy(member["record"]) for member in group["members"]]
            for value in proposed:
                value["release"]["status"] = "PUBLISHED"
            # Shared sources may have no surviving GEO payload. Preserve the
            # captured country target -> source proof instead of treating that
            # source as a newly selected country area. Known same-country edited
            # destinations can join this proof; unknown identities cannot.
            requested = set(group["resolvedPriceAreaObjectIds"])
            requested.update(value["data"]["priceAreaObjectId"] for value in proposed
                             if metadata["areaCountries"].get(value["data"]["priceAreaObjectId"]) == request.country_code)
            located = locate_month_targets({**metadata, "records": proposed}, catalog_type,
                country_code=request.country_code, month=request.month, scope_type=request.scope_type.value,
                owner_oem_id=None if request.owner_oem_id is None else str(request.owner_oem_id),
                price_area_ids=sorted(requested), dimensions={})
            if len(located["targetReleaseIds"]) != len(group["members"]):
                raise CatalogRuntimeError("VERSION_CONFLICT", "Supplied draft identities left their country or month.", status_code=409)
            return dict(metadata=metadata, records=[], located=located)
        values = await self.repository.month_range_values(catalog_type,
            [member["sourceReleaseId"] for member in group["members"]], metadata["revision"])
        # Resolve captured members only. A later matching value cannot join.
        located = locate_month_targets({**metadata, "records": values}, catalog_type,
            country_code=request.country_code, month=request.month, scope_type=request.scope_type.value,
            owner_oem_id=None if request.owner_oem_id is None else str(request.owner_oem_id),
            price_area_ids=group["resolvedPriceAreaObjectIds"], dimensions=request.dimensions)
        if not group["members"] or set(located["targetReleaseIds"]) != {member["sourceReleaseId"] for member in group["members"]}:
            raise CatalogRuntimeError("VERSION_CONFLICT", "A captured source left the original range.", status_code=409)
        return dict(metadata=metadata, records=values, located=located)

    def _check_month_draft_country(self, draft: dict[str, Any], country_code: str, countries: dict[str, str]) -> None:
        data = draft["data"]
        if countries.get(data["priceAreaObjectId"]) not in (None, country_code) or data.get("countryCode", country_code) != country_code:
            raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "The edited area belongs to another country.", status_code=409)

    def _month_plan_impact(self, catalog_type: str, country_code: str, state: dict[str, Any], plan: dict[str, Any]) -> list[str]:
        impacted = set(state["located"]["impactedPriceAreaIds"])
        destinations = {segment["recordTemplate"]["data"]["priceAreaObjectId"]
                        for segment in plan["segments"] if segment["kind"] == "UPDATED"}
        impacted.update(destinations)
        if catalog_type == "tou-plans":
            impacted.update(area for area, source in state["metadata"].get("touSources", {}).items() if source in destinations)
        if any(state["metadata"]["areaCountries"].get(area) not in (None, country_code) for area in impacted):
            raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "The edited range would affect another country.", status_code=409)
        return sorted(impacted)

    async def _month_group_publication(self, catalog_type: str, group_id: str) -> dict[str, Any]:
        self._check_type(catalog_type)
        group = await self.repository.get_maintenance_draft_group(str(UUID(group_id)))
        if group is None or group["catalogType"] != catalog_type:
            raise CatalogRuntimeError("NOT_FOUND", "Maintenance draft group was not found.", status_code=404)
        state = await self._saved_month_group_state(catalog_type, group)
        plan = (plan_month_creation([member["record"] for member in group["members"]], group["range"]["month"],
                    occupied_records=state["metadata"]["records"]) if group["operation"] == "CREATE" else
                plan_month_draft_publication(state["records"], group["range"]["month"], group["members"],
                                            occupied_records=state["metadata"]["records"]))
        issues = []
        for member in group["members"]:
            self._check_month_draft_country(member["record"], group["range"]["countryCode"], state["metadata"]["areaCountries"])
            issues.extend(await self.validate_record(member["record"]))
        blocks = tuple(issue for issue in issues if issue.severity == "BLOCK")
        if blocks:
            raise CatalogRuntimeError("SCHEMA_INVALID", "The saved group cannot form legal catalog values.", issues=blocks)
        # Validate projected segments as well; no-op drafts remain mutable until
        # the same group transaction consumes them, without changing formal data.
        for segment in plan["segments"]:
            validation_value = deepcopy(segment["recordTemplate"])
            # Storage identities for retained segments are assigned only inside
            # the transaction. Use the source identity for schema validation.
            validation_value["release"]["releaseId"] = validation_value["release"].get("releaseId") or segment["sourceReleaseId"]
            if group["operation"] == "CREATE":
                # Publication audit is assigned in the transaction, not guessed
                # from the draft creation time for schema validation.
                validation_value["release"]["status"] = "DRAFT"
            self._parse(validation_value)
        impacted = self._month_plan_impact(catalog_type, group["range"]["countryCode"], state, plan)
        receipt = dict(group=group, revision=state["metadata"]["revision"], located=state["located"], plan=plan, impacted=impacted)
        fingerprint = sha256(json.dumps(receipt, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
        preview = dict(countryCode=group["range"]["countryCode"], month=group["range"]["month"],
            groupId=group["groupId"], formalRevision=state["metadata"]["revision"], fingerprint=fingerprint,
            targetCount=len(group["members"]), changeCount=sum(segment["kind"] == "UPDATED" for segment in plan["segments"]),
            impactedPriceAreaObjectIds=impacted,
            issues=[issue.model_dump(by_alias=True, mode="json") for issue in issues])
        return dict(group=group, state=state, plan=plan, preview=preview)

    async def preview_month_range_draft_publication(self, catalog_type: str, group_id: str) -> dict[str, Any]:
        return (await self._month_group_publication(catalog_type, group_id))["preview"]

    async def publish_month_range_draft(self, catalog_type: str, group_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        publication = await self._month_group_publication(catalog_type, group_id)
        if publication["preview"]["fingerprint"] != fingerprint:
            raise CatalogRuntimeError("VERSION_CONFLICT", "Saved values or their shared influence changed; preview again.", status_code=409)
        return await self.repository.apply_month_maintenance(catalog_type, publication["plan"],
            publication["state"]["records"], publication["state"]["metadata"]["revision"], str(UUID(actor_id)),
            expected_group=publication["group"])

    async def save_month_range_draft(self, catalog_type: str, request: CatalogMonthRangeRequest,
                                     data_patch: dict[str, Any], fingerprint: str, actor_id: str, *,
                                     group_id: str | None = None,
                                     member_patches: dict[str, dict[str, Any]] | None = None) -> dict[str, Any]:
        self._check_type(catalog_type)
        if member_patches is not None and (group_id is None or data_patch):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Member edits require one saved group and cannot be combined with a common patch.")
        submitted = [data_patch] if member_patches is None else list(member_patches.values())
        if any(set(patch) & {"sourceWorkbookSha256", "sourceSheetRow", "sourceLocator", "baseReleaseId", "draftRevision", "dataStatus"} for patch in submitted):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Source and draft identity are not editable data fields.")
        actor_id = str(UUID(actor_id))
        expected = None
        context = request.model_dump(by_alias=True, mode="json")
        if group_id is None:
            state = await self._month_range_state(catalog_type, request)
            if self._month_range_preview(catalog_type, request, state, "UPDATE", data_patch)["fingerprint"] != fingerprint:
                raise CatalogRuntimeError("VERSION_CONFLICT", "The range changed; preview it again.", status_code=409)
            if not state["records"]:
                raise CatalogRuntimeError("NOT_FOUND", "No existing data matched; use the explicit create action.", status_code=404)
            group_id = str(uuid5(NAMESPACE_URL, f"catalog-maintenance:{actor_id}:{fingerprint}"))
            now = _now()
            group = dict(groupId=group_id, catalogType=catalog_type, operation="UPDATE", range=context, draftRevision=1,
                         createdAt=now, createdBy=actor_id, updatedAt=now, updatedBy=actor_id,
                         resolvedPriceAreaObjectIds=state["located"]["requestedPriceAreaIds"])
            old_drafts = {}
        else:
            expected = await self.repository.get_maintenance_draft_group(str(UUID(group_id)))
            if expected is None or expected["catalogType"] != catalog_type:
                raise CatalogRuntimeError("NOT_FOUND", "Maintenance draft group was not found.", status_code=404)
            if expected["range"] != context or self._draft_group_response(expected)["fingerprint"] != fingerprint:
                raise CatalogRuntimeError("VERSION_CONFLICT", "The draft group or its original range changed.", status_code=409)
            state = await self._saved_month_group_state(catalog_type, expected)
            group = {key: deepcopy(value) for key, value in expected.items() if key != "members"}
            group.update(draftRevision=group["draftRevision"] + 1, updatedAt=_now(), updatedBy=actor_id)
            old_drafts = {member["record"]["release"]["releaseId"] if expected["operation"] == "CREATE" else member["sourceReleaseId"]:
                          member["record"] for member in expected["members"]}
        if member_patches is not None and set(member_patches) != {
                value["release"]["releaseId"] for value in old_drafts.values()}:
            raise CatalogRuntimeError("VERSION_CONFLICT", "Member edits must match the captured group exactly.", status_code=409)
        members = []
        sources = list(old_drafts.values()) if group["operation"] == "CREATE" else state["records"]
        for source in sources:
            source_id = source["release"]["releaseId"]
            current = old_drafts.get(source_id)
            draft = deepcopy(current or source)
            if current is None:
                draft["release"].update(releaseId=str(uuid4()), status="DRAFT", publishedAt=None, publishedBy=None,
                    createdAt=group["createdAt"], createdBy=actor_id, businessMonth=request.month,
                    businessEndMonth=next_month(request.month), stoppedFromMonth=None)
            patch = data_patch if member_patches is None else member_patches[draft["release"]["releaseId"]]
            draft["data"] = apply_month_data_patch(draft, request.month, patch)
            if draft["release"]["categoryCode"] != "TOU_PLAN":
                draft["release"].update(businessMonth=draft["data"]["billingPeriod"],
                    businessEndMonth=next_month(draft["data"]["billingPeriod"]))
            self._check_month_draft_country(draft, request.country_code, state["metadata"]["areaCountries"])
            self._parse(draft)
            blocks = tuple(issue for issue in await self.validate_record(draft) if issue.severity == "BLOCK")
            if blocks:
                raise CatalogRuntimeError("SCHEMA_INVALID", "The edit cannot form a legal catalog record.", issues=blocks)
            members.append({"sourceReleaseId": None if group["operation"] == "CREATE" else source_id, "record": draft})
        if group["operation"] == "CREATE":
            plan_month_creation([member["record"] for member in members], request.month,
                                occupied_records=state["metadata"]["records"])
        saved = await self.repository.save_maintenance_draft_group(group, members, expected,
                                                                  state["records"], state["metadata"]["revision"])
        return self._draft_group_response(saved)

    async def create_month_range_draft(self, catalog_type: str, request: CatalogMonthRangeRequest,
                                       rows: list[dict[str, Any]], actor_id: str) -> dict[str, Any]:
        self._check_type(catalog_type)
        if catalog_type == "geo-grid":
            raise CatalogRuntimeError("SCHEMA_INVALID", "GEO creation is not monthly price creation.")
        actor_id = str(UUID(actor_id))
        metadata = await self.repository.month_range_keys(catalog_type, request.country_code)
        context = request.model_dump(by_alias=True, mode="json")
        identity_input = dict(catalogType=catalog_type, range=context, rows=[
            dict(schemaVersion=row["schemaVersion"], draft=row["draft"].model_dump(by_alias=True, mode="json")) for row in rows])
        token = sha256(json.dumps(identity_input, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
        group_id = str(uuid5(NAMESPACE_URL, f"catalog-create:{actor_id}:{token}"))
        existing = await self.repository.get_maintenance_draft_group(group_id)
        if existing is not None:
            return self._draft_group_response(existing)
        now = _now()
        records = []
        for row in rows:
            payload = row["draft"]
            current_versions = {"TOU_PLAN": ("3.0.0", "4.0.0"), "PROXY_TARIFF": ("3.0.0",), "RETAIL_TOU_TARIFF": ("1.0.0",)}
            if row["schemaVersion"] not in current_versions.get(payload.category_code, ()):
                raise CatalogRuntimeError("SCHEMA_INVALID", "Monthly creation requires the current module format.")
            record = self._draft_record(catalog_type, payload, actor_id, row["schemaVersion"], created_at=now)
            self._check_month_draft_country(record, request.country_code, metadata["areaCountries"])
            blocks = tuple(issue for issue in await self.validate_record(record) if issue.severity == "BLOCK")
            if blocks:
                raise CatalogRuntimeError("SCHEMA_INVALID", "The supplied row cannot form a legal value.", issues=blocks)
            records.append(record)
        plan_month_creation(records, request.month, occupied_records=metadata["records"])
        proposed = deepcopy(records)
        for value in proposed:
            value["release"]["status"] = "PUBLISHED"
        located = locate_month_targets({**metadata, "records": proposed}, catalog_type,
            country_code=request.country_code, month=request.month, scope_type=request.scope_type.value,
            owner_oem_id=None if request.owner_oem_id is None else str(request.owner_oem_id),
            price_area_ids=[str(area) for area in request.price_area_object_ids], dimensions=request.dimensions)
        if len(located["targetReleaseIds"]) != len(records):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Supplied rows must match the selected country, month, scope and dimensions.")
        group = dict(groupId=group_id, catalogType=catalog_type, operation="CREATE", range=context,
            resolvedPriceAreaObjectIds=located["requestedPriceAreaIds"], draftRevision=1,
            createdAt=now, createdBy=actor_id, updatedAt=now, updatedBy=actor_id)
        saved = await self.repository.save_maintenance_draft_group(group,
            [dict(sourceReleaseId=None, record=value) for value in records], None, [], metadata["revision"])
        return self._draft_group_response(saved)

    def _month_range_preview(self, catalog_type: str, request: CatalogMonthRangeRequest,
                             state: dict[str, Any], operation: str,
                             data_patch: dict[str, Any] | None = None) -> dict[str, Any]:
        if operation in ("STOP", "RESTORE"):
            if data_patch:
                raise CatalogRuntimeError("SCHEMA_INVALID", "Stopping or restoring does not edit data fields.")
            planner = plan_month_stop if operation == "STOP" else plan_month_restore
            plan = planner(state["records"], request.month)
        else:
            plan = plan_month_maintenance(state["records"], request.month, operation, data_patch,
                                          occupied_records=state["metadata"]["records"])
        located = state["located"]
        impacted = self._month_plan_impact(catalog_type, request.country_code, state, plan)
        receipt = {"catalogType": catalog_type, "range": request.model_dump(by_alias=True, mode="json"),
                   "operation": operation, "patch": data_patch,
                   "revision": state["metadata"]["revision"], "located": located, "records": state["records"], "impacted": impacted}
        fingerprint = sha256(json.dumps(receipt, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
        return {"countryCode": request.country_code, "month": request.month, "operation": operation,
                "formalRevision": receipt["revision"], "fingerprint": fingerprint,
                "targetCount": len(state["records"]), "changeCount": len(plan["replaceReleaseIds"]),
                "requestedPriceAreaObjectIds": located["requestedPriceAreaIds"],
                "impactedPriceAreaObjectIds": impacted,
                "missingPriceAreaObjectIds": located["missingPriceAreaIds"]}

    async def preview_month_range(self, catalog_type: str, request: CatalogMonthRangeRequest,
                                  operation: str, data_patch: dict[str, Any] | None = None) -> dict[str, Any]:
        state = await self._month_range_state(catalog_type, request)
        return self._month_range_preview(catalog_type, request, state, operation, data_patch)

    async def delete_month_range(self, catalog_type: str, request: CatalogMonthRangeRequest,
                                 fingerprint: str, actor_id: str) -> dict[str, Any]:
        return await self._apply_month_range(catalog_type, request, "DELETE", fingerprint, actor_id)

    async def stop_month_range(self, catalog_type: str, request: CatalogMonthRangeRequest,
                               fingerprint: str, actor_id: str) -> dict[str, Any]:
        return await self._apply_month_range(catalog_type, request, "STOP", fingerprint, actor_id)

    async def restore_month_range(self, catalog_type: str, request: CatalogMonthRangeRequest,
                                  fingerprint: str, actor_id: str) -> dict[str, Any]:
        return await self._apply_month_range(catalog_type, request, "RESTORE", fingerprint, actor_id)

    async def _apply_month_range(self, catalog_type: str, request: CatalogMonthRangeRequest,
                                 operation: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        # Re-resolve and bind the exact shared target set before one transaction.
        # No UI-side per-release loop and no object-level all-history deletion.
        state = await self._month_range_state(catalog_type, request)
        preview = self._month_range_preview(catalog_type, request, state, operation)
        if preview["fingerprint"] != fingerprint or preview["formalRevision"] != state["metadata"]["revision"]:
            raise CatalogRuntimeError("VERSION_CONFLICT", "The range changed; preview it again.", status_code=409)
        plan = (plan_month_stop(state["records"], request.month) if operation == "STOP"
                else plan_month_restore(state["records"], request.month) if operation == "RESTORE"
                else plan_month_maintenance(state["records"], request.month, "DELETE"))
        return await self.repository.apply_month_maintenance(catalog_type, plan, state["records"],
                                                             state["metadata"]["revision"], str(UUID(actor_id)))

    async def _price_area_locale(self, price_area_object_id: str, country_code: str | None) -> tuple[dict[str, str], bool]:
        if country_code is None:
            raise CatalogRuntimeError("COUNTRY_REQUIRED", "Country must be selected for a price-area request.", status_code=409)
        lookup = getattr(self.repository, "get_price_area_locale", None)
        locale = await lookup(price_area_object_id) if lookup is not None else None
        if locale is not None and locale["countryCode"] != country_code:
            raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "Price area does not belong to the selected country.", status_code=409)
        if locale is None:
            locale = {"countryCode": country_code}
            missing_area = True
        else:
            missing_area = False
        return locale, missing_area

    def _check_type(self, catalog_type: str, category: str | None = None) -> None:
        if catalog_type not in CATALOG_TYPES or category is not None and CATEGORY_TYPES.get(category) != catalog_type:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Catalog type and category do not match.", status_code=422)

    async def record_country(self, record, *, area_countries=None, region_countries=None, historical_countries=None):
        data,release=record['data'],record['release']
        if release.get('categoryCode')=='ESG_MARKET_REFERENCE' and data.get('referenceKind')=='CARBON_CEA' and data.get('regionObjectId') is None:
            return data.get('countryCode')
        if release.get('categoryCode')=='ADMIN_REGION' and data.get('level')=='COUNTRY':
            return data.get('regionCode')
        area=data.get('priceAreaObjectId') or (release.get('objectId') if release.get('categoryCode')=='PRICE_AREA' else None)
        if area:
            country=(area_countries if area_countries is not None else await self.repository.get_price_area_countries([str(area)])).get(str(area))
            if country:
                if data.get('countryCode') not in (None,country):
                    raise CatalogRuntimeError('COUNTRY_SCOPE_CONFLICT','Declared country differs from the actual price area.',status_code=409)
                return country
        if release.get('categoryCode')=='PRICE_AREA' and release.get('countryCode'):
            return release['countryCode']
        region=data.get('regionObjectId')
        if region:
            return region_countries.get(str(region)) if region_countries is not None else await self.repository.get_region_country_code(str(region))
        reference=data.get('parentRegionReleaseId') or data.get('regionReleaseId') or data.get('sourceRegionReleaseId')
        if reference:
            return historical_countries.get(str(reference)) if historical_countries is not None else await self.repository.get_historical_region_country(str(reference))
        return None


    def keeps_published_reads(self) -> bool:
        from .repository import PostgresCatalogRepository
        return isinstance(self.repository, PostgresCatalogRepository)

    async def _geo_snapshot(self, *, region_object_ids=(), price_area_object_ids=(), **selection) -> Any:
        """The country's regions, areas and bindings, read once per publication and shared by all requests.

        Each request gets its own view of the shared records; only what names the asked regions is read for it.
        """
        from .geo_read import GeoReadSnapshot
        if not self.keeps_published_reads():
            asked = {'region_object_ids': region_object_ids, 'price_area_object_ids': price_area_object_ids}
            return await self.repository.read_geo_snapshot(**selection, **{name: ids for name, ids in asked.items() if ids})
        shared = await self._geo_reads.get(tuple(sorted(selection.items())),
                                           lambda: self.repository.read_geo_snapshot(**selection))
        unknown = [area for area in price_area_object_ids if area not in shared.area_countries]
        areas = await self.repository.get_price_area_countries(unknown) if unknown else {}
        regions = await self.repository.current_region_countries(region_object_ids) if region_object_ids else {}
        return GeoReadSnapshot(shared.records, shared.absences, {**shared.area_countries, **areas}, region_countries=regions,
                               price_availability=shared.price_availability, residential_geo_scopes=shared.residential_geo_scopes)

    async def list_published_geo_options(self, country_code: str, effective_at: str, *, business_month: str | None = None, metadata_only: bool = False, include_current_bindings: bool = False, _region_scope: tuple[str, ...] = ()) -> dict[str, Any]:
        if include_current_bindings and (business_month is None or metadata_only):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Current resource bindings require an explicit business month and time-valid GEO projection.", status_code=422)
        from .geo_read import GeoReadSnapshot
        if not isinstance(self.repository, GeoReadSnapshot):
            def project():
                return self._project_published_geo_options(country_code, effective_at,
                    business_month=business_month, metadata_only=metadata_only, include_current_bindings=include_current_bindings, _region_scope=_region_scope)
            # A wall-clock instant is not a repeatable selection, so it is never kept.
            if not self.keeps_published_reads() or (business_month is None and effective_at != '0001-01-01T00:00:00Z'):
                return await project()
            shared = await self._published_reads.get(('options', country_code, effective_at, business_month, metadata_only,
                                                      include_current_bindings, tuple(_region_scope)), project)
            return {name: list(value) if isinstance(value, list) else value for name, value in shared.items()}
        cache = self.repository.__dict__.setdefault('_geo_options', {})
        key = (country_code, effective_at, business_month, metadata_only, include_current_bindings, tuple(_region_scope))
        if key not in cache:
            cache[key] = await self._project_published_geo_options(country_code, effective_at,
                business_month=business_month, metadata_only=metadata_only, include_current_bindings=include_current_bindings, _region_scope=_region_scope)
        return {key: list(value) if isinstance(value, list) else value
                for key, value in cache[key].items()}

    async def _project_published_geo_options(self, country_code: str, effective_at: str, *, business_month: str | None = None, metadata_only: bool = False, include_current_bindings: bool = False, _region_scope: tuple[str, ...] = ()) -> dict[str, Any]:
        """Project one country's current options from the shared formal GEO catalog."""
        from .geo_read import GeoReadSnapshot
        if not isinstance(self.repository, GeoReadSnapshot):
            reader = CatalogService(await self._geo_snapshot(country_code=country_code,selection_only=True))
            return await reader.list_published_geo_options(country_code, effective_at, business_month=business_month,
                                                          metadata_only=metadata_only, include_current_bindings=include_current_bindings, _region_scope=_region_scope)
        if re.fullmatch(r"[A-Z]{2}", country_code) is None:
            raise CatalogRuntimeError("SCHEMA_INVALID", "countryCode must be a two-letter country code.", status_code=422)
        try:
            at = _instant(effective_at)
        except (TypeError, ValueError) as error:
            raise CatalogRuntimeError("SCHEMA_INVALID", "effectiveAt must be a UTC instant.", status_code=422) from error
        if at is None or at.utcoffset() != timedelta(0):
            raise CatalogRuntimeError("SCHEMA_INVALID", "effectiveAt must be a UTC instant.", status_code=422)

        records = await self.repository.list("geo-grid")
        from .geo_read import scope_geo_records
        records = self.repository.scoped_records(country_code, _region_scope)
        identity_bindings = [r for r in records if r['release']['categoryCode']=='REGION_PRICE_AREA_BINDING'
            and r['release'].get('schemaVersion')=='2.0.0' and r['release']['scopeType']=='GLOBAL'
            and r['release'].get('ownerOemId') is None and r['release']['status'] in ('PUBLISHED','INACTIVE')] if metadata_only else []
        if business_month is not None:
            from .monthly_catalog import geo_month_selection_records
            records=geo_month_selection_records(records,business_month)
            effective_at=f'{business_month}-01T00:00:00Z'
            at=_instant(effective_at)
        elif metadata_only:
            records=deepcopy(records)
            records=[r for r in records if r['release']['categoryCode']!='REGION_PRICE_AREA_BINDING']
            # Without a month, an area described by consecutive periods is listed once, by its latest one.
            starts={}
            for r in records:
                release=r['release']
                if release['categoryCode']=='PRICE_AREA' and release['status'] in ('PUBLISHED','INACTIVE'):
                    starts[release['objectId']]=max(starts.get(release['objectId'],''),release.get('businessMonth') or '')
            records=[r for r in records if r['release']['categoryCode']!='PRICE_AREA'
                     or (r['release'].get('businessMonth') or '')==starts.get(r['release']['objectId'],r['release'].get('businessMonth') or '')]
            for r in records:
                r['release']['validFrom']='0001-01-01T00:00:00Z'
                r['release']['validTo']=None
        revisions: dict[tuple[str, str], list[dict[str, Any]]] = {}
        region_release_to_object: dict[str, str] = {}
        for record in records:
            release = record["release"]
            if release["categoryCode"] == "ADMIN_REGION":
                region_release_to_object[release["releaseId"]] = release["objectId"]
            if release["status"] not in ("PUBLISHED", "INACTIVE") or release.get("scopeType") != "GLOBAL" or release.get("ownerOemId") is not None:
                continue
            valid_from = _instant(release.get("validFrom"))
            if (business_month is not None or release["categoryCode"] != "ADMIN_REGION") and valid_from is not None and valid_from > at:
                continue
            revisions.setdefault((release["categoryCode"], release["objectId"]), []).append(record)

        absences = [] if metadata_only else await self.repository.list_geo_current_absences(effective_at)

        def deleted_current(record: dict[str, Any]) -> bool:
            release, data = record["release"], record["data"]
            category = release["categoryCode"]
            if category not in ("ADMIN_REGION", "PRICE_AREA", "REGION_PRICE_AREA_BINDING"):
                return False
            for gap in absences:
                if gap["categoryCode"] != category or gap["scopeType"] != release["scopeType"] or gap.get("ownerOemId") != release.get("ownerOemId"):
                    continue
                if category == "ADMIN_REGION" and gap.get("regionCode") != data.get("regionCode"):
                    continue
                if category == "PRICE_AREA" and gap.get("priceAreaCode") != data.get("priceAreaCode"):
                    continue
                if category == "REGION_PRICE_AREA_BINDING" and (gap.get("regionObjectId"), gap.get("coverageType")) != (data.get("regionObjectId"), data.get("coverageType")):
                    continue
                if business_month is not None:
                    start=release.get('businessMonth')
                    if (start is not None and start>=gap['validFrom'][:7]
                            and gap.get('deletedReleaseId') is not None
                            and release['releaseId']!=gap['deletedReleaseId']):
                        continue
                    return True
                deleted_at = _instant(gap.get("deletedAt"))
                published_at = _instant(release.get("publishedAt"))
                boundary_from = _instant(gap.get("validFrom"))
                release_from = _instant(release.get("validFrom"))
                if (deleted_at is not None and published_at is not None and published_at > deleted_at
                        and (gap.get("reason", "DELETED") != "STOPPED"
                             or (boundary_from is not None and release_from is not None
                                 and release_from >= boundary_from))):
                    continue
                return True
            return False

        latest = {key: selected for key, group in revisions.items()
                  if (selected := _choose_current_geo_revision(group)) is not None
                  and ((business_month is None and selected["release"]["categoryCode"] == "ADMIN_REGION")
                       or _instant(selected["release"].get("validTo")) is None
                       or at < _instant(selected["release"]["validTo"]))
                  and not deleted_current(selected)}
        regions = {object_id: item for (category, object_id), item in latest.items()
                   if category == "ADMIN_REGION" and item["release"]["status"] == "PUBLISHED" and item["data"].get("active") is True}

        def root_for_region(region_object_id: str) -> str | None:
            seen: set[str] = set()
            current = region_object_id
            while current not in seen:
                seen.add(current)
                region = regions.get(current)
                if region is None:
                    return None
                if region["data"].get("level") == "COUNTRY":
                    return str(region["data"].get("regionCode"))
                parent_release = region["data"].get("parentRegionReleaseId")
                current = region_release_to_object.get(parent_release, "")
            return None

        countries = sorted(({
            "countryCode": item["data"]["regionCode"],
            "displayName": item["data"]["displayName"],
            "regionObjectId": item["release"]["objectId"],
            "regionReleaseId": item["release"]["releaseId"],
        } for item in regions.values() if item["data"].get("level") == "COUNTRY"), key=lambda item: item["countryCode"])
        selected_country = next((item for item in countries if item["countryCode"] == country_code), None)
        if selected_country is None:
            missing={"countryCode": country_code, "status": "MISSING", "countries": countries, "regions": [], "priceAreas": []}
            if include_current_bindings:missing.update({"currentPriceAreaBindings":[],"relationBusinessMonth":business_month})
            return missing

        current_bindings = [item for (category, _), item in latest.items()
                            if category == "REGION_PRICE_AREA_BINDING" and item["release"].get("schemaVersion") == "2.0.0"]
        by_scope: dict[tuple[str, str], list[dict[str, Any]]] = {}
        for binding in current_bindings:
            key = (binding["data"]["regionObjectId"], binding["data"]["coverageType"])
            by_scope.setdefault(key, []).append(binding)
        selected_bindings: list[dict[str, Any]] = []
        for group in by_scope.values():
            latest_start = max(item["release"]["validFrom"] for item in group)
            at_start = [item for item in group if item["release"]["validFrom"] == latest_start
                        and item["release"]["status"] == "PUBLISHED"]
            if len(at_start) > 1:
                raise CatalogRuntimeError("CURRENT_FORMAL_VALUE_CONFLICT", "Country price-area scope has multiple current values.", status_code=409)
            if at_start:
                selected_bindings.append(at_start[0])

        area_countries: dict[str, set[str]] = {}
        for binding in selected_bindings:
            region_country = root_for_region(binding["data"]["regionObjectId"])
            if region_country is not None:
                area_countries.setdefault(binding["data"]["priceAreaObjectId"], set()).add(region_country)
        if any(len(owners) > 1 for owners in area_countries.values()):
            raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "A price area is bound to multiple countries.", status_code=409)
        area_identities = await self.repository.get_price_area_countries()
        if metadata_only:
            area_countries={area:{country} for area,country in area_identities.items()}
        if any(area_identities.get(area_id) != next(iter(owners))
               for area_id, owners in area_countries.items()):
            raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "A price area binding disagrees with its fixed country identity.", status_code=409)

        region_options = sorted(({
            "regionCode": item["data"]["regionCode"],
            "displayName": item["data"]["displayName"],
            "level": item["data"]["level"],
            "regionObjectId": item["release"]["objectId"],
            "regionReleaseId": item["release"]["releaseId"],
            "parentRegionObjectId": region_release_to_object.get(item["data"].get("parentRegionReleaseId")),
        } for item in regions.values()
            if item["data"].get("level") != "COUNTRY" and root_for_region(item["release"]["objectId"]) == country_code),
            key=lambda item: item["regionCode"])
        area_options = sorted(({
            "priceAreaCode": item["data"]["priceAreaCode"],
            "displayName": item["data"]["displayName"],
            "priceAreaObjectId": item["release"]["objectId"],
            "priceAreaReleaseId": item["release"]["releaseId"],
        } for (category, _), item in latest.items()
            if category == "PRICE_AREA" and item["release"]["status"] == "PUBLISHED"
            and area_countries.get(item["release"]["objectId"]) == {country_code}),
            key=lambda item: item["priceAreaCode"])
        result={"countryCode": country_code, "status": "RESOLVED", "countries": countries,
                "regions": region_options, "priceAreas": area_options}
        if include_current_bindings:
            region_ids={r["regionObjectId"] for r in region_options}
            area_ids={a["priceAreaObjectId"] for a in area_options}
            result["relationBusinessMonth"]=business_month
            result["currentPriceAreaBindings"]=[
                {**{key:b["data"][key] for key in ("regionObjectId","priceAreaObjectId","coverageType")},
                 "bindingObjectId":b["release"]["objectId"],"bindingReleaseId":b["release"]["releaseId"]}
                for b in selected_bindings if b["data"]["regionObjectId"] in region_ids
                and b["data"]["priceAreaObjectId"] in area_ids]
        if metadata_only:
            # Existing identity relationships for residential navigation only.
            # This neither changes nor backdates the monthly GEO resolver.
            current={}
            for binding in sorted(identity_bindings,key=lambda r:r['release']['version']):
                current[binding['release']['objectId']]=binding
            region_ids={r['regionObjectId'] for r in region_options};area_ids={a['priceAreaObjectId'] for a in area_options}
            result['residentialAreaBindings']=[{key:b['data'][key] for key in ('regionObjectId','priceAreaObjectId','coverageType')}
                for _,b in sorted(current.items()) if b['release']['status']=='PUBLISHED'
                and b['data']['regionObjectId'] in region_ids and b['data']['priceAreaObjectId'] in area_ids]
            result['residentialGroupBindings']=await self.repository.list_residential_geo_scopes(country_code)
        return result

    async def resource_price_area_navigation(self, *, country_code: str, business_month: str,
                                             province_object_id: str, requested_price_area_object_id: str | None = None):
        """Current administrative navigation without requiring any tariff values.

        Resource year is independent. The existing resolver owns all area choices.
        """
        from .geo_read import GeoReadSnapshot
        reader=self
        if not isinstance(self.repository, GeoReadSnapshot):
            snapshot=await self._geo_snapshot(country_code=country_code,selection_only=True,
                include_price_availability=False,region_object_ids=[province_object_id],
                price_area_object_ids=[requested_price_area_object_id] if requested_price_area_object_id else [])
            reader=CatalogService(snapshot)
        return await reader.resolve_price_area_navigation(country_code=country_code,business_month=business_month,
            effective_at=business_month+"-01T00:00:00Z",province_object_id=province_object_id,
            city_object_id=None,county_object_id=None,grid_area_object_id=None,
            requested_price_area_object_id=requested_price_area_object_id,scope_type="GLOBAL",owner_oem_id=None,catalog_type="geo-grid")

    def _parse(self, record: dict[str, Any]) -> Any:
        category = record["release"]["categoryCode"]
        schema_version = record["release"].get("schemaVersion")
        if category == "PROXY_TARIFF" and schema_version == "3.0.0" and "sourceWorkbookSha256" in record["data"]:
            record = v22_proxy_validation_record(record)
        try:
            if category == "PROXY_TARIFF_RULE": return {'1.0.0':ProxyTariffRuleRecord,'2.0.0':ProxyTariffMainRuleRecord}[schema_version].model_validate(record)
            if category == "STORAGE_REVENUE_REFERENCE": return StorageRevenueReferenceRecord.model_validate(record)
            if category == "ESG_MARKET_REFERENCE": return {"1.0.0":EsgMarketReferenceRecord,"2.0.0":EsgMarketReferenceRecordV2}[schema_version].model_validate(record)
            if category == "MECHANISM_PRICE": return {"1.0.0":MechanismPriceRecord,"2.0.0":MechanismPriceRecordV2,"3.0.0":MechanismPriceRecordV3,"4.0.0":MechanismPriceRecordV4,"5.0.0":MechanismPriceRecordV5}[schema_version].model_validate(record)
            if category == "PROVINCE_CARBON_REFERENCE": return {"1.0.0":ProvinceCarbonReferenceRecord,"2.0.0":ProvinceCarbonReferenceRecordV2}[schema_version].model_validate(record)
            if category == "REALTIME_TARIFF": return SpotPriceReleaseRecord.model_validate(record)
            if category == "TOU_PLAN": return {"1.0.0": TouPlanReleaseRecord, "2.0.0": TouPlanReleaseRecordV2, "3.0.0": TouPlanReleaseRecordV3, "4.0.0": TouPlanReleaseRecordV4}[schema_version].model_validate(record)
            if category == "PROXY_TARIFF": return {"1.0.0": ProxyTariffReleaseRecord, "2.0.0": ProxyTariffReleaseRecordV2, "3.0.0": ProxyTariffReleaseRecordV3}[schema_version].model_validate(record)
            if category == "RETAIL_TOU_TARIFF": return {"1.0.0": RetailTouTariffReleaseRecord, "2.0.0": ResidentialTariffReleaseRecord}[schema_version].model_validate(record)
            if category == "ADMIN_REGION" and schema_version == "2.0.0": return CountryAdminRegionReleaseRecordV2.model_validate(record)
            if category == "REGION_PRICE_AREA_BINDING" and schema_version == "2.0.0": return RegionPriceAreaBindingReleaseRecordV2.model_validate(record)
            return GeoGridReleaseRecord.model_validate(record)
        except (ValidationError, KeyError) as error:
            if isinstance(error, KeyError):
                raise CatalogRuntimeError("SCHEMA_INVALID", "Unsupported catalog schema version.", issues=(CatalogValidationIssue(severity="BLOCK", code="SCHEMA_INVALID", message="Unsupported catalog schema version.", fieldPath="/release/schemaVersion"),)) from None
            raise CatalogRuntimeError("SCHEMA_INVALID", "Catalog payload is invalid.", issues=(CatalogValidationIssue(severity="BLOCK", code="SCHEMA_INVALID", message=str(error.errors()[0]["msg"]), fieldPath="/data"),)) from None

    async def create_draft(self, catalog_type: str, request: CatalogDraftRequest, actor_id: str, *, schema_version: str = "1.0.0") -> dict[str, Any]:
        record = self._draft_record(catalog_type, request, actor_id, schema_version)
        if request.country_code is not None:
            if request.category_code == 'STORAGE_REVENUE_REFERENCE':
                if request.country_code != request.data['countryCode']:
                    raise CatalogRuntimeError('COUNTRY_SCOPE_CONFLICT','Storage rule country must match its explicit scope.')
                return await self.repository.save(catalog_type,record)
            if request.category_code != 'PRICE_AREA':
                raise CatalogRuntimeError('SCHEMA_INVALID','Country assignment is only for a new actual price area.',status_code=422)
            return await self.repository.save(catalog_type, record, country_code=request.country_code)
        return await self.repository.save(catalog_type, record)

    def _draft_record(self, catalog_type: str, request: CatalogDraftRequest, actor_id: str,
                      schema_version: str, *, created_at: str | None = None) -> dict[str, Any]:
        self._check_type(catalog_type, request.category_code)
        object_id = str(request.object_id or uuid4())
        record = {"release":{"contractVersion":"1.0.0","categoryCode":request.category_code,"objectId":object_id,"releaseId":str(uuid4()),"version":1,"scopeType":request.scope_type.value,"ownerOemId":None if request.owner_oem_id is None else str(request.owner_oem_id),"status":"DRAFT","validFrom":request.valid_from,"validTo":request.valid_to,"businessMonth":request.business_month,"sourceRefs":[source.model_dump(by_alias=True,mode="json",exclude_none=True) for source in request.source_refs],"createdAt":_now(),"createdBy":str(UUID(actor_id)),"publishedAt":None,"publishedBy":None,"schemaVersion":schema_version},"data":request.data}
        record["release"]["businessEndMonth"] = request.business_end_month
        if request.category_code in ("PROXY_TARIFF_RULE", "MECHANISM_PRICE", "PROVINCE_CARBON_REFERENCE", "ESG_MARKET_REFERENCE", "STORAGE_REVENUE_REFERENCE"):
            record["release"]["stoppedFromMonth"] = None
        if created_at is not None:
            record["release"]["createdAt"] = created_at
        record = (record if request.category_code in ('PROXY_TARIFF_RULE','MECHANISM_PRICE','PROVINCE_CARBON_REFERENCE','ESG_MARKET_REFERENCE','STORAGE_REVENUE_REFERENCE') else
                  normalize_residential_draft(record) if request.category_code == 'RETAIL_TOU_TARIFF' and schema_version == '2.0.0' else normalize_draft_month(record))
        parsed=self._parse(record)
        if isinstance(parsed,(MechanismPriceRecordV5,ProxyTariffMainRuleRecord)):record['data']=parsed.data.model_dump(mode='json')
        return record

    async def update_draft(self, catalog_type: str, release_id: str, request: CatalogDraftRequest, actor_id: str, *, authorized_record: dict[str, Any] | None = None) -> dict[str, Any]:
        current = await self._required(catalog_type, release_id)
        if authorized_record is not None and current != authorized_record:
            raise CatalogRuntimeError("VERSION_CONFLICT", "The authorized draft changed; reload before saving.", status_code=409)
        if current["release"]["status"] != "DRAFT": raise CatalogRuntimeError("PUBLISHED_RELEASE_IMMUTABLE", "Published and inactive releases are immutable.", status_code=409)
        requested_owner = None if request.owner_oem_id is None else str(request.owner_oem_id)
        if (
            request.category_code != current["release"]["categoryCode"]
            or request.object_id not in (None, UUID(current["release"]["objectId"]))
            or request.scope_type.value != current["release"]["scopeType"]
            or requested_owner != current["release"]["ownerOemId"]
        ):
            raise CatalogRuntimeError("VERSION_CONFLICT", "Draft object identity cannot be changed.", status_code=409)
        data = deepcopy(request.data)
        if "sourceWorkbookSha256" in current["data"]:
            # Editable A-AA values share the ordinary draft workflow. Source
            # identity and the selected original are not client-editable fields.
            for name in ("sourceWorkbookSha256", "sourceSheetRow", "sourceLocator", "baseReleaseId"):
                data[name] = current["data"][name]
            data["draftRevision"] = current["data"]["draftRevision"] + 1
            data["dataStatus"] = "V22_ADMIN_CORRECTION"
        updated={"release":{**current["release"],"validFrom":request.valid_from,"validTo":request.valid_to,"businessMonth":request.business_month,"sourceRefs":[s.model_dump(by_alias=True,mode="json",exclude_none=True) for s in request.source_refs]},"data":data}
        updated["release"]["businessEndMonth"] = request.business_end_month
        if current["release"]["categoryCode"] in ("ADMIN_REGION", "PRICE_AREA"):
            for field, alias in (("business_month", "businessMonth"), ("business_end_month", "businessEndMonth")):
                if field not in request.model_fields_set:
                    updated["release"][alias] = current["release"].get(alias)
        updated = (updated if current['release']['categoryCode'] in ('PROXY_TARIFF_RULE','MECHANISM_PRICE','PROVINCE_CARBON_REFERENCE','ESG_MARKET_REFERENCE') else
                   normalize_residential_draft(updated) if current['release']['categoryCode'] == 'RETAIL_TOU_TARIFF' and current['release']['schemaVersion'] == '2.0.0' else normalize_draft_month(updated))
        if current['release']['categoryCode']=='MECHANISM_PRICE' and 'applicableRegionObjectIds' in data:
            updated['release']['schemaVersion']='5.0.0'
        elif current['release']['categoryCode']=='MECHANISM_PRICE' and 'applicability' in data:
            updated['release']['schemaVersion']='4.0.0'
        elif current['release']['categoryCode']=='MECHANISM_PRICE' and 'coalBenchmarkCnyPerKwh' in data:
            updated['release']['schemaVersion']='3.0.0'
        elif current['release']['categoryCode']=='MECHANISM_PRICE' and any(k in data for k in ('executionYears','executionStartRule')):
            updated['release']['schemaVersion']='2.0.0'
        if current['release']['categoryCode']=='PROVINCE_CARBON_REFERENCE' and any(k in data for k in ('factorYear','priceSourceMode')):
            updated['release']['schemaVersion']='2.0.0'
        parsed=self._parse(updated)
        if isinstance(parsed,(MechanismPriceRecordV5,ProxyTariffMainRuleRecord)):updated['data']=parsed.data.model_dump(mode='json')
        await self.repository.replace(catalog_type, updated, expected_record=current); return updated

    async def copy_to_draft(self, catalog_type: str, release_id: str, actor_id: str, *, authorized_record: dict[str, Any] | None = None) -> dict[str, Any]:
        source=deepcopy(authorized_record) if authorized_record is not None else await self._required(catalog_type, release_id)
        business_month = source["release"].get("businessMonth")
        valid_from = (f"{business_month}-01T00:00:00Z" if business_month is not None
                      and source["release"]["categoryCode"] not in ("ADMIN_REGION", "PRICE_AREA")
                      else source["release"]["validFrom"])
        data = deepcopy(source["data"])
        if "sourceWorkbookSha256" in data:
            data.update(baseReleaseId=release_id, draftRevision=1)
        request=CatalogDraftRequest.model_validate({"categoryCode":source["release"]["categoryCode"],"objectId":source["release"]["objectId"],"scopeType":source["release"]["scopeType"],"ownerOemId":source["release"]["ownerOemId"],"validFrom":valid_from,"validTo":source["release"]["validTo"],"businessMonth":business_month,"businessEndMonth":source["release"].get("businessEndMonth"),"sourceRefs":source["release"]["sourceRefs"],"data":data})
        return await self.create_draft(catalog_type, request, actor_id, schema_version=source["release"]["schemaVersion"])

    async def publish(self, catalog_type: str, release_id: str, actor_id: str, *, authorized_record: dict[str, Any] | None = None, expected_formal_revision: int | None = None, before_publication: Callable[[dict,dict],Awaitable[None]] | None = None, policy_context: dict[str,Any] | None = None) -> dict[str, Any]:
        def check_authorized(record):
            if authorized_record is not None and record != authorized_record:
                raise CatalogRuntimeError("VERSION_CONFLICT", "The authorized draft changed; reload and authorize again.", status_code=409)
        record = await self._required(catalog_type, release_id)
        check_authorized(record)
        policy=None
        if policy_context is not None:
            try: policy=CatalogPolicyPublicationContext.model_validate(policy_context)
            except ValidationError:
                raise CatalogRuntimeError('SCHEMA_INVALID','Invalid policy publication intent.') from None
            if catalog_type!='tou-plans' or record['release'].get('schemaVersion')!='3.0.0':
                raise CatalogRuntimeError('SCHEMA_INVALID','Policy publication intent only applies to regional TOU policies.')
            if await self.record_country(record)!=policy.country_code:
                raise CatalogRuntimeError('COUNTRY_SCOPE_CONFLICT','Policy does not belong to the selected country.',status_code=409)
            if policy.expected_source is not None and type(policy.expected_source.get('release')) is not dict:
                raise CatalogRuntimeError('SCHEMA_INVALID','Invalid expected policy identity.')
        if await self.repository.maintenance_group_for_draft(release_id) is not None:
            raise CatalogRuntimeError("CATALOG_GROUP_ACTION_REQUIRED", "Review and publish the captured group in one action.", status_code=409)
        if catalog_type == 'geo-grid' and record['release']['categoryCode'] in ('ADMIN_REGION','PRICE_AREA'):
            from .monthly_catalog import plan_geo_base_publication
            state=await self.repository.publication_snapshot(catalog_type,release_id)
            draft=next(item for item in state['records'] if item['release']['releaseId']==release_id)
            check_authorized(draft)
            plan=plan_geo_base_publication(draft,state['records'])
            planned=plan['record']
            blocks=tuple(issue for issue in await self._issues(self._parse(planned)) if issue.severity=='BLOCK')
            if blocks:
                raise CatalogRuntimeError('SCHEMA_INVALID','Publication blocked by deterministic validation.',issues=blocks)
            planned['release'].update(status='PUBLISHED',publishedAt=_now(),publishedBy=str(UUID(actor_id)))
            return await self.repository.apply_publication(catalog_type,plan,draft,state['revision'])
        if (catalog_type in ("proxy-tariff-rules", "retail-tou-tariffs", "realtime-tariffs", "mechanism-prices", "province-carbon-references", "esg-market-references", "storage-revenue-references") or
                (catalog_type == "proxy-tariffs" and record["release"].get("schemaVersion") == "3.0.0") or
                (catalog_type == "tou-plans" and record["release"].get("schemaVersion") in ("3.0.0", "4.0.0")) or
                (catalog_type == 'geo-grid' and record['release']['categoryCode']=='REGION_PRICE_AREA_BINDING' and record['release'].get('schemaVersion')=='2.0.0')):
            state = await self.repository.publication_snapshot(catalog_type, release_id,
                **({'policy_source_id': policy.expected_source.get('release', {}).get('releaseId')}
                   if policy is not None and policy.expected_source is not None else {}))
            if expected_formal_revision is not None and state['revision'] != expected_formal_revision:
                raise CatalogRuntimeError('IMPORT_PREVIEW_STALE','Catalog changed after the approved import check.',status_code=409)
            draft = next((item for item in state["records"]
                          if item["release"]["releaseId"] == release_id), None)
            if draft is None:
                raise CatalogRuntimeError("NOT_FOUND", "Catalog draft was not found.", status_code=404)
            if draft["release"]["status"] != "DRAFT":
                raise CatalogRuntimeError("ILLEGAL_STATE_TRANSITION", "Only drafts can be published.", status_code=409)
            check_authorized(draft)
            if catalog_type=='proxy-tariff-rules':
                try: rule_plan=plan_rule_publication(draft,state['records'])
                except ValueError as e: raise CatalogRuntimeError('RULE_OVERLAP',str(e),status_code=409) from None
            plan = (rule_plan if catalog_type=='proxy-tariff-rules' else plan_storage_publication(draft,state['records']) if catalog_type == 'storage-revenue-references' else
                    plan_market_publication(draft,state['records']) if catalog_type == 'esg-market-references' else
                    plan_carbon_publication(draft) if catalog_type == "province-carbon-references" else
                    plan_mechanism_publication(draft) if catalog_type == "mechanism-prices" else
                    plan_residential_publication(draft, state["records"])
                    if catalog_type == "retail-tou-tariffs" and draft["release"]["schemaVersion"] == "2.0.0"
                    else plan_publication(draft, state["records"], correction_release_id=draft["data"].get("baseReleaseId"),
                        **({'policy_operation':policy.operation,'expected_source':policy.expected_source} if policy is not None else {})))
            planned = plan["record"]
            blocks = tuple(issue for issue in await self._issues(self._parse(planned)) if issue.severity == "BLOCK")
            if blocks:
                raise CatalogRuntimeError("SCHEMA_INVALID", "Publication blocked by deterministic validation.", issues=blocks)
            planned["release"].update(status="PUBLISHED", publishedAt=_now(), publishedBy=str(UUID(actor_id)))
            self._parse(planned)
            if before_publication is not None:
                # Internal receipt hook: persist the exact planned IDs before
                # committing. It receives copies and cannot change the plan.
                await before_publication(deepcopy(plan),deepcopy(state))
            return await self.repository.apply_publication(catalog_type, plan, draft, state["revision"])
        if authorized_record is not None:
            raise CatalogRuntimeError("CATALOG_LEGACY_SCOPE_NOT_READY", "This historical publication path cannot bind the authorized draft atomically.", status_code=503)
        if record["release"]["status"] != "DRAFT": raise CatalogRuntimeError("ILLEGAL_STATE_TRANSITION","Only drafts can be published.",status_code=409)
        release = record["release"]
        monthly = (release["categoryCode"] == "PRICE_AREA"
                   or (release["categoryCode"] == "REGION_PRICE_AREA_BINDING"
                       and release.get("schemaVersion") == "2.0.0")
                   or (release["categoryCode"] == "TOU_PLAN"
                       and release.get("schemaVersion") in ("3.0.0", "4.0.0")))
        if monthly and release.get("businessMonth") is None:
            raise CatalogRuntimeError(
                "BUSINESS_MONTH_REQUIRED", "Monthly catalog publication requires an explicit YYYY-MM business month.",
                status_code=422,
                issues=(CatalogValidationIssue(
                    severity="BLOCK", code="BUSINESS_MONTH_REQUIRED",
                    message="Choose the effective business month.", fieldPath="/release/businessMonth"),),
            )
        if monthly and release.get("validFrom") != f'{release["businessMonth"]}-01T00:00:00Z':
            raise CatalogRuntimeError(
                "BUSINESS_MONTH_BOUNDARY_REQUIRED",
                "New monthly releases start at 00:00 UTC on the first day of their explicit business month.",
                status_code=422,
                issues=(CatalogValidationIssue(
                    severity="BLOCK", code="BUSINESS_MONTH_BOUNDARY_REQUIRED",
                    message="Use the first day at 00:00 UTC for the selected business month.",
                    fieldPath="/release/validFrom"),),
            )
        if monthly and release.get("validTo") is not None:
            end = datetime.fromisoformat(release["validTo"].replace("Z", "+00:00"))
            if end != end.replace(day=1, hour=0, minute=0, second=0, microsecond=0):
                raise CatalogRuntimeError(
                    "BUSINESS_MONTH_BOUNDARY_REQUIRED",
                    "Monthly release end must be at 00:00 UTC on the first of a month.",
                    status_code=422,
                    issues=(CatalogValidationIssue(
                        severity="BLOCK", code="BUSINESS_MONTH_BOUNDARY_REQUIRED",
                        message="Use the first day at 00:00 UTC for the end boundary.",
                        fieldPath="/release/validTo"),),
                )
        model=self._parse(record); issues=await self._issues(model)
        blocks=tuple(issue for issue in issues if issue.severity=="BLOCK")
        if blocks: raise CatalogRuntimeError("SCHEMA_INVALID","Publication blocked by deterministic validation.",issues=blocks)
        published={"release":{**record["release"],"status":"PUBLISHED","publishedAt":_now(),"publishedBy":str(UUID(actor_id))},"data":record["data"]}
        self._parse(published); await self.repository.replace(catalog_type,published); return published

    async def inactivate(self,catalog_type:str,release_id:str,actor_id:str)->dict[str,Any]:
        record=await self._required(catalog_type,release_id)
        if catalog_type=='storage-revenue-references':
            raise CatalogRuntimeError('BUSINESS_MONTH_REQUIRED','Storage rules require explicit-month maintenance.',status_code=409)
        if catalog_type == 'retail-tou-tariffs' and record['release']['schemaVersion'] == '2.0.0':
            raise CatalogRuntimeError('RESIDENTIAL_DATE_MAINTENANCE_REQUIRED',
                'Residential facts require explicit month maintenance; legacy inactivation is unavailable.', status_code=409)
        if catalog_type == "geo-grid" and record["release"]["categoryCode"] in {
            "ADMIN_REGION", "PRICE_AREA", "REGION_PRICE_AREA_BINDING",
        }:
            raise CatalogRuntimeError("GEO_MONTHLY_INACTIVATION_REQUIRED", "Current GEO data needs an effective month and a non-fallback inactive state; legacy inactivation is unavailable.", status_code=409)
        if record["release"]["categoryCode"] == "TOU_PLAN" and record["release"].get("schemaVersion") in ("3.0.0", "4.0.0"):
            raise CatalogRuntimeError("TOU_MONTHLY_INACTIVATION_REQUIRED", "Current TOU data needs an effective month; legacy inactivation is unavailable.", status_code=409)
        if record["release"]["status"]!="PUBLISHED": raise CatalogRuntimeError("ILLEGAL_STATE_TRANSITION","Only published releases can be inactivated.",status_code=409)
        inactive={"release":{**record["release"],"status":"INACTIVE"},"data":record["data"]}
        if record["release"]["categoryCode"] in ("PROXY_TARIFF", "RETAIL_TOU_TARIFF") and record["release"].get("businessMonth"):
            # A monthly price has exactly one explicit billing period. Stopping
            # that price cannot infer a current month from the server clock.
            inactive["release"]["stoppedFromMonth"] = require_month(record["data"]["billingPeriod"])
        self._parse(inactive); await self.repository.replace(catalog_type,inactive); return inactive

    async def list_admin(self,catalog_type:str)->dict[str,Any]: self._check_type(catalog_type); return {"items":await self.repository.list(catalog_type)}
    async def get_admin(self,catalog_type:str,release_id:str)->dict[str,Any]: return await self._required(catalog_type,release_id)
    async def get_admin_validation(self,catalog_type:str,release_id:str,*,authorized_record:dict[str,Any]|None=None)->dict[str,Any]:
        record=deepcopy(authorized_record) if authorized_record is not None else await self._required(catalog_type,release_id)
        issues=await self._issues(self._parse(record))
        return {"record":record,"issues":[issue.model_dump(by_alias=True,mode="json") for issue in issues]}

    async def preview_tou_current_delete(self, release_id: str) -> dict[str, Any]:
        return await self.repository.preview_tou_current_delete(release_id)

    async def delete_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        return await self.repository.delete_tou_current_exact(release_id, fingerprint, actor_id)

    async def preview_retail_tou_current_delete(self, release_id: str) -> dict[str, Any]:
        return await self.repository.preview_retail_tou_current_delete(release_id)

    async def delete_retail_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        return await self.repository.delete_retail_tou_current_exact(release_id, fingerprint, actor_id)

    async def preview_tou_monthly_stop(self, release_id: str, effective_month: str) -> dict[str, Any]:
        plan_stop(await self._required("tou-plans", release_id), effective_month)
        return await self.repository.preview_tou_monthly_stop(release_id, effective_month)

    async def stop_tou_monthly(self, release_id: str, effective_month: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        plan_stop(await self._required("tou-plans", release_id), effective_month)
        return await self.repository.stop_tou_monthly(release_id, effective_month, fingerprint, actor_id)

    async def preview_geo_monthly_stop(self, release_id: str, effective_month: str) -> dict[str, Any]:
        return await self.repository.preview_geo_monthly_stop(release_id, effective_month)

    async def stop_geo_monthly(self, release_id: str, effective_month: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        return await self.repository.stop_geo_monthly(release_id, effective_month, fingerprint, actor_id)

    async def preview_geo_binding_current_delete(self, release_id: str) -> dict[str, Any]:
        return await self.repository.preview_geo_binding_current_delete(release_id)

    async def delete_geo_binding_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        return await self.repository.delete_geo_binding_current_exact(release_id, fingerprint, actor_id)

    async def preview_geo_base_current_delete(self, release_id: str) -> dict[str, Any]:
        return await self.repository.preview_geo_base_current_delete(release_id)

    async def delete_geo_base_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, Any]:
        return await self.repository.delete_geo_base_current_exact(release_id, fingerprint, actor_id)

    async def validate_record(self, record: dict[str, Any]) -> tuple[CatalogValidationIssue, ...]:
        return await self._issues(self._parse(record))

    async def list_consumer(self,catalog_type:str,**filters:Any)->dict[str,Any]:
        self._check_type(catalog_type)
        records=[r for r in await self.repository.list(catalog_type) if r["release"]["status"]=="PUBLISHED" and r["release"].get("schemaVersion")!="3.0.0"]
        for key,value in filters.items():
            if value is not None: records=[r for r in records if self._consumer_filter_matches(r,key,value)]
        return {"items":records,"selection":"EXPLICIT_REQUIRED"}

    async def select_tou_for_month(self, *, region_release_id: str, simulation_month: str, grid_area_release_id: str | None = None) -> dict[str, str]:
        return select_tou_for_month(
            await self.repository.list("tou-plans"),
            region_release_id=region_release_id,
            grid_area_release_id=grid_area_release_id,
            simulation_month=simulation_month,
        )

    async def select_price_area_effective(
        self,
        catalog_type: str,
        price_area_object_id: str,
        simulation_month: str,
        *,
        scope_type: str = "GLOBAL",
        owner_oem_id: str | None = None,
        user_category: str | None = None,
        user_type: str | None = None,
        city: str | None = None,
        grid_zone: str | None = None,
        voltage_level: str | None = None,
        billing_mode: str | None = None,
        capacity_band: str | None = None,
        price_component: str | None = None,
        tax_included: bool | None = None,
        country_code: str | None = None,
    ) -> dict[str, Any]:
        if catalog_type not in ("tou-plans", "proxy-tariffs"):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Only TOU and proxy tariff have price-area effective selection.", status_code=422)
        if catalog_type == "tou-plans":
            locale, missing_area = await self._price_area_locale(price_area_object_id, country_code)
            if missing_area:
                return {"status": "MISSING", "priceAreaObjectId": price_area_object_id,
                        "sourcePriceAreaObjectId": price_area_object_id,
                        "simulationMonth": simulation_month, "record": None, **locale}
            resolved_area_id, records, absences = await self.repository.get_tou_effective_snapshot(price_area_object_id)
        else:
            resolved_area_id = price_area_object_id
            records = await self.repository.list_published_price_area_records(catalog_type, resolved_area_id, simulation_month)
            absences = []
        if catalog_type == "proxy-tariffs" and records:
            source_area_ids = {record["data"].get("priceAreaObjectId") for record in records}
            if len(source_area_ids) == 1:
                resolved_area_id = next(iter(source_area_ids)) or price_area_object_id
        selection_area_id = price_area_object_id if catalog_type == "tou-plans" else resolved_area_id
        result = self._select_price_area_effective_from_records(
            records, catalog_type, selection_area_id, simulation_month,
            source_price_area_object_id=resolved_area_id, scope_type=scope_type,
            owner_oem_id=owner_oem_id, user_category=user_category, user_type=user_type, city=city,
            grid_zone=grid_zone, voltage_level=voltage_level, billing_mode=billing_mode,
            capacity_band=capacity_band, price_component=price_component, tax_included=tax_included,
            absences=absences,
            time_zone=locale.get("timeZone") if catalog_type == "tou-plans" else "Asia/Shanghai",
            country_code=country_code if catalog_type == "tou-plans" else None,
        )
        if catalog_type == "tou-plans":
            result["sourcePriceAreaObjectId"] = resolved_area_id
            result.update(locale)
        elif resolved_area_id != price_area_object_id:
            result["priceAreaObjectId"] = price_area_object_id
        return result

    async def select_residential_effective(self, *, country_code: str, price_area_object_id: str,
                                           business_month: str, voltage_kv: str, scheme_code: str | None = None, region_object_id: str | None = None, time_of_use: bool = False) -> dict[str, Any]:
        result=await self.select_residential_months(country_code=country_code,price_area_object_id=price_area_object_id,
            business_months=[business_month],scheme_code=scheme_code,voltage_kv=voltage_kv,region_object_id=region_object_id,time_of_use=time_of_use)
        return {k:v for k,v in result['months'][0].items() if k!='businessMonth'}

    async def select_residential_months(self, *, country_code: str, price_area_object_id: str,
                                      business_months: list[str], voltage_kv: str, scheme_code: str | None = None, region_object_id: str | None = None, time_of_use: bool = False) -> dict[str, Any]:
        from decimal import Decimal, InvalidOperation
        try:
            [require_month(month) for month in business_months]
            if not 1 <= len(business_months) <= 12: raise ValueError()
            UUID(price_area_object_id)
            if re.fullmatch(r'[A-Z]{2}', country_code) is None or (scheme_code is not None and re.fullmatch(r'[A-Z][A-Z0-9_]{1,63}', scheme_code) is None) or not isinstance(time_of_use,bool):
                raise ValueError()
            if re.fullmatch(r'[0-9]+(?:\.[0-9]+)?', voltage_kv) is None or not Decimal('0') <= Decimal(voltage_kv) < Decimal('1'):
                raise ValueError()
        except (ValueError, InvalidOperation):
            raise CatalogRuntimeError('SCHEMA_INVALID', 'Residential selection requires explicit month, scheme and voltage below 1 kV.', status_code=422) from None
        if (await self.repository.get_price_area_countries([price_area_object_id])).get(price_area_object_id) != country_code:
            raise CatalogRuntimeError('COUNTRY_SCOPE_CONFLICT', 'Price area does not belong to the selected country.', status_code=422)
        from .monthly_catalog import next_month
        records=await self.repository.list_scoped('retail-tou-tariffs',price_area_object_id=price_area_object_id,
            schema_version='2.0.0',from_month=min(business_months),to_month_exclusive=None if max(business_months)=='9999-12' else next_month(max(business_months)),
            statuses=('PUBLISHED',),scheme_code=scheme_code,include_trace=False)
        for record in records:self._parse(record)
        regions=[];bindings=[]
        if scheme_code is None:
            bindings=await self.repository.list_residential_geo_scopes(country_code)
            if region_object_id is not None and bindings and self.region_seats is not None:
                # A whole province or city uses the price of the county that its government sits in.
                region_object_id=(await self.region_seats(country_code)).get(region_object_id,region_object_id)
            if region_object_id is not None:
                snapshot=await self._geo_snapshot(country_code=country_code,selection_only=True)
                regions=[r for r in snapshot.records if r['release']['categoryCode']=='ADMIN_REGION']
        months=[]
        for month in business_months:
            matches=[record for record in records if record['data']['countryCode']==country_code
                and record['data']['effectiveFromMonth']<=month
                and (record['data']['effectiveToMonthExclusive'] is None or month<record['data']['effectiveToMonthExclusive'])]
            if scheme_code is None:
                from ..residential_tariff import select_automatic_residential
                selected=select_automatic_residential(matches,month,time_of_use=time_of_use,region_object_id=region_object_id,regions=regions,bindings=bindings)
                result={'businessMonth':month,**selected}
                if selected['status']=='RESOLVED' and selected['record']['data'].get('priceAreaReferences'):
                    from ..residential_tariff import residential_price_area_reference
                    result['priceAreaReference']=residential_price_area_reference(selected['record']['data'],month)
                months.append(result)
                continue
            if len(matches)>1:
                raise CatalogRuntimeError('CURRENT_FORMAL_VALUE_CONFLICT','Multiple residential results for the exact selection.',status_code=409)
            result={'businessMonth':month,'status':'RESOLVED' if matches else 'MISSING','record':residential_consumer_record(matches[0]) if matches else None}
            if matches and matches[0]['data'].get('priceAreaReferences'):
                from ..residential_tariff import residential_price_area_reference
                result['priceAreaReference']=residential_price_area_reference(matches[0]['data'],month)
            months.append(result)
        return {'months':months}

    async def select_retail_tou_effective(
        self, *, country_code: str, price_area_object_id: str, billing_period: str,
        use_purpose: str, voltage_band: str,
    ) -> dict[str, Any]:
        require_month(billing_period)
        if re.fullmatch(r"[A-Z]{2}", country_code) is None or any(
            re.fullmatch(r"[A-Z][A-Z0-9_]{1,63}", value) is None for value in (use_purpose, voltage_band)
        ):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Invalid retail TOU selection.", status_code=422)
        locale, missing_area = await self._price_area_locale(price_area_object_id, country_code)
        if missing_area:
            return {"contractVersion": "1.0.0", "countryCode": country_code,
                    "priceAreaObjectId": price_area_object_id, "billingPeriod": billing_period,
                    "usePurpose": use_purpose, "voltageBand": voltage_band,
                    "status": "MISSING", "record": None}
        matches = []
        from .monthly_catalog import next_month
        for record in await self.repository.list_scoped("retail-tou-tariffs",
                price_area_object_id=price_area_object_id,schema_version='1.0.0',
                from_month=billing_period,to_month_exclusive=None if billing_period=='9999-12' else next_month(billing_period),
                include_trace=False):
            release, data = record["release"], record["data"]
            if (release["scopeType"], release.get("ownerOemId")) == ("GLOBAL", None) and (
                data.get("countryCode"), data.get("priceAreaObjectId"), data.get("billingPeriod"),
                data.get("usePurpose"), data.get("voltageBand")
            ) == (country_code, price_area_object_id, billing_period, use_purpose, voltage_band):
                matches.append(record)
        try:
            selection = select_month(matches, billing_period)
        except CatalogRuntimeError as error:
            if error.code != "AMBIGUOUS_EFFECTIVE_RELEASE":
                raise
            selection = {"status": "AMBIGUOUS_MATCH", "record": None}
        return {"contractVersion": "1.0.0", "countryCode": country_code,
                "priceAreaObjectId": price_area_object_id, "billingPeriod": billing_period,
                "usePurpose": use_purpose, "voltageBand": voltage_band, **selection}

    async def list_published_tariff_year(self, price_area_object_id: str, year: int) -> dict[str, Any]:
        records = await self.repository.list_published_price_area_year_records(price_area_object_id, year)
        grouped: dict[tuple[Any, ...], list[dict[str, Any]]] = {}
        for record in records:
            release, data = record["release"], record["data"]
            month = data.get("billingPeriod")
            if not isinstance(month, str) or not month.startswith(f"{year:04d}-"):
                continue
            if (release["scopeType"], release.get("ownerOemId")) != ("GLOBAL", None):
                continue
            grouped.setdefault(business_key(record), []).append(record)
        items, stopped = [], []
        for choices in grouped.values():
            selection = select_month(choices, choices[0]["data"]["billingPeriod"])
            if selection["status"] == "RESOLVED":
                items.append(selection["record"])
            elif selection["status"] == "STOPPED":
                # One formal value per key and month: select_month rejects overlaps.
                stopped.extend(choices)
        for values in (items, stopped):
            values.sort(key=lambda record: (
                record["data"]["billingPeriod"],
                *(str(record["data"].get(field) or "") for field in
                  ("userCategory", "userType", "voltageLevel", "billingMode")),
                record["release"]["objectId"],
            ))
        return {"priceAreaObjectId": price_area_object_id, "year": year, "items": items, "stoppedItems": stopped}

    async def read_current_tariff_range(
        self, price_area_object_id: str, *, country_code: str,
        business_month: str | None = None, year: int | None = None,
        latest_valid_month: bool = False,
        scope_type: str = "GLOBAL", owner_oem_id: str | None = None,
        user_category: str | None = None, user_type: str | None = None,
        voltage_level: str | None = None, billing_mode: str | None = None,
        price_component: str | None = None, tax_included: bool | None = None,
        catalog_type: str = 'proxy-tariffs', use_purpose: str | None = None, voltage_band: str | None = None,
    ) -> dict[str, Any]:
        """Bounded READ collection, with the same key/month selector as exact READ.

        A collection is not an implicit choice. Stopped/pending keys and formal
        conflicts retain their original semantics; candidates never leak here.
        """
        if (catalog_type not in ('proxy-tariffs','retail-tou-tariffs')
                or sum((business_month is not None, year is not None, latest_valid_month)) != 1
                or (year is not None and not 1 <= year <= 9998)
                or (latest_valid_month and catalog_type != 'proxy-tariffs')):
            raise CatalogRuntimeError("SCHEMA_INVALID", "Choose one business month, year or explicit latest month.", status_code=422)
        months = ([require_month(business_month)] if business_month is not None
                  else [] if latest_valid_month else [f"{year:04d}-{m:02d}" for m in range(1, 13)])
        actual = (await self.repository.get_price_area_countries([price_area_object_id])).get(price_area_object_id)
        if actual is not None and actual != country_code:
            raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "Price area does not belong to the selected country.", status_code=409)
        dimensions = dict(user_category=user_category, user_type=user_type,
                          voltage_level=voltage_level, billing_mode=billing_mode,
                          price_component=price_component, tax_included=tax_included)
        fields = {"userCategory": user_category, "userType": user_type,
                  "voltageLevel": voltage_level, "billingMode": billing_mode,
                  "priceComponent": price_component, "taxIncluded": tax_included}
        if catalog_type=='retail-tou-tariffs':fields={'usePurpose':use_purpose,'voltageBand':voltage_band}
        records = ([] if actual is None else await self.repository.list_scoped(
            catalog_type, price_area_object_id=price_area_object_id,
            **({'schema_version':'1.0.0'} if catalog_type=='retail-tou-tariffs' else {}),
            **({'latest_valid_month':True, 'tariff_dimensions':{key:value for key,value in fields.items() if value is not None}}
               if latest_valid_month else {}),
            from_month=months[0] if months else None,
            to_month_exclusive=next_month(months[-1]) if months else None,
            scope_type=scope_type, owner_oem_id=owner_oem_id,
            statuses=("PUBLISHED", "INACTIVE"), include_trace=False))
        if latest_valid_month:
            # The repository filters the explicit business classification before
            # selecting the newest month. Missing tier prices never trigger fallback.
            latest = max((require_month(row['data']['billingPeriod']) for row in records), default=None)
            if latest is None:
                return {'countryCode':country_code,'priceAreaObjectId':price_area_object_id,
                        'simulationMonth':None,'latestValidMonth':True,'selection':'EXPLICIT_REQUIRED','items':[]}
            months = [latest]
        grouped: dict[tuple[Any, ...], list[dict[str, Any]]] = {}
        for record in records:
            if any(value is not None and record["data"].get(field) != value for field, value in fields.items()):
                continue
            grouped.setdefault(business_key(record), []).append(record)
        output = []
        for month in months:
            items = []
            for key in sorted(grouped, key=lambda value: tuple(str(part or "") for part in value)):
                choices = grouped[key]
                if choices[0]["data"].get("billingPeriod") != month:
                    continue
                if catalog_type=='retail-tou-tariffs':
                    item={'contractVersion':'1.0.0','countryCode':country_code,'priceAreaObjectId':price_area_object_id,
                          'billingPeriod':month,**{field:choices[0]['data'][field] for field in fields},**select_month(choices,month)}
                else:item = self._select_price_area_effective_from_records(
                    choices, "proxy-tariffs", price_area_object_id, month,
                    scope_type=scope_type, owner_oem_id=owner_oem_id,
                    country_code=country_code, **dimensions)
                item["dimensions"] = {field: choices[0]["data"].get(field) for field in fields}
                items.append(item)
            output.append({"simulationMonth": month, "priceAreaObjectId": price_area_object_id,
                           "countryCode": country_code, "selection": "EXPLICIT_REQUIRED", "items": items})
        if latest_valid_month:
            return {**output[0], 'latestValidMonth':True}
        return output[0] if business_month is not None else {
            "countryCode": country_code, "priceAreaObjectId": price_area_object_id, "year": year, "months": output}

    def _select_price_area_effective_from_records(
        self,
        records: list[dict[str, Any]],
        catalog_type: str,
        price_area_object_id: str,
        simulation_month: str,
        *,
        scope_type: str = "GLOBAL",
        owner_oem_id: str | None = None,
        user_category: str | None = None,
        user_type: str | None = None,
        city: str | None = None,
        grid_zone: str | None = None,
        voltage_level: str | None = None,
        billing_mode: str | None = None,
        capacity_band: str | None = None,
        price_component: str | None = None,
        tax_included: bool | None = None,
        absences: list[dict[str, Any]] | tuple[()] = (),
        source_price_area_object_id: str | None = None,
        time_zone: str | None = "Asia/Shanghai",
        country_code: str | None = None,
    ) -> dict[str, Any]:
        # Legacy metadata parameters remain accepted at the API boundary, but
        # only normalized business boundaries participate in current selection.
        source_area_id = source_price_area_object_id or price_area_object_id
        matches = []
        for record in records:
            release, data = record["release"], record["data"]
            if (release["scopeType"], release.get("ownerOemId")) != (scope_type, owner_oem_id):
                continue
            expected_area = source_area_id if catalog_type == "tou-plans" else price_area_object_id
            if data.get("priceAreaObjectId") != expected_area:
                continue
            if catalog_type == "proxy-tariffs":
                dimensions = {"userCategory": user_category, "userType": user_type,
                              "voltageLevel": voltage_level, "billingMode": billing_mode,
                              "priceComponent": price_component, "taxIncluded": tax_included}
                if data.get("billingPeriod") != simulation_month or any(
                    value is not None and data.get(key) != value for key, value in dimensions.items()
                ):
                    continue
            matches.append(record)
        selection = select_month(matches, simulation_month)
        selected = selection["record"]
        result = {**selection, "priceAreaObjectId": price_area_object_id,
                  "simulationMonth": simulation_month}
        if catalog_type == "tou-plans" and selected is not None:
            # Importers alone handle old payload shapes; no schema-specific
            # choice or enterprise-dimension override belongs in this selector.
            result["matchType"] = "AREA_DEFAULT"
            result["sourceIssues"] = source_issues(selected["release"].get("sourceRefs", []))
            if any(source.get("sourceTypeCode") == "APPROVED_BASE_TABLE"
                   for source in selected["release"].get("sourceRefs", [])):
                result.update(dataScope="STANDARD_DAY_BASE", notes=["SPECIAL_DAY_RULES_NOT_CALCULATED"])
        if catalog_type == "proxy-tariffs" and selected is not None and selected["data"].get("pendingAgencyPriceText"):
            result.update(status="UNRESOLVED", reason="AGENCY_PURCHASE_PRICE_PENDING")
        return result

    async def select_tou_effective_months(self, price_area_object_id: str, year: int, *, country_code: str,
                                          scope_type: str = "GLOBAL", owner_oem_id: str | None = None) -> dict[str, Any]:
        """The twelve answers of `select_price_area_effective` for one year, from one read."""
        months = [f"{year:04d}-{month:02d}" for month in range(1, 13)]
        locale, missing_area = await self._price_area_locale(price_area_object_id, country_code)
        if missing_area:
            items = [{"status": "MISSING", "record": None, "simulationMonth": month} for month in months]
            source_area_id = price_area_object_id
        else:
            source_area_id, records, absences = await self.repository.get_tou_effective_snapshot(price_area_object_id)
            items = [self._select_price_area_effective_from_records(
                records, "tou-plans", price_area_object_id, month, source_price_area_object_id=source_area_id,
                scope_type=scope_type, owner_oem_id=owner_oem_id, absences=absences,
                time_zone=locale.get("timeZone"), country_code=country_code) for month in months]
        return {"priceAreaObjectId": price_area_object_id, "year": year, **locale,
                "months": [{**item, "priceAreaObjectId": price_area_object_id, "sourcePriceAreaObjectId": source_area_id, **locale}
                           for item in items]}

    async def select_tou_effective_year(
        self,
        price_area_object_id: str,
        year: int,
        *,
        scope_type: str = "GLOBAL",
        owner_oem_id: str | None = None,
        user_category: str | None = None,
        user_type: str | None = None,
        billing_mode: str | None = None,
        voltage_level: str | None = None,
        city: str | None = None,
        country_code: str | None = None,
    ) -> dict[str, Any]:
        if year < 1 or year > 9999:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Year must be between 0001 and 9999.", status_code=422)
        locale, missing_area = await self._price_area_locale(price_area_object_id, country_code)
        source_area_id, records, absences = ((price_area_object_id, [], []) if missing_area
            else await self.repository.get_tou_effective_snapshot(price_area_object_id))
        months: list[dict[str, Any]] = []
        for month in range(1, 13):
            simulation_month = f"{year:04d}-{month:02d}"
            result = self._select_price_area_effective_from_records(
                records, "tou-plans", price_area_object_id, simulation_month,
                source_price_area_object_id=source_area_id, scope_type=scope_type,
                owner_oem_id=owner_oem_id, user_category=user_category, user_type=user_type,
                billing_mode=billing_mode, voltage_level=voltage_level, city=city,
                absences=absences,
                time_zone=locale.get("timeZone"), country_code=country_code,
            )
            record = result["record"]
            release = record["release"] if record is not None else None
            sources = release.get("sourceRefs", []) if release is not None else []
            source_version = next((source["version"] for source in sources if source.get("version")), None)
            valid_from = release["validFrom"] if release is not None else None
            months.append({
                "simulationMonth": simulation_month,
                "status": result["status"],
                "matchType": result.get("matchType"),
                "releaseId": release["releaseId"] if release is not None else None,
                "sourceVersion": source_version,
                "sourceIssues": source_issues(sources),
                "effectiveMonth": release.get("businessMonth") if release else None,
                "validFrom": valid_from,
                "publishedAt": release.get("publishedAt") if release is not None else None,
                "periods": [period for period in record["data"]["periods"] if period["month"] == month] if record is not None and result["status"] == "RESOLVED" else [],
                **({"dataScope": result["dataScope"]} if "dataScope" in result else {}),
            })
        return {"priceAreaObjectId": price_area_object_id, "sourcePriceAreaObjectId": source_area_id,
                **locale,
                "year": year, "months": months}

    def _geo_available_areas(self, records, country, month, scope, owner, catalog_type):
        # TOU uses formal GEO; proxy retains exact-month price availability.
        # A non-None set preserves the established parent-inheritance semantics.
        if country == "CN" and month is not None and catalog_type == "tou-plans":
            return {row["release"]["objectId"] for row in records["priceAreas"]}
        return (None if self.repository.price_availability is None or month is None
                else self.repository.price_availability.get((month, scope, owner), set()))

    async def resolve_price_area_navigation(self, **selection) -> dict[str, Any]:
        """Opt-in Admin navigation, from the resolver's same monthly snapshot.

        Names are labels only. A linked city is admitted by the existing domain
        resolver with the exact area, never by source text or guessed geography.
        """
        from .geo_read import GeoReadSnapshot, geo_resolution_records, scope_geo_records
        from .monthly_catalog import geo_month_selection_records
        country, province = selection['country_code'], selection['province_object_id']
        month = require_month(selection['business_month'])
        if not isinstance(self.repository, GeoReadSnapshot):
            snapshot = await self._geo_snapshot(country_code=country, selection_only=not selection.get('include_selection_record', False),include_price_availability=selection.get('catalog_type', 'proxy-tariffs') != 'tou-plans',include_unpriced_months=selection.get('catalog_type', 'proxy-tariffs') == 'proxy-tariffs-maintenance',
                region_object_ids=[v for v in (province,selection.get('city_object_id'),selection.get('county_object_id')) if v], price_area_object_ids=[selection['requested_price_area_object_id']]
                if selection.get('requested_price_area_object_id') else [])
            return await CatalogService(snapshot).resolve_price_area_navigation(**selection)
        result = await self.resolve_price_area(**selection)
        navigation = dict(countryCode=country, businessMonth=month, provinceObjectId=province, priceAreas=[])
        if result['status'] in ('MISSING', 'STOPPED', 'INCOMPATIBLE_ADMIN_PATH'):
            return {**result, 'navigation': navigation}
        options = await self.list_published_geo_options(country, month+'-01T00:00:00Z',
            business_month=month, _region_scope=(province,))
        regions = {r['regionObjectId']: r for r in options['regions']}
        cities = [r for r in options['regions'] if r['level'] == 'CITY' and r['parentRegionObjectId'] == province]
        scope = selection.get('scope_type', 'GLOBAL'); owner = selection.get('owner_oem_id')
        projected = geo_month_selection_records(self.repository.scoped_records(country,
            (province,), scope_type=scope, owner_oem_id=owner, preserve_region_ids=tuple(
                v for v in (selection.get('city_object_id'), selection.get('county_object_id')) if v)), month)
        navigation_region_ids = list(dict.fromkeys([province, *(c['regionObjectId'] for c in cities),
            *(v for v in (selection.get('city_object_id'),selection.get('county_object_id')) if v)]))
        records = geo_resolution_records(projected, navigation_region_ids, selection.get('grid_area_object_id'))
        possible_cities: dict[str, set[str]] = {}
        all_city_ids = {c['regionObjectId'] for c in cities}
        for binding in records['bindings']:
            data = binding['data']; region_id = data['regionObjectId']; seen = set()
            possible = possible_cities.setdefault(data['priceAreaObjectId'], set())
            if region_id == province:
                possible.update(all_city_ids)
            while region_id in regions and region_id not in seen:
                seen.add(region_id)
                if region_id in all_city_ids:
                    possible.add(region_id); break
                region_id = regions[region_id]['parentRegionObjectId']
        match_cache = {}
        def matches(area, city, county=None):
            key = (area, city, county)
            if key in match_cache:
                return match_cache[key]
            match = resolve_actual_price_area(province_object_id=province, city_object_id=city,
                county_object_id=county, grid_area_object_id=selection.get('grid_area_object_id'),
                effective_at=month+'-01T00:00:00Z', business_month=month, scope_type=scope, owner_oem_id=owner,
                requested_price_area_object_id=area, admin_regions=records['adminRegions'],
                price_areas=records['priceAreas'], bindings=records['bindings'], absences=self.repository.absences,
                grid_areas=records['gridAreas'], region_grid_bindings=records['regionGridBindings'],
                available_price_area_object_ids=self._geo_available_areas(records,country,month,scope,owner,selection.get('catalog_type','proxy-tariffs')))
            match_cache[key] = match['status'] == 'RESOLVED' and match['priceAreaObjectId'] == area
            return match_cache[key]
        for area in options['priceAreas']:
            identity = area['priceAreaObjectId']
            linked = [dict(objectId=c['regionObjectId'], regionCode=c['regionCode'], label=c['displayName'],
                           provinceObjectId=province, provinceCode=regions[province]['regionCode'])
                      for c in cities if c['regionObjectId'] in possible_cities.get(identity,set())
                      and matches(identity, c['regionObjectId'])]
            if linked or matches(identity, None):
                navigation['priceAreas'].append(dict(objectId=identity, label=area['displayName'], cities=linked,
                    compatible=matches(identity, selection.get('city_object_id'), selection.get('county_object_id'))))
        return {**result, 'navigation': navigation}

    async def resolve_price_area_month(self, *, include_navigation: bool = False, **selection) -> dict[str, Any]:
        """One month's area, kept until the next publication."""
        result = await self._price_area_month(include_navigation=include_navigation, **selection)
        if result['status'] != 'AMBIGUOUS_MATCH' or include_navigation:
            return result
        seat = await self._seat_selection(selection)
        return result if seat is None else self._as_selected(await self._price_area_month(**seat))

    async def _seat_selection(self, selection: dict[str, Any]) -> dict[str, Any] | None:
        """The same question for the county of the government seat.

        A province or city with several price areas uses the one of its seat, as
        the region rule says for all data. Price maintenance needs the exact area
        and is never given a default.
        """
        selected = selection.get('city_object_id') or selection['province_object_id']
        if (self.region_seats is None or selection.get('county_object_id') or selection.get('requested_price_area_object_id')
                or selection.get('catalog_type') == 'proxy-tariffs-maintenance'):
            return None
        county = (await self.region_seats(selection['country_code'])).get(selected)
        if county is None:
            return None
        options = await self.list_published_geo_options(selection['country_code'], '0001-01-01T00:00:00Z', metadata_only=True)
        city = next((row['parentRegionObjectId'] for row in options['regions'] if row['regionObjectId'] == county), None)
        return None if city is None else {**selection, 'city_object_id': city, 'county_object_id': county}

    async def price_book(self, year: int, encode: Callable[[dict[str, Any]], Any], *, country_code: str, province_object_id: str,
                         city_object_id: str | None = None, county_object_id: str | None = None,
                         scope_type: str = 'GLOBAL', owner_oem_id: str | None = None) -> Any:
        """Everything that a price page shows for one place and year, as one answer.

        The parts are the answers of the separate reads, unchanged: the price area of every
        month, then the periods and prices of those areas. `encode` turns them into the form
        that is sent, which is kept until the next publication.
        """
        place = dict(country_code=country_code, province_object_id=province_object_id, city_object_id=city_object_id,
                     county_object_id=county_object_id, scope_type=scope_type, owner_oem_id=owner_oem_id)

        async def compute():
            return encode(await self._read_price_book(year, **place))
        if not self.keeps_published_reads():
            return await compute()
        return await self._price_books.get((year, tuple(sorted(place.items()))), compute)

    async def _read_price_book(self, year: int, *, country_code: str, scope_type: str, owner_oem_id: str | None, **place) -> dict[str, Any]:
        months = [f'{year:04d}-{month:02d}' for month in range(1, 13)]
        scope = dict(country_code=country_code, scope_type=scope_type, owner_oem_id=owner_oem_id)
        bindings, areas = {}, {}
        for catalog_type in ('tou-plans', 'proxy-tariffs'):
            bindings[catalog_type] = await self.resolve_price_area_months(
                months, include_selection_record=True, catalog_type=catalog_type, grid_area_object_id=None,
                requested_price_area_object_id=None, **place, **scope)
            areas[catalog_type] = sorted({row['priceAreaObjectId'] for row in bindings[catalog_type]['months'] if row['status'] == 'RESOLVED'})
        return {'countryCode': country_code, 'year': year, 'bindings': bindings,
                'periods': [await self.select_tou_effective_months(area, year, **scope) for area in areas['tou-plans']],
                'prices': [{'priceAreaObjectId': area, **await self.read_current_tariff_range(area, year=year, **scope)}
                           for area in areas['proxy-tariffs']]}

    @staticmethod
    def _as_selected(result: dict[str, Any]) -> dict[str, Any]:
        # The seat only decides the area; it is not a place that the user picked.
        return {**result, 'cityReleaseId': None, 'countyReleaseId': None}

    async def _price_area_month(self, *, include_navigation: bool = False, **selection) -> dict[str, Any]:
        resolver = self.resolve_price_area_navigation if include_navigation else self.resolve_price_area
        if not self.keeps_published_reads():
            return await resolver(**selection)
        return dict(await self._price_areas.get(
            (include_navigation, tuple(sorted(selection.items()))), lambda: resolver(**selection)))

    async def resolve_price_area(
        self,
        *,
        country_code: str | None = None,
        province_object_id: str,
        city_object_id: str | None,
        county_object_id: str | None,
        grid_area_object_id: str | None,
        effective_at: str,
        business_month: str | None = None,
        requested_price_area_object_id: str | None = None,
        scope_type: str = "GLOBAL",
        owner_oem_id: str | None = None,
        catalog_type: str = "proxy-tariffs",
        include_selection_record: bool = False,
    ) -> dict[str, str | None]:
        from .geo_read import GeoReadSnapshot
        if not isinstance(self.repository, GeoReadSnapshot):
            # A business selection consumes the exact binding and its real source
            # references; the metadata-only snapshot intentionally omits those.
            reader = CatalogService(await self._geo_snapshot(country_code=country_code,selection_only=not include_selection_record,include_price_availability=catalog_type != "tou-plans",include_unpriced_months=catalog_type == "proxy-tariffs-maintenance",
                region_object_ids=[v for v in (province_object_id,city_object_id,county_object_id) if v],
                price_area_object_ids=[requested_price_area_object_id] if requested_price_area_object_id else []))
            return await reader.resolve_price_area(country_code=country_code,
                province_object_id=province_object_id, city_object_id=city_object_id, county_object_id=county_object_id,
                grid_area_object_id=grid_area_object_id, effective_at=effective_at, business_month=business_month,
                requested_price_area_object_id=requested_price_area_object_id, scope_type=scope_type, owner_oem_id=owner_oem_id, catalog_type=catalog_type, include_selection_record=include_selection_record)
        if country_code is None:
            raise CatalogRuntimeError("COUNTRY_REQUIRED", "Country must be selected for a price-area request.", status_code=422)
        if business_month is not None:
            from .monthly_catalog import require_month
            effective_at=f'{require_month(business_month)}-01T00:00:00Z'
        def missing_result():
            result={"status":"MISSING","provinceReleaseId":None,"cityReleaseId":None,
                    "countyReleaseId":None,"priceAreaObjectId":None,"priceAreaReleaseId":None,
                    "origin":None,"bindingReleaseId":None}
            if include_selection_record:
                result.update(projection='business-1',countryCode=country_code,simulationMonth=business_month,record=None)
            return result
        region_scope = tuple(value for value in (province_object_id, city_object_id, county_object_id) if value is not None)
        options = await self.list_published_geo_options(country_code, effective_at, business_month=business_month, _region_scope=region_scope)
        allowed_regions = {item["regionObjectId"] for item in options["regions"]}
        allowed_areas = {item["priceAreaObjectId"] for item in options["priceAreas"]}
        # A stopped identity is intentionally absent from current UI options,
        # but a caller holding that exact identity must receive STOPPED rather
        # than a false cross-country error. Deleted identities stay disallowed.
        missing_regions = {value for value in (province_object_id, city_object_id, county_object_id)
                           if value is not None and value not in allowed_regions}
        missing_areas = ({requested_price_area_object_id} - allowed_areas
                         if requested_price_area_object_id is not None else set())
        if missing_regions or missing_areas:
            gaps = await self.repository.list_geo_current_absences(effective_at)
            stopped_keys = {(gap["categoryCode"], gap.get("regionCode") or gap.get("priceAreaCode"))
                            for gap in gaps if gap.get("reason") == "STOPPED"
                            and gap.get("scopeType") == scope_type
                            and gap.get("ownerOemId") == owner_oem_id}
            records = await self.repository.list("geo-grid")
            for item in records:
                release, data = item["release"], item["data"]
                object_id, category = release["objectId"], release["categoryCode"]
                if (object_id in missing_regions and category == "ADMIN_REGION"
                        and (category, data.get("regionCode")) in stopped_keys
                        and await self.repository.get_region_country_code(object_id) == country_code):
                    allowed_regions.add(object_id)
                if (object_id in missing_areas and category == "PRICE_AREA"
                        and (category, data.get("priceAreaCode")) in stopped_keys):
                    area_countries = await self.repository.get_price_area_countries()
                    if area_countries.get(object_id) == country_code:
                        allowed_areas.add(object_id)
        for region_id in missing_regions - allowed_regions:
            actual_country = await self.repository.get_region_country_code(region_id)
            if actual_country is None or (business_month is not None and actual_country == country_code):
                return missing_result()
        if (requested_price_area_object_id is not None
                and requested_price_area_object_id not in allowed_areas
                and not missing_regions):
            area_countries = await self.repository.get_price_area_countries()
            if requested_price_area_object_id not in area_countries or (business_month is not None and area_countries.get(requested_price_area_object_id) == country_code):
                return missing_result()
        if (province_object_id not in allowed_regions
                or any(region_id not in allowed_regions for region_id in (city_object_id, county_object_id) if region_id is not None)
                or (requested_price_area_object_id is not None and requested_price_area_object_id not in allowed_areas)):
            raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "Administrative region and actual price area must belong to the selected country.", status_code=409)
        region_ids = [value for value in (province_object_id, city_object_id, county_object_id) if value is not None]
        records = await self.repository.get_price_area_resolution_records(region_ids, grid_area_object_id)
        if business_month is not None:
            from .monthly_catalog import geo_month_selection_records
            from .geo_read import scope_geo_records
            combined = scope_geo_records([r for key, rows in records.items() if key != 'absences' for r in rows],
                                         country_code, region_scope, scope_type=scope_type, owner_oem_id=owner_oem_id)
            projected = {r['release']['releaseId']: r for r in geo_month_selection_records(combined, business_month)}
            records = {key: [projected[r['release']['releaseId']] for r in rows if r['release']['releaseId'] in projected]
                       if key != 'absences' else rows for key, rows in records.items()}
        result = resolve_actual_price_area(
            province_object_id=province_object_id,
            city_object_id=city_object_id,
            county_object_id=county_object_id,
            grid_area_object_id=grid_area_object_id,
            effective_at=effective_at,
            admin_regions=records["adminRegions"],
            price_areas=records["priceAreas"],
            bindings=records["bindings"],
            absences=records["absences"],
            grid_areas=records["gridAreas"],
            region_grid_bindings=records["regionGridBindings"],
            requested_price_area_object_id=requested_price_area_object_id,
            scope_type=scope_type,
            owner_oem_id=owner_oem_id,
            business_month=business_month,
            available_price_area_object_ids=self._geo_available_areas(records,country_code,business_month,scope_type,owner_oem_id,catalog_type),
        )
        if result.get("priceAreaObjectId") is not None and result["priceAreaObjectId"] not in allowed_areas:
            raise CatalogRuntimeError("COUNTRY_SCOPE_CONFLICT", "Resolved price area belongs to another country.", status_code=409)
        if include_selection_record:
            # Read the exact binding already selected in this immutable snapshot;
            # never reload by object ID and silently choose another revision.
            from ..catalog_distribution.projection import project_record
            record=None
            if result['status']=='RESOLVED':
                selected=[r for r in records['bindings'] if r['release']['releaseId']==result.get('bindingReleaseId')]
                if len(selected)!=1:
                    raise CatalogRuntimeError('GEO_SELECTED_RECORD_UNAVAILABLE','Resolved binding is not present in the selection snapshot.',status_code=409)
                record=project_record(selected[0])
            result={**result,'projection':'business-1','countryCode':country_code,'simulationMonth':business_month,'record':record}
        return result

    async def resolve_price_area_months(self, business_months: list[str], *, include_navigation: bool = False, **selection) -> dict[str, Any]:
        result = await self._price_area_months(business_months, include_navigation=include_navigation, **selection)
        if include_navigation or all(row['status'] != 'AMBIGUOUS_MATCH' for row in result['months']):
            return result
        seat = await self._seat_selection(selection)
        if seat is None:
            return result
        seated = (await self._price_area_months(business_months, **seat))['months']
        return {**result, 'months': [self._as_selected(other) if row['status'] == 'AMBIGUOUS_MATCH' else row
                                     for row, other in zip(result['months'], seated)]}

    async def _price_area_months(self, business_months: list[str], *, include_navigation: bool = False, **selection) -> dict[str, Any]:
        def resolve():
            return self._resolve_price_area_months(business_months, include_navigation=include_navigation, **selection)
        if not self.keeps_published_reads():
            return await resolve()
        shared = await self._price_areas.get(
            (tuple(business_months), include_navigation, tuple(sorted(selection.items()))), resolve)
        return {**shared, 'months': list(shared['months'])}

    async def _resolve_price_area_months(self, business_months: list[str], *, include_navigation: bool = False, **selection) -> dict[str, Any]:
        from .geo_read import resolution_month_groups
        snapshot = await self._geo_snapshot(country_code=selection.get('country_code'),selection_only=not selection.get('include_selection_record', False),include_price_availability=selection.get('catalog_type','proxy-tariffs') != 'tou-plans',include_unpriced_months=selection.get('catalog_type','proxy-tariffs') == 'proxy-tariffs-maintenance',
            region_object_ids=[selection[k] for k in ('province_object_id','city_object_id','county_object_id') if selection.get(k)],
            price_area_object_ids=[selection['requested_price_area_object_id']] if selection.get('requested_price_area_object_id') else [])
        reader = CatalogService(snapshot)
        groups = resolution_month_groups(snapshot.records, snapshot.absences, business_months)
        resolved, months = {}, []
        for month, group in zip(business_months, groups):
            # Navigation includes an explicit month even when GEO intervals match.
            if include_navigation or snapshot.price_availability is not None or selection.get('include_selection_record'):
                group = (group, month)
            if group not in resolved:
                resolver = reader.resolve_price_area_navigation if include_navigation else reader.resolve_price_area
                resolved[group] = await resolver(
                    **selection, business_month=month, effective_at=f'{month}-01T00:00:00Z')
            months.append({'businessMonth': month, **resolved[group]})
        return {'countryCode': selection['country_code'], 'months': months}

    async def preview_province_price_area_baseline(self) -> dict[str, Any]:
        records = (await self.list_admin("geo-grid"))["items"]
        current_instant = datetime.now(timezone.utc)
        def effective_now(release: dict[str, Any]) -> bool:
            start, end = _instant(release.get("validFrom")), _instant(release.get("validTo"))
            return (start is None or start <= current_instant) and (end is None or current_instant < end)
        provinces: dict[str, dict[str, Any]] = {}
        by_object: dict[str, list[dict[str, Any]]] = {}
        published_area_code_identity: dict[str, set[str]] = {}
        for record in records:
            release = record["release"]
            by_object.setdefault(release["objectId"], []).append(record)
            if release["categoryCode"] == "PRICE_AREA" and release["status"] == "PUBLISHED" and effective_now(release):
                published_area_code_identity.setdefault(str(record["data"].get("priceAreaCode")), set()).add(release["objectId"])
            if release["categoryCode"] != "ADMIN_REGION" or release["status"] not in ("PUBLISHED", "INACTIVE") or release["scopeType"] != "GLOBAL" or record["data"].get("level") != "PROVINCE":
                continue
            current = provinces.get(release["objectId"])
            if current is None or release["version"] > current["release"]["version"]:
                provinces[release["objectId"]] = record
        items: list[dict[str, Any]] = []
        for province in sorted(provinces.values(), key=lambda item: item["data"]["regionCode"]):
            if province["release"]["status"] != "PUBLISHED" or province["data"].get("active") is not True:
                continue
            province_id = province["release"]["objectId"]
            code = province["data"]["regionCode"]
            match = re.fullmatch(r"CN_P_([0-9]{2,6})", code)
            area_id = str(uuid5(NAMESPACE_URL, f"yhcpower:province-price-area:{province_id}"))
            binding_id = str(uuid5(NAMESPACE_URL, f"yhcpower:province-price-area-binding:{province_id}"))
            area_records = by_object.get(area_id, [])
            binding_records = by_object.get(binding_id, [])
            latest_area = max((r for r in area_records if r["release"]["status"] in ("PUBLISHED", "INACTIVE") and effective_now(r["release"])), key=lambda r: r["release"]["version"], default=None)
            latest_binding = max((r for r in binding_records if r["release"]["status"] in ("PUBLISHED", "INACTIVE") and effective_now(r["release"])), key=lambda r: r["release"]["version"], default=None)
            published_area = latest_area if latest_area is not None and latest_area["release"]["status"] == "PUBLISHED" else None
            published_binding = latest_binding if latest_binding is not None and latest_binding["release"]["status"] == "PUBLISHED" else None
            area_code = None if match is None else f"PA_PROVINCE_{match.group(1)}"
            if match is None or (published_area_code_identity.get(area_code, set()) - {area_id}):
                status = "CONFLICT"
            elif not area_records and not binding_records:
                status = "PENDING"
            elif published_area is not None and published_binding is not None and published_area["release"]["categoryCode"] == "PRICE_AREA" and published_area["data"].get("priceAreaCode") == area_code and published_binding["release"]["categoryCode"] == "REGION_PRICE_AREA_BINDING" and published_binding["release"].get("schemaVersion") == "2.0.0" and published_binding["data"].get("regionObjectId") == province_id and published_binding["data"].get("priceAreaObjectId") == area_id:
                status = "PUBLISHED"
            else:
                status = "CONFLICT"
            items.append({"provinceObjectId": province_id, "provinceReleaseId": province["release"]["releaseId"], "provinceValidFrom": province["release"]["validFrom"], "provinceCode": code, "provinceName": province["data"]["displayName"], "priceAreaObjectId": area_id, "priceAreaCode": area_code, "bindingObjectId": binding_id, "status": status})
        fingerprint = sha256(json.dumps(items, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()
        return {"fingerprint": fingerprint, "provinceCount": len(items), "pendingCount": sum(item["status"] == "PENDING" for item in items), "publishedCount": sum(item["status"] == "PUBLISHED" for item in items), "conflictCount": sum(item["status"] == "CONFLICT" for item in items), "items": items}

    async def publish_province_price_area_baseline(self, fingerprint: str, actor_id: str) -> dict[str, Any]:
        preview = await self.preview_province_price_area_baseline()
        if preview["fingerprint"] != fingerprint:
            raise CatalogRuntimeError("VERSION_CONFLICT", "Province baseline changed since preview; reload before confirmation.", status_code=409)
        if preview["conflictCount"]:
            raise CatalogRuntimeError("PRICE_AREA_IDENTITY_CONFLICT", "Conflicting price-area identities require correction before batch publication.", status_code=409)
        now = _now()
        records: list[dict[str, Any]] = []
        pending = [item for item in preview["items"] if item["status"] == "PENDING"]
        for item in pending:
            source = [{"sourceId": str(uuid4()), "sourceTypeCode": "ADMIN_CONFIRMED", "locator": f"admin://province-price-area-baseline/{item['provinceCode']}"}]
            for category, object_id, version, data in (
                ("PRICE_AREA", item["priceAreaObjectId"], "1.0.0", {"priceAreaCode": item["priceAreaCode"], "displayName": f"{item['provinceName']}默认电价区域"}),
                ("REGION_PRICE_AREA_BINDING", item["bindingObjectId"], "2.0.0", {"regionObjectId": item["provinceObjectId"], "gridAreaObjectId": None, "priceAreaObjectId": item["priceAreaObjectId"], "coverageType": "PROVINCE_DEFAULT", "isDefault": True}),
            ):
                record = {"release": {"contractVersion": "1.0.0", "categoryCode": category, "objectId": object_id, "releaseId": str(uuid4()), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "validFrom": "2022-12-31T16:00:00Z", "validTo": None, "sourceRefs": source, "createdAt": now, "createdBy": str(UUID(actor_id)), "publishedAt": now, "publishedBy": str(UUID(actor_id)), "schemaVersion": version}, "data": data}
                self._parse(record)
                records.append(record)
        await self.repository.publish_province_price_area_baseline(records, [item["provinceReleaseId"] for item in preview["items"]])
        return {"provinceCount": preview["provinceCount"], "publishedProvinceCount": len(pending), "releaseCount": len(records), "status": "PUBLISHED"}

    @staticmethod
    def _consumer_filter_matches(record:dict[str,Any],key:str,value:Any)->bool:
        data=record["data"]
        if key=="user_category_code":
            return data.get("userCategoryCode")==value or data.get("userCategory")==value or value in data.get("applicableUserCategories",[])
        if key=="voltage_level_code":
            return data.get("voltageLevelCode")==value or data.get("voltageLevel")==value
        if key=="user_category":
            return data.get("userCategory")==value or value in data.get("applicableUserCategories",[])
        if key=="voltage_level":
            return data.get("voltageLevel")==value
        key_map={"region_release_id":"regionReleaseId","grid_area_release_id":"gridAreaReleaseId","billing_period":"billingPeriod"}
        return data.get(key_map[key])==value

    async def get_consumer(self,catalog_type:str,release_id:str)->dict[str,Any]:
        record=await self._required(catalog_type,release_id,include_trace=False)
        if record["release"]["status"]=="DRAFT": raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE","Draft releases are not consumer-visible.",status_code=404)
        issues=[]
        if record["release"]["status"]=="INACTIVE": issues.append({"severity":"WARNING","code":"CATALOG_RELEASE_INACTIVE","message":"The exact historical release is inactive but remains readable.","fieldPath":"/release/status"})
        return {"record":residential_consumer_record(record),"issues":issues}

    async def _required(self,catalog_type:str,release_id:str,*,include_trace:bool=True)->dict[str,Any]:
        self._check_type(catalog_type)
        found=await self.repository.get(release_id) if include_trace else await self.repository.get(release_id,include_trace=False)
        if found is None or found[0]!=catalog_type: raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE","Catalog release was not found.",status_code=404)
        return found[1]

    async def _issues(self,model:Any)->tuple[CatalogValidationIssue,...]:
        if isinstance(model,(TouPlanReleaseRecord,TouPlanReleaseRecordV2,TouPlanReleaseRecordV3,TouPlanReleaseRecordV4)):
            issues=list(validate_tou_plan(model))
            refs=[] if isinstance(model,(TouPlanReleaseRecordV3,TouPlanReleaseRecordV4)) else [(model.data.region_release_id,"ADMIN_REGION","/data/regionReleaseId"),(model.data.grid_area_release_id,"GRID_AREA","/data/gridAreaReleaseId")]
        elif isinstance(model,(ProxyTariffReleaseRecord,ProxyTariffReleaseRecordV2,ProxyTariffReleaseRecordV3)):
            is_partial=isinstance(model,(ProxyTariffReleaseRecordV2,ProxyTariffReleaseRecordV3))
            found=None if model.data.tou_plan_release_id is None else await self.repository.get(str(model.data.tou_plan_release_id))
            tou=None
            reference_issues=[]
            if found is None or found[0] != "tou-plans":
                reference_issues.append(CatalogValidationIssue(severity="WARNING" if is_partial else "BLOCK",code="TOU_RELEASE_NOT_LINKED" if is_partial else "TOU_RELEASE_NOT_FOUND",message="No exact TOU release is linked; the tariff remains available as partial catalog data." if is_partial else "Referenced TOU release must exist and have category TOU_PLAN.",fieldPath="/data/touPlanReleaseId"))
            elif found[1]["release"]["status"] != "PUBLISHED":
                reference_issues.append(CatalogValidationIssue(severity="WARNING" if is_partial else "BLOCK",code="TOU_RELEASE_NOT_PUBLISHED",message="Referenced TOU release is not published; the tariff remains available as partial catalog data." if is_partial else "Referenced TOU release must be published when the tariff is published.",fieldPath="/data/touPlanReleaseId"))
            else:
                try:
                    tou={"1.0.0":TouPlanReleaseRecord,"2.0.0":TouPlanReleaseRecordV2,"3.0.0":TouPlanReleaseRecordV3,"4.0.0":TouPlanReleaseRecordV4}[found[1]["release"]["schemaVersion"]].model_validate(found[1])
                except ValidationError:
                    reference_issues.append(CatalogValidationIssue(severity="BLOCK",code="TOU_RELEASE_NOT_FOUND",message="Referenced release is not a valid TOU plan.",fieldPath="/data/touPlanReleaseId"))
            issues=[*reference_issues,*validate_proxy_tariff(model,tou)]
            refs=[] if isinstance(model,ProxyTariffReleaseRecordV3) else [(model.data.region_release_id,"ADMIN_REGION","/data/regionReleaseId"),(model.data.grid_area_release_id,"GRID_AREA","/data/gridAreaReleaseId")]
        else: issues=[]; refs=[]
        if isinstance(model, (SpotPriceReleaseRecord, MechanismPriceRecord, ProvinceCarbonReferenceRecord, EsgMarketReferenceRecord, StorageRevenueReferenceRecord, ProxyTariffRuleRecord)):
            region = model.data.region_object_id if isinstance(model, SpotPriceReleaseRecord) else model.data.regionObjectId
            declared = model.data.country_code if isinstance(model, SpotPriceReleaseRecord) else model.data.countryCode
            country = declared if isinstance(model,EsgMarketReferenceRecord) and region is None else await self.repository.get_region_country_code(str(region))
            if country != declared:
                issues.append(CatalogValidationIssue(severity="BLOCK", code="COUNTRY_SCOPE_CONFLICT",
                    message="The node must belong to its explicit administrative country.", fieldPath="/data/regionObjectId"))
            if isinstance(model, (MechanismPriceRecord, ProvinceCarbonReferenceRecord,EsgMarketReferenceRecord,StorageRevenueReferenceRecord,ProxyTariffRuleRecord)) and region is not None and not self._mechanism_province(
                    await self.repository.get_latest_published_geo_object(str(region))):
                issues.append(CatalogValidationIssue(severity="BLOCK", code="REGION_SCOPE_CONFLICT",
                    message="Mechanism policy requires a current published province.", fieldPath="/data/regionObjectId"))
        if isinstance(model, MechanismPriceRecordV5):
            for identity in model.data.applicableRegionObjectIds:
                try:
                    path=await self._mechanism_region_path(str(identity),model.data.countryCode)
                    if path[-1]!=str(model.data.regionObjectId):raise ValueError('different province')
                except (CatalogRuntimeError,ValueError):
                    issues.append(CatalogValidationIssue(severity='BLOCK',code='REGION_SCOPE_CONFLICT',message='Applicable regions must belong to the same current province.',fieldPath='/data/applicableRegionObjectIds'))
        if isinstance(model, MechanismPriceRecordV4):
            for identity in model.data.applicability.regionObjectIds:
                try:
                    path = await self._mechanism_region_path(str(identity), model.data.countryCode)
                    if path[-1] != str(model.data.regionObjectId): raise ValueError('different province')
                except (CatalogRuntimeError, ValueError):
                    issues.append(CatalogValidationIssue(severity='BLOCK',code='REGION_SCOPE_CONFLICT',message='Applicability must belong to the same active province.',fieldPath='/data/applicability/regionObjectIds'))
            area_ids = [str(v) for v in model.data.applicability.priceAreaObjectIds]
            countries = await self.repository.get_price_area_countries(area_ids) if area_ids else {}
            for identity in area_ids:
                if countries.get(identity) != model.data.countryCode or not self._mechanism_price_area(await self.repository.get_latest_published_geo_object(identity)):
                    issues.append(CatalogValidationIssue(severity='BLOCK',code='REGION_SCOPE_CONFLICT',message='Applicability requires current published price areas in the same country.',fieldPath='/data/applicability/priceAreaObjectIds'))
                    continue
                navigation = await self.resource_price_area_navigation(
                    country_code=model.data.countryCode,
                    business_month=datetime.now(timezone.utc).strftime('%Y-%m'),
                    province_object_id=str(model.data.regionObjectId),
                    requested_price_area_object_id=identity)
                if not any(area['objectId'] == identity for area in navigation.get('navigation', {}).get('priceAreas', [])):
                    issues.append(CatalogValidationIssue(severity='BLOCK',code='REGION_SCOPE_CONFLICT',message='Price area must have an authoritative current binding to the policy province.',fieldPath='/data/applicability/priceAreaObjectIds'))
        if isinstance(model,ProxyTariffMainRuleRecord):
            if not model.data.ruleDescription:
                issues.append(CatalogValidationIssue(severity='BLOCK',code='RULE_INCOMPLETE',message='请填写主规则说明。',fieldPath='/data/ruleDescription'))
            coverage=rule_coverage(model.model_dump(by_alias=True,mode='json'))
            if coverage['calculationStatus']!='READY':
                issues.append(CatalogValidationIssue(severity='WARNING',code='RULE_PARTIAL_PARAMETERS',message='参数可发布；未提供的比例或分时购电价不得补零，自动换算时须明确所需价档。',fieldPath='/data/calculation'))
        elif isinstance(model,ProxyTariffRuleRecord):
            if not model.data.ruleDescription or not model.data.calculation.complete():
                issues.append(CatalogValidationIssue(severity='BLOCK',code='RULE_INCOMPLETE',message='请补齐规则说明、来源、浮动比例和费用参与条件后再发布。',fieldPath='/data/calculation'))
        for reference,expected_category,field_path in refs:
            if reference is not None:
                found=await self.repository.get(str(reference))
                if found is None:
                    issues.append(CatalogValidationIssue(severity="BLOCK",code="CATALOG_REFERENCE_NOT_PUBLISHED",message="Referenced catalog release must exist and be published.",fieldPath=field_path))
                    continue
                referenced_release=found[1]["release"]
                if referenced_release["categoryCode"]!=expected_category:
                    issues.append(CatalogValidationIssue(severity="BLOCK",code="CATALOG_REFERENCE_CATEGORY_MISMATCH",message=f"Referenced release must have category {expected_category}.",fieldPath=field_path))
                if referenced_release["status"]!="PUBLISHED":
                    issues.append(CatalogValidationIssue(severity="BLOCK",code="CATALOG_REFERENCE_NOT_PUBLISHED",message="Referenced catalog release must be published.",fieldPath=field_path))
                if (referenced_release["scopeType"],referenced_release["ownerOemId"]) != (model.release.scope_type.value, None if model.release.owner_oem_id is None else str(model.release.owner_oem_id)):
                    issues.append(CatalogValidationIssue(severity="BLOCK",code="CATALOG_SCOPE_MISMATCH",message="Referenced catalog release must have the same scope and owner.",fieldPath=field_path))
        if isinstance(model,(TouPlanReleaseRecordV3,TouPlanReleaseRecordV4,ProxyTariffReleaseRecordV3,RetailTouTariffReleaseRecord,ResidentialTariffReleaseRecord)):
            references=[(model.data.price_area_release_id,'/data/priceAreaReleaseId')]
            if isinstance(model,ResidentialTariffReleaseRecord) and model.data.price_area_references:
                references=[(r.price_area_release_id,f'/data/priceAreaReferences/{i}/priceAreaReleaseId') for i,r in enumerate(model.data.price_area_references)]
            first_area_data=None
            for index,(reference,field_path) in enumerate(references):
                found=await self.repository.get(str(reference))
                if found is None:
                    issues.append(CatalogValidationIssue(severity="WARNING",code="PRICE_AREA_RELEASE_NOT_FOUND",message="The linked shared area release is unavailable; no replacement area is selected.",fieldPath=field_path))
                else:
                    area_release=found[1]["release"]
                    if isinstance(model,ResidentialTariffReleaseRecord) and model.data.price_area_references:
                        ref=model.data.price_area_references[index]
                        start=max(ref.from_month,model.data.effective_from_month)
                        ends=[x for x in (ref.to_month_exclusive,model.data.effective_to_month_exclusive) if x is not None]
                        end=min(ends) if ends else None
                        area_start=area_release.get('businessMonth') or '0001-01'
                        area_ends=[area_release[k] for k in ('businessEndMonth','stoppedFromMonth') if area_release.get(k)]
                        area_end=min(area_ends) if area_ends else None
                        if (end is None or start<end) and (start<area_start or (area_end is not None and (end is None or end>area_end))):
                            issues.append(CatalogValidationIssue(severity="BLOCK",code="PRICE_AREA_REFERENCE_WINDOW_MISMATCH",message="价区引用未覆盖政策适用月份，请重新核对价区。",fieldPath=field_path))
                        if first_area_data is not None and found[1]['data']!=first_area_data:
                            issues.append(CatalogValidationIssue(severity="BLOCK",code="PRICE_AREA_REFERENCE_FACTS_CHANGED",message="价区业务内容发生变化，不能作为同一技术引用链发布。",fieldPath=field_path))
                        first_area_data=found[1]['data']
                    if found[0]!="geo-grid" or area_release["categoryCode"]!="PRICE_AREA" or area_release["objectId"]!=str(model.data.price_area_object_id):
                        issues.append(CatalogValidationIssue(severity="BLOCK",code="PRICE_AREA_IDENTITY_MISMATCH",message="The price-area release must belong to the selected price-area object.",fieldPath="/data/priceAreaObjectId"))
                    if area_release["status"]!="PUBLISHED":
                        issues.append(CatalogValidationIssue(severity="WARNING",code="PRICE_AREA_RELEASE_NOT_PUBLISHED",message="The linked shared area release is not published; no replacement area is selected.",fieldPath=field_path))
                    if (area_release["scopeType"],area_release["ownerOemId"])!=(model.release.scope_type.value,None if model.release.owner_oem_id is None else str(model.release.owner_oem_id)):
                        issues.append(CatalogValidationIssue(severity="BLOCK",code="CATALOG_SCOPE_MISMATCH",message="Price area and data must have the same scope and owner.",fieldPath=field_path))
        if isinstance(model, ResidentialTariffReleaseRecord):
            if model.data.effective_to_month_exclusive is not None and model.data.effective_to_month_exclusive <= model.data.effective_from_month:
                issues.append(CatalogValidationIssue(severity="BLOCK", code="RESIDENTIAL_MONTH_REVIEW_REQUIRED", message="月份范围无法唯一确定，请保留草稿并核对来源政策。", fieldPath="/data/effectiveToMonthExclusive"))
            country = (await self.repository.get_price_area_countries()).get(str(model.data.price_area_object_id))
            if country != model.data.country_code:
                issues.append(CatalogValidationIssue(severity="BLOCK", code="COUNTRY_SCOPE_CONFLICT", message="The residential price area must belong to the declared country.", fieldPath="/data/countryCode"))
        if isinstance(model, RegionPriceAreaBindingReleaseRecordV2):
            region_country = await self.repository.get_region_country_code(str(model.data.region_object_id))
            area_country = (await self.repository.get_price_area_countries()).get(str(model.data.price_area_object_id))
            if region_country is None:
                issues.append(CatalogValidationIssue(severity="BLOCK", code="COUNTRY_SCOPE_UNRESOLVED", message="The administrative region has no published country root.", fieldPath="/data/regionObjectId"))
            elif area_country is not None and area_country != region_country:
                issues.append(CatalogValidationIssue(severity="BLOCK", code="COUNTRY_SCOPE_CONFLICT", message="The price area is fixed to a different country.", fieldPath="/data/priceAreaObjectId"))
            object_refs = (
                (model.data.region_object_id, "ADMIN_REGION", "/data/regionObjectId"),
                (model.data.price_area_object_id, "PRICE_AREA", "/data/priceAreaObjectId"),
            )
            for object_id, expected_category, field_path in object_refs:
                if object_id is None:
                    continue
                referenced = await self.repository.get_latest_published_geo_object(str(object_id))
                if referenced is None:
                    issues.append(CatalogValidationIssue(severity="BLOCK", code="CATALOG_REFERENCE_NOT_PUBLISHED", message="Referenced catalog object must have a published release.", fieldPath=field_path))
                    continue
                if referenced["release"]["categoryCode"] != expected_category:
                    issues.append(CatalogValidationIssue(severity="BLOCK", code="CATALOG_REFERENCE_CATEGORY_MISMATCH", message=f"Referenced object must have category {expected_category}.", fieldPath=field_path))
                if (referenced["release"]["scopeType"], referenced["release"]["ownerOemId"]) != (model.release.scope_type.value, None if model.release.owner_oem_id is None else str(model.release.owner_oem_id)):
                    issues.append(CatalogValidationIssue(severity="BLOCK", code="CATALOG_SCOPE_MISMATCH", message="Referenced object must have the same scope and owner.", fieldPath=field_path))
                if model.data.coverage_type == "PROVINCE_DEFAULT" and expected_category == "ADMIN_REGION" and referenced["data"].get("level") != "PROVINCE":
                    issues.append(CatalogValidationIssue(severity="BLOCK", code="PROVINCE_DEFAULT_REQUIRES_PROVINCE", message="A province default must be bound to a published province.", fieldPath=field_path))
        return tuple(issues)
