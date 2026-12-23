import { describe, expect, it } from 'vitest';
import { buildCoupledFinancialRequest as build } from './couplingEconomics';

const unit = { numerator:'1', denominator:'1' };

describe('annual and monthly carbon', () => {
  it.each([
    [null, null, null, null],
    ['0', null, '0', '0'],
    ['500', null, '0.5', null],
    ['500', '2', '0.5', '1'],
  ] as const)('accounts for factor %s and price %s without inventing an amount', async (factor, price, tonnes, amount) => {
    const month = {month:'2026-01',generationKwh:{PV:unit},flows:[
      {source:'PV',sink:'BASE_LOAD',energyKwhExact:unit,purchaseValueCnyExact:unit},
    ]};
    const facts = {models:[{modelCode:'PV'}],context:{projectType:'COMMERCIAL_INDUSTRIAL'},
      runId:'synthetic',inputSha256:'a'.repeat(64),projection:{operatingYears:1,years:[{year:1,months:[month]}]}};
    const request = await build(facts as unknown as Parameters<typeof build>[0],
      {PV:{profile:{},capacityBaseUnits:'1',workingCapital:{},carbon:{factorKgCo2PerKwh:factor,priceCnyPerTonne:price}}} as Parameters<typeof build>[1],
      {requestId:'synthetic',evaluation:{operatingYears:1}} as Parameters<typeof build>[2]);
    const account=request.ledger.accounts[0]!;
    expect(account.years[0]!.potentialRevenueCny).toBe(amount);
    for (const period of [account.reporting!.years[0]!,account.reporting!.firstYearMonths![0]!]) {
      expect(period.lines.find(row=>row.code==='carbon')).toMatchObject({quantity:tonnes,amountCny:amount,kind:'POTENTIAL'});
    }
  });
});
