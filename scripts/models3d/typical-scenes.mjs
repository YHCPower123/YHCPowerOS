// Gathers the devices that the typical scenes use:
//   node typical-scenes.mjs [package folder]
// The rooftop scene comes from the model package and stays as it is without one; the other scenes are
// written in visual-v62/scene-plans.js, and this script finds their devices there.
// Run it after build-library.mjs, whose files it uses, and before sync.mjs.
import {copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const project = fileURLToPath(new URL('../../', import.meta.url)), source = process.argv[2];
const library = join(project, 'apps/desktop/frontend/public/models3d');
const target = join(project, 'apps/desktop/frontend/public/visual-v62/assets/typical-scenes');
const models = new Map(JSON.parse(readFileSync(join(library, 'library.json'), 'utf8')).models.map(model => [model.id, model]));
const kept = existsSync(join(target, 'scenes.json')) ? JSON.parse(readFileSync(join(target, 'scenes.json'), 'utf8')) : null;
let rooftop = kept?.scenes.find(scene => scene.id === 'roof'), named = kept?.products ?? {};
if (source) {
  const text = readFileSync(join(source, '典型场景首批', 'config.js'), 'utf8'), {db, scenes} = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  named = Object.fromEntries(Object.values(db).map(item => [item.id, {name: item.name, model: item.key.toLowerCase(), size: item.size.map(value => Math.round(value) / 1000)}]));
  rooftop = take(scenes.find(scene => scene.id === 'roof'));
}
if (!rooftop) throw Error('缺少工商业屋顶场景，请给出模型包的位置');

rmSync(target, {recursive: true, force: true});
mkdirSync(target, {recursive: true});
const products = {}, add = (id, key, entry) => {
  const model = models.get(key);
  if (!model) throw Error('模型库里没有 ' + key);
  copyFileSync(join(library, 'files', model.file + '.glbz'), join(target, key.toLowerCase() + '.glb'));
  products[id] = entry ?? {name: model.name, model: key.toLowerCase(), size: model.size};
};
for (const id of new Set(rooftop.items.map(([id]) => id))) add(id, named[id].model.toUpperCase(), named[id]);
/** The inside of a device. Members see them, so the scenes only name the device; the application hands the model to the page. */
const drawnSize = {'WT-L-6000': [2, 1, .8]};
function addInside(id) {
  const key = id.replace(/-INSIDE$/, ''), model = models.get(key);
  if (!model?.interior) throw Error('没有内部结构 ' + key);
  products[id] = {name: model.name + ' 内部', model: id.toLowerCase(), size: drawnSize[key] ?? model.body ?? model.size, inside: true, member: key};
}
const plans = readFileSync(join(project, 'apps/desktop/frontend/public/visual-v62/scene-plans.js'), 'utf8') + "'PV-L-650'";
for (const [, id] of plans.matchAll(/'((?:PV|INV|ESS|BX|DC|AC|DG|WT|MAT)-[A-Z0-9-]+)'/g)) if (!products[id]) { if (id.endsWith('-INSIDE')) addInside(id); else add(id, id); }
const rounded = (_, value) => typeof value === 'number' ? Math.round(value * 1e4) / 1e4 : value;
writeFileSync(join(target, 'scenes.json'), JSON.stringify({products, scenes: [rooftop]}, rounded));
console.log(`典型场景用到 ${new Set(Object.values(products).map(item => item.model)).size} 个设备模型`);

function take(scene) {
  return {id: scene.id, title: scene.title, caption: scene.caption, facts: '屋面坡度 6°，两面坡分别接入两台逆变器。屋脊留出检修和通风的通道，电缆沿端部桥架引到地面。', kwp: scene.kwp, depth: scene.depth,
    target: scene.target, size: scene.size, eye: scene.eye, views: scene.views, shapes: scene.shapes,
    items: scene.items.map(item => [item.id, ...item.at, item.a, item.b]), lines: scene.lines.map(line => [line.k, line.r, ...line.pts])};
}
