// The page of one digital twin: only the site and its readings. The application around it says what to show:
// {type: 'yhc-twin', site, count, labels, focus, flows, inset, night, selected}, and hears what is ready and what is chosen.
import * as T from 'three';
import {OrbitControls} from './vendor/controls/OrbitControls.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {MeshoptDecoder} from './vendor/libs/meshopt-decoder.js';
import {createSceneRenderer} from './scene-quality.js';
import {readModel} from './model-file.js';
import {finish, night as lit, shade, TwinSite} from './twin-look.js';
import {kindOf, sites} from './twin-sites.js';

const vector = point => new T.Vector3(...point), tell = message => parent.postMessage(message, location.origin);
const canvas = document.querySelector('canvas'), holder = document.getElementById('tags');
const renderer = createSceneRenderer(T, {canvas, antialias: true, alpha: true}, {light: .5});
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6)); renderer.setClearColor(0, 0);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = T.NeutralToneMapping; renderer.toneMappingExposure = 1.12;
const world = new T.Scene(), camera = new T.PerspectiveCamera(17, 1, .1, 4000), controls = new OrbitControls(camera, canvas);
controls.maxPolarAngle = Math.PI * .47;
const sun = new T.DirectionalLight(0xfff0dc, 2.5), sky = new T.HemisphereLight(0xe8f3ff, 0xd5dcd8, .55);
sun.castShadow = true; sun.userData.softness = 3.2; sun.position.set(-57, 102, 53); world.add(sun, sun.target, sky);

const {products} = await (await fetch('./assets/typical-scenes/scenes.json')).json(), files = new Map();
const device = id => {
  const {model} = products[id];
  if (!files.has(model)) files.set(model, fetch(`./assets/typical-scenes/${model}.glb`)
    .then(answer => { if (!answer.ok) throw Error('MODEL_MISSING'); return answer.arrayBuffer(); })
    .then(data => readModel(T, GLTFLoader, MeshoptDecoder, data)).catch(error => { files.delete(model); throw error; }));
  return files.get(model);
};

let shown = null, wish = null, labels = [], dirty = false, ticket = 0, viewed = '';
/** Where each device of a kind stands, in the order in which they are numbered. */
function placesOf(site, plan) {
  const places = {...plan.units};
  for (const {id, at} of site.devices) { const kind = kindOf(id); if (kind && plan.most[kind]) (places[kind] ??= []).push([at[0], at[1] + products[id].size[1] + .5, at[2]]); }
  return places;
}
async function draw(name, count, key) {
  const mine = ++ticket, plan = sites[name], site = new TwinSite(products);
  plan.build(site, count);
  const ids = [...new Set(site.devices.map(item => item.id))], models = await Promise.all(ids.map(device));
  if (mine !== ticket) return false;
  if (shown) { world.remove(shown.stage); shown.stage.traverse(mesh => { if (!mesh.isMesh) return; if (mesh.isInstancedMesh) mesh.dispose(); if (!mesh.userData.shared) { mesh.geometry.dispose(); mesh.material.map?.dispose(); mesh.material.dispose(); } }); }
  const built = site.build(new Map(ids.map((id, i) => [id, models[i]])), .15);
  built.stage.add(built.routes); world.add(built.stage);
  built.stage.traverse(mesh => { if (mesh.isMesh) finish(mesh.material, mesh.userData.shared ? '' : mesh.name); });
  for (const mesh of built.details) mesh.visible = false;
  // Modules are deep blue instead of black, so that they stand out on a roof.
  for (const [i, id] of ids.entries()) if (id.startsWith('PV-')) models[i].traverse(({material}) => { if (['cell', 'blue'].includes(material?.name)) { material.color.set(material.name === 'cell' ? 0x1d4279 : 0x173768); material.roughness = .16; } });
  shade(renderer, world, site);
  shown = {key, plan, site, ...built, places: placesOf(site, plan)}; viewed = '';
  return true;
}
function light(night) {
  sun.intensity = night ? .55 : 2.5; sun.color.set(night ? 0x9fbdea : 0xfff0dc); sky.intensity = night ? .3 : .55; world.environmentIntensity = night ? .16 : .5; lit(night);
  shown.stage.traverse(mesh => {
    const look = mesh.isMesh && mesh.material.name, glow = {lamp: [0xfff1c9, 2.4], led: [0x36c08e, 1]}[look];
    if (glow && mesh.material.emissive && !mesh.userData.shared) { mesh.material.emissive.set(glow[0]); mesh.material.emissiveIntensity = night ? glow[1] : 0; }
  });
}
/** The strongest flow runs at full speed; what carries nothing is grey. */
function stream(flows) {
  const most = Math.max(1, ...Object.values(flows).map(value => Math.abs(value ?? 0))), speeds = {};
  for (const [kind, names] of Object.entries(shown.plan.flows)) for (const name of names) speeds[name] = flows[kind] ?? 0;
  for (const [name, value] of Object.entries(flows)) if (/^c\d$/.test(name)) speeds[name] = value ?? 0;
  for (const item of shown.streams) {
    const value = speeds[item.flow] ?? 0;
    item.speed = Math.abs(value) > most * .004 ? .25 + .75 * Math.sqrt(Math.abs(value) / most) : 0;
    item.map.repeat.x = Math.sign(value || 1) / item.period; item.material.color.set(item.speed ? 0xffffff : 0x9aa4ab);
  }
}
function tag(list, selected) {
  const focused = document.activeElement?.dataset?.id, old = new Map([...holder.children].map(button => [button.dataset.id, button]));
  labels = list.flatMap(({id, kind, index, title, value, state = 'run'}) => {
    const at = index === undefined ? shown.plan.at[kind] : shown.places[kind]?.[index];
    if (!at) return [];
    let button = old.get(id);
    if (!button) {
      button = document.createElement('button'); button.type = 'button'; button.dataset.id = id;
      button.append(document.createElement('span'), document.createElement('b'));
      button.addEventListener('click', () => tell({type: 'yhc-twin-pick', id}));
    }
    old.delete(id); button.children[0].textContent = title; button.children[1].textContent = value;
    button.dataset.state = state; button.setAttribute('aria-pressed', String(id === selected));
    if (!button.isConnected) holder.append(button);
    return [{button, at: vector(at), id, weight: id === selected ? 2 : state === 'fault' || state === 'offline' || state === 'warn' ? 1 : 0}];
  });
  for (const button of old.values()) button.remove();
  if (focused && old.has(focused)) canvas.focus?.();
  // What needs attention gets its place first.
  labels.sort((a, b) => b.weight - a.weight);
}
const point = new T.Vector3();
function placeTags() {
  const width = canvas.clientWidth, height = canvas.clientHeight, used = [], [top, right, bottom, left] = wish.inset;
  const sizes = labels.map(({button}) => { button.hidden = false; return [button.offsetWidth / 2, button.offsetHeight]; });
  labels.forEach(({button, at}, i) => {
    const [half, tall] = sizes[i]; point.copy(at).project(camera);
    const x = (point.x + 1) / 2 * width, foot = (1 - point.y) / 2 * height;
    let y = foot, tries = 0;
    const hit = () => used.some(([a, b, h, t]) => Math.abs(a - x) < h + half + 4 && y - tall < b + 4 && y > b - t - 4);
    while (hit() && tries++ < 5) y -= tall / 2;
    const free = point.z < 1 && !hit() && x - half > left && x + half < width - right && y - tall - 10 > top && foot < height - bottom;
    button.hidden = !free;
    if (free) { used.push([x, y, half, tall]); button.style.transform = `translate(${Math.round(x - half)}px,${Math.round(y - tall - 10)}px)`; }
  });
}
/** The chosen part of the site in the middle of what the panels leave free. */
function frame() {
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height || !shown || !wish) return;
  const [top, right, bottom, left] = wish.inset, w = Math.max(160, width - left - right), h = Math.max(120, height - top - bottom);
  renderer.setSize(width, height, false); camera.aspect = width / height;
  const {plan, site, places} = shown, tanY = Math.tan(camera.fov * Math.PI / 360), tanX = tanY * camera.aspect, chosen = plan.focus[wish.focus];
  const eye = vector(chosen?.[2] ?? plan.eye).normalize(), corners = [];
  const around = chosen && (chosen[0] ? {middle: chosen[0], span: chosen[1]} : null), spots = places[wish.focus] ?? [];
  if (around) for (const s of [-1, 1]) corners.push(vector(around.middle).add(new T.Vector3(s * around.span / 2, 0, 0)), vector(around.middle).add(new T.Vector3(0, 0, s * around.span / 5)));
  // Whatever the view, every device of the kind is in it.
  if (chosen && spots.length) for (const [x, y, z] of spots) for (const s of [-1, 1]) corners.push(new T.Vector3(x + s * 5, 0, z + s * 3), new T.Vector3(x - s * 3, y + 1, z));
  if (!corners.length) for (const x of plan.view?.[0] ?? [-site.width / 2, site.width / 2]) for (const z of plan.view?.[1] ?? [-site.depth / 2, site.depth / 2]) for (const y of z < 0 ? [0, plan.tall] : [0]) corners.push(new T.Vector3(x, y, z));
  const target = corners.reduce((sum, corner) => sum.add(corner), new T.Vector3()).divideScalar(corners.length), rightward = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), eye).normalize(), up = new T.Vector3().crossVectors(eye, rightward);
  let away = 500;
  for (let i = 0; i < 10; i++) {
    const seen = corners.map(corner => { const from = corner.clone().sub(target), deep = away - from.dot(eye); return [from.dot(rightward) / deep / tanX, from.dot(up) / deep / tanY]; });
    const xs = seen.map(([x]) => x), ys = seen.map(([, y]) => y), spread = list => (Math.max(...list) - Math.min(...list)) / 2, middle = list => (Math.max(...list) + Math.min(...list)) / 2;
    target.addScaledVector(rightward, middle(xs) * away * tanX).addScaledVector(up, middle(ys) * away * tanY);
    away *= Math.max(spread(xs) / (w / width) / .97, spread(ys) / (h / height) / .97, 14 / away);
  }
  controls.target.copy(target); camera.position.copy(eye).multiplyScalar(away).add(target);
  camera.setViewOffset(width, height, (right - left) / 2, (bottom - top) / 2, width, height);
  controls.minDistance = away * .25; controls.maxDistance = away * 1.7; controls.update();
  dirty = true;
}
let last = 0;
const still = matchMedia('(prefers-reduced-motion: reduce)');
function turn(now) {
  requestAnimationFrame(turn);
  if (!shown || document.hidden || now - last < 30) return;
  const step = Math.min(.1, (now - last) / 1000); last = now;
  if (!still.matches) for (const item of shown.streams) if (item.speed) { item.map.offset.x = (item.map.offset.x - step * item.speed * .55) % 1; dirty = true; }
  if (!dirty) return;
  dirty = false; renderer.render(world, camera); placeTags();
}
controls.addEventListener('change', () => { dirty = true; });
new ResizeObserver(() => { if (shown) frame(); }).observe(canvas);

/** As many devices as the project has, as far as the site has room. */
function counted(plan, asked = {}) {
  return Object.fromEntries(Object.keys(plan.most).map(kind => {
    const least = plan === sites.factory && kind !== 'charger' || plan.usual[kind] && Object.keys(plan.usual).length === 1 ? 1 : 0;
    return [kind, Math.min(plan.most[kind], Math.max(least, Number.isInteger(asked[kind]) ? asked[kind] : plan.usual[kind] ?? 0))];
  }));
}
async function show(next) {
  const plan = sites[next.site];
  if (!plan) return tell({type: 'yhc-twin-failed'});
  wish = {inset: [0, 0, 0, 0], flows: {}, labels: [], focus: '', ...next};
  const count = counted(plan, next.count), key = next.site + JSON.stringify(count);
  try {
    if (shown?.key !== key) {
      if (!await draw(next.site, count, key)) return;
    }
    const now = wish;
    light(now.night); stream(now.flows); tag(now.labels, now.selected);
    const view = now.focus + now.inset;
    if (viewed !== view) { viewed = view; frame(); }
    renderer.shadowMap.needsUpdate = true; dirty = true;
    canvas.dataset.ready = now.site;
    tell({type: 'yhc-twin-shown', places: Object.fromEntries(Object.entries(shown.places).map(([kind, list]) => [kind, list.length]))});
  } catch (error) { console.error(error); tell({type: 'yhc-twin-failed'}); }
}
addEventListener('message', ({source, origin, data}) => { if (source === parent && origin === location.origin && data?.type === 'yhc-twin') void show(data); });
requestAnimationFrame(turn);
tell({type: 'yhc-twin-ready'});
