// Reads one model of the library. The files are gzip-packed GLB; plain GLB works as well.
// The Three.js library is passed in, because the static pages and the applications carry their own copy.

const MAX_BYTES = 40 * 1024 * 1024;

/** @returns {Promise<ArrayBuffer>} */
export async function unpackModel(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (!(bytes[0] === 0x1f && bytes[1] === 0x8b)) return bytes.slice().buffer;
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(), chunks = [];
  let size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) { await reader.cancel(); throw Error('MODEL_TOO_LARGE'); }
    chunks.push(value);
  }
  return new Blob(chunks).arrayBuffer();
}

/**
 * Parts of a file may lie exactly in one plane, a door on its cabinet for example, and then flicker.
 * The smaller one is drawn a hair nearer, so that it always wins.
 */
function settle(T, root) {
  const sizes = new Map(), a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
  root.traverse(({isMesh, geometry, material, matrixWorld}) => {
    if (!isMesh || Array.isArray(material)) return;
    const {index} = geometry, at = geometry.getAttribute('position'), corner = (v, i) => v.fromBufferAttribute(at, index ? index.getX(i) : i).applyMatrix4(matrixWorld);
    let size = sizes.get(material) ?? 0;
    for (let i = 0, count = index?.count ?? at.count; i + 2 < count; i += 3) size += corner(b, i + 1).sub(corner(a, i)).cross(corner(c, i + 2).sub(a)).length();
    sizes.set(material, size);
  });
  [...sizes].sort((left, right) => right[1] - left[1]).forEach(([material], rank) => {
    if (rank) Object.assign(material, {polygonOffset: true, polygonOffsetFactor: -.02 * rank, polygonOffsetUnits: -3 * rank});
  });
}

/** Models only bring shapes and colours: nothing in a file may make the page load an address. */
export function safeManager(T) {
  const manager = new T.LoadingManager();
  manager.setURLModifier(url => {
    if (!/^blob:|^data:/i.test(url)) throw Error('MODEL_EXTERNAL_RESOURCE');
    return url;
  });
  return manager;
}

/**
 * @returns the scene of the model with its lowest point and centre as stored (metres, Y up, front +Z).
 * Cables that lead away from a device carry `userData.id === 'lead'`.
 */
export async function readModel(T, GLTFLoader, decoder, data) {
  const loader = new GLTFLoader(safeManager(T));
  loader.setMeshoptDecoder(decoder);
  const root = (await loader.parseAsync(await unpackModel(data), '')).scene;
  root.updateMatrixWorld(true);
  settle(T, root);
  root.traverse(object => {
    if (!object.isMesh) return;
    object.castShadow = object.receiveShadow = true;
    // Several materials of one part arrive as separate meshes below its node.
    for (let node = object; node && node !== root; node = node.parent) {
      if (node.userData.id) { object.userData.part = node.userData.id; break; }
    }
  });
  return root;
}

export function disposeModel(root) {
  root?.traverse(object => {
    object.geometry?.dispose();
    for (const material of [object.material].flat().filter(Boolean)) {
      for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
      material.dispose();
    }
  });
  root?.removeFromParent();
}
