import {adoptBillZipRows,billZipMatchesMeter,type BillZipConfirmation} from './billZipIntake';
import type {CouplingCommon,EnergyBillInput,ModelCode} from './couplingTypes';
import type {ProjectAiSeed} from './projectAi';
export function explicitArchivePvInputs(seed:ProjectAiSeed|undefined,models:readonly ModelCode[]):Record<string,unknown>{
 const values=seed?.modelInputs?.PV;
 if(!values||!models.includes('PV'))return {};
 return Object.fromEntries(['tiltDeg','azimuthDeg'].filter(key=>Object.hasOwn(values,key)).map(key=>[key,values[key]]));
}
export function savedBillBatchPoint(saved:{common:Pick<CouplingCommon,'businessMonth'|'meteringPoint'|'basicChargeMethod'|'transformerCapacityKva'>;bill?:EnergyBillInput;modelInputs?:Partial<Record<ModelCode,Record<string,unknown>>>},row:BillZipConfirmation,explicitPv:Record<string,unknown>={}):boolean{
  if(!saved.bill||!billZipMatchesMeter(row.meter,saved.common.meteringPoint?.number)||
    row.settings.businessMonth&&saved.common.businessMonth!==row.settings.businessMonth||!saved.bill.userEnergyEntered)return false;
  // Zero is an explicit value. Missing or defaulted values do not satisfy this receipt.
  const decimal=(v:unknown):number=>typeof v==='number'||typeof v==='string'&&v.trim()?Number(v):NaN;
  if(Object.entries(explicitPv).some(([field,expected])=>{
    const actual=decimal(saved.modelInputs?.PV?.[field]),value=decimal(expected);
    return !Number.isFinite(value)||actual!==value;
  }))return false;
  const adopted=adoptBillZipRows(saved.bill,row.meter);
  if(!adopted||adopted.rows.length!==row.meter.months.length)return false;
  if(adopted.defaultBillingMethod&&saved.common.basicChargeMethod!==adopted.defaultBillingMethod)return false;
  // The existing adoption fills an empty transformer only; explicit non-empty capacity is preserved.
  if(adopted.defaultBillingMethod==='CAPACITY'&&adopted.billingCapacityKva&&saved.common.transformerCapacityKva==null)return false;
  return adopted.rows.every(row=>{
    const actual=saved.bill!.months.find(month=>month.month===row.month),expected=adopted.bill.months.find(month=>month.month===row.month);
    if(!actual||!expected)return false;
    // Reapplying the invoice clears non-ticket cells on the detached copy.
    // Expert preparation may already have filled them. A printed zero, a
    // recorded value or an unlabelled source still requires an exact match.
    for(const field of ['bandKwh','bandPrices'] as const){
      for(let i=0;i<5;i++){
        if(row[field][i]==null&&expected[field][i]===null&&expected.origins?.[field][i]===null&&
           actual.origins?.[field][i]==='SIMULATED'&&actual[field][i]!=null){
          expected[field][i]=actual[field][i]!;
          expected.origins[field][i]='SIMULATED';
        }
      }
    }
    return JSON.stringify(actual)===JSON.stringify(expected);
  });
}
export interface BillBatchAdoptionPort {
  current(): boolean;
  persisted(row: BillZipConfirmation): Promise<boolean>;
  adopt(row: BillZipConfirmation): Promise<void>;
  completed(row: BillZipConfirmation): void;
}
export async function adoptBillBatch(rows: readonly BillZipConfirmation[], port: BillBatchAdoptionPort): Promise<void> {
  if (!rows.length || new Set(rows.map(row=>row.meter.number)).size !== rows.length ||
      new Set(rows.map(row=>row.meter.key)).size !== rows.length || rows.some(row=>!row.meter.number.trim()||!row.meter.months.length)) {
    throw Error('计量点清单不完整或存在重复，请重新核对。');
  }
  const check=()=>{if(!port.current())throw Error('项目或资料已变化，已保存部分仍保留。');};
  for (const row of rows) {
    check();
    const alreadySaved=await port.persisted(row);check();
    if(!alreadySaved){
      await port.adopt(row);check();
      const saved=await port.persisted(row);check();
      if(!saved)throw Error('计量点保存读回未完成，请重试。');
    }
    port.completed(row);
  }
}
