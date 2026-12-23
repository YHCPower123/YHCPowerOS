import { expect, it } from 'vitest';
import { proposalExportFixtures } from './__fixtures__/proposalExportFixtures';
import { proposalSimulationImage, renderProposalHtml } from './proposalRender';
import { simulationTimelineSvg } from '../../../../../../packages/ui-components/src/proposal-preview/simulationTimelineSvg';

it('builds deterministic single-storage and PV-storage documents through the real saved-document builder', () => {
  const fixtures = proposalExportFixtures();
  expect(fixtures).toEqual(proposalExportFixtures());
  expect(fixtures[0]!.models).toEqual(['STORAGE']);
  expect(fixtures[0]!.document.sections.some(section => section.title === '气候资源')).toBe(false);
  expect(fixtures[1]!.models).toEqual(['STORAGE', 'PV']);
  const climate = fixtures[1]!.document.sections.find(section => section.title === '气候资源')!;
  expect(climate.table?.rows[0]).toEqual(['2026-01', '148.80']);
  expect(climate.paragraphs?.join('\n')).not.toContain('SYNTHETIC-SOLAR-REGION');
  for (const fixture of fixtures) {
    expect(fixture.document.sections.some(section => section.title === '首年月度运营')).toBe(true);
    expect(fixture.document.branding?.name).toContain('仅供版式测试');
    expect(renderProposalHtml(fixture.document)).toContain('-12.3400');
  }
});

it('creates valid standalone SVG images for the actual specialized chart export path', () => {
  const charts = proposalExportFixtures()[0]!.document.sections.find(section => section.title === '合成口径与明细核验')!.charts!;
  for (const chart of charts) {
    const graphic = proposalSimulationImage(chart)!;
    const svg = new TextDecoder().decode(Uint8Array.from(atob(graphic.data.split(',')[1]!), character => character.charCodeAt(0)));
    expect(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror')).toBeNull();
  }
});

it('shows isolated power and price samples while keeping missing hours disconnected', () => {
  const graphic = simulationTimelineSvg({ colors: ['#123456'], keys: ['load'],
    hourLabels: ['00:00', '01:00', '02:00'], bands: [],
    price: { name: 'price', values: [0, null, -2] },
  }, [{ name: 'power', values: [0, null, 100] }], value => value);
  const svg = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${graphic.image}</svg>`, 'image/svg+xml');
  expect(svg.querySelector('parsererror')).toBeNull();
  const power = Array.from(svg.querySelectorAll('circle[data-power-point]'));
  const prices = Array.from(svg.querySelectorAll('circle[data-price-point]'));
  expect(power).toHaveLength(2); expect(prices).toHaveLength(2);
  expect(power.map(point => point.getAttribute('cx'))).toEqual(['68', '1010']);
  expect(prices.map(point => point.getAttribute('cx'))).toEqual(['68', '1010']);
  expect(power[0]!.getAttribute('cy')).not.toBe(power[1]!.getAttribute('cy'));
  expect(prices[0]!.getAttribute('cy')).not.toBe(prices[1]!.getAttribute('cy'));
  expect(svg.querySelector('path')).toBeNull();
});
