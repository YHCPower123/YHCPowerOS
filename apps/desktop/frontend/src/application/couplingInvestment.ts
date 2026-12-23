import {Exact} from './economicDecimal';
import {economicGet,type EconomicProfile} from './modelEconomicDefaults';
import {materialQuote,capacityMaterial} from './modelEconomicWorkflow';
import {couplingSelectedProduct,type CouplingPreparedSources} from './couplingCatalog';
import type {ModelCode} from './couplingTypes';
interface Quote{amountCny:string|null;exactAmount?:Exact|null;lines:unknown[]}
export interface CouplingInvestmentDisplay{materialUnitCnyPerUnit:string|null;totalUnitCnyPerUnit:string|null;split:boolean}
const number=(v:unknown)=>{if(typeof v!=='string'||!/^(?:0|[1-9]\d{0,29})(?:\.\d{1,24})?$/.test(v))throw Error('COUPLING_INVESTMENT_PRICE_INVALID');return Exact.of(v);};
/** The override is project working data. Original catalog quotation lines remain immutable evidence. */
export function applyCouplingMaterialPrice(quote:Quote,capacityBaseUnits:string,references:Record<string,unknown>):Quote{
 if(!Object.hasOwn(references,'materialUnitCnyPerUnit'))return quote;
 const price=references.materialUnitCnyPerUnit,capacity=number(capacityBaseUnits),amount=price===null?null:number(price).mul(capacity);
 return {amountCny:amount?.text()??null,exactAmount:amount,lines:[{kind:'PROJECT_MATERIAL_UNIT_PRICE',unitCnyPerBaseUnit:price,capacityBaseUnits,amountCny:amount?.text()??null,sourceLines:quote.lines}]};
}
export function couplingInvestmentDisplay(quote:Quote,capacityBaseUnits:string,profile:EconomicProfile):CouplingInvestmentDisplay{
 const split=economicGet(profile,'expense.investmentMode')==='THREE_PART';let material:string|null=null,total:string|null=null,exactMaterial:Exact|null=null;
 try{const capacity=number(capacityBaseUnits);if(capacity.compare('0')>0&&quote.amountCny!==null){exactMaterial=(quote.exactAmount??number(quote.amountCny)).div(capacity);material=exactMaterial.text();}}catch{}
 try{total=split?['engineeringCnyPerUnit','designCnyPerUnit','serviceCnyPerUnit'].reduce((sum,key)=>sum.add(number(economicGet(profile,'expense.'+key))),exactMaterial??(()=>{throw Error('COUPLING_INVESTMENT_PRICE_INVALID');})()).text():number(economicGet(profile,'expense.constructionCnyPerUnit')).text();}catch{}
 return {materialUnitCnyPerUnit:material,totalUnitCnyPerUnit:total,split};
}
export function readCouplingInvestment(model:ModelCode,values:Record<string,unknown>,profile:EconomicProfile,references:Record<string,unknown>,source:CouplingPreparedSources):CouplingInvestmentDisplay{
 const empty={materialUnitCnyPerUnit:null,totalUnitCnyPerUnit:null,split:economicGet(profile,'expense.investmentMode')==='THREE_PART'};
 if(!['PV','WIND','STORAGE','CHARGING'].includes(model))return empty;
 try{const kw=model==='CHARGING'?number(values.ratedPowerKw).mul(String(values.count)).text():number(values[model==='STORAGE'?'capacityKwh':'capacityKw']).text(),capacity=number(kw).mul('1000').text();
  const product=couplingSelectedProduct(source,model,values,model==='PV'?'moduleId':'productId',model==='PV'?'PV_MODULE':model==='WIND'?'WIND':model==='CHARGING'?'CHARGING':'STORAGE');if(!product)return empty;
  const materials=model==='CHARGING'?[{product,count:String(values.count)}]:[capacityMaterial(product,kw)];
  if(model==='PV'){const inverter=couplingSelectedProduct(source,model,values,'inverterId','PV_INVERTER');if(!inverter)return empty;materials.push({product:inverter,count:values.inverterQuantity==null?null:String(values.inverterQuantity)});}
  return couplingInvestmentDisplay(applyCouplingMaterialPrice(materialQuote(materials),capacity,references),capacity,profile);
 }catch{return empty;}
}
