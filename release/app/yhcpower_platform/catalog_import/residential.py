"""Resident workbook review and resumable normal catalog publication.

Preview writes only the import ledger. A stored approval owns fixed draft IDs;
one confirmation request advances one group and verifies the committed value.
"""
from copy import deepcopy
from datetime import datetime,timezone
import re
from uuid import UUID,uuid4,uuid5,NAMESPACE_URL

from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool
from .models import ImportBatchApplyRequest
from .residential_excel import read_workbook,HEADERS,SHEET
from .residential_geo import resolve_group
from .residential_reference import reference_plan,region_label,business_data,digest
from .residential_store import ResidentialImportStore
from ..residential_tariff import ResidentialTariffData,plan_residential_publication,residential_consumer_record
from ..catalog_runtime.models import CatalogDraftRequest,CatalogRuntimeError
from ..catalog_runtime.service import CatalogService

TYPE='retail-tou-tariffs'
HOLD_REASONS={'HOLD_SCOPE_CONTRACT':'适用范围尚未确认','HOLD_CYCLE_FACT':'阶梯周期尚未确认','HOLD_UNKNOWN_TIER_BOUNDARY':'阶梯上下界尚未确认'}


def error(code,message,status=409):return CatalogRuntimeError(code,message,status_code=status)
def key(data):return (data['countryCode'],data['priceAreaObjectId'],data['schemeCode'])
def relevant(rows,data,exclude=None):
    return sorted([r for r in rows if r['release']['schemaVersion']=='2.0.0' and r['release']['scopeType']=='GLOBAL'
        and key(r['data'])==key(data) and r['release']['releaseId']!=exclude],key=lambda r:r['release']['releaseId'])
def canonical_record(record):
    result=deepcopy(record)
    result['release']['sourceRefs']=sorted(result['release']['sourceRefs'],key=lambda ref:ref['sourceId'])
    return result
def projection(rows):return digest([canonical_record(r) for r in sorted(rows,key=lambda r:r['release']['releaseId'])])
def public(state):return {**{k:deepcopy(v) for k,v in state.items() if not k.startswith('_')},'confirmation':deepcopy(state.get('_approval'))}


def differences(before,after,path=''):
    if isinstance(before,dict) or isinstance(after,dict):
        before=before if isinstance(before,dict) else {};after=after if isinstance(after,dict) else {}
        return [d for k in sorted(before.keys()|after.keys()) for d in differences(before.get(k),after.get(k),path+'/'+k)]
    if isinstance(before,list) or isinstance(after,list):
        before=before if isinstance(before,list) else [];after=after if isinstance(after,list) else []
        return [d for i in range(max(len(before),len(after))) for d in differences(before[i] if i<len(before) else None,after[i] if i<len(after) else None,path+'/'+str(i))]
    return [] if before==after else [{'fieldPath':path,'before':before,'after':after}]


class ResidentialImportService:
    def __init__(self,import_repository,catalog_repository):
        self.store=ResidentialImportStore(import_repository);self.repository=catalog_repository;self.catalog=CatalogService(catalog_repository)

    async def _state(self,batch_id,country):
        state=await self.store.get(batch_id)
        if state is None:raise error('IMPORT_NOT_FOUND','未找到该国导入批次。',404)
        if state['countryCode']!=country:raise error('IMPORT_COUNTRY_CONFLICT','导入批次不属于当前国家。',403)
        return state

    async def get(self,batch_id,country):return public(await self._state(batch_id,country))
    async def list(self,country):
        return [{k:s[k] for k in ('batchId','countryCode','createdAt','counts','status','fileSha256')} for s in await self.store.list(country)]

    async def preview(self,raw,country,actor):
        if country not in ('CN','VN'):raise error('IMPORT_COUNTRY_CONFLICT','必须选择中国或越南。',422)
        parsed=await run_in_threadpool(read_workbook,raw);snapshot=await self.repository.read_geo_snapshot();rows=await self.repository.list(TYPE)
        # The ordinary resident month rule also applies between versions in one
        # workbook: an unspecified end stops at the next explicit policy month.
        for group in parsed['groups']:
            d=group['data']
            future=[other['data']['effectiveFromMonth'] for other in parsed['groups'] if other['data']['countryCode']==d['countryCode']
                and not other['issues'] and re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])',other['data']['effectiveFromMonth'])
                and other['region']==group['region'] and other['data']['displayName']==d['displayName']
                and other['priceAreaName']==group['priceAreaName']
                and other['data']['effectiveFromMonth']>d['effectiveFromMonth']]
            if d['effectiveToMonthExclusive'] is None and future:
                d['effectiveToMonthExclusive']=min(future)
                d['sourceNotes']+='\n政策月份归一化：未明确截止，延续至同表下一明确政策月 '+min(future)+'（不含）。'
        items=[];internal={};plan=reference_plan();known={g['groupId']:g for g in plan['groups']}
        for g in parsed['groups']:
            d=g['data'];issues=deepcopy(g['issues']);geo=None;draft=None;action='HOLD';changes=[];current=[]
            def issue(code,message,column='地区'):
                issues.append({'sheet':SHEET,'row':g['rows'][0],'column':column,'code':code,'message':message})
            if d['countryCode']!=country:issue('IMPORT_COUNTRY_CONFLICT','表中数据不属于页面当前国家，切换国家后单独导入。','国家')
            if not issues:
                try:
                    geo=await resolve_group(g,snapshot)
                    # Human scheme identity is stable across policy months.
                    identity=next((v for v in plan['groups'] if v['status']=='READY_FOR_ADMIN' and region_label(v)==g['region'] and
                        v['payload']['data']['countryCode']==country and v['payload']['data']['displayName']==d['displayName']),None)
                    matches=[r for r in rows if r['release']['schemaVersion']=='2.0.0' and r['data'].get('countryCode')==country and
                        r['data'].get('priceAreaObjectId')==d['priceAreaObjectId'] and r['data'].get('displayName')==d['displayName']]
                    codes={r['data']['schemeCode'] for r in matches}
                    if not g.get('sourceGroupId') and len(codes)>1:raise error('IMPORT_SCHEME_AMBIGUOUS','同名方案不唯一，请先在居民页面核对。')
                    if g.get('sourceGroupId'):
                        from .residential_collected import existing_collected
                        existing=existing_collected(rows,g)
                        if len(existing)>1:raise error('IMPORT_SCHEME_AMBIGUOUS','该来源月份已有多个正式版本，请先在居民页面核对。')
                        if existing:
                            d['schemeCode']=existing[0]['data']['schemeCode']
                            if g.get('completionOnly') and existing[0]['release']['status']=='PUBLISHED':
                                # Completion is additive. The current catalog is
                                # authoritative even when the user corrected it.
                                d=deepcopy(existing[0]['data'])
                    else:
                        d['schemeCode']=identity['schemeCode'] if identity else next(iter(codes)) if codes else 'RESIDENTIAL_'+digest([country,g['region'],d['displayName']])[:16].upper()
                    ResidentialTariffData.model_validate(d)
                    current=relevant(rows,d)
                    if any(r['release']['status']=='DRAFT' for r in current):raise error('IMPORT_EXISTING_DRAFT','该方案已有待处理草稿，请先保存或处理现有修改。')
                    same=[r for r in current if r['data']['effectiveFromMonth']==d['effectiveFromMonth']]
                    if same and d['provenance']['kind']=='USER_FILE':d['provenance']['recordId']=same[0]['data']['provenance']['recordId']
                    objects={r['release']['objectId'] for r in current}
                    if len(objects)>1:raise error('IMPORT_SCHEME_AMBIGUOUS','同一业务方案存在多个对象，需要人工核对。')
                    object_id=next(iter(objects)) if objects else str(uuid5(NAMESPACE_URL,'resident:'+digest(key(d))))
                    request=CatalogDraftRequest.model_validate({'categoryCode':'RETAIL_TOU_TARIFF','objectId':object_id,'scopeType':'GLOBAL','ownerOemId':None,
                        'validFrom':d['effectiveFromMonth']+'-01T00:00:00Z','validTo':None,'businessMonth':d['effectiveFromMonth'],
                        'businessEndMonth':d['effectiveToMonthExclusive'],'sourceRefs':[{'sourceId':str(uuid4()),'sourceTypeCode':'IMPORTED_SOURCE_FILE','locator':SHEET+'!'+','.join(map(str,g['rows'])),'version':'EXCEL-V1','sha256':parsed['fileSha256']}],'data':d})
                    draft=self.catalog._draft_record(TYPE,request,actor,'2.0.0')
                    proposed=plan_residential_publication(draft,current)['record']
                    if same and business_data(same[0]['data'])==business_data(proposed['data']):action='SKIP'
                    else:
                        affected=[r for r in current if r['release']['releaseId'] in plan_residential_publication(draft,current)['replaceReleaseIds']]
                        action='UPDATE' if affected else 'ADD'
                        changes=differences([business_data(r['data']) for r in affected],[business_data(proposed['data'])])
                    d=proposed['data']
                except ValidationError as exc:
                    for detail in exc.errors():
                        path='/'+('/'.join(str(x) for x in detail['loc']))
                        origin=next((v for p,v in sorted(g['fieldOrigins'].items(),key=lambda x:-len(x[0])) if path.startswith(p)),None)
                        column='价格单位' if 'Currency' in detail['msg'] or 'currency' in path else '阶梯'
                        row=g['rows'][0]
                        if origin:
                            from openpyxl.utils import column_index_from_string
                            match=re.search(r'!([A-Z]+)(\d+)$',origin);column=HEADERS[column_index_from_string(match[1])-1];row=int(match[2])
                        issues.append({'sheet':SHEET,'row':row,'column':column,'code':'IMPORT_VALUE_INVALID','message':'字段不符合居民数据格式：'+detail['msg']})
                except CatalogRuntimeError as exc:issue(exc.code,str(exc),'结束月份（不含）' if exc.code=='IMPORT_MONTH_INVALID' else '地区')
            item={'groupId':g['groupId'],'region':g['region'],'scheme':d.get('displayName',''),'fromMonth':d.get('effectiveFromMonth',''),
                'toMonthExclusive':d.get('effectiveToMonthExclusive'),'action':action,'status':'SKIPPED' if action=='SKIP' else 'HOLD' if action=='HOLD' else 'PENDING',
                'issues':issues,'changes':changes,'proposed':d,'current':[r['data'] for r in current],
                'rows':g['rows'],'fieldOrigins':g['fieldOrigins'],'releaseId':None,'error':None}
            if g.get('sourceGroupId'):item['sourceGroupId']=g['sourceGroupId']
            items.append(item)
            if action in ('ADD','UPDATE'):
                internal[g['groupId']]={'group':g,'baseline':projection(current),'geo':geo,'request':request.model_dump(mode='json',by_alias=True),'reserved':None}
        # Do not let multiple overlapping proposals for one scheme silently
        # rewrite each other's approval. Nonoverlapping explicit versions work.
        for i,a in enumerate(items):
            if a['action'] not in ('ADD','UPDATE'):continue
            for b in items[:i]:
                if b['groupId'] not in internal or key(a['proposed'])!=key(b['proposed']):continue
                if (a['toMonthExclusive'] is None or b['fromMonth']<a['toMonthExclusive']) and (b['toMonthExclusive'] is None or a['fromMonth']<b['toMonthExclusive']):
                    for item in (a,b):
                        item.update(action='HOLD',status='HOLD');item['issues'].append({'sheet':SHEET,'row':item['rows'][0],'column':'结束月份（不含）','code':'IMPORT_OVERLAPPING_ROWS','message':'同文件该方案的政策月份重叠，请明确结束月份后重新预览。'})
        for g in parsed['heldReferenceGroups']:
            if g['geographicBinding']['countryCode']!=country:continue
            items.append({'groupId':g['groupId'],'region':region_label(g),'scheme':g['geographicBinding'].get('utilityScope') or '居民方案（待确认）','fromMonth':g['policyMonthWindow']['from'],
                'toMonthExclusive':g['policyMonthWindow']['toExclusive'],'action':'HOLD','status':'HOLD','issues':[{'sheet':'填写说明','row':None,'column':'待处理原因','code':g['status'],'message':HOLD_REASONS.get(g['status'],'原资料仍有未确认的适用范围、周期或档界')}],
                'changes':[],'proposed':None,'current':[],'rows':[],'fieldOrigins':{},'releaseId':None,'error':None})
        counts={action:sum(i['action']==action for i in items) for action in ('ADD','UPDATE','SKIP','HOLD')}
        preview_hash=digest({'fileSha256':parsed['fileSha256'],'country':country,'items':items,'baselines':{k:v['baseline'] for k,v in internal.items()}})
        batch_id=str(uuid5(NAMESPACE_URL,'resident-excel:'+preview_hash));existing=await self.store.get(batch_id)
        if existing:return public(existing)
        state={'batchId':batch_id,'countryCode':country,'createdAt':datetime.now(timezone.utc).isoformat(),'fileSha256':parsed['fileSha256'],
            'previewSha256':preview_hash,'counts':counts,'items':items,'status':'PREVIEW','records':[deepcopy(r) for r in plan['records'] if known[r['groupId']]['geographicBinding']['countryCode']==country],
            '_groups':internal,'_approval':None}
        candidates=[]
        for item in items:
            candidates.append({'candidateId':str(uuid5(UUID(batch_id),item['groupId'])),'targetCatalogType':TYPE,'targetCategoryCode':'RETAIL_TOU_TARIFF',
                'sourceAssetId':'EXCEL:'+parsed['fileSha256'],'sourceLocator':SHEET,'sourceVersion':'1','sourceSha256':parsed['fileSha256'],
                'sourceRecordKey':item['groupId'],'provinceCode':None,'gridAreaCode':None,'classification':'PENDING_REVIEW',
                'rawPayload':{'rows':item['rows'],'fieldOrigins':item['fieldOrigins']},'mappedPayload':item['proposed'],
                'conflictGroup':None,'blockerCodes':[x['code'] for x in item['issues']],
                'issues':[{'severity':'WARNING','code':x['code'],'message':x['message'],'fieldPath':'/data'} for x in item['issues']]})
        request=ImportBatchApplyRequest.model_validate({'batchId':batch_id,'sourceManifestSha256':parsed['fileSha256'],
            'importerVersion':'resident-excel-v1:'+country+':'+preview_hash,'summary':{'countryCode':country,'counts':counts},'candidates':candidates})
        await self.store.stage(request,state,actor)
        return public(await self._state(batch_id,country))

    async def _check(self,state,item,rows,snapshot):
        g=state['_groups'][item['groupId']];reserved=g['reserved'];rid=reserved['release']['releaseId'] if reserved else None
        owned={v['reserved']['release']['releaseId'] for v in state['_groups'].values() if v['reserved']}
        rows=[r for r in rows if not (r['release']['status']=='DRAFT' and r['release']['releaseId'] in owned)]
        if projection(relevant(rows,g['group']['data'],rid))!=g['baseline']:
            raise error('IMPORT_PREVIEW_STALE','正式值或草稿已改变，请重新上传预览后确认。')
        current=await resolve_group(deepcopy(g['group']),snapshot)
        if current['fingerprint']!=g['geo']['fingerprint']:raise error('IMPORT_PREVIEW_STALE','地区或价区适用范围已改变，请重新预览。')

    async def confirm(self,batch_id,country,request,actor):
        async with self.store.lock(batch_id):
            state=await self._state(batch_id,country);ids=request['groupIds'];updates=request['updateGroupIds']
            if request['previewSha256']!=state['previewSha256'] or not ids or len(set(ids))!=len(ids) or len(set(updates))!=len(updates):
                raise error('IMPORT_CONFIRMATION_INVALID','确认快照或所选条目无效。',422)
            chosen=[i for i in state['items'] if i['groupId'] in ids]
            if len(chosen)!=len(ids) or any(i['action'] not in ('ADD','UPDATE') for i in chosen) or set(updates)!={i['groupId'] for i in chosen if i['action']=='UPDATE'}:
                raise error('IMPORT_UPDATE_CONFIRMATION_REQUIRED','必须逐组确认更新差异；待处理和跳过项不能发布。',422)
            approval={'groupIds':sorted(ids),'updateGroupIds':sorted(updates),'previewSha256':request['previewSha256']}
            if state['_approval'] is not None and state['_approval']!=approval:raise error('IMPORT_CONFIRMATION_INVALID','已确认的批次范围不能改变，请另建预览。')
            if state['status']=='COMPLETED':return public(state)
            pending=[i for i in chosen if i['status']!='VERIFIED']
            if not pending:
                state['status']='COMPLETED';await self.store.save(state);return public(state)
            rows=await self.repository.list(TYPE);snapshot=await self.repository.read_geo_snapshot()
            # A committed response may have been lost before receipt.save. Its
            # exact reserved release is recovered before checking old baselines.
            for item in pending:
                g=state['_groups'][item['groupId']];reserved=g['reserved']
                found=await self.repository.get(reserved['release']['releaseId']) if reserved else None
                if found and found[1]['release']['status']=='PUBLISHED':
                    await self._verified(state,item,found[1]);await self.store.save(state)
                    return public(state)
                await self._check(state,item,rows,snapshot)
            state['_approval']=approval;state['status']='RUNNING';await self.store.save(state)
            item=pending[0];g=state['_groups'][item['groupId']]
            if g['reserved'] is None:
                g['reserved']=self.catalog._draft_record(TYPE,CatalogDraftRequest.model_validate(g['request']),actor,'2.0.0')
                item['releaseId']=g['reserved']['release']['releaseId'];await self.store.save(state)
            reserved=g['reserved'];rid=reserved['release']['releaseId']
            try:
                found=await self.repository.get(rid)
                if found is None:
                    reserved=await self.repository.save(TYPE,reserved)
                else:
                    expected=deepcopy(reserved);expected['release']['version']=found[1]['release']['version']
                    if canonical_record(found[1])!=canonical_record(expected):raise error('IMPORT_PREVIEW_STALE','本批次草稿已被修改，请重新核对。')
                    reserved=found[1]
                g['reserved']=reserved;await self.store.save(state)
                # Revision precedes the last GEO/baseline checks. The normal
                # publication transaction compares it under its revision lock.
                publication=await self.repository.publication_snapshot(TYPE,rid)
                await self._check(state,item,await self.repository.list(TYPE),await self.repository.read_geo_snapshot())
                async def capture(plan,snapshot):
                    g['transition']={'plan':plan,'before':relevant(snapshot['records'],reserved['data'],rid)}
                    await self.store.save(state)
                formal=await self.catalog.publish(TYPE,rid,actor,authorized_record=reserved,expected_formal_revision=publication['revision'],before_publication=capture)
                await self._verified(state,item,formal)
            except Exception as exc:
                item['error']={'code':getattr(exc,'code','IMPORT_STEP_FAILED'),'message':'本组未完成核验；已完成组保留。可重试，若内容已改变请重新预览。'}
                state['status']='PARTIAL';await self.store.save(state)
                return public(state)
            await self.store.save(state);return public(state)

    async def _verified(self,state,item,formal):
        g=state['_groups'][item['groupId']];expected=item['proposed'];rid=g['reserved']['release']['releaseId']
        if canonical_record(formal)!=canonical_record(g['transition']['plan']['record']):
            raise error('IMPORT_READBACK_MISMATCH','发布版本或来源已被另一操作改变，不能作为本次导入的成功回执。')
        if formal['release']['releaseId']!=rid or formal['release']['status']!='PUBLISHED' or business_data(formal['data'])!=business_data(expected):
            raise error('IMPORT_READBACK_MISMATCH','发布后的精确值与已确认预览不一致。')
        admin=await self.catalog.get_admin(TYPE,rid);consumer=await self.catalog.get_consumer(TYPE,rid)
        d=formal['data']
        from ..residential_tariff import residential_price_area_reference
        months={d['effectiveFromMonth']}|{r['fromMonth'] for r in d.get('priceAreaReferences',[]) if r['fromMonth']>=d['effectiveFromMonth'] and (d['effectiveToMonthExclusive'] is None or r['fromMonth']<d['effectiveToMonthExclusive'])}
        for month in months:
            selected=await self.catalog.select_residential_effective(country_code=d['countryCode'],price_area_object_id=d['priceAreaObjectId'],
                business_month=month,scheme_code=d['schemeCode'],voltage_kv='0.22')
            if admin!=formal or consumer['record']!=residential_consumer_record(formal) or selected['record']!=consumer['record'] or (d.get('priceAreaReferences') and selected.get('priceAreaReference')!=residential_price_area_reference(d,month)):
                raise error('IMPORT_READBACK_MISMATCH','后台、分类查询的精确值不一致。')
        # Verify the exact expected post-transaction set, including retained
        # history IDs captured before commit. Never adopt another writer's
        # changes into the remaining groups' approved baselines.
        rows=await self.repository.list(TYPE)
        transition=g['transition'];plan=transition['plan']
        expected_rows=[r for r in transition['before'] if r['release']['releaseId'] not in plan['replaceReleaseIds']]+[formal]
        actual={r['release']['releaseId']:r for r in relevant(rows,d)}
        for retained in plan.get('residentialRetainedRecords',[]):
            kept=deepcopy(retained);current=actual.get(kept['release']['releaseId'])
            if current is None:raise error('IMPORT_PREVIEW_STALE','发布后的历史月份或正式值已改变，请重新预览。')
            kept['release'].update(version=current['release']['version'],status='PUBLISHED',publishedAt=formal['release']['publishedAt'],publishedBy=formal['release']['publishedBy'])
            expected_rows.append(kept)
        if projection(sorted(expected_rows,key=lambda r:r['release']['releaseId']))!=projection(relevant(rows,d)):
            raise error('IMPORT_PREVIEW_STALE','发布后检测到其他目录修改；不会替剩余条目重新确认。')
        item.update(status='VERIFIED',error=None,releaseId=rid)
        for row in state['records']:
            if row['groupId']==item['groupId']:row['receipt']={'releaseId':rid,'status':'VERIFIED','dataSha256':digest(formal['data'])}
            elif row['groupId']==item.get('sourceGroupId'):
                receipts=row.setdefault('targetReceipts',[])
                receipts[:]=[r for r in receipts if r['priceAreaObjectId']!=d['priceAreaObjectId']]
                receipts.append({'priceAreaObjectId':d['priceAreaObjectId'],'releaseId':rid,'status':'VERIFIED','dataSha256':digest(formal['data'])})
        for other in state['items']:
            if other['groupId'] in state['_groups'] and other['status']!='VERIFIED' and key(other['proposed'])==key(d):
                other_g=state['_groups'][other['groupId']];other_g['baseline']=projection(relevant(rows,d))
        selected_ids=state['_approval']['groupIds']
        state['status']='COMPLETED' if all(i['status']=='VERIFIED' for i in state['items'] if i['groupId'] in selected_ids) else 'RUNNING'
