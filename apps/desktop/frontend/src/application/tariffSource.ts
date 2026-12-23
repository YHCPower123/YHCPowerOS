import reviews from '../../../../../services/platform-api/src/yhcpower_platform/catalog_distribution/verified_tariff_notices.json';
import type { CatalogRecord, CatalogRelease, ResolvedCatalogValue } from './catalogTypes';

export type TariffOriginalRef = {kind:'TOU'|'PROXY';releaseId:string;areaId:string};
type ReleaseSource = Pick<ResolvedCatalogValue,'sourceRefs'|'releaseId'|'categoryCode'>;

const sources = new Map([
  ['APPROVED_V22_WORKBOOK_ROW','已审核的电价工作簿'],
  ['APPROVED_BASE_TABLE','已审核的基础表'],
  ['ADMIN_CONFIRMED','平台管理员确认记录'],
  ['USER_SUPPLIED_IMAGE','用户提供的图片'],
  ['PUBLIC_REPUBLICATION_GRID_SCAN','公开转载的电网扫描件'],
  ['COLLECTED_ARTICLE_ROW','采集的文章表格'],
  ['COLLECTED_GRID_TABLE_IMAGE','采集的电网表格图片'],
  ['PUBLIC_REPUBLICATION_PAGE','公开转载页面'],
  ['DERIVED_CONFIRMED_SOURCE_WORKBOOK','派生核对工作簿'],
  ['OFFICIAL_PUBLICATION','官方发布资料'],
]);

/** Preserve the complete selection IDs. Only the path rendered to a reader is compacted. */
export function tariffLocation(labels: string[]) {
  return labels.map(s=>s.trim()).filter(Boolean).filter((s,i,a)=>i===0||s!==a[i-1]).join(' / ');
}

function publicTitle(s:unknown):s is string {
  return typeof s==='string' && s.length<=120 && /公告|通知|决定|方案|办法|公示|规定/u.test(s)
    && !/[\\/\x00-\x1f]|\.(?:xlsx?|csv|json|zip|sql)\b|[0-9a-f]{8}-[0-9a-f-]{27}/iu.test(s);
}

// A local match is only a candidate for an explicit, authorized detail check.
// No URL or document metadata is added to the shared catalog or saved chat card.
function reviewCandidate(record: CatalogRecord | undefined) {
  if (record?.projection !== 'business-1') return;
  const {release, data} = record;
  if ('publicNotice' in release || release.scopeType !== 'GLOBAL' || release.ownerOemId != null ||
      release.status !== 'PUBLISHED' || release.categoryCode !== 'TOU_PLAN') return;
  const matching = reviews.filter(r => r.release.releaseId === release.releaseId);
  const review = matching[0];
  if (!review || matching.length !== 1 || review.priceAreaObjectId !== data.priceAreaObjectId ||
      !Object.entries(review.release).every(([key,v]) => release[key as keyof CatalogRelease] === v)) return;
  const refs = release.sourceRefs.filter(r => r.sourceId === review.publicNotice.sourceId);
  if (refs.length !== 1 || refs[0]?.sourceTypeCode !== review.sourceTypeCode ||
      Object.keys(refs[0]).some(k=>!['sourceId','sourceTypeCode'].includes(k))) return;
  return review.publicNotice;
}

export function implementationCandidate(ref:TariffOriginalRef) {
  return ref.kind === 'TOU' && reviews.some(r=>r.release.releaseId===ref.releaseId &&
    r.priceAreaObjectId===ref.areaId && r.publicNotice.kind==='IMPLEMENTATION_NOTICE');
}

export function tariffSource(row:CatalogRecord|ResolvedCatalogValue) {
  const release:ReleaseSource='release' in row?row.release:row;
  const refs=release.sourceRefs??[];
  const data=row.data;
  const kind=release.categoryCode==='TOU_PLAN'?'TOU':'PROXY';
  // A workbook or scan may itself be named "公告". The provenance code wins.
  const names=refs.some(r=>r.sourceTypeCode)?[]:
    [...new Set([data.sourceName,...refs.map(r=>r.locator)].filter(publicTitle).map(s=>s.trim()))];
  const origins=[...new Set(refs.map(r=>sources.get(String(r.sourceTypeCode))).filter(Boolean))];
  const title=(origins.length?origins:names).join('、') || '来源类型未注明';
  const record = 'release' in row ? row : row.business?.record;
  const note = reviewCandidate(record);
  const matches = record && note && record.release.releaseId === release.releaseId &&
    record.release.objectId === ('release' in row ? row.release.objectId : row.objectId) &&
    release.categoryCode === record.release.categoryCode && data.priceAreaObjectId === record.data.priceAreaObjectId;
  if (matches) {
    const original:TariffOriginalRef = {kind:'TOU',releaseId:release.releaseId,areaId:data.priceAreaObjectId};
    return {kind,label:'分时时段',text:`平台电价库 · ${note.publisher} · 分时电价实施公告（${note.effectiveFrom} 起） · 官方文件`,original};
  }
  const reason = (record && 'publicNotice' in record.release) || data.sourceUrl ? '暂无可安全打开的原文链接' : '未提供原文链接';
  return {kind,label:kind==='TOU'?'分时时段':'代理购电价',text:'平台电价库 · '+title+' · '+reason,original:undefined};
}
