import type { Object3D } from 'three';
export function unpackModel(data: ArrayBuffer | Uint8Array): Promise<ArrayBuffer>;
export function safeManager(three: unknown): unknown;
export function readModel(three: unknown, loader: unknown, decoder: unknown, data: ArrayBuffer | Uint8Array): Promise<Object3D>;
export function blades(mesh: any, size: readonly number[]): { still: any; moving: any; hub: number } | null;
export function disposeModel(root: Object3D | null | undefined): void;
