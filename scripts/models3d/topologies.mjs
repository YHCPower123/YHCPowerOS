// Takes from the delivered model package what is connected inside each device, and the cores of each cable:
//   node topologies.mjs <package folder>
// packages/ui-components/src/model3d/topologies.json   the connections, drawn by topology.js
// apps/desktop/frontend/public/models3d/library.json    `topology` and `section` of the models
// Run it after build-library.mjs.
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const source = process.argv[2];
if (!source) throw Error('请给出模型包解压后的文件夹');
const project = fileURLToPath(new URL('../../', import.meta.url)), libraryFile = join(project, 'apps/desktop/frontend/public/models3d/library.json');
const {rows, models} = JSON.parse(readFileSync(join(source, '产品库内部联图', 'index.json'), 'utf8'));
const library = JSON.parse(readFileSync(libraryFile, 'utf8')), asset = new Map(rows.map(row => [row.id, row.asset])), byAsset = new Map(models.map(model => [model.asset, model]));
const topologies = {}, seen = new Map();
let drawn = 0, cables = 0;
for (const model of library.models) {
  delete model.topology; delete model.section;
  const inner = byAsset.get(asset.get(model.products[0]));
  if (!inner) continue;
  if (inner.cores) { model.section = {cores: inner.cores, ...(/(YJV|YJLV|VV|KVV|KYJV)P?[23]2|铠装/.test(model.name) && {armoured: true})}; cables++; continue; }
  const lines = [...new Map(inner.routes.filter(({a, b}) => a !== b).map(({a, b, type, id}) => [`${a}>${b}>${type}`, [a, b, type === 'COOL' && id === '流道' ? 'WATER' : type, id]])).values()];
  if (lines.length < 2) continue;
  const used = new Set(lines.flat()), parts = Object.entries(inner.groups).filter(([id]) => used.has(id)).map(([id, {label}]) => [id, label.replaceAll(' · ', ' ')]);
  // A device that only handles signals: its supply stands aside.
  const names = new Map(parts), signal = !lines.some(([, , kind]) => kind === 'AC') && lines.every(([a, , kind]) => kind !== 'DC' || /电源/.test(names.get(a)));
  const graph = {parts, lines, ...(signal && {main: 'SIG'})}, text = JSON.stringify(graph);
  if (!seen.has(text)) { seen.set(text, model.id); topologies[model.id] = graph; }
  model.topology = seen.get(text); drawn++;
}
writeFileSync(join(project, 'packages/ui-components/src/model3d/topologies.json'), JSON.stringify(topologies).replaceAll('},"', '},\n"') + '\n');
writeFileSync(libraryFile, JSON.stringify(library).replaceAll('},{', '},\n{') + '\n');
console.log(`${drawn} 个设备有拓扑图（${seen.size} 种接法），${cables} 种电缆有剖面图`);
