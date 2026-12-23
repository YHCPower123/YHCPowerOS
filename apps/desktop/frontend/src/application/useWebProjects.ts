import { ref, shallowRef } from 'vue';
import type { CloudProjectLoadState, CloudProjectState } from '../infrastructure/projectFiles';
import type { WebProject } from '../infrastructure/webBridge';

/** Cloud projects of the signed-in browser account. A newer load or a clear discards older answers. */
export function useWebProjects(port: { state: () => Promise<CloudProjectState>; read: (id: string) => Promise<WebProject> }) {
  const state = shallowRef<CloudProjectState | null>(null);
  const projects = shallowRef<WebProject[]>([]);
  const loadState = ref<CloudProjectLoadState>('idle');
  const incomplete = ref(false);
  let ticket = 0;
  function clear() { ticket++; state.value = null; projects.value = []; loadState.value = 'idle'; incomplete.value = false; }
  async function load() {
    const current = ++ticket;
    loadState.value = 'loading';
    try {
      const next = await port.state();
      const rows = await Promise.allSettled(next.uploadedProjectIds.map(port.read));
      if (current !== ticket) return;
      state.value = next;
      projects.value = rows.flatMap(row => row.status === 'fulfilled' ? [row.value] : []);
      incomplete.value = rows.some(row => row.status === 'rejected');
      loadState.value = 'ready';
    } catch { if (current === ticket) loadState.value = 'error'; }
  }
  return { state, projects, loadState, incomplete, load, clear };
}
