import { invokeDesktopCommand, isNativeDesktop } from './desktopBridge';
import { refreshDeviceTemplates } from '../application/deviceTemplates';
import { models3d } from './models3dBridge';

type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

/** The counters of everything the admin publishes; anyone may ask, signed in or not. */
export async function readPublicationHeads(invoke: Invoke = invokeDesktopCommand): Promise<unknown> {
  if (isNativeDesktop()) return invoke('read_publication_heads');
  const response = await fetch('/api/v2/sync/heads', { credentials: 'omit', cache: 'no-cache' });
  if (!response.ok) throw new Error('PUBLICATION_HEADS_UNAVAILABLE');
  return response.json();
}

const PROJECT_TYPES = ['RESIDENTIAL', 'COMMERCIAL_INDUSTRIAL', 'UTILITY_SCALE'];
const PRESETS: Record<string, string> = { 'params-pv': 'PV_FORMAL_DEFAULTS', 'params-cable': 'CABLE_LOSS_PROFILE' };

/**
 * Copies that the data update does not carry: each is read again with its own command.
 * One that cannot be read now (no access, offline) keeps its present copy and is read again when used.
 */
export async function refreshPublishedCopies(changed: readonly string[], countryCode: string, accountEpoch: number,
                                             invoke: Invoke = invokeDesktopCommand): Promise<void> {
  const reads: (() => Promise<unknown>)[] = [];
  if (changed.includes('params-models')) {
    for (const modelCode of ['PV', 'STORAGE', 'WIND', 'CHARGING', 'DIESEL']) {
      reads.push(() => invoke('read_simulation_preview_defaults', { accountEpoch, countryCode, modelCode, refresh: true }));
    }
    reads.push(() => invoke('read_storage_threshold_default', { countryCode, refresh: true }));
  }
  for (const [content, category] of Object.entries(PRESETS)) {
    if (!changed.includes(content)) continue;
    for (const projectType of PROJECT_TYPES) {
      reads.push(() => invoke('read_simulation_presets', { country: countryCode, category, projectType, refresh: true }));
    }
  }
  if (changed.includes('recognition')) {
    for (const projectType of PROJECT_TYPES) {
      reads.push(() => invoke('read_data_recognition_plugin', { country: countryCode, projectType, refresh: true }));
    }
  }
  if (changed.includes('knowledge')) reads.push(() => invoke('read_platform_knowledge', { refresh: true }));
  if (changed.includes('device-templates')) reads.push(() => refreshDeviceTemplates(() => invoke('read_device_templates', { countryCode })));
  if (changed.includes('models-3d')) reads.push(() => models3d.refresh());
  for (const read of reads) await read().catch(() => undefined);
}
