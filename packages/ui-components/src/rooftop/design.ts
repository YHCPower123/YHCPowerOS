import type { RooftopInput, RooftopScene } from "./geometry";

export interface RooftopDesign {
  source: { name: string; image: Blob };
  input: RooftopInput;
  scene: RooftopScene;
  productKey?: string;
}

export type RooftopView = "plan" | "three";
export type RooftopProduct = { visual?: import('../../../../services/platform-api/src/yhcpower_platform/identity_oem/product_visual.js').ProductVisual | null; key: string; label: string; model: string; widthMm: string; lengthMm: string; watts: string };
