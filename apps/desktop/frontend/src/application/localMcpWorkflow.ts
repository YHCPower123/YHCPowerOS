/** Local transport adapter only. Project state, confirmation, calculation and persistence
 * remain owned by the same mounted desktop workflow used by the UI and AI entry. */
export interface LocalMcpContext {
  accountEpoch: number; catalogEpoch: number; projectId: string; meterScope: string; revision: number;
}
export interface LocalMcpSnapshot {
  signedIn: boolean; authorized: boolean; authorizationEpoch: number; context: LocalMcpContext | null; models: readonly string[]; busy: boolean; ready: boolean;
  issues: readonly string[]; phases?: readonly string[]; failed: boolean; currentVersion: string | null; usesCurrentInput: boolean;
}
export interface LocalMcpSavedResult {
  projectVersionId: string; archiveSha256: string; inputFingerprint: string; metrics: [string,string][];
}
export interface LocalMcpPort {
  snapshot(): LocalMcpSnapshot;
  showReview(context: LocalMcpContext): boolean;
  readSavedResult(context: LocalMcpContext): Promise<LocalMcpSavedResult | null>;
}
export type LocalMcpReply = { status: string; [key: string]: unknown };
const object = (value: unknown): value is Record<string,unknown> => !!value && typeof value==='object' && !Array.isArray(value);
const identity = (value: unknown): value is string => typeof value==='string' && value.length>0 && value.length<=160;
const keys = ['accountEpoch','catalogEpoch','projectId','meterScope','revision'] as const;
function validContext(value: unknown): value is LocalMcpContext {
  return object(value) && Object.keys(value).sort().join('|')===[...keys].sort().join('|') &&
    ['accountEpoch','catalogEpoch','revision'].every(key=>Number.isSafeInteger(value[key]) && Number(value[key])>=0) &&
    identity(value.projectId) && identity(value.meterScope);
}
export function sameLocalMcpContext(left: LocalMcpContext | null, right: LocalMcpContext | null): boolean {
  return !!left && !!right && keys.every(key=>left[key]===right[key]);
}
const pvStorage = (models: readonly string[]) => models.length===2 && [...models].sort().join('|')==='PV|STORAGE';
function validReceipt(value: LocalMcpSavedResult): boolean {
  return identity(value.projectVersionId) && /^[0-9a-f]{64}$/.test(value.archiveSha256) && /^[0-9a-f]{64}$/.test(value.inputFingerprint) &&
    Array.isArray(value.metrics) && value.metrics.length<=256 && value.metrics.every(row=>Array.isArray(row)&&row.length===2&&row.every(cell=>typeof cell==='string'&&cell.length<=2000));
}

export async function dispatchLocalMcp(port: LocalMcpPort, name: string, args: unknown): Promise<LocalMcpReply> {
  if (!['yhcpower_read_active','yhcpower_request_calculation','yhcpower_read_saved_result'].includes(name)) return {status:'UNKNOWN_TOOL'};
  if (!object(args)) return {status:'INVALID_ARGUMENTS'};
  const readOnlyStatus = name==='yhcpower_read_active';
  if (readOnlyStatus ? Object.keys(args).length!==0 : Object.keys(args).length!==1 || !validContext(args.expected)) return {status:'INVALID_ARGUMENTS'};
  const initial=port.snapshot();
  const authorizationEpoch=initial.authorizationEpoch;
  if (!initial.signedIn) return {status:'SIGN_IN_REQUIRED'};
  if (!initial.authorized) return {status:'DESKTOP_AUTHORIZATION_REQUIRED'};
  if (!initial.context) return {status:'OPEN_PROJECT_AI_AND_SELECT_METER'};
  if (!pvStorage(initial.models)) return {status:'PV_STORAGE_ONLY'};
  if (readOnlyStatus) return {status:'ACTIVE',context:{...initial.context},models:[...initial.models],busy:initial.busy,ready:initial.ready,
    issues:[...initial.issues],phases:[...(initial.phases??[])],failed:initial.failed,currentVersion:initial.usesCurrentInput?initial.currentVersion:null};
  const expected=args.expected as unknown as LocalMcpContext;
  if (!sameLocalMcpContext(initial.context,expected)) return {status:'STALE_CONTEXT'};
  if (initial.busy) return {status:'BUSY'};
  if (initial.failed) return {status:'REVIEW_FAILURE_IN_DESKTOP'};
  try {
    if (name==='yhcpower_request_calculation') {
      if (!initial.ready) return {status:'INPUT_NOT_READY',issues:[...initial.issues]};
      // This opens the existing card. It deliberately has no run/save capability.
      return port.showReview({...initial.context}) ? {status:'AWAITING_DESKTOP_CONFIRMATION',context:{...initial.context},
        baselineProjectVersionId:initial.usesCurrentInput?initial.currentVersion:null} : {status:'STALE_CONTEXT'};
    }
    if (!initial.usesCurrentInput || !initial.currentVersion) return {status:'NO_CURRENT_SAVED_RESULT'};
    // The desktop port must perform a fresh authorized read, not reuse cached result bytes.
    const saved=await port.readSavedResult({...initial.context});
    const current=port.snapshot();
    if (!current.signedIn || !sameLocalMcpContext(current.context,expected)) return {status:'STALE_CONTEXT'};
    if (current.authorizationEpoch!==authorizationEpoch) return {status:'AUTHORIZATION_CHANGED'};
    if (!current.authorized) return {status:'DESKTOP_AUTHORIZATION_REQUIRED'};
    if (!pvStorage(current.models)) return {status:'PV_STORAGE_ONLY'};
    if (current.busy || current.failed || !current.usesCurrentInput || !saved || !validReceipt(saved) || saved.projectVersionId!==current.currentVersion) return {status:'NO_CURRENT_SAVED_RESULT'};
    return {status:'CURRENT_SAVED_RESULT',context:{...current.context!},...saved};
  } catch { return {status:'LOCAL_WORKFLOW_FAILED'}; }
}
