import {flushPromises,mount} from '@vue/test-utils';
import {expect,it} from 'vitest';
import EnergyBillDialog from '../features/coupling/EnergyBillDialog.vue';
import {agencyContext,deriveAgencyBill,type AgencyPriceBasis} from './billAgencyConversion';
import {readAgencyPrice} from './billAgencyPrice';
import {emptyBill,projectBillPrices} from './couplingProjection';
import {CouplingSession} from './couplingSession';
import {readCouplingValuation} from './couplingAdapters';
import {createCouplingWorkspacePorts,type CouplingSourceSnapshot,type CouplingWorkspaceInput} from './couplingCatalog';

const id='00000000-0000-4000-8000-000000000001';
const rule={
 release:{contractVersion:'1.0.0',schemaVersion:'2.0.0',categoryCode:'PROXY_TARIFF_RULE',objectId:id,
  releaseId:id,version:1,scopeType:'GLOBAL',ownerOemId:null,status:'PUBLISHED',validFrom:'2026-01-01T00:00:00Z',
  validTo:null,sourceRefs:[{sourceId:id,sourceTypeCode:'DOCUMENT',locator:'test'}],createdAt:'2026-01-01T00:00:00Z',
  createdBy:id,publishedAt:'2026-01-01T00:00:00Z',publishedBy:id},
 data:{countryCode:'CN',regionObjectId:id,displayName:'测试电价规则',areaKey:'TEST',areaName:'测试价区',
  effectiveFromMonth:'2026-01',effectiveToMonthExclusive:null,sourceMonth:null,pricingMode:'RATIO',
  applicability:{},archiveNotes:'',ruleDescription:null,
  calculation:{peakUpliftRatio:'0.5',valleyReductionRatio:'0.5',sharpEnabled:true,sharpUpliftRatio:'0.2',sharpBase:'PEAK',
   deepValleyEnabled:true,deepValleyReductionRatio:'0.2',deepValleyBase:'VALLEY',
   componentParticipation:{transmissionDistribution:true,lineLoss:false,systemOperation:false,governmentFund:false,otherFees:false}}},
};

function sample(){
 const bill=emptyBill('2027-01');
 const basis:AgencyPriceBasis={version:1,contextKey:'test',formalRevision:1,ruleJson:JSON.stringify(rule),
  months:bill.months.map((row,i)=>({month:row.month,tariffReleaseId:id,priceAreaObjectId:id,
   agencyPurchasePrice:i===1?'0.5':'0.4',fees:{transmissionDistribution:'0.1',lineLoss:'0.02',
    systemOperation:'0.03',governmentFund:'0',otherFees:'0'},baselinePrices:['0.95','0.8','0.55','0.3','0.25'],
   tiers:[true,true,true,true,true]}))};
 bill.agencyConversion=basis;
 return bill;
}

it('inverts the recognized flat rate and uses the existing relative-month method to fill gaps',()=>{
 const bill=sample();
 bill.months[0]!.bandPrices=['1.13','0.96','0.65000000','0.35','0.29'];
 const result=deriveAgencyBill(bill);
 expect(result.issues).toEqual([]);
 expect(result.bill.months[0]).toMatchObject({agencyPurchasePriceCnyPerKwh:'0.5',agencyDerived:true,
  origins:{agencyPurchasePrice:'SIMULATED',bandPrices:Array(5).fill('USER')}});
 expect(result.bill.months[0]!.bandPrices).toEqual(bill.months[0]!.bandPrices);
 expect(result.bill.months[1]).toMatchObject({agencyPurchasePriceCnyPerKwh:'0.625',
  origins:{agencyPurchasePrice:'SIMULATED',bandPrices:Array(5).fill('SIMULATED')}});
 expect(projectBillPrices(result.bill.months[1]!)).toEqual(['1.355','1.1375','0.775','0.4125','0.34']);
 expect(deriveAgencyBill(result.bill)).toEqual(result);
});

it('uses a supported non-flat input when needed, honors direct agency inputs, and leaves a no-input bill alone',()=>{
 const bill=sample();
 expect(deriveAgencyBill(bill).bill).toEqual(bill);
 bill.months[0]!.bandPrices[1]='0.95';
 bill.months[1]!.agencyPurchasePriceCnyPerKwh='0.5';
 bill.months[1]!.bandPrices[2]='0.9';
 const {bill:result}=deriveAgencyBill(bill);
 expect(result.months[0]!.agencyPurchasePriceCnyPerKwh).toBe('0.5');
 expect(result.months[1]!.agencyPurchasePriceCnyPerKwh).toBe('0.5');
 expect(result.months[1]!.bandPrices[2]).toBe('0.9');
 expect(result.months[2]!.agencyPurchasePriceCnyPerKwh).toBe('0.45');
});

it('shows the derived prices in the established bill dialog without an extra ZIP picker',async()=>{
 const bill=sample();
 bill.months[0]!.bandPrices[2]='0.65000000';
 const wrapper=mount(EnergyBillDialog,{props:{open:true,value:bill,
  meteringPoint:{name:'计量点1',number:'fixture'},retainFile:async()=>{},
  prepareAgency:async()=>bill.agencyConversion!,
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[]}});
 try{
  await flushPromises();
  expect(wrapper.find('input[accept=".zip"]').exists()).toBe(false);
  expect(wrapper.find('[data-bill-meter-confirm]').exists()).toBe(true);
  await wrapper.get('[data-bill-view="PRICE"]').trigger('click');
  expect(wrapper.get<HTMLInputElement>('[data-bill-price="0-2"]').element.value).toBe('0.65000000');
  expect(wrapper.get<HTMLInputElement>('[data-bill-agency="0"]').element.value).toBe('0.5');
  expect(wrapper.get('[data-bill-price="1-1"]').attributes('data-value-origin')).toBe('SIMULATED');
  await wrapper.get('[data-bill-price="0-2"]').setValue('0.75');
  expect(wrapper.get<HTMLInputElement>('[data-bill-agency="0"]').element.value).toBe('0.6');
  expect(wrapper.get<HTMLInputElement>('[data-bill-agency="1"]').element.value).toBe('0.75');
 }finally{wrapper.unmount();}
});

it('feeds recognised and gap-filled prices into the same historical and simulation valuation',async()=>{
 const bill=sample();
 bill.months[0]!.bandPrices[2]='0.65000000';
 bill.months[0]!.reportedTotalKwh='100';
 const session=new CouplingSession('CN'),common={...session.common,businessMonth:'2027-01',provinceObjectId:id};
 bill.agencyConversion!.contextKey=agencyContext(common,bill);
 const input:CouplingWorkspaceInput={common,bill,models:[],modelInputs:{},economicProfiles:{},references:{},
  load:null,climate:null,evaluation:session.evaluation};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 const prepared=await ports.prepareBasics!(input,false);
 expect(prepared.bill!.months[1]!.bandPrices[2]).toBe('0.775');

 const key=JSON.stringify(['HISTORY','CN',common.projectType,'2027-01',id,null,null,bill.tariffScope,null]);
 const source={countryCode:'CN',projectType:common.projectType,businessMonth:'2027-01',
  sessionId:'test',products:[],scenes:{},weatherIndex:null,weatherReference:null,wind:{},valuations:{[key]:{
   kind:'TARIFF',source:{kind:'TARIFF'},classification:null,confidenceClassification:null,
   tariffFacts:Object.fromEntries(Array.from({length:12},(_,i)=>i+1).map(month=>['2026-'+String(month).padStart(2,'0'),{currency:'CNY',energyUnit:'CNY/kWh',
    rates:[{tierCode:'FLAT',energyPrice:'0.55'}],
    periods:[{month,dayTypeCode:'ALL_DAYS',tierCode:'FLAT',startMinute:0,endMinute:1440,order:0}]}])),
  }}} as unknown as CouplingSourceSnapshot;
 const priced={...input,bill:prepared.bill!};
 const sources={...source,readers:{},restored:true};
 const history=await readCouplingValuation(priced,prepared,sources,'HISTORY');
 expect(history?.exact[0]?.text()).toBe('0.65');
 const simulation=await readCouplingValuation(priced,prepared,sources,'SIMULATION');
 expect(simulation?.dispatch).toHaveLength(8760);
 expect(simulation?.dispatch.every(price=>price!==null)).toBe(true);
 expect(simulation?.exact[0]?.text()).toBe('0.775');
 expect(simulation?.exact[8760-31*24]?.text()).toBe('0.65');
});

it('prices every other month with its own transmission, line-loss and system fees under the province rule',()=>{
 const bill=sample();
 bill.months[0]!.agencyPurchasePriceCnyPerKwh='0.5';bill.months[0]!.origins={totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null),agencyPurchasePrice:'USER'};
 Object.assign(bill.agencyConversion!.months[2]!.fees,{transmissionDistribution:'0.2',lineLoss:'0.04',systemOperation:'0.06'});
 const {bill:result,issues}=deriveAgencyBill(bill);
 expect(issues).toEqual([]);
 // Both months take 0.4 × (0.5 ÷ 0.4) = 0.5; only transmission floats in this province.
 expect(result.months[3]!.bandPrices.slice(1,4)).toEqual(['0.95','0.65','0.35']);
 expect(result.months[2]!.bandPrices.slice(1,4)).toEqual(['1.15','0.8','0.45']);
});

it('reads the purchase price from the field first, then from the component, and keeps a cleared field empty',()=>{
 const components=[{componentCode:'AGENCY_PURCHASE_PRICE',energyPrice:'0.3556'}];
 expect(readAgencyPrice({components})).toBe('0.3556');
 expect(readAgencyPrice({agencyPurchasePriceCnyPerKwh:null,components})).toBe('0.3556');
 expect(readAgencyPrice({agencyPurchasePriceCnyPerKwh:'0.4',components})).toBe('0.4');
 expect(readAgencyPrice({agencyPurchasePriceCnyPerKwh:'',components})).toBeNull();
 expect(readAgencyPrice({components:[]})).toBeNull();
});
