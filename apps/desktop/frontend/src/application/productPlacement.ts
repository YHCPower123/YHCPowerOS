import type { ComputedRef, InjectionKey } from 'vue';
import type { ProductModel } from './models3d';
import type { ProductRecord } from './productCatalog';
import type { ProductWorkflow } from './productWorkflow';

export const visualCatalog: InjectionKey<ComputedRef<ProductWorkflow | null>> = Symbol('visualCatalog');

/**
 * What a site design keeps about a product: which one it is and how large. The look always comes from the
 * 3D model library. The fields are the ones that saved designs and the cloud already check, `quads` included:
 * it is a plain box of the size, shown only until the model has arrived.
 */
export interface ProductPlacement {
  version: 1 | 2; productId: string; configurationVersion: string;
  kind: 'pv' | 'inverter' | 'storage' | 'diesel' | 'charging' | 'wind';
  basis?: 'lwh' | 'rotor'; rotorMm?: number; hubMm?: number;
  /** Width, height, depth. */
  sizeMm: [number, number, number]; quads: number[][];
}
const kinds: Partial<Record<string, ProductPlacement['kind']>> = {
  PV_MODULE: 'pv', PV_INVERTER: 'inverter', STORAGE: 'storage', DIESEL: 'diesel', CHARGING: 'charging', WIND: 'wind',
};
const color = 0xd5dee3;
const plainBox = (): number[][] => [
  [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1], [1, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 0], [1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 1, 1],
  [0, 0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0], [0, 1, 1, 1, 1, 1, 1, 1, 0, 0, 1, 0], [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1],
].map(face => [color, ...face]);
const millimetres = (text: unknown) => {
  const value = typeof text === 'string' && /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
  return value > 0 && value <= 20000 ? value : null;
};

/** `null` for a product that cannot be put into a design: another kind of product, or one without a 3D model. */
export function productPlacement(record: ProductRecord, model: ProductModel | null): ProductPlacement | null {
  const { draft, configurationVersion } = record, kind = kinds[draft.category];
  // A copied product looks like its original, and is found again under that name.
  const productId = model?.own || !model?.products?.includes(draft.model ?? '') ? record.productId : draft.model!;
  if (!kind || ![productId, configurationVersion].every(value => /^[a-zA-Z0-9_.:-]{1,160}$/.test(value))) return null;
  const about = { productId, configurationVersion, kind, quads: plainBox() };
  if (kind === 'pv') {
    // The layout counts modules, so their size is the one in the catalogue.
    const size = [draft.dimensions.widthMm, draft.dimensions.heightMm ?? '30', draft.dimensions.lengthMm].map(millimetres);
    return size.every(value => value !== null) ? { ...about, version: 1, sizeMm: size as [number, number, number] } : null;
  }
  if (!model) return null;
  // Feet and cables below ground level do not count.
  const [width, height, depth] = (model.body ?? [model.size[0]!, model.size[1]! + Math.min(0, model.floor), model.size[2]!]).map(value => Math.round(value * 1000)) as [number, number, number];
  if (kind === 'wind') {
    const rotorMm = Number((draft.parameters as { rotorDiameterM?: unknown }).rotorDiameterM) * 1000, hubMm = height - rotorMm / 2;
    if (!(rotorMm > 0) || hubMm <= rotorMm / 2) return null;
    return { ...about, version: 2, basis: 'rotor', rotorMm, hubMm, sizeMm: [Math.sqrt(3) * rotorMm / 2, hubMm + rotorMm / 2, depth] };
  }
  const sizeMm: [number, number, number] = [width, height, depth];
  return kind === 'charging' ? { ...about, version: 2, basis: 'lwh', sizeMm } : { ...about, version: 1, sizeMm };
}
export const placementProblem = '这个产品还没有 3D 模型，不能放进场地。可以在产品库的“3D模型”里给它添加一个。';
