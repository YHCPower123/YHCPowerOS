import type { Object3D } from 'three';
export interface ModelStage {
  show(root: Object3D, options?: { leads?: boolean }): void;
  setLeads(visible: boolean): void;
  highlight(part: string | null): void;
  turn(degrees: number): void;
  zoom(factor: number): void;
  resize(width: number, height: number): void;
  reset(): void;
  renderNow(): void;
  dispose(): void;
}
export function createModelStage(three: unknown, canvas: HTMLCanvasElement,
  options?: { OrbitControls?: unknown; transparent?: boolean; pixelRatio?: number }): ModelStage;
