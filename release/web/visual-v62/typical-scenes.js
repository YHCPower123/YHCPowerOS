// The typical sites. All but the rooftop are written in scene-plans.js and put together by scene-site.js.
import * as T from 'three';
import {OrbitControls} from './vendor/controls/OrbitControls.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {MeshoptDecoder} from './vendor/libs/meshopt-decoder.js';
import {createSceneRenderer} from './scene-quality.js';
import {readModel} from './model-file.js';
import {LINES, Site} from './scene-site.js';
import {plans} from './scene-plans.js';
import {graphs} from './scene-graphs.js';
import {LINE_KINDS, drawTopology, layoutSite} from './topology.js';
import {siteModel} from './site-kit.js';

const $ = id => document.getElementById(id), vector = ([x, y, z]) => new T.Vector3(x, y, z), UP = new T.Vector3(0, 1, 0);
const canvas = document.querySelector('canvas');
const renderer = createSceneRenderer(T, {canvas, antialias: true}, {light: .4});
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
const world = new T.Scene(); world.background = new T.Color(0xe3ecf0);
const camera = new T.PerspectiveCamera(28, 1, .1, 2000), controls = new OrbitControls(camera, canvas);
controls.maxPolarAngle = Math.PI * .49;
const sun = new T.DirectionalLight(0xfff2da, 2.3);
sun.castShadow = true; sun.position.set(-57, 102, 53);
const sky = new T.HemisphereLight(0xe9f6ff, 0xc9d2cc, 1.1);
world.add(sun, sun.target, sky);

const colours = {lawn: 0x88a679, grass: 0x92ad80, pine: 0x27634e, leaf: 0x468466, green: 0x5c965a, lightleaf: 0x75a158, verge: 0x324f49,
  bark: 0x675548, road: 0x536070, gravel: 0xb1b5aa, pave: 0xbfc9ca, cement: 0xc3cdce, curb: 0xe1e4df, hedge: 0x699368, earth: 0x8e8271,
  basalt: 0x526372, wall: 0xd4dedd, rib: 0xaebdc6, edge: 0xe3e9e8, blue: 0x156180, glass: 0x35637b, dark: 0x233746, steel: 0x758c9a,
  alu: 0xb4c3cc, yellow: 0xffae16, white: 0xfdf8e9, warm: 0xfff7d4, grate: 0x677987, teal: 0x008779, red: 0xbb4436, plate: 0x04895d,
  tire: 0x192632, silver: 0x8295a3, window: 0x17364d, bay: 0x449285, navy: 0x244766, snow: 0xe7e9e6, coral: 0xad4d39,
  DC: 0x453d37, AC: 0x393941, SIG: 0x344c4e, MV: 0x3f4650};
const lines = LINES;
const metals = new Set(['alu', 'steel', 'grate', 'silver', 'edge']), glasses = new Set(['window', 'glass']);
const materials = {};
const material = name => materials[name] ??= new T.MeshStandardMaterial({color: colours[name],
  metalness: metals.has(name) ? .49 : glasses.has(name) ? .42 : .07, roughness: metals.has(name) ? .44 : glasses.has(name) ? .18 : .78});
const shapes = {box: new T.BoxGeometry(), round: new T.CylinderGeometry(1, 1, 1, 18), leaf: new T.IcosahedronGeometry(1, 1), rod: new T.CylinderGeometry(1, 1, 1, 8)};
const place = (at, size, turn = [0, 0, 0]) => new T.Matrix4().compose(vector(at),
  turn.isQuaternion ? turn : new T.Quaternion().setFromEuler(new T.Euler(...turn)), vector(size));
function between(from, to, width, depth, extra = 0) {
  const direction = vector(to).sub(vector(from)), length = direction.length();
  if (length < 1e-6) return null;
  return place(vector(from).lerp(vector(to), .5).toArray(), [width, length + extra, depth], new T.Quaternion().setFromUnitVectors(UP, direction.normalize()));
}
function repeat(geometry, look, places, parent) {
  const mesh = new T.InstancedMesh(geometry, look, places.length);
  places.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

const stored = await (await fetch('./assets/typical-scenes/scenes.json')).json(), {products} = stored;
const order = ['house', 'house-storage', 'roof', 'ci-storage', 'charge', 'field', 'big-storage', 'wind', 'grid-solar', 'grid-wind', 'island', 'smart', 'cabinet', 'charging', 'turbine', 'connect'];
const scenes = [...plans, ...stored.scenes].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
const models = new Map(), device = id => {
  const {model: file, member} = products[id];
  if (!models.has(file)) models.set(file, (member ? insideOf(member) : fetch(`./assets/typical-scenes/${file}.glb`)
    .then(answer => { if (!answer.ok) throw Error('MODEL_MISSING'); return answer.arrayBuffer(); }))
    .then(data => data && readModel(T, GLTFLoader, MeshoptDecoder, data)).catch(error => { models.delete(file); throw error; }));
  return models.get(file);
};
/** Inside views belong to members: the application that shows this page fetches them; null without a membership. */
function insideOf(product) {
  if (parent === window) return Promise.resolve(null);
  return new Promise(resolve => {
    const ticket = `${product}:${Date.now()}`, done = data => { removeEventListener('message', hear); clearTimeout(late); if (!data) models.delete(products[product + '-INSIDE'].model); resolve(data); };
    const hear = ({source, origin, data}) => { if (source === parent && origin === location.origin && data?.type === 'yhc-model-inside' && data.ticket === ticket) done(data.model instanceof ArrayBuffer ? data.model : null); };
    const late = setTimeout(done, 9000, null);
    addEventListener('message', hear); parent.postMessage({type: 'yhc-model-inside', ticket, product}, location.origin);
  });
}
const isPanel = id => id.startsWith('PV-');
const kinds = {PV: '光伏组件', 'INV-HY': '光储一体机', 'INV-OFF': '离网变流器', INV: '逆变器', BX: '箱式变电站', 'ESS-H': '家用电池', 'ESS-L': '储能集装箱', ESS: '储能柜', DC: '快充桩', AC: '充电桩',
  DG: '柴油发电机', WT: '风机', 'MAT-SECONDARY': '通信柜', 'MAT-PRIMARY-0006': '出线柜', MAT: '并网柜'};
const kind = id => kinds[Object.keys(kinds).filter(key => id.startsWith(key)).sort((a, b) => b.length - a.length)[0]] ?? '设备';
// Small parts of a panel only show close up; a field has hundreds of panels.
const farParts = new Set(['metal', 'edge', 'glass', 'blue', 'cell']);

let scene, stage, cables, traces, details = [], pickable = [], request = 0, queued = false, streams = [], rotors = [], inner = [], graph = null, flat = false, items = [], labels = [], mode = null, last = 0;
const still = matchMedia('(prefers-reduced-motion: reduce)');
function draw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    if (!stage) return;
    const near = camera.position.distanceTo(controls.target) < 26;
    for (const mesh of details) mesh.visible = near;
    renderer.render(world, camera);
    nameTags();
  });
}
/** The marks on the cables and the turning blades; they rest while the page is hidden. */
function move(now) {
  requestAnimationFrame(move);
  const step = Math.min(.1, (now - last) / 1000); last = now;
  if (!stage || flat || document.hidden || still.matches || !mode) return;
  let moving = false;
  if (traces.visible) for (const {map, speed} of streams) if (speed) { map.offset.x = (map.offset.x - step * speed * .55) % 1; moving = true; }
  if (mode.spin) for (const rotor of rotors) { rotor.rotation.z -= step * mode.spin * 1.1; moving = true; }
  if (moving) draw();
}
const point = new T.Vector3();
function nameTags() {
  const shown = $('names').checked, {clientWidth: width, clientHeight: height} = canvas, taken = [];
  for (const {at, tag, part} of labels) {
    point.copy(at).project(camera);
    const x = (point.x + 1) / 2 * width, y = (1 - point.y) / 2 * height, half = tag.wide / 2;
    // A name that would cover another one waits until there is room.
    const free = shown && (!mode?.parts || !part || mode.parts.includes(part)) && point.z < 1 && x > half && x < width - half && y > 24 && y < height - 50 && !taken.some(([a, b, c]) => Math.abs(a - x) < c + half + 4 && Math.abs(b - y) < 24);
    tag.hidden = !free;
    if (free) { taken.push([x, y, half]); tag.style.transform = `translate(${Math.round(x - half)}px,${Math.round(y - 22)}px)`; }
  }
}
$('names').addEventListener('change', draw);
const lights = {day: [0xe3ecf0, 2.3, 1.1, .4, 0xfff2da], dusk: [0xc3ccd3, 1.1, 1.1, .34, 0xe6edf5], night: [0x26384a, .5, .62, .13, 0xaec6ea]};
function light(name) {
  const [back, strong, soft, around, colour] = lights[name];
  world.background.set(back); sun.intensity = strong; sun.color.set(colour); sky.intensity = soft; world.environmentIntensity = around;
  stage.traverse(mesh => {
    const look = mesh.isMesh && mesh.material.name, glow = {window: [0xffd58a, .75], lamp: [0xfff1c9, 2.4], led: [0x36c08e, 1]}[look];
    if (glow && mesh.material.emissive && !mesh.userData.shared) { mesh.material.emissive.set(glow[0]); mesh.material.emissiveIntensity = name === 'night' ? glow[1] : 0; }
  });
}
function change(next) {
  mode = next; $('story').textContent = next.text; light(next.light);
  for (const stream of streams) {
    const value = /(^|_)net$/.test(stream.flow) ? 1 : next.flows[stream.flow] ?? 0;
    stream.speed = value; stream.map.repeat.x = Math.sign(value || 1) / stream.period; stream.speed = Math.abs(value);
    // A line without current is grey.
    stream.material.color.set(value ? 0xffffff : 0x9aa4ab);
  }
  // The parts of an opened device that the text is about; the others step back.
  for (const {mesh, part} of inner) {
    const quiet = next.parts && !next.parts.includes(part) && part !== 'rack' && part !== 'frame';
    mesh.material.transparent = Boolean(quiet); mesh.material.opacity = quiet ? .16 : 1; mesh.material.depthWrite = !quiet; mesh.material.needsUpdate = true;
  }
  if (next.view && !(scene.fine && !inner.length)) { const [target, span, eye] = next.view; lens(46); look(vector(target), eye, span * .55 / Math.sin(half())); press($('views'), null); }
  drawGraph(); draw();
}
/** The same site as a drawing: what is connected to what, with the streams of the chosen mode. */
function drawGraph() {
  if (!flat || !graph) return;
  const {at = {}, parts = {}} = graph, names = labels.map(({tag}) => tag.textContent);
  const go = id => {
    const wanted = at[id], index = items.findIndex(([item]) => wanted && item.startsWith(wanted)), part = parts[id] && labels.find(label => parts[id].includes(label.part)), label = part ?? labels[names.indexOf(wanted)];
    return index >= 0 ? () => show(index) : label ? () => { lens(46); look(label.at, scene.fine ? [.2, .2, 1] : scene.eye, (scene.fine ? 1.1 * (scene.tall / 2.6) : 11) / Math.sin(half()) * .75); press($('views'), null); } : null;
  };
  drawTopology($('drawing'), layoutSite(graph), {title: `${scene.title}的拓扑图`, flows: mode ? mode.flows : {all: 1}, can: id => Boolean(go(id)), pick: id => { const action = go(id); view(false); action(); }});
  const kinds = [...new Set(graph.lines.map(([, , kind]) => kind))];
  $('key').replaceChildren(...kinds.map(kind => { const item = document.createElement('span'), dot = document.createElement('i'); dot.style.setProperty('--line', LINE_KINDS[kind][1]); item.append(dot, LINE_KINDS[kind][0]); return item; }), Object.assign(document.createElement('span'), {textContent: '灰色表示现在没有电流，点一下设备可以回到 3D 里看它'}));
}
function view(drawing) {
  flat = drawing; $('graph').hidden = !drawing; $('views').hidden = drawing; $('labels').hidden = drawing; $('lineBox').hidden = drawing; $('nameBox').hidden = drawing || !scene.build;
  press($('ways'), $('ways').children[+drawing]); drawGraph(); if (!drawing) draw();
}
controls.addEventListener('change', draw);
function resize() {
  const {clientWidth: width, clientHeight: height} = canvas.parentElement;
  if (!width || !height) return;
  renderer.setSize(width, height, false);
  camera.aspect = width / height; camera.updateProjectionMatrix(); draw();
}
new ResizeObserver(resize).observe(canvas.parentElement);

/** Close to the devices the lens is wider, so that the camera stays between them. */
function lens(angle) { camera.fov = angle; camera.updateProjectionMatrix(); }
function look(target, eye, distance) {
  controls.target.copy(target);
  camera.position.copy(vector(eye)).normalize().multiplyScalar(distance).add(target);
  controls.update(); draw();
}
const half = () => Math.atan(Math.tan(camera.fov * Math.PI / 360) * Math.min(1, camera.aspect));
/** The whole site, as large as it fits. */
function overview(eye) {
  const width = scene.width ?? scene.shapes[0][3][0], tall = scene.tall ?? 10, corners = [];
  for (const x of [-width / 2, width / 2]) for (const y of [0, tall]) for (const z of [-scene.depth / 2, scene.depth / 2]) corners.push(new T.Vector3(x, y, z));
  const target = new T.Vector3(0, tall / 3, 0);
  lens(28);
  look(target, eye, 100); camera.updateMatrixWorld();
  const back = vector(eye).normalize(), right = new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const tanY = Math.tan(camera.fov * Math.PI / 360), tanX = tanY * camera.aspect;
  const distance = Math.max(...corners.map(corner => {
    const from = corner.clone().sub(target);
    return from.dot(back) + Math.max(Math.abs(from.dot(right)) / tanX, Math.abs(from.dot(up)) / tanY);
  }));
  look(target, eye, distance * 1.02); camera.updateMatrixWorld();
  // Then to the middle, and nearer as far as the free room allows; the buttons keep the lower edge.
  for (let i = 0, away = distance; i < 4; i++) {
    const seen = corners.map(corner => corner.clone().project(camera)), xs = seen.map(({x}) => x), ys = seen.map(({y}) => y), span = (list, sign) => (Math.max(...list) + sign * Math.min(...list)) / 2;
    target.addScaledVector(right, span(xs, 1) * away * tanX).addScaledVector(up, (span(ys, 1) - .07) * away * tanY);
    away *= Math.max(span(xs, -1) / .97, span(ys, -1) / .9);
    look(target, eye, away); camera.updateMatrixWorld();
  }
}
function press(holder, button) { for (const other of holder.querySelectorAll('button')) other.setAttribute('aria-pressed', String(other === button)); }
function choice(holder, label, action) {
  const button = document.createElement('button');
  button.type = 'button'; button.append(...[label].flat()); button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => { press(holder, button); action(); });
  holder.append(button);
  return button;
}
function show(index) {
  if (flat) view(false);
  const [id, x, y, z, , turn, scale = 1] = items[index], {name, size: own} = products[id], size = own.map(value => value * scale), panel = isPanel(id);
  lens(28);
  look(new T.Vector3(x, y + (panel ? 0 : size[1] / 2), z), panel ? [.25, 1, .56] : [Math.sin(turn) + Math.cos(turn) * .5, .35, Math.cos(turn) - Math.sin(turn) * .5], Math.max(...size) * .75 / Math.sin(half()));
  $('chosen').hidden = false; $('chosen').textContent = `${kind(id)}：${/[一-龥]/.test(name) ? name : name + ' 组件'}`; $('chosen').textContent = $('chosen').textContent.replace(/^(.+)：\1$/, '$1');
  press($('views'), null);
}

/** The rooftop, which came as a list of simple shapes. */
function assemble(ids, found) {
  const places = new Map(), add = (shape, look, matrix) => {
    if (!matrix) return;
    const key = shape + ':' + look;
    if (!places.has(key)) places.set(key, {shape, look, list: []});
    places.get(key).list.push(matrix);
  };
  // Trees stand as in the other scenes; the list only says where.
  const trunks = scene.shapes.filter(([, look]) => look === 'bark');
  if (trunks.length) for (const mesh of siteModel(T, 'pl-street', {size: [3, 5.4, 3]}).children)
    repeat(mesh.geometry, mesh.material, trunks.map(([, , [x, y, z], [, tall]], i) => place([x, y - tall / 2, z], [1, .85 + i % 3 * .1, 1], [0, i * 1.7, 0])), stage);
  for (const [type, look, a, b, c, radius] of scene.shapes) {
    if (type === 'leaf' || look === 'bark') continue;
    if (type === 'bar') add('box', look, between(a, b, c[0], c[1]));
    else if (type === 'pipe') add('rod', look, between(a, b, c, c));
    else if (type === 'soft') add('box', look, place(a, b, c));
    else add(type, look, place(a, b, c));
  }
  for (const {shape, look, list} of places.values()) repeat(shapes[shape], material(look), list, stage);
  for (const id of ids) {
    const where = scene.items.flatMap(([item, x, y, z, a, b], index) => item === id ? [[index, place([x, y, z], [1, 1, 1], [a, b, 0])]] : []);
    found.get(id).traverse(mesh => {
      if (!mesh.isMesh || mesh.userData.part === 'lead') return;
      const copies = repeat(mesh.geometry, mesh.material, where.map(([, matrix]) => matrix.clone().multiply(mesh.matrixWorld)), stage);
      copies.userData.items = where.map(([index]) => index); pickable.push(copies);
      if (isPanel(id) && !farParts.has(mesh.material.name)) { copies.castShadow = false; details.push(copies); }
    });
  }
  const real = {}, bright = {};
  for (const [name, radius, ...points] of scene.lines) for (let i = 1; i < points.length; i++) {
    const wide = Math.max(.07, radius * 1.5);
    const [line, trace] = [between(points[i - 1], points[i], radius, radius, radius), between(points[i - 1], points[i], wide, wide, wide)];
    if (line) { (real[name] ??= []).push(line); (bright[name] ??= []).push(trace); }
  }
  for (const [name, list] of Object.entries(real)) {
    repeat(shapes.rod, material(name), list, stage).castShadow = false;
    const trace = repeat(shapes.rod, materials['trace' + name] ??= new T.MeshBasicMaterial({color: lines[name][1], transparent: true, opacity: .92,
      depthTest: false, depthWrite: false, toneMapped: false}), bright[name], traces);
    trace.castShadow = trace.receiveShadow = false; trace.renderOrder = 90; trace.userData.line = name;
  }
}
function clear() {
  for (const group of [stage, traces]) group?.traverse(mesh => {
    if (mesh.isInstancedMesh) mesh.dispose();
    // What a plan drew belongs to it; devices stay for the next scene.
    if (mesh.userData.own) mesh.material.dispose();
    if (mesh.isMesh && scene?.build && !mesh.userData.shared) { mesh.geometry.dispose(); mesh.material.map?.dispose(); mesh.material.dispose(); }
  });
  world.remove(...[stage, traces].filter(Boolean));
}

// The reader became a member: show the scene again, now with its insides.
addEventListener('message', ({source, origin, data}) => { if (source === parent && origin === location.origin && data?.type === 'yhc-membership' && scene) open(scene); });
async function open(next) {
  const ticket = ++request;
  $('loading').hidden = false; $('loading').textContent = '正在打开场景…';
  try {
    const site = next.build ? new Site(products) : null;
    if (site) { next.build(site); next.width = site.width; next.depth = site.depth; }
    const placed = site ? site.devices.map(({id, at, turn, tilt, scale}) => [id, ...at, tilt, turn, scale]) : next.items, ids = [...new Set(placed.map(([id]) => id))];
    const found = new Map(await Promise.all(ids.map(async id => [id, await device(id)])));
    if (ticket !== request) return;
    clear();
    scene = next; items = placed; stage = new T.Group(); traces = new T.Group(); traces.visible = false; details = []; pickable = []; streams = []; rotors = []; inner = []; labels = []; mode = null; graph = graphs[scene.id] ?? null;
    if (site) ({stage, cables, routes: traces, streams, pick: pickable, details, rotors, inner} = site.build(found, next.unit ?? Math.max(.028, Math.max(site.width, site.depth) * .00085)));
    else assemble(ids, found);
    world.add(stage, traces);
    renderer.shadowMap.needsUpdate = true;
    $('caption').textContent = scene.caption.replaceAll(' · ', '，'); $('facts').textContent = scene.kwp ? `光伏装机 ${Math.round(scene.kwp)} 千瓦。${scene.facts}` : scene.facts;
    $('chosen').hidden = true;
    for (const id of ['views', 'devices', 'lines', 'modes', 'labels']) $(id).replaceChildren();
    labels = (site?.labels ?? []).map(({text, at, part}) => { const tag = document.createElement('span'); tag.textContent = text; $('labels').append(tag); tag.wide = tag.offsetWidth; return {at: vector(at), tag, part}; });
    $('nameBox').hidden = $('modeBox').hidden = !site;
    const first = choice($('views'), '全景', () => overview(scene.eye));
    choice($('views'), '从上往下看', () => overview([0, 1, .001]));
    for (const [label, target, span, eye] of scene.views) choice($('views'), label, () => { lens(46); look(vector(target), eye, span * .55 / Math.sin(half())); });
    // Asking again lets the application offer the membership again.
    if (site?.refused) choice($('views'), '内部结构', () => open(scene));
    const groups = new Map();
    items.forEach(([id], index) => { if (!found.get(id)) return; const name = products[id].inside ? '里面的样子' : kind(id); (groups.get(name) ?? groups.set(name, []).get(name)).push(index); });
    for (const [label, own] of [...groups].sort(([, a], [, b]) => b.length - a.length)) {
      const name = document.createElement('span'), count = document.createElement('span');
      name.textContent = label; count.textContent = `${own.length} ${isPanel(items[own[0]][0]) ? '块' : '台'}`;
      let turn = 0;
      choice($('devices'), [name, count], () => show(own[turn++ % own.length]));
    }
    // One kind alone shines through walls and covers; all together keep their place behind things.
    const trace = name => { traces.visible = Boolean(name); if (site) cables.visible = !name; for (const mesh of traces.children) { mesh.visible = name === 'all' || mesh.userData.line === name; if (site) mesh.material.depthTest = name === 'all'; } draw(); };
    const none = choice($('lines'), '不显示', () => trace('')), all = choice($('lines'), '全部', () => trace('all'));
    press($('lines'), site ? all : none); if (site) trace('all');
    for (const name of Object.keys(lines)) if (traces.children.some(mesh => mesh.userData.line === name)) {
      const dot = document.createElement('i'); dot.style.setProperty('--line', '#' + lines[name][1].toString(16).padStart(6, '0'));
      choice($('lines'), [dot, lines[name][0]], () => trace(name));
    }
    if (site) { for (const item of scene.modes) choice($('modes'), item.name, () => change(item)); press($('modes'), $('modes').firstChild); change(scene.modes[0]); }
    else { light('day'); }
    view(flat && Boolean(graph)); resize(); press($('views'), first); overview(scene.eye);
    $('loading').hidden = true; canvas.dataset.ready = scene.id;
  } catch (error) {
    if (ticket !== request) return;
    console.error(error); $('loading').textContent = '场景没有打开，请关闭后重试。';
  }
}

let down = null;
canvas.addEventListener('pointerdown', event => { down = [event.clientX, event.clientY]; });
canvas.addEventListener('pointerup', event => {
  if (!stage || !down || Math.hypot(down[0] - event.clientX, down[1] - event.clientY) > 4) return;
  const box = canvas.getBoundingClientRect(), ray = new T.Raycaster();
  ray.setFromCamera(new T.Vector2((event.clientX - box.left) / box.width * 2 - 1, 1 - (event.clientY - box.top) / box.height * 2), camera);
  const hit = ray.intersectObjects(pickable.filter(mesh => mesh.visible), false)[0];
  if (hit) show(hit.object.userData.items[hit.instanceId]);
});

for (const [name, drawing] of [['3D 场景', false], ['拓扑图', true]]) choice($('ways'), name, () => { if (stage) view(drawing); });
press($('ways'), $('ways').firstChild);
const wanted = new URLSearchParams(location.search).get('scene'), start = scenes.find(item => item.id === wanted) ?? scenes[0];
for (const item of scenes) if (choice($('scenes'), item.title, () => open(item)) && item === start) press($('scenes'), $('scenes').lastChild);
requestAnimationFrame(move);
await open(start);
