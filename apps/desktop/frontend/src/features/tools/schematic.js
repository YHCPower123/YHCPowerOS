// The 3D schematic of the big screen: a light, isometric picture in white and blue. Only the devices stand out.
// Everything is drawn by code from the common models, so it needs no file that may be missing on a computer.
import * as T from '../../../../../../packages/ui-components/src/model3d/three.js';
import {siteModel, siteParts} from '../../../../../../packages/ui-components/src/model3d/siteKit.js';

const SOFT = {wall: '#f3f8ff', wall2: '#dbe7f6', roof: '#e6effb', trim: '#7fb0ee', base: '#c3d5ea', window: '#2f7fe6', frame: '#ffffff', door: '#9cc0ee', dark: '#4f79ab', metal: '#5f97de', deck: '#eaf2fc', concrete: '#dfe9f6', pave: '#f1f6fc',
  asphalt: '#d3e0ef', line: '#ffffff', yellow: '#f2b84b', curb: '#ffffff', grass: '#dcebe6', soil: '#d8e2ee', gravel: '#dde7f2', bark: '#93a9bd', leaf: '#9fcdbb', body: '#3f8bea', glass: '#7db2f0', tint: '#2a5f9f', tyre: '#4b6480', rim: '#dce7f3', lamp: '#ffffff', tail: '#e08a8a',
  red: '#e06a62', orange: '#eba04a', blue: '#1f74e0', green: '#49b48c', white: '#ffffff', porcelain: '#8fb4e2', cargo: '#eef5ff', panel: '#1559c4', led: '#28b47c'};
const WARN = '#e79a1c';
/** Lines on the floor; a line without current is grey. */
const LINE = {pv: '#d98a00', bat: '#1f74e0', ev: '#d14a7c', grid: '#5c7fa3', load: '#16304c'};

/** One table of modules: white frame, cell lines, legs, plinth. */
function modules(p, w, d, {off = false, warn = false, tilt = .42} = {}) {
  const cols = Math.round(w / 1.15), rise = d * Math.sin(tilt), run = d * Math.cos(tilt);
  p.box(warn ? 'yellow' : 'curb', 0, 0, 0, w + .7, .14, run + .9);
  for (let i = 0, n = Math.max(2, Math.round(w / 2.4)); i < n; i++) { const x = -w / 2 + .5 + (w - 1) * i / (n - 1); p.bar('metal', [x, .1, run * .36], [x, .5 + rise * .14, run * .36], .1); p.bar('metal', [x, .1, -run * .36], [x, .5 + rise * .86, -run * .36], .1); p.bar('metal', [x, .1, -run * .36], [x, .5 + rise * .2, run * .3], .05); }
  p.at([0, .5 + rise / 2, 0], [tilt, 0, 0], () => {
    p.box('white', 0, 0, 0, w + .12, .1, d + .12);
    const rows = Math.max(1, Math.round(d / 2)), cw = w / cols, ch = d / rows;
    for (let i = 0; i < cols; i++) for (let k = 0; k < rows; k++) { const x = -w / 2 + cw * (i + .5), z = -d / 2 + ch * (k + .5); p.box(off ? 'base' : 'panel', x, .1, z, cw - .1, .03, ch - .1); for (let a = 1; a < 3; a++) p.box(off ? 'frame' : 'window', x - cw / 2 + cw * a / 3, .13, z, .018, .004, ch - .14); for (let b = 1; b < 4; b++) p.box(off ? 'frame' : 'window', x, .13, z - ch / 2 + ch * b / 4, cw - .14, .004, .018); }
  });
}
/** A storage cabinet with its door, grilles, status light and a level that shows the charge. */
function cabinet(p, {soc = 60, warn = false, k = 1.6} = {}) {
  const w = 1.5 * k, h = 2.2 * k, d = 1.15 * k, f = d / 2, y = .24;
  p.box('curb', 0, 0, 0, w + .7, .14, d + .7); p.box('base', 0, .14, 0, w - .06, .1, d - .06);
  p.box('wall', 0, y, 0, w, h, d); p.box('trim', 0, y + h, 0, w + .1, .09, d + .1); p.box('white', 0, y + h + .09, 0, w * .7, .16, d * .6);
  for (const s of [-1, 1]) { p.box('white', s * w * .245, y + .12, f, w * .465, h - .24, .05); p.box('dark', s * .09, y + h * .5, f + .05, .05, .34, .05); }
  for (let i = 0; i < 9; i++) { p.box('base', w * .245, y + h * .72 + i * .075 * k * .8, f + .03, w * .34, .03, .02); p.box('trim', w / 2, y + h * .16 + i * .09 * k, 0, .03, .035, d * .62); }
  const bw = w * .2, bh = h * .5, bx = -w * .27, by = y + h * .2;
  p.box('dark', bx, by - .05, f + .03, bw + .1, bh + .1, .03); p.box('concrete', bx, by, f + .05, bw, bh, .02); p.box(warn ? 'yellow' : 'blue', bx, by, f + .065, bw, bh * soc / 100, .02);
  p.box(warn ? 'yellow' : 'led', bx, y + h * .84, f + .04, .2, .1, .03); p.box('tint', w * .245, y + h * .5, f + .04, w * .24, h * .12, .02);
}
/** A fast charger with a screen and two hanging cables. */
function pile(p, {on = 0, off = false, k = 1.5} = {}) {
  const w = .95 * k, h = 1.9 * k, d = .62 * k, f = d / 2;
  p.box('curb', 0, 0, 0, w + .6, .16, d + .6); p.box('white', 0, .16, 0, w, h, d); p.box('trim', 0, .16 + h, 0, w + .06, .07, d + .06); p.box('dark', 0, .16 + h * .58, f, w * .74, h * .27, .03); p.box(off ? 'base' : 'window', 0, .16 + h * .61, f + .03, w * .62, h * .2, .02); p.box(off ? 'dark' : on ? 'red' : 'led', 0, .16 + h * .92, f, w * .5, .07, .03);
  for (const s of [-1, 1]) { p.box('dark', s * (w / 2 + .05), .16 + h * .5, .04, .12, .34, .2); const pts = []; for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push([s * (w / 2 + .1 + .22 * Math.sin(Math.PI * t)), .16 + h * .5 - 1.25 * Math.sin(Math.PI * t) + t * .1, .1 + t * .12]); } for (let i = 1; i < pts.length; i++) p.rod('dark', pts[i - 1], pts[i], .035, .035, 6); }
}
const kit = (id, options) => ({id, options});

/** A picture under construction: common models, own devices, streams on the floor, places for names. */
class Picture {
  constructor() { this.group = new T.Group(); this.parts = siteParts(T, SOFT); this.places = {}; this.streams = []; this.reach = [Infinity, -Infinity, Infinity, -Infinity]; this.solid = []; }
  area(x0, z0, x1, z1) { const r = this.reach; r[0] = Math.min(r[0], x0); r[1] = Math.max(r[1], x1); r[2] = Math.min(r[2], z0); r[3] = Math.max(r[3], z1); return this; }
  kit(id, x, z, turn = 0, options = {}, y = 0) { const model = siteModel(T, id, {...options, colors: {...SOFT, ...options.colors}}); model.position.set(x, y, z); model.rotation.y = turn; this.group.add(model); return this; }
  draw(x, z, turn, action) { this.parts.at([x, 0, z], turn, () => action(this.parts)); return this; }
  name(id, x, y, z) { this.places[id] = [x, y, z]; return this; }
  plate(x, z, w, d) { this.parts.box('curb', x, 0, z, w, .16, d); this.parts.box('concrete', x, -.12, z, w + .5, .12, d + .5); return this.area(x - w / 2, z - d / 2, x + w / 2, z + d / 2); }
  stream(kind, points) { this.streams.push({kind, points}); return this; }
  factory(x, z, w = 26, d = 14, h = 7) {
    this.plate(x, z, w + 4, d + 4); this.kit('bd-factory-flat', x, z, 0, {size: [w, h, d], bare: true}, .16);
    for (const [dx, c] of [[-w * .25, w * .4], [w * .25, w * .4]]) for (const dz of [-d * .23, d * .23]) this.parts.at([x + dx, h + .22, z + dz], 0, () => modules(this.parts, c, d * .32, {tilt: .16}));
    return this;
  }
  /** Two towers with hanging lines, as one sees them beside every station. */
  grid(x, z, h = 15) {
    for (const dz of [0, -12]) { this.plate(x, z + dz, 6, 6); this.kit('yd-tower', x, z + dz, 0, {size: [7, h * (dz ? .94 : 1), 3.4]}, .16); }
    const p = this.parts; for (const [r, reach] of [[.66, 1], [.78, .86], [.9, .7]]) for (const s of [-1, 1]) { const a = [x + s * 3.5 * reach, h * (r - .05) + .2, z], b = [x + s * 3.5 * reach, h * .94 * (r - .05) + .2, z - 12]; let last = a; for (let i = 1; i <= 12; i++) { const t = i / 12, at = [a[0], a[1] + (b[1] - a[1]) * t - 5.6 * t * (1 - t), a[2] + (b[2] - a[2]) * t]; p.rod('dark', last, at, .045, .045, 5); last = at; } }
    return this.name('grid', x, h + 1, z).area(x - 4, z - 15, x + 4, z + 3);
  }
  trees(list) { for (const [x, z, s = 1] of list) this.kit('pl-street', x, z, x, {size: [2.6 * s, 4.6 * s, 2.6 * s]}); return this; }
}
const row = (n, step) => Array.from({length: n}, (_, i) => (i - (n - 1) / 2) * step);

/** One company with everything it has. */
function company(o) {
  const g = new Picture(), hub = [0, 6];
  if (o.load) { g.factory(0, -6).name('load', -4, 12.5, -6); } else { g.plate(0, 0, 11, 9).kit('bd-power-room', 0, 0, 0, {size: [8, 4.4, 5.6]}, .16); }
  g.grid(-27, -4).stream('grid', [[-23.4, 6], hub]);
  if (o.pv) { const z0 = o.load ? -10 : -9; g.plate(28, z0 + 5.6, 17, 21); [0, 5.6, 11.2].forEach(dz => g.draw(28, z0 + dz, 0, p => modules(p, 13.8, 4))); g.name('pv', 28, 6.4, z0 - 1).stream('pv', [[19, 6], hub]); }
  if (o.bat) { const n = Math.min(5, o.bat.length); g.plate(-17, 21, n * 3.6 + 3, 7); row(n, 3.6).forEach((x, i) => g.draw(-17 + x, 21, 0, p => cabinet(p, o.bat[i]))); g.name('storage', -17, 6.4, 21).stream('bat', [[-17, 17], [-17, 6], hub].slice(0, 3)); }
  if (o.ev) { const n = Math.min(4, o.ev.length); g.plate(15, 22, n * 5.4 + 2.4, 13); row(n, 5.4).forEach((x, i) => { g.draw(15 + x, 17.8, 0, p => pile(p, o.ev[i])); if (o.ev[i].on) g.kit(i % 2 ? 'vh-suv' : 'vh-sedan', 15 + x, 23.6, Math.PI, {colors: {body: ['#3f8bea', '#f4f8ff', '#8db9f2', '#2a5f9f'][i % 4]}}, .16); }); g.name('charger', 15, 6.2, 17.8).stream('ev', [hub, [15, 6], [15, 15]]); }
  if (o.load) g.stream('load', [hub, [0, 2.8]]);
  g.trees([[-15.8, -14], [-15.8, -9, .8], [15.9, -15, .9], [40, 12, .9], [-31, 21], [32, 24, .8]]);
  return g.area(-32, -20, 38, 30);
}
/** The devices of one kind, one by one. */
function units(kind, list) {
  const g = new Picture(), n = list.length, cols = kind === 'storage' ? Math.min(n, n > 5 ? Math.ceil(n / 2) : n) : n <= 4 ? n : n <= 6 ? 3 : n <= 10 ? 5 : n <= 12 ? 4 : Math.ceil(Math.sqrt(n * 1.4)), rows = Math.ceil(n / cols), [w, d] = {pv: [13.2, 13], storage: [6.5, 10], charger: [8.4, 16]}[kind];
  g.plate(0, 0, cols * w + 2, rows * d + 1);
  list.forEach((item, i) => {
    const x = (i % cols - (cols - 1) / 2) * w, z = (Math.floor(i / cols) - (rows - 1) / 2) * d;
    if (kind === 'pv') { g.draw(x, z, 0, p => { p.at([0, .16, 0], 0, () => modules(p, 11.5, 6, item)); }); g.name(i, x, 4.6, z - 2.6); }
    else if (kind === 'storage') { g.draw(x, z, 0, p => p.at([0, .16, 0], 0, () => cabinet(p, {...item, k: 1.9}))); g.name(i, x, 5.8, z); }
    else { g.draw(x, z - 3.6, 0, p => p.at([0, .16, 0], 0, () => pile(p, {...item, k: 1.7}))); if (item.on) g.kit(i % 2 ? 'vh-suv' : 'vh-sedan', x, z + 1.8, Math.PI, {colors: {body: ['#3f8bea', '#f4f8ff', '#8db9f2', '#2a5f9f'][i % 4]}}, .16); g.name(i, x, 4.4, z - 3.6); }
  });
  return g;
}
/** Several companies or parks side by side. */
function many(list) {
  const g = new Picture(), n = list.length, cols = n <= 2 ? n : Math.ceil(n / 2), rows = Math.ceil(n / cols), w = 36, d = 30;
  list.forEach((item, i) => {
    const x = (i % cols - (cols - 1) / 2) * w, z = (Math.floor(i / cols) - (rows - 1) / 2) * d, k = new Set(item.has);
    g.plate(x, z, w - 5, d - 5);
    if (k.has('load')) { g.factory(x - 2, z - 4, 19, 11, 6); g.name(item.id, x - 2, 13, z - 4); }
    else if (k.has('pv')) { [0, 6.4, 12.8].slice(0, k.size > 1 ? 2 : 3).forEach(dz => g.draw(x - 1, z - (k.size > 1 ? 7.4 : 6.4) + dz, 0, p => modules(p, 20.7, 4.4))); g.name(item.id, x - 1, 7, z - 8); }
    else g.name(item.id, x, k.has('storage') ? 7 : 4.6, z);
    const alone = k.size === 1;
    if (k.has('storage')) row(alone ? 5 : 4, alone ? 5 : 3.1).forEach(dx => g.draw(x + dx - (alone ? 0 : 7), z + (alone ? 0 : 8), 0, p => cabinet(p, {soc: 62, k: alone ? 2.2 : 1.3})));
    if (k.has('charger')) row(alone ? 5 : 3, alone ? 5.2 : 4).forEach((dx, j) => { g.draw(x + dx + (alone ? 0 : 7), z + (alone ? -5 : 5), 0, p => pile(p, {on: 1, k: alone ? 1.7 : 1.1})); if (j !== 1 || alone) g.kit('vh-sedan', x + dx + (alone ? 0 : 7), z + (alone ? 0 : 8.8), Math.PI, {size: alone ? undefined : [3.8, 1.2, 1.5], colors: {body: j % 2 ? '#8db9f2' : '#3f8bea'}}, .16); });
    g.trees([[x + w / 2 - 5, z - d / 2 + 5, .9], [x + w / 2 - 5, z - d / 2 + 9, .7]]);
  });
  return g;
}
const BUILD = {company, units: o => units(o.kind, o.list), many: o => many(o.list)};

/** A ribbon on the floor with running dashes. */
function ribbon(points, colour, active) {
  const data = new Uint8Array(32 * 4), c = new T.Color(active ? colour : '#a9b8c8').getRGB({}, T.SRGBColorSpace);
  for (let i = 0; i < 32; i++) data.set([c.r * 255, c.g * 255, c.b * 255, i < 18 ? 255 : 0], i * 4);
  const map = new T.DataTexture(data, 32, 1); map.wrapS = T.RepeatWrapping; map.colorSpace = T.SRGBColorSpace; map.needsUpdate = true;
  const position = [], uv = [], index = [], half = active ? .24 : .15; let run = 0, base = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1], [bx, bz] = points[i], l = Math.hypot(bx - ax, bz - az), nx = -(bz - az) / l * half, nz = (bx - ax) / l * half;
    position.push(ax + nx, .05, az + nz, ax - nx, .05, az - nz, bx + nx, .05, bz + nz, bx - nx, .05, bz - nz); uv.push(run, 0, run, 1, run + l / 1.7, 0, run + l / 1.7, 1); run += l / 1.7;
    index.push(base, base + 2, base + 1, base + 1, base + 2, base + 3); base += 4;
  }
  const geometry = new T.BufferGeometry(); geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3)); geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); geometry.setIndex(index);
  const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({map, transparent: true, toneMapped: false, side: T.DoubleSide, depthWrite: false})); mesh.renderOrder = 2;
  return {mesh, map};
}
const clear = root => root.traverse(item => { item.geometry?.dispose(); for (const material of [item.material].flat()) { material?.map?.dispose(); material?.dispose(); } });

export function createSchematic(canvas) {
  const renderer = new T.WebGLRenderer({canvas, antialias: true, alpha: true}); renderer.setPixelRatio(Math.min(2, Math.max(1.5, devicePixelRatio))); renderer.setClearColor(0, 0); renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.VSMShadowMap; renderer.shadowMap.autoUpdate = false;
  const world = new T.Scene(), camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 600), eye = new T.Vector3(1, .82, 1).normalize(), still = matchMedia('(prefers-reduced-motion: reduce)');
  const sun = new T.DirectionalLight(0xfffaf2, 1.75); sun.position.set(-46, 90, 62); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 5; sun.shadow.blurSamples = 16; sun.shadow.bias = -.0006; sun.shadow.normalBias = .12;
  world.add(sun, sun.target, new T.HemisphereLight(0xe3eeff, 0xb4cdec, 2.3));
  const floor = new T.Mesh(new T.PlaneGeometry(700, 700).rotateX(-Math.PI / 2), new T.ShadowMaterial({color: 0x2c5a92, opacity: .2})); floor.position.y = -.13; floor.receiveShadow = true; world.add(floor);
  let picture = null, streams = [], inset = [0, 0, 0, 0], timer = 0, last = 0, dirty = true, changed = () => {}, key = '';
  const point = new T.Vector3();
  function frame() {
    const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h || !picture) return;
    const [top, right, bottom, left] = inset, uw = Math.max(120, w - left - right), uh = Math.max(120, h - top - bottom);
    renderer.setSize(w, h, false); camera.position.copy(eye).multiplyScalar(260); camera.up.set(0, 1, 0); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
    const [x0, x1, z0, z1] = picture.reach, view = camera.matrixWorldInverse; let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity;
    const take = (x, y, z) => { point.set(x, y, z).applyMatrix4(view); l = Math.min(l, point.x); r = Math.max(r, point.x); b = Math.min(b, point.y); t = Math.max(t, point.y); };
    for (const x of [x0, x1]) for (const z of [z0, z1]) take(x, 0, z); for (const at of Object.values(picture.places)) take(...at);
    const unit = Math.max((r - l) / uw, (t - b) / (uh - 44)), cx = (l + r) / 2 - (left - right) / 2 * unit, cy = (b + t) / 2 + 14 * unit + (top - bottom) / 2 * unit;
    camera.left = cx - w / 2 * unit; camera.right = cx + w / 2 * unit; camera.top = cy + h / 2 * unit; camera.bottom = cy - h / 2 * unit; camera.updateProjectionMatrix(); paint();
  }
  function paint() { dirty = false; renderer.render(world, camera); const w = canvas.clientWidth, h = canvas.clientHeight; changed(Object.fromEntries(Object.entries(picture.places).map(([id, at]) => { point.set(...at).project(camera); return [id, [(point.x + 1) / 2 * w, (1 - point.y) / 2 * h]]; }))); }
  function tick(now) {
    timer = requestAnimationFrame(tick); if (document.hidden || !picture || now - last < 33) return; const step = Math.min(.1, (now - last) / 1000); last = now;
    if (!still.matches) for (const item of streams) if (item.speed) { item.map.offset.x = (item.map.offset.x - step * item.speed) % 1; dirty = true; }
    if (dirty) { dirty = false; renderer.render(world, camera); }
  }
  timer = requestAnimationFrame(tick);
  return {
    /** kind: company, units or many. flows in kW, the sign gives the direction. */
    show({kind, data, flows = {}, inset: free = [0, 0, 0, 0], places}) {
      inset = free; changed = places; const next = kind + JSON.stringify(data);
      if (next !== key) {
        key = next; if (picture) { world.remove(picture.group); clear(picture.group); }
        picture = BUILD[kind](data); picture.group.add(picture.parts.build('devices'));
        picture.group.traverse(item => { if (item.isMesh) { Object.assign(item.material, {metalness: 0, roughness: 1}); item.castShadow = item.receiveShadow = true; } }); world.add(picture.group);
        const [x0, x1, z0, z1] = picture.reach, reach = Math.hypot(x1 - x0, z1 - z0) / 2 + 6, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2; sun.target.position.set(cx, 0, cz); sun.position.set(cx - 46, 90, cz + 62); Object.assign(sun.shadow.camera, {left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 260}); sun.shadow.camera.updateProjectionMatrix(); renderer.shadowMap.needsUpdate = true;
      }
      for (const item of streams) { world.remove(item.mesh); clear(item.mesh); }
      streams = picture.streams.map(({kind: flow, points}) => { const value = flows[flow] ?? 0, on = Math.abs(value) > .5, line = ribbon(value < 0 ? points.slice().reverse() : points, LINE[flow], on); world.add(line.mesh); return {...line, speed: on ? .9 : 0}; });
      frame();
    },
    resize: frame,
    stop() { cancelAnimationFrame(timer); if (picture) clear(picture.group); streams.forEach(item => clear(item.mesh)); floor.geometry.dispose(); floor.material.dispose(); renderer.dispose(); },
  };
}
