/**
 * Device types with their standard readings, and the brand templates maintained in the admin.
 * The set that ships with the application works without network; the last published one is kept here.
 */
import { shallowRef } from 'vue';
import shipped from '../../../../../services/platform-api/src/yhcpower_platform/device_templates/defaults.json';

export type DeviceTypeId = 'PV' | 'STORAGE' | 'CHARGER' | 'METER' | 'WIND' | 'WATER' | 'GAS' | 'HEAT';
export interface StandardReading { code: string; name: string; unit: string; mode: 'rate' | 'counter' | 'gauge' }
export interface DeviceType { id: DeviceTypeId; name: string; readings: StandardReading[] }
export interface TemplatePoint {
  code: string; address: number; fc: 3 | 4; format: 'int16' | 'uint16' | 'int32' | 'uint32' | 'float32';
  order: 'ABCD' | 'CDAB' | 'BADC' | 'DCBA'; scale: number; offset: number;
}
export interface DeviceTemplate { id: string; type: DeviceTypeId; brand: string; model: string; protocol: 'Modbus TCP'; note: string; hidden: boolean; points: TemplatePoint[] }
export interface DeviceTemplates { revision: number; types: DeviceType[]; templates: DeviceTemplate[] }

const key = 'yhcpower.device-templates.v1';
const text = (value: unknown) => typeof value === 'string' && !!value;

/** An answer that does not fit is refused as a whole; the present set stays in use. */
export function parseDeviceTemplates(value: unknown): DeviceTemplates {
  const answer = value as Partial<DeviceTemplates> | null, invalid = () => new Error('DEVICE_TEMPLATES_INVALID');
  if (!answer || !Number.isSafeInteger(answer.revision) || !Array.isArray(answer.types) || !answer.types.length || !Array.isArray(answer.templates)) throw invalid();
  const types = new Map(answer.types.map(type => [type.id, new Set(type.readings?.map(reading => reading.code))]));
  if (!answer.types.every(type => text(type.id) && text(type.name) && Array.isArray(type.readings)
    && type.readings.every(reading => text(reading.code) && text(reading.name) && text(reading.unit) && ['rate', 'counter', 'gauge'].includes(reading.mode)))) throw invalid();
  if (!answer.templates.every(item => text(item.id) && text(item.brand) && text(item.model) && types.has(item.type) && Array.isArray(item.points)
    && item.points.every(point => types.get(item.type)!.has(point.code) && [3, 4].includes(point.fc) && Number.isInteger(point.address)
      && Number.isFinite(point.scale) && point.scale !== 0 && Number.isFinite(point.offset)))) throw invalid();
  return { revision: answer.revision!, types: answer.types, templates: answer.templates.filter(item => !item.hidden) };
}

function first(): DeviceTemplates {
  try {
    const kept = localStorage.getItem(key);
    if (kept) return parseDeviceTemplates(JSON.parse(kept));
  } catch { /* The shipped set is always complete. */ }
  return parseDeviceTemplates({ revision: 0, ...shipped });
}
export const deviceTemplates = shallowRef<DeviceTemplates>(first());

/** Reads what the admin published; false when it cannot be read now. */
export async function refreshDeviceTemplates(read: () => Promise<unknown>): Promise<boolean> {
  try {
    const next = parseDeviceTemplates(await read());
    if (next.revision !== deviceTemplates.value.revision) {
      deviceTemplates.value = next;
      localStorage.setItem(key, JSON.stringify(next));
    }
    return true;
  } catch { return false; }
}
