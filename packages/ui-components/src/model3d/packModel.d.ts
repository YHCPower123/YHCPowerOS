import type { Object3D } from 'three';
export const MAX_SOURCE: number;
export const MAX_PACKED: number;
export class ModelError extends Error {}
export function openModel(data: ArrayBuffer): Promise<{ root: Object3D; size: number[]; unit: 'm' | 'cm' | 'mm' }>;
export function packModel(root: Object3D, options?: { scale?: number; turnY?: number; turnX?: number }): Promise<{ data: Uint8Array; size: number[]; floor: number }>;
