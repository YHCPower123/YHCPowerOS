import type { RooftopInput, RooftopScene } from "./geometry";

export interface RooftopDesign {
  source: { name: string; image: Blob };
  input: RooftopInput;
  scene: RooftopScene;
  productKey?: string;
}

export type RooftopView = "plan" | "three";
export type RooftopProduct = { /** What the site design keeps about the product; see the desktop's productPlacement. */ visual?: any; key: string; label: string; model: string; widthMm: string; lengthMm: string; watts: string };
