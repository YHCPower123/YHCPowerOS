import type { CatalogRecord, PublishedGeoOptions } from '../api/catalog';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import primitives from '../../../../contracts/common/primitives/v1/schema.json';
import touSchema from '../../../../contracts/tou-period/v3/schema.json';

export type TouAreaPlanImportContext = {
  countryCode: string;
  optionsCountryCode: string;
  area: PublishedGeoOptions['priceAreas'][number];
  predecessor: CatalogRecord | null;
  published: readonly CatalogRecord[];
};

const ajv = new Ajv2020({ allErrors:true, strict:false });
addFormats(ajv);
ajv.addKeyword({keyword:'x-yhcpower-uniqueBy',type:'array',schemaType:'string',validate:(key:string,rows:Record<string,unknown>[])=>new Set(rows.map(row=>row[key])).size===rows.length});
ajv.addSchema(primitives);ajv.addSchema(touSchema);
const validate=ajv.compile({type:'object',additionalProperties:false,required:['schemaVersion','draft'],properties:{
  schemaVersion:{const:'3.0.0'},draft:{type:'object',additionalProperties:false,
    required:['categoryCode','objectId','scopeType','ownerOemId','validFrom','validTo','businessMonth','sourceRefs','data'],properties:{
      categoryCode:{const:'TOU_PLAN'},objectId:{$ref:primitives.$id+'#/$defs/Uuid'},countryCode:{type:'string',pattern:'^[A-Z]{2}$'},
      scopeType:{const:'GLOBAL'},ownerOemId:{type:'null'},validFrom:{$ref:primitives.$id+'#/$defs/UtcTimestamp'},
      validTo:{anyOf:[{$ref:primitives.$id+'#/$defs/UtcTimestamp'},{type:'null'}]},
      businessMonth:{type:'string',pattern:'^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$'},
      businessEndMonth:{anyOf:[{type:'string',pattern:'^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$'},{type:'null'}]},
      sourceRefs:{type:'array',minItems:1,uniqueItems:true,items:{$ref:primitives.$id+'#/$defs/SourceRef'}},
      data:{$ref:touSchema.$id+'#/$defs/TouPlanData'},
    }},
}});
const sameSet=(a:unknown,b:unknown)=>Array.isArray(a)&&Array.isArray(b)&&JSON.stringify([...a].sort())===JSON.stringify([...b].sort());

/** UI-only file decoding. Published identity comes from the explicit formal context,
 * not filenames, a guessed country, or an import-candidate endpoint. */
export function parseTouAreaPlanImport(text: string, context: TouAreaPlanImportContext): Record<string, any> {
  let input:unknown;
  try{input=JSON.parse(text);}catch{throw new Error('文件无法读取，请重新选择。您填写的内容没有改变。');}
  if(!validate(input))throw new Error('文件格式不对，请重新选择。您填写的内容没有改变。');
  const draft=(input as {draft:Record<string,any>}).draft;
  const {predecessor,area,countryCode,optionsCountryCode}=context;
  if(!/^[A-Z]{2}$/.test(countryCode)||optionsCountryCode!==countryCode||draft.countryCode!==undefined&&draft.countryCode!==countryCode)
    throw new Error('文件与当前国家不一致，请重新选择国家及已发布区域。');
  const prior=predecessor?.release;
  if(!predecessor&&context.published.length)throw new Error('这个区域已有时段，请选择在哪一段后面新增。');
  if(prior&&(prior.status!=='PUBLISHED'||prior.categoryCode!=='TOU_PLAN'||prior.schemaVersion!=='3.0.0'
    ||prior.scopeType!=='GLOBAL'||prior.ownerOemId!==null||prior.objectId!==draft.objectId
    ||predecessor!.data.priceAreaObjectId!==area.priceAreaObjectId))
    throw new Error('文件与所选时段不对应，请重新选择。');
  if(draft.data.priceAreaObjectId!==area.priceAreaObjectId||draft.data.priceAreaReleaseId!==area.priceAreaReleaseId)
    throw new Error('文件里的电价区域与当前区域不一致。');
  if(predecessor&&(!sameSet(draft.data.applicableCities,predecessor.data.applicableCities)
    ||!sameSet(draft.data.applicableUserCategories,predecessor.data.applicableUserCategories)
    ||!sameSet(draft.data.applicableUserTypes,predecessor.data.applicableUserTypes)))
    throw new Error('文件里的用电分类与所选时段不一致。');
  const start=draft.businessMonth,end=draft.businessEndMonth;
  if(end!=null||draft.validTo!=null)throw new Error('新政策截止固定为至今，请核对文件；原编辑未改变。');
  if(prior&&(typeof prior.businessMonth!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(prior.businessMonth)||start<=prior.businessMonth))
    throw new Error('新的生效月份要晚于原时段的生效月份。');
  if(prior&&['businessEndMonth','stoppedFromMonth'].some(key=>typeof prior[key]==='string'&&start>=String(prior[key])))
    throw new Error('所选时段在新的生效月份已经不适用，请选择前一段。');
  if(end!=null&&end<=start)throw new Error('截止月份必须晚于生效月份。');
  if(context.published.some(row=>row.release.status==='PUBLISHED'&&row.release.scopeType==='GLOBAL'
    &&row.release.ownerOemId===null&&row.data.priceAreaObjectId===area.priceAreaObjectId&&row.release.businessMonth===start))
    throw new Error('这个月份已经有一段时段生效，请核对。');
  if(draft.data.periods.some((row:Record<string,number>)=>row.startMinute!>=row.endMinute!))
    throw new Error('时段结束分钟必须晚于开始分钟，不能自动拆分或修正。');
  return draft;
}
