import type {FactoryLoadMaterial} from './factoryLoadMaterial';
import type {HourlyImport} from './couplingImports';
export interface FactoryLoadEvidence extends Omit<FactoryLoadMaterial,'load'> {
 schemaVersion:1;
 loadSha256:string;
 connectedMeterNumbers:string[]|null;
}
/** Data coverage and electrical connection are distinct, persisted facts. */
export function factoryLoadIssue(evidence:FactoryLoadEvidence|null|undefined,load:HourlyImport|null|undefined):string{
 if(!evidence||!load)return '请先采用全厂逐时负荷。';
 const measured=load.series.load_kw?.filter(v=>v!==null).length??0;
 if(load.origin==='GENERATED'||load.timestamps.length!==8760||measured!==evidence.measuredHours||8760-measured!==evidence.missingHours)return '全厂负荷资料已变化，请重新核对来源。';
 const issues:string[]=[];
 if(evidence.missingHours)issues.push(`全厂逐时负荷还缺 ${evidence.missingHours} 小时，本次不自动补齐。`);
 if(evidence.connectedMeterNumbers===null)issues.push('请确认本次光储的接入范围。');
 else if(evidence.connectedMeterNumbers.length!==evidence.coveredMeterNumbers.length||new Set(evidence.connectedMeterNumbers).size!==evidence.coveredMeterNumbers.length||evidence.connectedMeterNumbers.some(n=>!evidence.coveredMeterNumbers.includes(n)))issues.push('接入范围与全厂负荷范围不同，请补充接入范围对应的逐时负荷。');
 return issues.join(' ');
}

/** Hash only the ordered measured axis and values, identically in native validation. */
export async function factoryLoadDigest(load:HourlyImport):Promise<string>{
 const bytes=new TextEncoder().encode(JSON.stringify([load.timestamps,load.series.load_kw]));
 return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
}
