import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createRegistry } from './modules';
import type { Powers } from './powers';
import { misfit } from './registry';

interface Sample { say: string; in?: 'project'; file?: string; action: string[] | null; args?: Record<string, unknown>; contains?: Record<string, string>; absent?: string[]; program?: string }
const samples = '../../../../../../contracts/assistant/v1/requests.json';
const { requests } = JSON.parse(readFileSync(new URL(samples, import.meta.url), 'utf8')) as { requests: Sample[] };
const registry = createRegistry({ memories: {} } as Powers);

it('the sample requests for comparing models fit the actions there are', () => {
  expect(requests).toHaveLength(55);
  expect(new Set(requests.map(row => row.say)).size).toBe(55);
  for (const row of requests) for (const id of row.action ?? []) {
    const action = registry.get(id);
    expect(action, `${row.say}: ${id}`).toBeTruthy();
    const names = [...Object.keys(row.args ?? {}), ...row.absent ?? []];
    for (const name of names) expect(action!.input.properties, row.say).toHaveProperty(name);
    for (const [name, value] of Object.entries(row.args ?? {})) expect(misfit({ type: 'object', properties: { [name]: action!.input.properties![name]! } }, { [name]: value }), row.say).toBeNull();
    for (const name of Object.keys(row.contains ?? {})) expect(name.split('|').some(key => key in (action!.input.properties ?? {})), row.say).toBe(true);
  }
  // Every first action is asked for at least once.
  const asked = new Set(requests.flatMap(row => row.action ?? []));
  expect(registry.all().map(action => action.id).filter(id => !asked.has(id))).toEqual([]);
  // For scripts/local/compare-assistant-models.py, which must offer the models exactly what the program offers.
  const out = process.env.YHC_ASSISTANT_TOOLS_OUT;
  if (out) writeFileSync(out, JSON.stringify(registry.tools('DESKTOP', () => true)), 'utf8');
});
