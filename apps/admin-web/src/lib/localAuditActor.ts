import { authenticatedActor } from './acceptanceSession';
const STORAGE_KEY = "yhcpower.admin.localAuditActor.v1";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type SessionStorageLike = Pick<Storage, "getItem" | "setItem">;
let memoryActor: string | null = null;

export function getOrCreateLocalAuditActor(storage: SessionStorageLike = sessionStorage, generate: () => string = () => crypto.randomUUID()): string {
  const authenticated = authenticatedActor();
  if (authenticated) return authenticated;
  try {
    const existing = storage.getItem(STORAGE_KEY);
    if (existing && UUID_PATTERN.test(existing)) return existing;
  } catch {
    if (memoryActor) return memoryActor;
  }
  const created = generate();
  if (!UUID_PATTERN.test(created)) throw new Error("浏览器暂时无法使用后台，请刷新页面。");
  try { storage.setItem(STORAGE_KEY, created); } catch { memoryActor = created; }
  return created;
}
