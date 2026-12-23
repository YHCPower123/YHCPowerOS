// Adds the common models (buildings, plants, roads, vehicles, yard equipment) to the model library:
//   node common-models.mjs
// Run it after build-library.mjs and before thumbnails.mjs. The scenes and the site editor draw these models
// themselves in the size they need (siteKit.js); the library holds each one in its usual size.
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {Document} from '@gltf-transform/core';
import {compactModel, io} from './compress.mjs';

const project = fileURLToPath(new URL('../../', import.meta.url)), target = join(project, 'apps/desktop/frontend/public/models3d');
const load = path => import(pathToFileURL(join(project, path)).href);
const T = await load('apps/desktop/frontend/public/visual-v62/vendor/three.module.js');
const {SITE_MODELS, siteModel} = await load('packages/ui-components/src/model3d/siteKit.js');

const libraryFile = join(target, 'library.json'), library = JSON.parse(readFileSync(libraryFile, 'utf8'));
const others = library.models.filter(model => !model.common), used = new Set(others.map(model => model.file));
for (const model of library.models) if (model.common && !used.has(model.file)) rmSync(join(target, 'files', model.file + '.glbz'), {force: true});

const round = value => Math.round(value * 1000) / 1000, models = [];
for (const {id, name, group} of SITE_MODELS) {
  const drawn = siteModel(T, id), document = new Document(), buffer = document.createBuffer(), mesh = document.createMesh(name);
  const attribute = (from, type) => document.createAccessor().setType(type).setArray(from.array.slice()).setBuffer(buffer);
  for (const {geometry, material} of drawn.children) {
    const {r, g, b} = material.color, look = document.createMaterial(material.name).setBaseColorFactor([r, g, b, 1])
      .setRoughnessFactor(material.roughness).setMetallicFactor(material.metalness).setDoubleSided(material.side === T.DoubleSide);
    const part = document.createPrimitive().setMaterial(look).setIndices(attribute(geometry.index, 'SCALAR'))
      .setAttribute('POSITION', attribute(geometry.getAttribute('position'), 'VEC3')).setAttribute('NORMAL', attribute(geometry.getAttribute('normal'), 'VEC3'));
    if (geometry.getAttribute('color')) part.setAttribute('COLOR_0', attribute(geometry.getAttribute('color'), 'VEC3'));
    mesh.addPrimitive(part);
  }
  document.createScene().addChild(document.createNode(name).setMesh(mesh));
  const packed = gzipSync(await compactModel(await io.writeBinary(document)), {level: 9}), file = createHash('sha256').update(packed).digest('hex').slice(0, 32);
  if (!existsSync(join(target, 'files', file + '.glbz'))) writeFileSync(join(target, 'files', file + '.glbz'), packed);
  const box = new T.Box3().setFromObject(drawn);
  models.push({id: id.toUpperCase(), name, group, file, bytes: packed.length, size: box.getSize(new T.Vector3()).toArray().map(round), floor: round(box.min.y), common: true, products: []});
}
library.models = [...others, ...models].sort((a, b) => a.group.localeCompare(b.group, 'zh') || a.id.localeCompare(b.id));
writeFileSync(libraryFile, JSON.stringify(library).replaceAll('},{', '},\n{') + '\n');
console.log(`通用模型 ${models.length} 个，共 ${(models.reduce((sum, {bytes}) => sum + bytes, 0) / 1e6).toFixed(1)} MB`);
