/** Internal deterministic sizing capability. No IO, presets, project selection
 * or plugin-release identities. Count thresholds use exact rational arithmetic;
 * decimal outputs use 12 places only after counts are determined. Required area
 * is conservatively represented upward and must preserve the exact panel count. */
type Ratio = {n:bigint; d:bigint};
type DecimalInput = string | null;
export interface PvFacts {
  lengthMm:DecimalInput; widthMm:DecimalInput; ratedPowerWp:DecimalInput;
  areaUtilizationRatio:DecimalInput; projectionFactor:DecimalInput;
}
export interface PvSizingResult {count:number; capacityKw:string; requiredAreaM2:string}
export interface WindCandidate {
  count:number; powerKw:string; configuration:'CONFIGURATION'|'NO_CONFIGURATION';
}
export interface ConditionCheck {conditionId:string; satisfied:boolean}
export interface CheckedWindCandidate extends WindCandidate {
  qualified:boolean|null; checks:ConditionCheck[]|null;
}
export type WindEvaluator = ((candidate:Readonly<WindCandidate>)=>ConditionCheck[])|null;
export interface StorageCapacityCandidate {
  count:number; capacityKwh:string; configuration:'CONFIGURATION'|'NO_CONFIGURATION';
}
export interface StoragePowerCandidate extends StorageCapacityCandidate {
  chargePowerKw:string|null; dischargePowerKw:string|null;
}
export interface StorageChecks {
  power:{charge:boolean|null;discharge:boolean|null}; cycle:boolean|null;
}
export interface CheckedStorageCandidate extends StoragePowerCandidate {
  powerSatisfied:boolean|null; cycleSatisfied:boolean|null; qualified:boolean|null;
  checks:StorageChecks|null;
}
export type StorageEvaluator=((candidate:Readonly<StoragePowerCandidate>)=>StorageChecks)|null;

function invalid(field:string):never {throw new Error('SCENE_SIZING_INPUT_INVALID:'+field);}
function amount(value:unknown,field:string,positive=false):Ratio {
  if(typeof value!=='string'||!/^\d{1,30}(?:\.\d{1,12})?$/.test(value)) invalid(field);
  const [integer, fraction='']=value.split('.');
  const result={n:BigInt(integer!+fraction),d:10n**BigInt(fraction.length)};
  if(positive&&result.n===0n)invalid(field);
  return result;
}
const mul=(a:Ratio,b:Ratio):Ratio=>({n:a.n*b.n,d:a.d*b.d});
const div=(a:Ratio,b:Ratio):Ratio=>({n:a.n*b.d,d:a.d*b.n});
const whole=(value:bigint):Ratio=>({n:value,d:1n});
function count(value:bigint):number {
  if(value>BigInt(Number.MAX_SAFE_INTEGER))invalid('count');
  return Number(value);
}
function decimal(value:Ratio,rounding:'NEAREST'|'UP'='NEAREST'):string {
  const scale=10n**12n;
  let scaled=value.n*scale/value.d;
  const remainder=value.n*scale%value.d;
  if(rounding==='UP'?remainder!==0n:remainder*2n>=value.d)scaled++;
  const integer=scaled/scale, fraction=(scaled%scale).toString().padStart(12,'0').replace(/0+$/,'');
  return integer.toString()+(fraction?'.'+fraction:'');
}
function pvFacts(input:PvFacts) {
  const length=amount(input.lengthMm,'lengthMm',true);
  const width=amount(input.widthMm,'widthMm',true);
  const power=amount(input.ratedPowerWp,'ratedPowerWp',true);
  const utilization=amount(input.areaUtilizationRatio,'areaUtilizationRatio',true);
  if(utilization.n>utilization.d)invalid('areaUtilizationRatio');
  const projection=amount(input.projectionFactor,'projectionFactor',true);
  const panelArea=div(mul(length,width),whole(1000000n));
  return {power,requiredPerPanel:div(mul(panelArea,projection),utilization)};
}
function pvResult(panels:bigint,facts:ReturnType<typeof pvFacts>):PvSizingResult {
  // Conservative output precision is not a change to the formula or its inputs.
  // If the representation would imply additional panels, do not return a false
  // forward/reverse identity. Likewise reject an area the input domain cannot read.
  const requiredAreaM2=decimal(mul(whole(panels),facts.requiredPerPanel),'UP');
  if(!/^\d{1,30}(?:\.\d{1,12})?$/.test(requiredAreaM2)) {
    throw new Error('SCENE_SIZING_AREA_PRECISION_UNREPRESENTABLE');
  }
  const representedCount=div(amount(requiredAreaM2,'requiredAreaM2'),facts.requiredPerPanel);
  if(representedCount.n/representedCount.d!==panels) {
    throw new Error('SCENE_SIZING_AREA_PRECISION_UNREPRESENTABLE');
  }
  return {count:count(panels),capacityKw:decimal(div(mul(whole(panels),facts.power),whole(1000n))),
    requiredAreaM2};
}
export function pvAreaSizing(input:PvFacts & {areaM2:DecimalInput}):PvSizingResult {
  const facts=pvFacts(input), area=amount(input.areaM2,'areaM2');
  const quantity=div(area,facts.requiredPerPanel);
  return pvResult(quantity.n/quantity.d,facts);
}
export function pvRequiredArea(input:PvFacts & {count:number}):PvSizingResult {
  if(!Number.isSafeInteger(input.count)||input.count<0)invalid('count');
  return pvResult(BigInt(input.count),pvFacts(input));
}
export function windIntegerCandidates(
  input:{recommendedCapacityKw:DecimalInput;ratedPowerKw:DecimalInput},
  evaluate:WindEvaluator
):{equivalentCount:string;candidates:CheckedWindCandidate[]} {
  const recommendation=amount(input.recommendedCapacityKw,'recommendedCapacityKw');
  const rating=amount(input.ratedPowerKw,'ratedPowerKw',true);
  const equivalent=div(recommendation,rating),floor=equivalent.n/equivalent.d;
  const ceil=floor+(equivalent.n%equivalent.d===0n?0n:1n);
  if(evaluate!==null&&typeof evaluate!=='function')throw new Error('SCENE_SIZING_EVALUATION_INVALID');
  const candidates=[...new Set([floor,ceil])].map(quantity=>{
    const candidate:WindCandidate={count:count(quantity),powerKw:decimal(mul(whole(quantity),rating)),
      configuration:quantity===0n?'NO_CONFIGURATION':'CONFIGURATION'};
    if(quantity===0n)return {...candidate,qualified:false,checks:null};
    const checks=evaluate?.(Object.freeze({...candidate}))??null;
    if(checks!==null) {
      if(!Array.isArray(checks))throw new Error('SCENE_SIZING_EVALUATION_INVALID');
      const ids=new Set<string>();
      for(let i=0;i<checks.length;i++) {
        const check=checks[i];
        if(!Object.hasOwn(checks,i)||!check||typeof check.conditionId!=='string'||
          !check.conditionId.trim()||typeof check.satisfied!=='boolean'||ids.has(check.conditionId)) {
          throw new Error('SCENE_SIZING_EVALUATION_INVALID');
        }
        ids.add(check.conditionId);
      }
    }
    return {...candidate,qualified:checks?.length?checks.every(check=>check.satisfied):null,
      checks:checks===null?null:checks.map(check=>({...check}))};
  });
  return {equivalentCount:decimal(equivalent),candidates};
}

/** Capacity-only conversion. Power/cycle checks are separate consumers; this
 * function neither claims qualification nor changes candidates to satisfy them. */
export function storageCapacityCandidates(input:{
  targetCapacityKwh:DecimalInput; singleCabinetCapacityKwh:DecimalInput;
}):{equivalentCount:string;candidates:StorageCapacityCandidate[]} {
  const target=amount(input.targetCapacityKwh,'targetCapacityKwh');
  const capacity=amount(input.singleCabinetCapacityKwh,'singleCabinetCapacityKwh',true);
  const equivalent=div(target,capacity),floor=equivalent.n/equivalent.d;
  const ceil=floor+(equivalent.n%equivalent.d===0n?0n:1n);
  return {equivalentCount:decimal(equivalent),candidates:[...new Set([floor,ceil])].map(quantity=>({
    count:count(quantity),capacityKwh:decimal(mul(whole(quantity),capacity)),
    configuration:quantity===0n?'NO_CONFIGURATION':'CONFIGURATION',
  }))};
}

/** Actual product integer conversion only, not load sizing or seven-tier
 * dispatch. Unknown power facts/checks cannot be converted into qualification. */
export function storageIntegerRecommendation(input:{
  targetCapacityKwh:DecimalInput;singleCabinetCapacityKwh:DecimalInput;
  ratedChargePowerKw:DecimalInput;ratedDischargePowerKw:DecimalInput;
},evaluate:StorageEvaluator):{equivalentCount:string;candidates:CheckedStorageCandidate[]} {
  const capacity=storageCapacityCandidates(input);
  const charge=input.ratedChargePowerKw===null?null:amount(input.ratedChargePowerKw,'ratedChargePowerKw');
  const discharge=input.ratedDischargePowerKw===null?null:amount(input.ratedDischargePowerKw,'ratedDischargePowerKw');
  if(evaluate!==null&&typeof evaluate!=='function')throw new Error('SCENE_SIZING_EVALUATION_INVALID');
  const tri=(values:Array<boolean|null>):boolean|null=>values.includes(false)?false:values.every(v=>v===true)?true:null;
  const candidates=capacity.candidates.map(value=>{
    const candidate:StoragePowerCandidate={...value,
      chargePowerKw:charge===null?null:decimal(mul(whole(BigInt(value.count)),charge)),
      dischargePowerKw:discharge===null?null:decimal(mul(whole(BigInt(value.count)),discharge))};
    if(value.count===0)return {...candidate,powerSatisfied:false,cycleSatisfied:false,qualified:false,checks:null};
    const checks=evaluate?.(Object.freeze({...candidate}))??null;
    if(checks!==null){
      const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
      const valid=(v:unknown)=>v===null||typeof v==='boolean';
      if(!object(checks)||Object.keys(checks).sort().join('|')!=='cycle|power'||!object(checks.power)||
        Object.keys(checks.power).sort().join('|')!=='charge|discharge'||
        !valid(checks.power.charge)||!valid(checks.power.discharge)||!valid(checks.cycle)) {
        throw new Error('SCENE_SIZING_EVALUATION_INVALID');
      }
    }
    const normalized:StorageChecks|null=checks===null?null:{power:{
      charge:charge===null?null:checks.power.charge,discharge:discharge===null?null:checks.power.discharge},cycle:checks.cycle};
    const powerSatisfied=normalized===null?null:tri([normalized.power.charge,normalized.power.discharge]);
    const cycleSatisfied=normalized?.cycle??null;
    return {...candidate,powerSatisfied,cycleSatisfied,qualified:tri([powerSatisfied,cycleSatisfied]),checks:normalized};
  });
  return {equivalentCount:capacity.equivalentCount,candidates};
}
