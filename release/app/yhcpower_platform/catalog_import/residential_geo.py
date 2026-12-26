"""Resolve readable workbook locations through the existing GEO domain."""
from .residential_reference import reference_geo_checks,reference_plan,region_label,digest
from ..catalog_runtime.models import CatalogRuntimeError
from ..catalog_runtime.service import CatalogService
from ..catalog_runtime.monthly_catalog import require_month


async def resolve_group(group,snapshot):
    if group.get('sourceGroupId'):
        from .residential_collected import resolve_collected
        return await resolve_collected(group,snapshot)
    reader=CatalogService(snapshot);data=group['data'];country=data['countryCode']
    start=require_month(data['effectiveFromMonth']);end=data['effectiveToMonthExclusive']
    if end is not None and require_month(end)<=start:
        raise CatalogRuntimeError('IMPORT_MONTH_INVALID','结束月份必须晚于生效月份。',status_code=422)
    options=await reader.list_published_geo_options(country,start+'-01T00:00:00Z',business_month=start)
    reference=reference_plan()
    known=next((g for g in reference['groups'] if g['groupId']==(group.get('referenceGroupId') or group['groupId'])),None)
    selected=[];parent=None
    if known:
        ids={known['administrativeRootObjectId']}
        expected={r['release']['releaseId']:r for r in reference['geoSnapshot']['regionPriceAreaBindings']}
        for rid in known['bindingReleaseIds']:
            original=expected.get(rid)
            if original is None:raise changed_scope()
            # Keep the reviewed administrative scope, never derive it from a
            # replacement live binding that could broaden a city to a province.
            ids.add(original['data']['regionObjectId'])
        selected=sorted([r for r in options['regions'] if r['regionObjectId'] in ids],key=lambda r:('PROVINCE','CITY','COUNTY').index(r['level']))
        if not selected or selected[0]['regionObjectId']!=known['administrativeRootObjectId'] or len(selected)!=len(ids):
            raise CatalogRuntimeError('IMPORT_REGION_UNRESOLVED','已核行政区或绑定在当前政策月份不可用。',status_code=422)
    for index,name in enumerate(group['region'].split('/') if not known else []):
        matches=[r for r in options['regions'] if r['displayName']==name and
                 (r['level']=='PROVINCE' if index==0 else r['parentRegionObjectId']==parent)]
        if len(matches)!=1:raise CatalogRuntimeError('IMPORT_REGION_UNRESOLVED','地区名称未唯一匹配该国正式行政区，请填写完整层级。',status_code=422)
        selected.append(matches[0]);parent=matches[0]['regionObjectId']
    if len(selected)>3:raise CatalogRuntimeError('IMPORT_REGION_UNRESOLVED','地区层级超出当前行政区合同。',status_code=422)
    area=None
    if group['priceAreaName']:
        matches=[r for r in options['priceAreas'] if r['displayName']==group['priceAreaName']]
        if len(matches)!=1:raise CatalogRuntimeError('IMPORT_AREA_UNRESOLVED','适用价区名称未唯一匹配该国正式价区。',status_code=422)
        area=matches[0]['priceAreaObjectId']
    selection=dict(country_code=country,province_object_id=selected[0]['regionObjectId'],
        city_object_id=next((r['regionObjectId'] for r in selected if r['level']=='CITY'),None),
        county_object_id=next((r['regionObjectId'] for r in selected if r['level']=='COUNTY'),None),
        grid_area_object_id=None,requested_price_area_object_id=area)
    # Only actual known boundaries are probed; no end date is invented for an
    # open tariff. Reference groups additionally enumerate the reviewed months.
    months={start}
    for row in snapshot.records:
        for field in ('businessMonth','businessEndMonth','stoppedFromMonth','validFrom','validTo'):
            value=row['release'].get(field)
            if value and start<=value[:7] and (end is None or value[:7]<end):months.add(value[:7])
    for row in snapshot.absences:
        for field in ('validFrom','validTo'):
            value=row.get(field)
            if value and start<=value[:7] and (end is None or value[:7]<end):months.add(value[:7])
    checks=reference_geo_checks().get(known['groupId'] if known else group['groupId'],[])
    for check in checks:
        months.update(m for m in check['request']['businessMonths'] if start<=m and (end is None or m<end))
    from ..catalog_runtime.geo_read import resolution_month_groups
    ordered=sorted(months);cache={};values=[]
    keys=resolution_month_groups(snapshot.records,snapshot.absences,ordered)
    for month,key in zip(ordered,keys):
        if key not in cache:cache[key]=await reader.resolve_price_area(**selection,business_month=month,effective_at=month+'-01T00:00:00Z')
        result=cache[key]
        if result.get('status')!='RESOLVED':raise CatalogRuntimeError('IMPORT_AREA_UNRESOLVED','该政策范围内存在缺失、停用或不明确的居民适用价区。',status_code=422)
        values.append({'businessMonth':month,**result})
    area_id=values[0]['priceAreaObjectId']
    if known and area_id!=known['priceAreaObjectId']:raise changed_scope()
    if snapshot.area_countries.get(area_id)!=country:raise changed_scope()
    baseline_records=[r for rows in reference['geoSnapshot'].values() if isinstance(rows,list) for r in rows if 'release' in r] if known else snapshot.records
    baseline=scope_evidence(baseline_records,start,area_id)
    checked={};expected={}
    baseline_keys=resolution_month_groups(baseline_records,[],ordered) if known else [None]*len(ordered)
    scopes=[]
    for item,key,baseline_key in zip(values,keys,baseline_keys):
        month=item['businessMonth']
        if item['priceAreaObjectId']!=area_id:raise changed_scope()
        # Cache only within this exact immutable preview snapshot.
        if key not in checked:checked[key]=scope_evidence(snapshot.records,month,area_id,snapshot.absences)
        if known:
            if baseline_key not in expected:expected[baseline_key]=scope_evidence(baseline_records,month,area_id)
            baseline=expected[baseline_key]
        if checked[key]!=baseline:raise changed_scope()
        scopes.append(baseline)
    references=[]
    for item in values:
        if not references or references[-1]['priceAreaReleaseId']!=item['priceAreaReleaseId']:
            if references:references[-1]['toMonthExclusive']=item['businessMonth']
            references.append({'fromMonth':item['businessMonth'],'toMonthExclusive':end,'priceAreaReleaseId':item['priceAreaReleaseId']})
    data['priceAreaObjectId']=area_id;data['priceAreaReleaseId']=references[0]['priceAreaReleaseId']
    data.pop('priceAreaReferences',None)
    if len(references)>1:data['priceAreaReferences']=references
    return {'selection':selection,'months':values,'fingerprint':digest({'months':values,'scopes':scopes})}


def changed_scope():
    return CatalogRuntimeError('IMPORT_AREA_CHANGED','该政策范围内的价区或行政覆盖发生变化，或无法证明等价，请核对资料范围；系统不会修改政策月份。',status_code=422)


def scope_evidence(records,month,area_id,absences=()):
    """Compare facts and identities across technical releases, not audit fields.

    Include every binding and administrative member of the actual area. A
    same-object release is insufficient proof when coverage or hierarchy changed.
    """
    from ..catalog_runtime.monthly_catalog import geo_month_selection_records
    rows=geo_month_selection_records(records,month);at=month+'-01T00:00:00Z'
    active=[r for r in rows if r['release']['status']=='PUBLISHED' and r['release']['validFrom']<=at and
        (r['release']['validTo'] is None or at<r['release']['validTo'])]
    def identity(row):
        r=row['release']
        if r['scopeType']!='GLOBAL' or r.get('ownerOemId') is not None:raise changed_scope()
        return {'objectId':r['objectId'],'categoryCode':r['categoryCode'],'data':row['data']}
    areas=[r for r in active if r['release']['categoryCode']=='PRICE_AREA' and r['release']['objectId']==area_id]
    if len(areas)!=1:raise changed_scope()
    bindings=[r for r in active if r['release']['categoryCode']=='REGION_PRICE_AREA_BINDING' and r['data'].get('priceAreaObjectId')==area_id]
    if not bindings or len({r['release']['objectId'] for r in bindings})!=len(bindings):raise changed_scope()
    regions=[r for r in active if r['release']['categoryCode']=='ADMIN_REGION']
    by_id={r['release']['releaseId']:r for r in records}
    pending={r['data']['regionObjectId'] for r in bindings};members={}
    while pending:
        oid=pending.pop()
        if oid in members:continue
        matches=[r for r in regions if r['release']['objectId']==oid]
        if len(matches)!=1:raise changed_scope()
        row=matches[0];item=identity(row);item['data']=dict(item['data'])
        parent_id=item['data'].pop('parentRegionReleaseId',None)
        parent=by_id.get(parent_id) if parent_id else None
        if parent_id and (parent is None or parent['release']['categoryCode']!='ADMIN_REGION'):raise changed_scope()
        parent_oid=parent['release']['objectId'] if parent else None
        item['data']['parentRegionObjectId']=parent_oid
        members[oid]=item
        if parent_oid:pending.add(parent_oid)
    if absences:
        # Reuse the authoritative selector, including its republish rules, for
        # each covered member. A province result alone can hide a city's gap.
        from ..geo_grid import resolve_actual_price_area
        for binding in bindings:
            path={};oid=binding['data']['regionObjectId'];seen=set()
            while oid is not None and oid not in seen:
                seen.add(oid);member=members[oid];path[member['data']['level']]=oid
                oid=member['data']['parentRegionObjectId']
            result=resolve_actual_price_area(province_object_id=path['PROVINCE'],city_object_id=path.get('CITY'),
                county_object_id=path.get('COUNTY'),grid_area_object_id=None,effective_at=at,business_month=month,
                admin_regions=[r for r in rows if r['release']['categoryCode']=='ADMIN_REGION'],
                price_areas=[r for r in rows if r['release']['categoryCode']=='PRICE_AREA'],
                bindings=[r for r in rows if r['release']['categoryCode']=='REGION_PRICE_AREA_BINDING'],
                absences=list(absences),requested_price_area_object_id=area_id)
            if result.get('status')!='RESOLVED' or result.get('priceAreaObjectId')!=area_id:raise changed_scope()
    return {'area':identity(areas[0]),'bindings':sorted([identity(r) for r in bindings],key=lambda r:r['objectId']),
        'regions':[members[k] for k in sorted(members)]}
