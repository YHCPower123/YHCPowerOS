import { describe, expect, it } from 'vitest';
import shared from '../../../shared/load-configuration-cases.json';
import { previewPlan, statisticsParameters } from './loadRequest';

const { current, percentages } = shared as any;
function arrange(request: any) {
  try {
    if (request.statistics) {
      const { timestamps: _t, loadKw: _l, ...parameters } = statisticsParameters({ ...request, current, statistics: { timestamps: Array(8760).fill('t'), loadKw: Array(8760).fill(null) } });
      return { parameters };
    }
    const plan = previewPlan({ ...request, current });
    return { percentages: plan.percentages, parameters: plan.parameters(percentages, 'seed') };
  } catch (error) { return { error: (error as Error).message }; }
}
describe('load requests of the browser edition', () => {
  it.each((shared as any).cases as { name: string; request: any; expected: any }[])('arranges "$name" as the desktop does', ({ request, expected }) => {
    expect(arrange(request)).toEqual(expected);
  });
});
