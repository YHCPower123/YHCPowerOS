// Shrinks GLB models without a visible change.
//   compactModel  – one mesh per material and part: for the product library
//   compressScene – nodes, names and materials stay as they are: for the teaching scenes,
//                   whose pages look parts up by name
import {Logger, NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization} from '@gltf-transform/extensions';
import {dedup, joinPrimitives, prune, quantize, reorder, transformMesh, weld} from '@gltf-transform/functions';
import {MeshoptDecoder, MeshoptEncoder} from 'meshoptimizer';

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);

export const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder});

const quiet = document => document.setLogger(new Logger(Logger.Verbosity.ERROR));
const hasTexture = material => Boolean(material && (material.getBaseColorTexture() || material.getNormalTexture()
  || material.getMetallicRoughnessTexture() || material.getEmissiveTexture() || material.getOcclusionTexture()));

function dropUnusedAttributes(document) {
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const textured = hasTexture(primitive.getMaterial());
    for (const name of primitive.listSemantics()) {
      if (name === 'TANGENT' || (name.startsWith('TEXCOORD') && !textured)) primitive.setAttribute(name, null);
    }
  }
}

/** Rounds coordinates to a grid far finer than a pixel. The spare bits become zero and compress away. */
function roundPositions(document) {
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute('POSITION'), values = position.getArray().slice();
    const low = position.getMin([]), high = position.getMax([]);
    const step = 2 ** Math.ceil(Math.log2(Math.max(1e-6, ...high.map((value, axis) => value - low[axis])) / 16384));
    for (let i = 0; i < values.length; i++) values[i] = Math.round(values[i] / step) * step;
    position.setArray(values);
    const normal = primitive.getAttribute('NORMAL');
    if (normal && normal.getArray() instanceof Float32Array) {
      const source = normal.getArray(), rounded = new Int8Array(source.length);
      for (let i = 0; i < source.length; i++) rounded[i] = Math.round(Math.max(-1, Math.min(1, source[i])) * 127);
      normal.setArray(rounded).setNormalized(true);
    }
  }
}

const useMeshopt = document => document.createExtension(EXTMeshoptCompression).setRequired(true)
  .setEncoderOptions({method: EXTMeshoptCompression.EncoderMethod.QUANTIZE});

export async function compressScene(bytes) {
  const document = quiet(await io.readBinary(bytes));
  dropUnusedAttributes(document);
  await document.transform(weld());
  roundPositions(document);
  document.createExtension(KHRMeshQuantization).setRequired(true);
  await document.transform(dedup({propertyTypes: ['Accessor']}), reorder({encoder: MeshoptEncoder, target: 'size'}));
  useMeshopt(document);
  return io.writeBinary(document);
}

/** `partOf(node)` returns the part a mesh belongs to: `{id, label}`, or nothing for the body. */
export async function compactModel(bytes, partOf = () => null) {
  const document = quiet(await io.readBinary(bytes)), root = document.getRoot();
  dropUnusedAttributes(document);
  await document.transform(weld(), dedup());
  const parts = new Map(), before = [...root.listNodes(), ...root.listMeshes()];
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const part = partOf(node, mesh), key = part?.id ?? '';
    if (!parts.has(key)) parts.set(key, {part, materials: new Map()});
    const own = mesh.listParents().filter(parent => parent.propertyType === 'Node').length > 1 ? mesh.clone() : mesh;
    if (own !== mesh) for (const primitive of own.listPrimitives()) {
      own.removePrimitive(primitive);
      const copy = primitive.clone();
      for (const name of copy.listSemantics()) copy.setAttribute(name, copy.getAttribute(name).clone());
      if (copy.getIndices()) copy.setIndices(copy.getIndices().clone());
      own.addPrimitive(copy);
    }
    transformMesh(own, node.getWorldMatrix());
    const materials = parts.get(key).materials;
    for (const primitive of own.listPrimitives()) {
      const material = primitive.getMaterial();
      if (!materials.has(material)) materials.set(material, []);
      materials.get(material).push(primitive);
    }
  }
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  for (const [key, {part, materials}] of parts) {
    const mesh = document.createMesh(key);
    for (const primitives of materials.values()) mesh.addPrimitive(primitives.length > 1 ? joinPrimitives(primitives) : primitives[0]);
    const node = document.createNode(key || 'body').setMesh(mesh);
    if (part) node.setExtras(part);
    scene.addChild(node);
  }
  for (const old of before) old.dispose();
  await document.transform(prune({keepExtras: false}), weld(), reorder({encoder: MeshoptEncoder, target: 'size'}),
    quantize({quantizePosition: 14, quantizeNormal: 8, quantizationVolume: 'scene'}));
  useMeshopt(document);
  return io.writeBinary(document);
}
