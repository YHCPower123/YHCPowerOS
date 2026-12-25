export interface ProductVisual {
  version: 1 | 2;
  basis?: 'lwh' | 'typical' | 'rotor';
  rotorMm?:number;
  hubMm?:number;
  productId: string;
  configurationVersion: string;
  kind: 'pv' | 'inverter' | 'storage' | 'diesel' | 'auxiliary' | 'charging' | 'terminal' | 'wind';
  approximateDepth?: true;
  part?: 'main' | 'auxiliary' | 'terminal';
  auxiliary?: ProductVisual;
  sizeMm: [number, number, number];
  quads: number[][];
}
export function productVisual(row: unknown): ProductVisual | null;
export function drawProductVisual(svg: SVGSVGElement, model: ProductVisual, interactive?: boolean): ((key: string) => void) | undefined;
export function mountProductVisual(parent: HTMLElement, model: ProductVisual): void;

export function placeCatalogProduct(editor: {placeProduct?(model:ProductVisual):void},record:unknown):Promise<string>;
