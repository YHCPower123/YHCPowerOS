// Turns an uploaded GLB into a small library model: one mesh per material, coordinates in 16 bits,
// pictures of at most 1024 points, gzip. Everything the 3D pages would not use is dropped.
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from './meshoptDecoder.js';
import { disposeModel, safeManager } from './modelFile.js';

export const MAX_SOURCE = 100 * 1024 * 1024, MAX_PACKED = 6 * 1024 * 1024;
const MAX_TRIANGLES = 400_000;

export class ModelError extends Error {}

/** Reads the file of a user. @returns {Promise<{root: T.Object3D, size: number[], unit: 'm'|'cm'|'mm'}>} */
export async function openModel(data) {
  const head = new DataView(data);
  if (data.byteLength < 20 || head.getUint32(0, true) !== 0x46546c67) throw new ModelError('请选择 GLB 格式的模型文件。其他格式可以请厂家或设计人员导出成 GLB。');
  const loader = new GLTFLoader(safeManager(T));
  loader.setMeshoptDecoder(MeshoptDecoder);
  let root;
  try { root = (await loader.parseAsync(data, '')).scene; }
  catch { throw new ModelError('这个模型文件打不开。请确认导出时已把贴图放进文件里，并且没有使用 Draco 压缩。'); }
  root.updateMatrixWorld(true);
  const size = new T.Box3().setFromObject(root, true).getSize(new T.Vector3()).toArray(), longest = Math.max(...size);
  if (!Number.isFinite(longest) || longest <= 0) { disposeModel(root); throw new ModelError('这个文件里没有可以显示的模型。'); }
  // Devices are between a few centimetres and some tens of metres; larger numbers are another unit.
  return { root, size, unit: longest > 300 ? 'mm' : longest > 60 ? 'cm' : 'm' };
}

function plain(mesh, textured, matrix) {
  const source = mesh.geometry, geometry = new T.BufferGeometry();
  for (const name of ['position', 'normal', ...(textured ? ['uv'] : [])]) {
    const from = source.getAttribute(name);
    if (!from) continue;
    // Packed and shared attributes become plain numbers, so that all parts fit together.
    const values = new Float32Array(from.count * from.itemSize);
    for (let i = 0; i < from.count; i++) for (let part = 0; part < from.itemSize; part++) values[i * from.itemSize + part] = from.getComponent(i, part);
    geometry.setAttribute(name, new T.BufferAttribute(values, from.itemSize));
  }
  if (textured && !geometry.getAttribute('uv')) geometry.setAttribute('uv', new T.BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 2), 2));
  if (source.index) geometry.setIndex([...source.index.array]);
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  geometry.applyMatrix4(matrix);
  if (matrix.determinant() < 0) {
    if (!geometry.index) geometry.setIndex([...Array(geometry.getAttribute('position').count).keys()]);
    const index = geometry.index.array;
    for (let i = 0; i < index.length; i += 3) [index[i], index[i + 2]] = [index[i + 2], index[i]];
  }
  return geometry.index ? geometry : mergeVertices(geometry);
}
const pictures = material => ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'].filter(name => material[name]);

function meshesOf(root, transform) {
  const groups = new Map();
  let triangles = 0;
  root.traverse(mesh => {
    if (!mesh.isMesh || !mesh.geometry?.getAttribute('position')) return;
    const materials = [mesh.material].flat(), whole = mesh.geometry;
    const parts = Array.isArray(mesh.material) && whole.groups.length ? whole.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
    for (const part of parts) {
      const material = materials[part.materialIndex ?? 0] ?? materials[0], textured = pictures(material).length > 0;
      let geometry = plain(mesh, textured, new T.Matrix4().multiplyMatrices(transform, mesh.matrixWorld));
      if (part.count !== Infinity) geometry.setIndex([...geometry.index.array.slice(part.start, part.start + part.count)]);
      triangles += geometry.index.count / 3;
      if (!groups.has(material)) groups.set(material, []);
      groups.get(material).push(geometry);
    }
  });
  if (!triangles) throw new ModelError('这个文件里没有可以显示的模型。');
  if (triangles > MAX_TRIANGLES) throw new ModelError(`模型太精细了（${Math.round(triangles / 10_000)} 万个面），打开会很慢。请先简化到 40 万个面以内。`);
  return groups;
}

/**
 * `scale` turns the numbers of the file into metres; `turnY` and `turnX` are quarter turns.
 * @returns {Promise<{data: Uint8Array, size: number[], floor: number}>}
 */
export async function packModel(root, { scale = 1, turnY = 0, turnX = 0 } = {}) {
  root.updateMatrixWorld(true);
  const quarter = Math.PI / 2, transform = new T.Matrix4().makeRotationY(turnY * quarter)
    .multiply(new T.Matrix4().makeRotationX(turnX * quarter)).multiply(new T.Matrix4().makeScale(scale, scale, scale));
  const groups = meshesOf(root, transform), box = new T.Box3();
  for (const list of groups.values()) for (const geometry of list) { geometry.computeBoundingBox(); box.union(geometry.boundingBox); }
  // The model stands on the ground, in the middle.
  const size = box.getSize(new T.Vector3()), centre = box.getCenter(new T.Vector3()), reach = Math.max(size.x, size.y, size.z) / 2;
  const holder = new T.Group(), made = [];
  for (const [material, list] of groups) {
    const joined = mergeVertices(list.length > 1 ? mergeGeometries(list) : list[0], reach / 50_000);
    const position = joined.getAttribute('position'), packed = new Int16Array(position.count * 3);
    for (let i = 0; i < position.count; i++) for (let axis = 0; axis < 3; axis++) {
      packed[i * 3 + axis] = Math.round((position.getComponent(i, axis) - centre.getComponent(axis)) / reach * 32767);
    }
    const normal = joined.getAttribute('normal'), small = new Int8Array(normal.count * 3);
    for (let i = 0; i < small.length; i++) small[i] = Math.round(normal.array[i] * 127);
    joined.setAttribute('position', new T.BufferAttribute(packed, 3, true));
    joined.setAttribute('normal', new T.BufferAttribute(small, 3, true));
    const look = material.clone();
    for (const name of pictures(look)) {
      look[name].userData.mimeType = look.transparent || look.alphaTest > 0 ? 'image/webp' : look[name].userData.mimeType === 'image/png' ? 'image/webp' : look[name].userData.mimeType;
    }
    const mesh = new T.Mesh(joined, look);
    mesh.scale.setScalar(reach); mesh.position.set(0, size.y / 2, 0);
    holder.add(mesh); made.push(mesh);
  }
  try {
    const glb = await new GLTFExporter().parseAsync(holder, { binary: true, maxTextureSize: 1024 });
    const packed = new Uint8Array(await new Response(new Blob([glb]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    if (packed.length > MAX_PACKED) throw new ModelError(`缩小后还有 ${(packed.length / 1048576).toFixed(1)} MB，超过 6 MB。请先减少贴图或简化模型。`);
    return { data: packed, size: size.toArray().map(value => Math.max(.001, Math.round(value * 1000) / 1000)), floor: 0 };
  } finally {
    for (const mesh of made) { mesh.geometry.dispose(); mesh.material.dispose(); }
    for (const list of groups.values()) for (const geometry of list) geometry.dispose();
  }
}
