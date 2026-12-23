import {it,expect,vi} from 'vitest';
const api=vi.hoisted(()=>({invoke:vi.fn()}));
vi.mock('@tauri-apps/api/core',()=>({invoke:api.invoke,isTauri:()=>true}));
import {createCatalogDistributionPort} from './desktopBridge';
it('a stale generation failure cannot expire a newly connected UI; current 401 does',async()=>{
 const expired=vi.fn();window.addEventListener('yhcpower:loopback-expired',expired);
 try {
  api.invoke.mockRejectedValueOnce('LOOPBACK_STALE_OPERATION');
  await expect(createCatalogDistributionPort().syncGlobal('http://127.0.0.1:18205')).rejects.toBe('LOOPBACK_STALE_OPERATION');expect(expired).not.toHaveBeenCalled();
  api.invoke.mockRejectedValueOnce('LOOPBACK_HTTP_401');
  await expect(createCatalogDistributionPort().syncGlobal('http://127.0.0.1:18205')).rejects.toBe('LOOPBACK_HTTP_401');expect(expired).toHaveBeenCalledOnce();
 } finally {window.removeEventListener('yhcpower:loopback-expired',expired);}
});
