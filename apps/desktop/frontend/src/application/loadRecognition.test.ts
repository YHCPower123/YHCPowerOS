import { describe, expect, it } from 'vitest';
import { convertLoadIntervals, inspectLoadSamples } from './loadIntervalConversion';

const sample = (time: string, value: string | null, row: number) => ({
  timestamp: `2026-11-01T${time}:00`, value, row, column: 2,
});
const samples = [
  sample('00:00', '100', 2), sample('00:30', '120', 3),
  sample('01:00', '140', 4), sample('01:30', null, 5),
  sample('02:00', '160', 6), sample('02:30', '180', 7),
  sample('03:00', '200', 8), sample('04:00', '0', 9), sample('04:30', '0', 10),
];

describe('load workbook AI preview', () => {
  it('reports blank and absent samples separately and preserves zero in the hourly output', () => {
    const source = inspectLoadSamples(samples);
    expect(source).toEqual({
      firstTimestamp: '2026-11-01T00:00:00', lastTimestamp: '2026-11-01T04:30:00',
      minutes: 30, blankSamples: 1, absentSamples: 1,
    });
    const result = convertLoadIntervals(samples, {
      dataType: 'POWER', unit: 'kW', minutes: source.minutes, multiplier: '1',
    }, { start: '2026-11-01', endExclusive: '2027-11-01' });
    expect(result.hourly.series.load_kw?.slice(0, 5)).toEqual(['110', null, '170', null, '0']);
    expect(result.hourly.requiresConfirmation).toBe(true);
  });

  it('asks for manual review when the source does not establish a supported sampling interval', () => {
    expect(() => inspectLoadSamples([sample('00:00', '0', 2)])).toThrow('采样间隔');
    expect(() => inspectLoadSamples([sample('00:00', '0', 2), sample('00:20', '2', 3)])).toThrow('采样间隔');
  });
});
