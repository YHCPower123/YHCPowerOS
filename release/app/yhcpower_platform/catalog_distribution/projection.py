"""Explicit consumer whitelist. Selection always runs on full server facts first.
Shapes mirror the frozen business-1 shared schema. This module does not relax
CatalogRelease or residential Admin validation and never writes catalog data.
"""
from copy import deepcopy
from typing import Any

from ..catalog_runtime.monthly_catalog import _legacy_binding_shadows
from ..catalog_source_issues import source_issues

PROJECTIONS = ("legacy", "business-1", "business-2")

RELEASE_FIELDS = {'contractVersion': None,
 'releaseId': None,
 'objectId': None,
 'categoryCode': None,
 'schemaVersion': None,
 'scopeType': None,
 'ownerOemId': None,
 'status': None,
 'validFrom': None,
 'validTo': None,
 'businessMonth': None,
 'businessEndMonth': None,
 'stoppedFromMonth': None,
 'version': None,
 'sourceRefs': [{'sourceId': None, 'sourceTypeCode': None}],
 'touPublishOrder': None}

DATA_FIELDS = {('ADMIN_REGION', '1.0.0'): {'regionCode': None,
                             'displayName': None,
                             'level': None,
                             'parentRegionReleaseId': None,
                             'active': None},
 ('ADMIN_REGION', '2.0.0'): {'regionCode': None,
                             'displayName': None,
                             'level': None,
                             'parentRegionReleaseId': None,
                             'active': None,
                             'timeZone': None},
 ('REGION_DEFAULT_PATH', '1.0.0'): {'pathType': None,
                                    'sourceRegionReleaseId': None,
                                    'targetRegionReleaseId': None},
 ('GRID_AREA', '1.0.0'): {'gridAreaCode': None, 'displayName': None},
 ('REGION_GRID_BINDING', '1.0.0'): {'regionReleaseId': None, 'gridAreaReleaseId': None, 'isDefault': None},
 ('PRICE_AREA', '1.0.0'): {'priceAreaCode': None, 'displayName': None},
 ('REGION_PRICE_AREA_BINDING', '1.0.0'): {'regionReleaseId': None,
                                          'gridAreaReleaseId': None,
                                          'priceAreaReleaseId': None,
                                          'isDefault': None},
 ('REGION_PRICE_AREA_BINDING', '2.0.0'): {'regionObjectId': None,
                                          'gridAreaObjectId': None,
                                          'priceAreaObjectId': None,
                                          'coverageType': None,
                                          'isDefault': None},
 ('REGION_RESOURCE_BINDING', '1.0.0'): {'regionReleaseId': None,
                                        'resourceTypeCode': None,
                                        'isDefault': None,
                                        'target': {'targetType': None,
                                                   'locator': None,
                                                   'resourceAreaObjectId': None,
                                                   'resourceAreaReleaseId': None}},
 ('TOU_PLAN', '1.0.0'): {'regionReleaseId': None,
                         'gridAreaReleaseId': None,
                         'displayName': None,
                         'userCategoryCode': None,
                         'voltageLevelCode': None,
                         'periods': [{'month': None,
                                      'dayTypeCode': None,
                                      'startMinute': None,
                                      'endMinute': None,
                                      'tierCode': None,
                                      'order': None}]},
 ('TOU_PLAN', '2.0.0'): {'regionReleaseId': None,
                         'gridAreaReleaseId': None,
                         'displayName': None,
                         'applicableCities': [None],
                         'applicableUserCategories': [None],
                         'applicableUserTypes': [None],
                         'periods': [{'month': None,
                                      'dayTypeCode': None,
                                      'startMinute': None,
                                      'endMinute': None,
                                      'tierCode': None,
                                      'order': None}]},
 ('TOU_PLAN', '3.0.0'): {'priceAreaObjectId': None,
                         'priceAreaReleaseId': None,
                         'displayName': None,
                         'applicableCities': [None],
                         'applicableUserCategories': [None],
                         'applicableUserTypes': [None],
                         'periods': [{'month': None,
                                      'dayTypeCode': None,
                                      'startMinute': None,
                                      'endMinute': None,
                                      'tierCode': None,
                                      'order': None}]},
 ('TOU_PLAN', '4.0.0'): {'priceAreaObjectId': None,
                         'priceAreaReleaseId': None,
                         'displayName': None,
                         'userCategory': None,
                         'userType': None,
                         'billingMode': None,
                         'voltageLevel': None,
                         'periods': [{'month': None,
                                      'dayTypeCode': None,
                                      'startMinute': None,
                                      'endMinute': None,
                                      'tierCode': None,
                                      'order': None}]},
 ('PROXY_TARIFF', '1.0.0'): {'regionReleaseId': None,
                             'gridAreaReleaseId': None,
                             'userCategoryCode': None,
                             'voltageLevelCode': None,
                             'billingPeriod': None,
                             'touPlanReleaseId': None,
                             'currency': None,
                             'energyUnit': None,
                             'taxIncluded': None,
                             'rates': [{'tierCode': None, 'energyPrice': None}]},
 ('PROXY_TARIFF', '2.0.0'): {'regionReleaseId': None,
                             'gridAreaReleaseId': None,
                             'city': None,
                             'gridZone': None,
                             'userCategory': None,
                             'userType': None,
                             'voltageLevel': None,
                             'billingMode': None,
                             'capacityBand': None,
                             'billingPeriod': None,
                             'touPlanReleaseId': None,
                             'currency': None,
                             'energyUnit': None,
                             'taxIncluded': None,
                             'rates': [{'tierCode': None, 'energyPrice': None}],
                             'components': [{'componentCode': None, 'energyPrice': None}],
                             'capacityPriceCnyPerKvaMonth': None,
                             'demandPriceCnyPerKwMonth': None,
                             'priceComponent': None,
                             'dataStatus': None},
 ('PROXY_TARIFF', '3.0.0'): {'priceAreaObjectId': None,
                             'priceAreaReleaseId': None,
                             'pendingComponentCodes': [None],
                             'provinceCode': None,
                             'agencyPurchasePriceCnyPerKwh': None,
                             'pendingAgencyPriceText': None,
                             'otherAreaMonthCategoryText': None,
                             'city': None,
                             'gridZone': None,
                             'userCategory': None,
                             'userType': None,
                             'voltageLevel': None,
                             'billingMode': None,
                             'capacityBand': None,
                             'billingPeriod': None,
                             'touPlanReleaseId': None,
                             'currency': None,
                             'energyUnit': None,
                             'taxIncluded': None,
                             'rates': [{'tierCode': None, 'energyPrice': None}],
                             'components': [{'componentCode': None, 'energyPrice': None}],
                             'capacityPriceCnyPerKvaMonth': None,
                             'demandPriceCnyPerKwMonth': None,
                             'priceComponent': None,
                             'dataStatus': None},
 ('RETAIL_TOU_TARIFF', '1.0.0'): {'countryCode': None,
                                  'priceAreaObjectId': None,
                                  'priceAreaReleaseId': None,
                                  'billingPeriod': None,
                                  'usePurpose': None,
                                  'voltageBand': None,
                                  'voltageBandLabel': None,
                                  'currency': None,
                                  'energyUnit': None,
                                  'taxIncluded': None,
                                  'rates': [{'tierCode': None, 'energyPrice': None}]},
 ('RETAIL_TOU_TARIFF', '2.0.0'): {'countryCode': None,
                                  'priceAreaObjectId': None,
                                  'priceAreaReleaseId': None,
                                  'usePurpose': None,
                                  'voltageBand': None,
                                  'schemeCode': None,
                                  'displayName': None,
                                  'effectiveFromMonth': None,
                                  'effectiveToMonthExclusive': None,
                                  'currency': None,
                                  'energyUnit': None,
                                  'taxTreatment': None,
                                  'cycle': {'kind': None,
                                            'anchorMonthDay': None,
                                            'boundaryDescription': None},
                                  'seasons': [{'seasonId': None,
                                               'applicability': {'kind': None,
                                                                 'months': [None],
                                                                 'startMonthDay': None,
                                                                 'endMonthDayExclusive': None},
                                               'periods': {'PEAK': {'status': None,
                                                                    'intervals': [{'startMinute': None,
                                                                                   'endMinute': None}]},
                                                           'FLAT': {'status': None,
                                                                    'intervals': [{'startMinute': None,
                                                                                   'endMinute': None}]},
                                                           'VALLEY': {'status': None,
                                                                      'intervals': [{'startMinute': None,
                                                                                     'endMinute': None}]}},
                                               'tiers': [{'lowerExclusiveKwh': None,
                                                          'upperInclusiveKwh': None,
                                                          'allDayPrice': {'status': None, 'value': None},
                                                          'prices': {'PEAK': {'status': None, 'value': None},
                                                                     'FLAT': {'status': None, 'value': None},
                                                                     'VALLEY': {'status': None,
                                                                                'value': None}}}]}],
                                  'priceAreaReferences': [{'fromMonth': None,
                                                           'toMonthExclusive': None,
                                                           'priceAreaReleaseId': None}]}}

RELATION_FIELDS = {'sourceMapping': {'targetPriceAreaObjectId': None, 'sourcePriceAreaObjectId': None},
 'absence': {'scopeType': None,
             'ownerOemId': None,
             'absenceId': None,
             'categoryCode': None,
             'businessKey': {'sourcePriceAreaObjectId': None,
                             'regionCode': None,
                             'priceAreaCode': None,
                             'regionObjectId': None,
                             'coverageType': None},
             'validFrom': None,
             'validTo': None,
             'deletedReleaseId': None,
             'reason': None},
 'monthlyStop': {'scopeType': None,
                 'ownerOemId': None,
                 'stopId': None,
                 'targetReleaseId': None,
                 'sourcePriceAreaObjectId': None,
                 'validFrom': None,
                 'stopOrder': None},
 'v4Boundary': {'boundaryId': None,
                'targetReleaseId': None,
                'targetPriceAreaObjectId': None,
                'scopeType': None,
                'ownerOemId': None,
                'userCategory': None,
                'userType': None,
                'billingMode': None,
                'voltageLevel': None,
                'validFrom': None,
                'validTo': None,
                'reason': None,
                'matchType': None,
                'stopOrder': None},
 'countryTimeZone': {'countryCode': None, 'timeZone': None}}

RELATION_FIELDS['residentialGroupBinding']={'countryCode':None,'objectId':None,'regionObjectIds':[None],'excludedRegionObjectIds':[None],'qualification':None}

DATA_FIELDS[('REALTIME_TARIFF','1.0.0')] = {key:None for key in (
    'nodeId','countryCode','regionObjectId','displayName','sourceKind','sourceSha256','inputSha256',
    'priceAreaObjectIds','billingPeriod','energyUnit','policyVersion','rounding')}
DATA_FIELDS[('REALTIME_TARIFF','1.0.0')].update(
    hourly=[{'timestamp':None,'priceCnyPerKwh':None,'sourcePriceText':None,'sourceRow':None,'band':None,'durationMinutes':None}],
    summary={'yearMonth':None,'sourceHourCount':None,'missingHourCount':None,
             'minimumPriceCnyPerKwh':None,'maximumPriceCnyPerKwh':None,
             'bands':[{'band':None,'sourceHourCount':None,'durationMinutes':None,'averagePriceCnyPerKwh':None}]})


def require_projection(value: str) -> str:
    if value not in PROJECTIONS:
        raise ValueError('UNKNOWN_PROJECTION')
    return value


def _pick(value: Any, fields: Any) -> Any:
    if value is None or fields is None:
        return deepcopy(value)
    if isinstance(fields, list):
        return [_pick(item, fields[0]) for item in value]
    return {key: _pick(value[key], shape) for key, shape in fields.items() if key in value}


def project_record(record: dict[str, Any], projection: str = 'business-1') -> dict[str, Any]:
    release, data = record['release'], record['data']
    fields = DATA_FIELDS.get((release['categoryCode'], release['schemaVersion']))
    if fields is None or (release['categoryCode']=='REALTIME_TARIFF' and projection!='business-2'):
        raise ValueError('UNSUPPORTED_BUSINESS_RECORD')
    result = {'projection': projection, 'release': _pick(release, RELEASE_FIELDS),
              'data': _pick(data, fields)}
    issues = source_issues(release.get('sourceRefs', []))
    if issues:
        result['sourceIssues'] = issues
    if (release['categoryCode'], release['schemaVersion']) == ('RETAIL_TOU_TARIFF', '2.0.0'):
        result['dataOrigin'] = _pick(data['provenance'], {'kind': None, 'readyForProductionImport': None})
    return result


def project_snapshot(snapshot: dict[str, Any], projection: str = 'business-1') -> dict[str, Any]:
    # Scope filtering must happen first; full server source evidence is still available.
    catalogs = {}
    relations = {'residentialGroupBindings': 'residentialGroupBinding', 'sourceMappings': 'sourceMapping', 'absences': 'absence',
                 'monthlyStops': 'monthlyStop', 'v4Boundaries': 'v4Boundary',
                 'countryTimeZones': 'countryTimeZone'}
    for kind, part in snapshot['catalogs'].items():
        if kind == 'realtime-tariffs' and projection == 'business-1': continue
        # Realtime records are projected per node chunk by the artifact writer,
        # avoiding a second whole-country copy of all hourly objects.
        catalogs[kind] = ({'records':part['records']} if kind=='realtime-tariffs' else
            {'records': [project_record(r,projection) for r in part['records']]})
        for key, shape in relations.items():
            if key in part:
                catalogs[kind][key] = [_pick(item, RELATION_FIELDS[shape]) for item in part[key]]
        if kind == 'geo-grid':
            catalogs[kind]['selectionExclusions'] = [
                {'releaseId': identity, 'reason': 'REPLACED_GEO_BINDING'}
                for identity in sorted(_legacy_binding_shadows(part['records']))]
    return {'projection': projection, 'revision': snapshot['revision'], 'catalogs': catalogs,
            **({'contentScope': deepcopy(snapshot['contentScope'])} if 'contentScope' in snapshot else {})}


def project_response(value: dict[str, Any], projection: str) -> dict[str, Any]:
    """Project selected records in existing consumer result envelopes, never Admin."""
    require_projection(projection)
    if projection == 'legacy':
        return value
    if 'release' in value and 'data' in value:
        return project_record(value,projection)
    envelope_fields = {key: None for key in (
        'contractVersion', 'countryCode', 'priceAreaObjectId', 'sourcePriceAreaObjectId',
        'simulationMonth', 'businessMonth', 'billingPeriod', 'usePurpose', 'voltageBand',
        'latestValidMonth',
        'timeZone', 'status', 'reason', 'matchType', 'releaseId', 'effectiveMonth',
        'validFrom', 'year', 'dataScope', 'selection', 'record')}
    envelope_fields.update(
        dimensions={field: None for field in ('userCategory', 'userType', 'billingMode', 'voltageLevel', 'taxIncluded', 'priceComponent', 'usePurpose', 'voltageBand')},
        periods=DATA_FIELDS[('TOU_PLAN', '3.0.0')]['periods'],
        notes=[None],
        priceAreaReference={'fromMonth': None, 'toMonthExclusive': None, 'priceAreaReleaseId': None},
        issues=[{'severity': None, 'code': None, 'sourceId': None}],
        sourceIssues=[{'severity': None, 'code': None, 'sourceId': None}])
    result = dict(_pick(value, envelope_fields), projection=projection)
    if isinstance(value.get('record'), dict):
        result['record'] = project_record(value['record'],projection)
    for key in ('items', 'records', 'months'):
        if key in value:
            result[key] = [project_response(item, projection) for item in value[key]]
    return result
