import { expect, it } from 'vitest';
import type { CoupledRequest } from '../../application/couplingTypes';
import { proposalClimateSection } from './proposalClimate';

function request(models: string[] = ['PV']): Partial<CoupledRequest> {
  const timestamps = Array.from({ length: 8760 }, (_, hour) => new Date(Date.UTC(2026, 0, 1, hour)).toISOString().slice(0, 19));
  const reference = { countryCode: 'CN', regionObjectId: 'fixture-region', sourceYear: 2024,
    resourceVersion: 'a'.repeat(64), artifactSha256: 'b'.repeat(64) };
  return { models: models.map(modelCode => ({ modelCode, input: modelCode === 'PV' ? {
    timestamps, radiation: { reference, unit: 'W/m2', ghi: timestamps.map(() => 200), latitudeDeg: 23.1, longitudeDeg: 113.2 },
  } : {} })) } as unknown as Partial<CoupledRequest>;
}

it('omits unrelated or unavailable climate instead of copying template sample values', () => {
  expect(proposalClimateSection(request(['STORAGE']))).toBeUndefined();
  expect(proposalClimateSection(undefined)).toBeUndefined();
  expect(proposalClimateSection({ models: [] })).toBeUndefined();
});

it('uses the actual pinned PV source and hourly series for both single PV and PV-storage', () => {
  const single = request(), coupled = request(['PV', 'STORAGE']);
  const before = structuredClone(single);
  const section = proposalClimateSection(single)!;
  expect(section).toEqual(proposalClimateSection(coupled));
  expect(section.paragraphs?.join('\n')).not.toContain('来源年：2024');
  expect(section.paragraphs?.join('\n')).not.toContain('fixture-region');
  expect(section.paragraphs?.join('\n')).not.toContain('b'.repeat(64));
  expect(section.table?.rows[0]).toEqual(['2026-01', '148.80']);
  expect(section.charts?.[0]?.series[0]?.values[0]).toBe(148.8);
  expect(single).toEqual(before);
});

it('preserves missing hours and identifies user overrides without labelling them as resource observations', () => {
  const input = request();
  input.climateOverride = { origin: 'USER_INPUT', series: { ghi_w_m2: Array.from({ length: 8760 }, (_, i) => i === 0 ? null : '100') } };
  const section = proposalClimateSection(input)!;
  expect(section.paragraphs?.join('\n')).toContain('用户录入覆盖');
  expect(section.table?.rows[0]).toEqual(['2026-01', '—']);
  expect(section.charts?.[0]?.series[0]?.values[0]).toBeNull();
  expect(section.table?.rows[1]?.[1]).toBe('67.20');
});

it('labels wind and temperature user overrides as their actual sources', () => {
  const input = { models: [{ modelCode: 'WIND', input: { sources: { weather: {
    countryCode: 'CN', regionObjectId: 'wind-fixture', sourceYear: 2023, resourceVersion: 'c'.repeat(64), artifactSha256: 'd'.repeat(64),
  } } } }], climateOverride: { origin: 'USER_INPUT', series: { wind_speed_m_s: ['0', '5'], temperature_c: ['-2', '3'] } } } as unknown as Partial<CoupledRequest>;
  const section = proposalClimateSection(input)!;
  expect(section.paragraphs?.join('\n')).toContain('用户录入覆盖：风速。');
  expect(section.paragraphs?.join('\n')).toContain('气温：用户录入并存档，本次光伏/风电计算未采用');
  expect(section.table).toBeUndefined();
});
