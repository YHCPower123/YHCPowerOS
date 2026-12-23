import type {InjectionKey, ComputedRef} from 'vue';
import type {ProductWorkflow} from './productWorkflow';
export {productVisual, placeCatalogProduct, drawProductVisual, mountProductVisual, type ProductVisual}
  from '../../../../../services/platform-api/src/yhcpower_platform/identity_oem/product_visual.js';
export const visualCatalog: InjectionKey<ComputedRef<ProductWorkflow | null>> = Symbol('visualCatalog');
