import {describe,it,expect,vi} from 'vitest';
import {createLatestCloudProjectReader,runCloudProjectAction} from './cloudProjectActions';

const state={limit:10,used:1,uploadedProjectIds:['project'],temporaryRelayEnabled:true,serverTime:'2026-12-01T00:00:00Z',temporaryProjects:[]};
describe('cloud action and list refresh',()=>{
 it('does not invalidate the new account read when an old account action requests a refresh',async()=>{
  let complete!:(value:typeof state)=>void;
  const read=vi.fn().mockImplementationOnce(()=>new Promise<typeof state>(resolve=>{complete=resolve;})).mockResolvedValue(state),accept=vi.fn();
  const refresh=createLatestCloudProjectReader(read,()=>2,accept);
  const current=refresh(2);
  // An obsolete action must neither issue a read nor steal the latest ticket.
  void refresh(1);complete(state);await current;
  expect(read).toHaveBeenCalledExactlyOnceWith(2);expect(accept).toHaveBeenCalledExactlyOnceWith(state);
 });
 it.each([false,true])('does not accept an older response after the latest read, including failure=%s',async(failOlder)=>{
  let resolveOld!:(value:typeof state)=>void,rejectOld!:(error:Error)=>void;
  const old=new Promise<typeof state>((resolve,reject)=>{resolveOld=resolve;rejectOld=reject;});
  const read=vi.fn().mockImplementationOnce(()=>old).mockResolvedValueOnce({...state,used:2});const accept=vi.fn();
  const refresh=createLatestCloudProjectReader(read,()=>1,accept);
  const first=refresh(1);await refresh(1);
  if(failOlder)rejectOld(Error('OLD_READ_FAILED'));else resolveOld(state);
  await first;
  expect(read).toHaveBeenCalledTimes(2);expect(accept).toHaveBeenCalledExactlyOnceWith({...state,used:2});
 });
 it('reads a complete state after upload instead of accepting its quota-only response',async()=>{
  const act=vi.fn(async()=>({limit:10,used:1,uploadedProjectIds:['project']}));
  const read=vi.fn(async()=>state),accept=vi.fn();
  const refresh=createLatestCloudProjectReader(read,()=>1,accept);
  await runCloudProjectAction(act,()=>refresh(1));
  expect(act).toHaveBeenCalledTimes(1);expect(read).toHaveBeenCalledTimes(1);expect(accept).toHaveBeenCalledExactlyOnceWith(state);
 });
 it('keeps a completed confirmation successful if only the following refresh fails, without resending it',async()=>{
  const act=vi.fn(async()=>undefined),read=vi.fn().mockRejectedValue(Error('READ_FAILED')),accept=vi.fn();
  const refresh=createLatestCloudProjectReader(read,()=>1,accept);
  await expect(runCloudProjectAction(act,()=>refresh(1))).resolves.toBeUndefined();
  expect(act).toHaveBeenCalledTimes(1);expect(read).toHaveBeenCalledTimes(1);expect(accept).toHaveBeenCalledExactlyOnceWith(null);
 });
 it('preserves the mutation failure, with only an explicitly requested read-only reconciliation',async()=>{
  const error=Error('LOCAL_DRAFT_CONFLICT'),act=vi.fn().mockRejectedValue(error),read=vi.fn(async()=>state),accept=vi.fn();
  const refresh=createLatestCloudProjectReader(read,()=>1,accept);
  await expect(runCloudProjectAction(act,()=>refresh(1))).rejects.toBe(error);
  expect(read).not.toHaveBeenCalled();
  await expect(runCloudProjectAction(act,()=>refresh(1),{refreshOnFailure:true})).rejects.toBe(error);
  expect(read).toHaveBeenCalledTimes(1);expect(accept).toHaveBeenCalledExactlyOnceWith(state);
 });
});
