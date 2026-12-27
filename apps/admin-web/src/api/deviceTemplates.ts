import type { ModuleIcon } from '../../../../packages/ui-components/src/moduleIcons';

export type DeviceTypeId = 'PV' | 'STORAGE' | 'CHARGER' | 'METER' | 'WIND' | 'WATER' | 'GAS' | 'HEAT';
export interface StandardReading { code: string; name: string; unit: string; mode: 'rate' | 'counter' | 'gauge' }
export interface TemplatePoint {
  code: string; address: number; fc: 3 | 4; format: 'int16' | 'uint16' | 'int32' | 'uint32' | 'float32';
  order: 'ABCD' | 'CDAB' | 'BADC' | 'DCBA'; scale: number; offset: number;
}
export interface DeviceTemplate { id: string; type: DeviceTypeId; brand: string; model: string; protocol: 'Modbus TCP'; note: string; hidden: boolean; points: TemplatePoint[] }
export interface DeviceTemplateRule { types: { id: DeviceTypeId; name: string; readings: StandardReading[] }[]; templates: DeviceTemplate[] }

export const typeIcons: Readonly<Record<DeviceTypeId, ModuleIcon>> = {
  PV: 'pv', STORAGE: 'storage', CHARGER: 'charging', METER: 'price', WIND: 'wind', WATER: 'climate', GAS: 'diesel', HEAT: 'load' };
