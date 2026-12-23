import { expect, it, vi } from 'vitest';
import { dispatchLocalMcp, type LocalMcpPort, type LocalMcpSnapshot } from './localMcpWorkflow';

const context = { accountEpoch: 7, catalogEpoch: 2, projectId: 'synthetic-project', meterScope: 'meter-one', revision: 4 };
function fixture() {
  const snapshot: LocalMcpSnapshot = { signedIn: true, authorized: true, authorizationEpoch: 3, context, models: ['PV','STORAGE'], busy: false, ready: true, issues: [], failed: false,
    currentVersion: 'saved-v1', usesCurrentInput: true };
  const receipt = { projectVersionId: 'saved-v1', archiveSha256: 'a'.repeat(64), inputFingerprint: 'b'.repeat(64), metrics: [['光伏发电量','0.00 kWh'],['回收期','待补']] as [string,string][] };
  const port: LocalMcpPort = { snapshot: () => snapshot, showReview: vi.fn(() => true), readSavedResult: vi.fn(async () => receipt) };
  return { snapshot, receipt, port };
}

it('shares no project context or result until this desktop connection is explicitly authorized',async()=>{
 const {snapshot,port}=fixture();snapshot.authorized=false;
 for(const name of ['yhcpower_read_active','yhcpower_request_calculation','yhcpower_read_saved_result']){
  expect(await dispatchLocalMcp(port,name,name==='yhcpower_read_active'?{}:{expected:context})).toEqual({status:'DESKTOP_AUTHORIZATION_REQUIRED'});
 }
 expect(port.showReview).not.toHaveBeenCalled();expect(port.readSavedResult).not.toHaveBeenCalled();
});

it('withholds an in-flight receipt when the desktop revokes connection authorization',async()=>{
 const {snapshot,port,receipt}=fixture();
 port.readSavedResult=vi.fn(async()=>{snapshot.authorized=false;return receipt;});
 expect(await dispatchLocalMcp(port,'yhcpower_read_saved_result',{expected:context})).toEqual({status:'DESKTOP_AUTHORIZATION_REQUIRED'});
});

it('does not revive an old async read when the same context is revoked and authorized again',async()=>{
 const {snapshot,port,receipt}=fixture();
 port.readSavedResult=vi.fn(async()=>{
  snapshot.authorized=false;snapshot.authorizationEpoch++;
  snapshot.authorized=true;snapshot.authorizationEpoch++;
  return receipt;
 });
 expect(await dispatchLocalMcp(port,'yhcpower_read_saved_result',{expected:context})).toEqual({status:'AUTHORIZATION_CHANGED'});
});

it('only requests the existing desktop confirmation; it never executes or saves a calculation', async () => {
  const { port } = fixture();
  const reply = await dispatchLocalMcp(port,'yhcpower_request_calculation',{ expected: context });
  expect(reply).toMatchObject({ status: 'AWAITING_DESKTOP_CONFIRMATION',baselineProjectVersionId:'saved-v1' });
  expect(port.showReview).toHaveBeenCalledExactlyOnceWith(context);
  expect(port.readSavedResult).not.toHaveBeenCalled();
});

it('binds account, catalog session, project, meter and revision independently', async () => {
  const { port } = fixture();
  for (const key of Object.keys(context) as (keyof typeof context)[]) {
    const old = { ...context, [key]: typeof context[key]==='number' ? Number(context[key])-1 : 'different' };
    expect(await dispatchLocalMcp(port,'yhcpower_request_calculation',{ expected: old })).toMatchObject({ status:'STALE_CONTEXT' });
  }
  expect(port.showReview).not.toHaveBeenCalled();
});

it('keeps login, active point, PV-storage scope, readiness, busy and failure gates', async () => {
  const { snapshot, port }=fixture();
  snapshot.signedIn=false; expect(await dispatchLocalMcp(port,'yhcpower_read_active',{})).toMatchObject({status:'SIGN_IN_REQUIRED'});
  snapshot.signedIn=true; snapshot.busy=true; expect(await dispatchLocalMcp(port,'yhcpower_request_calculation',{expected:context})).toMatchObject({status:'BUSY'});
  snapshot.busy=false; snapshot.ready=false; expect(await dispatchLocalMcp(port,'yhcpower_request_calculation',{expected:context})).toMatchObject({status:'INPUT_NOT_READY'});
  snapshot.ready=true; snapshot.failed=true; expect(await dispatchLocalMcp(port,'yhcpower_request_calculation',{expected:context})).toMatchObject({status:'REVIEW_FAILURE_IN_DESKTOP'});
  snapshot.failed=false; snapshot.models=['STORAGE']; expect(await dispatchLocalMcp(port,'yhcpower_request_calculation',{expected:context})).toMatchObject({status:'PV_STORAGE_ONLY'});
  expect(await dispatchLocalMcp(port,'yhcpower_read_active',{})).toEqual({status:'PV_STORAGE_ONLY'});
  expect(port.showReview).not.toHaveBeenCalled();
});

it('returns only a fresh saved receipt and unchanged metric strings, not historical or intermediate values', async () => {
  const { snapshot, receipt, port }=fixture();
  const reply=await dispatchLocalMcp(port,'yhcpower_read_saved_result',{expected:context});
  expect(reply).toEqual({ status:'CURRENT_SAVED_RESULT', context, ...receipt });
  snapshot.usesCurrentInput=false;
  expect(await dispatchLocalMcp(port,'yhcpower_read_saved_result',{expected:context})).toMatchObject({status:'NO_CURRENT_SAVED_RESULT'});
});

it('discards async results after a project/account change and never leaks an unbound receipt', async () => {
  const { snapshot, receipt, port }=fixture();
  port.readSavedResult=vi.fn(async()=>{snapshot.context={...context,meterScope:'meter-two'};return receipt;});
  expect(await dispatchLocalMcp(port,'yhcpower_read_saved_result',{expected:context})).toMatchObject({status:'STALE_CONTEXT'});
  expect(JSON.stringify(await dispatchLocalMcp(port,'arbitrary_invoke',{command:'read_database'}))).not.toContain('metrics');
});

it('rejects malformed tool arguments and suppresses private internal error strings', async () => {
  const { port }=fixture();
  expect(await dispatchLocalMcp(port,'yhcpower_request_calculation',{expected:context,confirm:true})).toMatchObject({status:'INVALID_ARGUMENTS'});
  port.readSavedResult=vi.fn(async()=>{throw Error('secret password should never appear');});
  const reply=await dispatchLocalMcp(port,'yhcpower_read_saved_result',{expected:context});
  expect(reply).toMatchObject({status:'LOCAL_WORKFLOW_FAILED'}); expect(JSON.stringify(reply)).not.toContain('password');
});

it('reports original workflow phases and never implies a new calculation when the saved version is unchanged',async()=>{
  const {snapshot,port,receipt}=fixture();snapshot.phases=['SAVE_INPUT','FINANCE','SAVE_RESULT'];
  expect(await dispatchLocalMcp(port,'yhcpower_read_active',{})).toMatchObject({phases:snapshot.phases});
  const requested=await dispatchLocalMcp(port,'yhcpower_request_calculation',{expected:context});
  const current=await dispatchLocalMcp(port,'yhcpower_read_saved_result',{expected:context});
  expect(current.status).toBe('CURRENT_SAVED_RESULT');expect(current.projectVersionId).toBe(requested.baselineProjectVersionId);
  port.readSavedResult=vi.fn(async()=>{snapshot.models=['WIND'];return receipt;});
  expect(await dispatchLocalMcp(port,'yhcpower_read_saved_result',{expected:context})).toEqual({status:'PV_STORAGE_ONLY'});
});
