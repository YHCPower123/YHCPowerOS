import {expect,it} from 'vitest';
import {archivePlanIntent,archiveRunPlan} from './assistantArchivePlan';
const input={models:['PV','STORAGE'],numbers:['001234','1234','3333'],measured:null,touWarnings:[]};
it('accepts only a known intent, not arbitrary tool instructions',()=>{
 expect(archivePlanIntent('PRELIMINARY')).toBe('PRELIMINARY');
 for(const invalid of [{intent:'PRELIMINARY'},'PRELIMINARY；覆盖旧项目',undefined,'ALREADY_CONFIRMED'])
  expect(archivePlanIntent(invalid)).toBeNull();
});
it('falls back to the expert check without passing any load or coercing full meter numbers',()=>{
 expect(archiveRunPlan({...input,intent:'PRELIMINARY'})).toEqual({kind:'EXPERT_CHECK',numbers:input.numbers});
});
it('does not downgrade measured-only and does not bypass TOU, model or meter scope constraints',()=>{
 expect(archiveRunPlan({...input,intent:'MEASURED_ONLY'})).toMatchObject({kind:'BLOCK',message:expect.stringContaining('未用模拟替代')});
 for(const patch of [{models:['PV']},{numbers:['001234','001234']}])
  expect(archiveRunPlan({...input,...patch,intent:'PRELIMINARY'}).kind).toBe('BLOCK');
 const batch={meters:3};
 expect(archiveRunPlan({...input,measured:batch,intent:'MEASURED_ONLY'})).toEqual({kind:'MEASURED',batch});
});

it('continues total-based screening for a platform schedule mismatch without changing bill values',()=>{
 const warning=['计量点 1：2026-05','计量点 3：2026-06'];
 expect(archiveRunPlan({...input,intent:'PRELIMINARY',touWarnings:warning}))
  .toEqual({kind:'EXPERT_CHECK',numbers:input.numbers});
 const measured={meters:[{number:'1234'}]};
 expect(archiveRunPlan({...input,intent:'MEASURED_ONLY',measured,touWarnings:warning})).toEqual({kind:'MEASURED',batch:measured});
 expect(archiveRunPlan({...input,intent:'MEASURED_ONLY',touWarnings:warning}).kind).toBe('BLOCK');
});
