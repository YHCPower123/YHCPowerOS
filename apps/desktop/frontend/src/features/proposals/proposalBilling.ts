import type { CouplingCommon,EnergyBillInput } from '../../application/couplingTypes';

/** Saved scope only. Never uses new-project defaults, transformer size or catalog guesses. */
export function proposalBillingCards(bill:EnergyBillInput,common:Pick<CouplingCommon,'basicChargeMethod'>){
  const mode=bill.tariffScope.billingMode;
  const regime=mode==='两部制'?'两部制':mode==='单一制'?'单一制':'—';
  const methods=bill.months.length?bill.months.map(month=>month.billing?.basicChargeMethod??common.basicChargeMethod):[common.basicChargeMethod];
  const known=new Set(methods);
  const method=regime!=='两部制'||known.has(undefined)?'—':known.size>1?'容量／需量（按月）':known.has('DEMAND')?'需量计费':known.has('CAPACITY')?'容量计费':'—';
  return [{label:'电价制度',value:regime},{label:'基本电费计费方式',value:method}];
}
