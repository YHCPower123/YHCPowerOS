import Ajv from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import schema from '../../../../../contracts/catalog/data-distribution/business-1/schema.json';
import type {CatalogRecord} from './catalogTypes';
const ajv=new Ajv({strict:false});addFormats(ajv);ajv.addSchema(schema);
const record=ajv.compile({$ref:schema.$id+'#/$defs/record'});
const chunk=ajv.compile({$ref:schema.$id+'#/$defs/chunk'});
export interface BusinessSelection {projection:'business-1';formalRevision:number;record:CatalogRecord}
export const validateBusinessRecord=(value:unknown):boolean=>record(value);
export const validateBusinessChunk=(value:unknown):boolean=>chunk(value);
function canonical(v:any):string{return Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);}
export function validateBusinessSelection(value:any):boolean {
 const b=value?.business;if(b===undefined)return true;
 return !!b&&Object.keys(b).sort().join('|')==='formalRevision|projection|record'&&b.projection==='business-1'
  &&Number.isInteger(b.formalRevision)&&b.formalRevision>0&&validateBusinessRecord(b.record)
  &&canonical(value.data)===canonical(b.record.data)
  &&['objectId','releaseId','schemaVersion','categoryCode','scopeType','validFrom','validTo','sourceRefs'].every(k=>canonical(value[k])===canonical(b.record.release[k]))
  &&(value.ownerOemId??null)===(b.record.release.ownerOemId??null)
  &&(value.residential===undefined||(canonical(value.residential.record)===canonical(b.record)&&value.residential.formalRevision===b.formalRevision));
}
