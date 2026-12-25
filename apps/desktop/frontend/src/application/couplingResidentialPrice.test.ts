import { expect, it } from 'vitest';
import { readCouplingValuation } from './couplingAdapters';
import type { CouplingWorkspaceInput, CouplingWorkspacePreparation } from './couplingCatalog';
import { emptyBill } from './couplingProjection';
import { CouplingSession } from './couplingSession';
import { residentialRecord } from './residentialTestFixtures';

it.each(['1-10千伏', '不满1千伏', null])('a home reads the residential price whatever the business voltage class is (%s)', async voltageLevel => {
  const record = residentialRecord(0), area = record.data.priceAreaObjectId as string, asked: Record<string, unknown>[] = [];
  const session = new CouplingSession('CN'), bill = emptyBill('2026-11');
  const common = { ...session.common, projectType: 'RESIDENTIAL', businessMonth: '2026-11', provinceObjectId: area };
  const input = { common, bill: { ...bill, tariffScope: { ...bill.tariffScope, voltageLevel } }, models: [], modelInputs: {},
    economicProfiles: {}, references: {}, load: null, climate: null, evaluation: session.evaluation } as unknown as CouplingWorkspaceInput;
  const scope = { countryCode: 'CN', scopeType: 'GLOBAL', ownerOemId: null, featureCodes: ['RETAIL_TOU_TARIFF'] };
  const catalog = {
    geo: async () => ({ response: { status: 'RESOLVED', priceAreaObjectId: area } }),
    query: async (_: unknown, query: { month: string; dimensions: Record<string, unknown> }) => {
      asked.push(query.dimensions);
      return { packageId: 'p', formalRevision: 1, response: { projection: 'business-1', countryCode: 'CN', priceAreaObjectId: area, billingPeriod: query.month, status: 'RESOLVED', record } };
    },
  };
  const sources = { countryCode: 'CN', projectType: 'RESIDENTIAL', businessMonth: '2026-11', sessionId: 'test', products: [], scenes: {},
    weatherIndex: null, weatherReference: null, wind: {}, readers: { catalog, scope } } as never;
  const priced = await readCouplingValuation(input, {} as CouplingWorkspacePreparation, sources, 'SIMULATION');
  expect(asked).toEqual([expect.objectContaining({ voltageKv: '0.22', timeOfUse: false })]);
  expect(priced!.dispatch).toHaveLength(8760);
  expect(priced!.dispatch.every(price => price !== null)).toBe(true);
  expect(priced!.residential?.record?.data).toEqual(record.data);
});
