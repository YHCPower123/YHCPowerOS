// Product models for the site design. The page around the editor offers the one 3D library of the
// application as `yhcModels3d`. Until a model has arrived a plain box of its size is drawn.
import * as T from './vendor/three.module.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {MeshoptDecoder} from './vendor/libs/meshopt-decoder.js';
import {readModel} from './model-file.js';

const partsOf = root => {
  const parts = [];
  root.updateMatrixWorld(true);
  root.traverse(mesh => {
    // Cables that lead away from a device have nothing to connect to here.
    if (mesh.isMesh && mesh.userData.part !== 'lead') parts.push({geometry: mesh.geometry, material: mesh.material, matrix: mesh.matrixWorld.clone()});
  });
  return parts;
};
function boundsOf(parts) {
  const box = new T.Box3(), part = new T.Box3();
  for (const {geometry, matrix} of parts) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    box.union(part.copy(geometry.boundingBox).applyMatrix4(matrix));
  }
  return box;
}

/** `ready` is called when a model that was asked for has arrived. */
export function createSiteModels(ready) {
  const known = new Map(), shared = new WeakSet();
  let disposed = false;
  function loaded(productId) {
    const source = globalThis.yhcModels3d, found = productId ? source?.find(productId) : null;
    if (!found) return null;
    let entry = known.get(found.key);
    if (!entry) {
      known.set(found.key, entry = {parts: null, box: null, fits: new Map()});
      source.load(found.key).then(data => readModel(T, GLTFLoader, MeshoptDecoder, data)).then(root => {
        if (disposed) return;
        entry.parts = partsOf(root); entry.box = boundsOf(entry.parts);
        for (const {geometry, material} of entry.parts) for (const item of [geometry, material].flat()) shared.add(item);
        ready();
      }).catch(() => { /* The plain box stays. */ });
    }
    return entry.parts?.length ? entry : null;
  }
  /**
   * The parts of a product, scaled to the size that the design keeps for it (millimetres: width, height, depth).
   * `natural` keeps the size of the model itself, `uniform` scales it as a whole to the height.
   * `flat` models such as PV modules lie on their lowest point; devices keep a foundation below ground level.
   */
  function fit(productId, [width, height, depth], {flat = false, uniform = false, natural = false} = {}) {
    const entry = loaded(productId);
    if (!entry) return null;
    const key = natural ? 'natural' : [width, height, depth, flat, uniform].join();
    if (!entry.fits.has(key)) {
      const size = entry.box.getSize(new T.Vector3()), centre = entry.box.getCenter(new T.Vector3());
      const [w, h, d] = [width, height, depth].map(value => value / 1000),
        // Ground level of a device is its zero; a foundation stays below it.
        base = flat ? entry.box.min.y : Math.max(0, entry.box.min.y);
      const miss = (a, b) => Math.abs(Math.log(w / a)) + Math.abs(Math.log(d / b));
      const turned = !uniform && !natural && miss(size.z, size.x) < miss(size.x, size.z) - .02;
      const tall = h / Math.max(1e-6, entry.box.max.y - base);
      const place = new T.Matrix4().makeTranslation(-centre.x, -base, -centre.z);
      if (turned) place.premultiply(new T.Matrix4().makeRotationY(Math.PI / 2));
      const [x, z] = turned ? [size.z, size.x] : [size.x, size.z];
      if (!natural) place.premultiply(uniform ? new T.Matrix4().makeScale(tall, tall, tall) : new T.Matrix4().makeScale(w / x, tall, d / z));
      entry.fits.set(key, entry.parts.map(part => ({geometry: part.geometry, material: part.material, matrix: new T.Matrix4().multiplyMatrices(place, part.matrix)})));
    }
    return entry.fits.get(key);
  }
  return {
    fit,
    /** Shapes and colours of the library outlive a single drawing. */
    keeps: resource => shared.has(resource),
    dispose() {
      disposed = true;
      for (const {parts} of known.values()) for (const {geometry, material} of parts ?? []) {
        geometry.dispose();
        for (const one of [material].flat()) { for (const value of Object.values(one)) if (value?.isTexture) value.dispose(); one.dispose(); }
      }
      known.clear();
    },
  };
}
