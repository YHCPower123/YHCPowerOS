import { expect, it, vi } from 'vitest';
import { newProjectBusinessMonth } from './projectCreationDefaults';
import { CouplingSession } from './couplingSession';
it.each([
  [new Date(2026,11,2,12),'2026-11'],
  [new Date(2026,0,1,12),'2025-12'],
  [new Date(2026,2,31,23,59),'2026-02'],
])('uses the previous local calendar month at creation (%s)',(created,expected)=>{
  expect(newProjectBusinessMonth(created)).toBe(expected);
});
it('uses the same previous month for a fresh expert or AI text intake session',()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date(2026,11,2,12));
  try{expect(new CouplingSession('CN').common.businessMonth).toBe('2026-11');}
  finally{vi.useRealTimers();}
});
