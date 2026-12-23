// Puts a scene plan (scene-plans.js) together: common models, devices of the product library,
// cable channels and cables that follow them from port to port.
import * as T from 'three';
import {siteModel, siteParts} from './site-kit.js';

const UP = new T.Vector3(0, 1, 0), V = point => new T.Vector3(...point);
export const LINES = {DC: ['直流电', 0xff5a1f], AC: ['交流电', 0x2f74ff], MV: ['接入电网', 0xd63fd0], SIG: ['监控通信', 0x00b48c]};

/** Same side offset for the whole route, so that cables next to each other never cross. */
function shift(points, by) {
  if (!by) return points;
  const flat = points.slice(1).map((point, i) => { const x = point[0] - points[i][0], z = point[2] - points[i][2], l = Math.hypot(x, z); return l < 1e-4 ? null : [-z / l, x / l]; });
  return points.map((point, i) => {
    const before = flat.slice(0, i).findLast(Boolean), after = flat.slice(i).find(Boolean), a = before ?? after, b = after ?? before;
    if (!a) return point;
    const share = 1 + a[0] * b[0] + a[1] * b[1] || 1;
    return [point[0] + by * (a[0] + b[0]) / share, point[1], point[2] + by * (a[1] + b[1]) / share];
  });
}
/** Rounds the corners. */
function soften(points, radius) {
  const list = points.map(V).filter((point, i, all) => !i || point.distanceTo(all[i - 1]) > 1e-3), out = [list[0]];
  for (let i = 1; i < list.length - 1; i++) {
    const [a, b, c] = [list[i - 1], list[i], list[i + 1]], before = a.clone().sub(b), after = c.clone().sub(b);
    const reach = Math.min(radius, before.length() * .45, after.length() * .45), from = b.clone().addScaledVector(before.normalize(), reach), to = b.clone().addScaledVector(after.normalize(), reach);
    if (before.dot(after) < -.999) { out.push(b); continue; }
    for (let k = 0; k <= 5; k++) { const t = k / 5; out.push(from.clone().multiplyScalar((1 - t) ** 2).addScaledVector(b, 2 * t * (1 - t)).addScaledVector(to, t * t)); }
  }
  out.push(list.at(-1));
  return out;
}
/** A round cable along the points. The length runs in u, for the moving marks. */
function tube(points, radius, sides = 7) {
  const position = [], normal = [], uv = [], index = [], side = new T.Vector3(), up = new T.Vector3(), way = new T.Vector3();
  let run = 0;
  points.forEach((point, i) => {
    way.subVectors(points[Math.min(points.length - 1, i + 1)], points[Math.max(0, i - 1)]).normalize();
    if (!i) side.crossVectors(way, Math.abs(way.y) > .9 ? new T.Vector3(1, 0, 0) : UP).normalize(); else side.addScaledVector(way, -side.dot(way)).normalize();
    up.crossVectors(side, way);
    if (i) run += point.distanceTo(points[i - 1]);
    for (let k = 0; k <= sides; k++) {
      const angle = k / sides * Math.PI * 2, n = side.clone().multiplyScalar(Math.cos(angle)).addScaledVector(up, Math.sin(angle));
      normal.push(n.x, n.y, n.z); position.push(point.x + n.x * radius, point.y + n.y * radius, point.z + n.z * radius); uv.push(run, k / sides);
      if (i && k) { const at = i * (sides + 1) + k; index.push(at - 1, at - sides - 2, at, at, at - sides - 2, at - sides - 1); }
    }
  });
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3)); geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); geometry.setIndex(index);
  return geometry;
}
function marks(colour) {
  const data = new Uint8Array(64 * 4), base = new T.Color(colour).getRGB({}, T.SRGBColorSpace), at = [base.r, base.g, base.b];
  // A bright head with a fading tail.
  for (let i = 0; i < 64; i++) { const glow = i > 60 ? 0 : Math.max(0, (i - 34) / 26) ** 1.5; for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round(255 * (at[c] * .92 + (1 - at[c] * .92) * glow)); data[i * 4 + 3] = 255; }
  const map = new T.DataTexture(data, 64, 1); map.wrapS = T.RepeatWrapping; map.magFilter = T.LinearFilter; map.minFilter = T.LinearMipmapLinearFilter; map.generateMipmaps = true; map.colorSpace = T.SRGBColorSpace; map.needsUpdate = true;
  return map;
}

export class Site {
  constructor(products) { this.products = products; this.models = []; this.devices = []; this.cables = []; this.labels = []; this.parts = siteParts(T); this.extras = new T.Group(); this.height = () => 0; }
  /** The ground plate with a verge; other ground is laid on it. */
  ground(w, d, look = 'grass', thick = .5) { this.width = w; this.depth = d; const edge = thick * 1.2; this.parts.box(look, 0, -thick * .6, 0, w, thick * .6, d); this.parts.box('curb', 0, -thick, 0, w + edge, thick * .88, d + edge); return this; }
  /** Hills: height(x, z). */
  terrain(w, d, height, steps = 90) {
    this.width = w; this.depth = d; this.height = height;
    const geometry = new T.PlaneGeometry(w, d, steps, steps).rotateX(-Math.PI / 2), at = geometry.getAttribute('position'), color = new Float32Array(at.count * 3);
    let low = Infinity; for (let i = 0; i < at.count; i++) { const y = height(at.getX(i), at.getZ(i)); at.setY(i, y); low = Math.min(low, y); }
    geometry.computeVertexNormals();
    const normal = geometry.getAttribute('normal'), grass = new T.Color(0x86a266), dry = new T.Color(0xb3ad84), rock = new T.Color(0x99998c), c = new T.Color();
    for (let i = 0; i < at.count; i++) { const speck = .5 + .5 * Math.sin(at.getX(i) / 61 + 2 * Math.sin(at.getZ(i) / 83)) * Math.cos(at.getZ(i) / 47 + Math.sin(at.getX(i) / 97)); c.copy(grass).lerp(dry, Math.min(.75, speck * .4 + at.getY(i) / 260)).lerp(rock, Math.min(1, Math.max(0, .93 - normal.getY(i)) * 5)); c.toArray(color, i * 3); }
    geometry.setAttribute('color', new T.BufferAttribute(color, 3));
    const land = new T.Mesh(geometry, new T.MeshStandardMaterial({vertexColors: true, roughness: 1})); land.receiveShadow = true; land.castShadow = true; this.extras.add(land);
    // The cut edge all around.
    const points = [], index = [], ring = [];
    for (let i = 0; i <= steps; i++) ring.push([-w / 2 + w * i / steps, d / 2]);
    for (let i = 1; i <= steps; i++) ring.push([w / 2, d / 2 - d * i / steps]);
    for (let i = 1; i <= steps; i++) ring.push([w / 2 - w * i / steps, -d / 2]);
    for (let i = 1; i <= steps; i++) ring.push([-w / 2, -d / 2 + d * i / steps]);
    ring.forEach(([x, z], i) => { points.push(x, height(x, z), z, x, low - w * .012, z); if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1); });
    const edge = new T.BufferGeometry(); edge.setAttribute('position', new T.Float32BufferAttribute(points, 3)); edge.setIndex(index); edge.computeVertexNormals();
    this.extras.add(new T.Mesh(edge, new T.MeshStandardMaterial({color: 0x8f8068, roughness: 1, side: T.DoubleSide})));
    return this;
  }
  /** A common model: at [x, z] or [x, y, z]. */
  kit(id, at, turn = 0, options = {}) { const [x, y, z] = at.length === 2 ? [at[0], this.height(...at), at[1]] : at; this.models.push({id, key: id + JSON.stringify(options), options, at: [x, y, z], turn}); return this; }
  /** A device of the product library. */
  device(id, at, turn = 0, tilt = 0, options = {}) { const [x, y, z] = at.length === 2 ? [at[0], this.height(...at), at[1]] : at; if (!this.products[id]) throw Error('NO_DEVICE ' + id); this.devices.push({id, at: [x, y, z], turn, tilt, ...options}); return this; }
  /** Draws a part of the site in another place. Its streams get the prefix, so that they can be set on their own. */
  from([dx, dz], prefix, action) {
    const before = [this.models, this.devices, this.cables, this.labels].map(list => list.length);
    this.parts.at([dx, 0, dz], 0, () => action(this));
    for (const [k, list] of [this.models, this.devices, this.labels].entries()) for (const item of list.slice(before[k === 2 ? 3 : k])) item.at = [item.at[0] + dx, item.at[1], item.at[2] + dz];
    for (const cable of this.cables.slice(before[2])) { for (const point of cable.points) { point.x += dx; point.z += dz; } cable.flow = prefix + cable.flow; }
    return this;
  }
  draw(at, turn, action) { this.parts.at(at.length === 2 ? [at[0], this.height(...at), at[1]] : at, turn, () => action(this.parts)); return this; }
  label(text, x, y, z) { this.labels.push({text, at: [x, y, z]}); return this; }
  /** Modules on a rack that faces south (+z), or turned. The middle of the lower edge is at [x, z]. */
  rack([x, z], columns, rows, {tilt = 20, low = .8, turn = 0, product = 'PV-L-650', gap = .02, y} = {}) {
    const [w, , l] = this.products[product].size, a = tilt * Math.PI / 180, run = rows * (l + gap), wide = columns * (w + gap), base = y ?? this.height(x, z);
    const put = (u, v, h = 0) => { const s = Math.cos(turn), c = Math.sin(turn), dz = -v * Math.cos(a) - h * -Math.sin(a), y = low + v * Math.sin(a) + h * Math.cos(a); return [x + u * s + dz * c, base + y, z - u * c + dz * s]; };
    for (let i = 0; i < columns; i++) for (let k = 0; k < rows; k++) this.device(product, put(-wide / 2 + (i + .5) * (w + gap), (k + .5) * (l + gap), .06), turn, a);
    const p = this.parts, posts = Math.max(2, Math.round(wide / 4) + 1);
    for (const v of rows > 1 ? [.12, .4, .62, .88] : [.22, .78]) p.bar('metal', put(-wide / 2, run * v), put(wide / 2, run * v), .06, .08);
    for (let i = 0; i < posts; i++) {
      const u = -wide / 2 + .5 + (wide - 1) * i / (posts - 1);
      p.bar('metal', put(u, run * .06, -.07), put(u, run * .94, -.07), .07, .1);
      for (const v of [.22, .74]) { const top = put(u, run * v, -.1); p.bar('metal', [top[0], base - .1, top[2]], top, .1); p.box('concrete', top[0], base - .05, top[2], .36, .2, .36, turn); }
      const front = put(u, run * .22, -.1), back = put(u, run * .7, -.12); p.bar('metal', [front[0], base + .35, front[2]], back, .05);
    }
    return {put, run, wide, back: put(0, run * .74, -.15), end: side => put(side * wide / 2, run * .74, -.15)};
  }
  /** Modules flat on a roof slope. `at` is the middle of the lower edge, the slope rises to -z (turned by `turn`). */
  roof(at, columns, rows, {tilt = 25, turn = 0, product = 'PV-L-650', gap = .02, lift = .12} = {}) {
    const [w, , l] = this.products[product].size, a = tilt * Math.PI / 180, wide = columns * (w + gap), run = rows * (l + gap), [x, y, z] = at;
    const put = (u, v, h = 0) => { const s = Math.cos(turn), c = Math.sin(turn), dz = -v * Math.cos(a) + h * Math.sin(a); return [x + u * s + dz * c, y + v * Math.sin(a) + h * Math.cos(a), z - u * c + dz * s]; };
    for (let i = 0; i < columns; i++) for (let k = 0; k < rows; k++) this.device(product, put(-wide / 2 + (i + .5) * (w + gap), (k + .5) * (l + gap), lift), turn, a);
    for (let k = 0; k < rows; k++) for (const v of [.22, .78]) this.parts.bar('metal', put(-wide / 2 - .1, (k + v) * (l + gap), lift - .05), put(wide / 2 + .1, (k + v) * (l + gap), lift - .05), .05, .06);
    return {put, wide, run};
  }
  /** A covered cable trench, a ladder tray or a wall duct along the route. */
  channel(points, width = .8, look = 'trench') {
    const p = this.parts;
    for (let i = 1; i < points.length; i++) {
      const a = V(points[i - 1]), b = V(points[i]), way = b.clone().sub(a), length = way.length(), n = Math.max(1, Math.round(length / (look === 'trench' ? .9 : .5)));
      if (length < .01) continue;
      way.normalize(); const steep = Math.abs(way.y) > .9, turn = steep ? 0 : -Math.atan2(way.z, way.x), mid = a.clone().lerp(b, .5);
      if (look === 'trench') { p.box('concrete', mid.x, mid.y - .1, mid.z, length + width, .13, width + .16, turn); for (let k = 0; k < n; k++) { const at = a.clone().lerp(b, (k + .5) / n); p.box('pave', at.x, at.y + .02, at.z, length / n - .05, .05, width, turn); } }
      else if (steep) { p.box('metal', mid.x, Math.min(a.y, b.y), mid.z, width, length, .06, this.wallTurn ?? 0); }
      else { const side = new T.Vector3(-way.z, 0, way.x).normalize().multiplyScalar(width / 2); for (const s of [-1, 1]) p.bar('metal', a.clone().addScaledVector(side, s).toArray(), b.clone().addScaledVector(side, s).toArray(), .03, .1); for (let k = 0; k <= n; k++) { const at = a.clone().lerp(b, k / n); p.bar('metal', at.clone().add(side).toArray(), at.clone().sub(side).toArray(), .04); } }
    }
    return this;
  }
  /** `inside` runs within an opened device and goes with it. `flow` names the stream whose direction and strength each mode sets. `lane` shifts the route sideways. */
  cable(kind, points, {flow = '', lane = 0, space = .16, radius, bend = .35, buried = false, lift = 0, inside = false} = {}) {
    const route = shift(points.slice(), lane * space).map(([x, y, z]) => [x, y + lift, z]);
    this.cables.push({kind, flow, radius, buried, inside, points: soften(route, bend)});
    return this;
  }
  /** A cable that hangs between two supports. */
  wire(kind, from, to, {sag = .03, flow = '', radius} = {}) {
    const a = V(from), b = V(to), length = a.distanceTo(b);
    this.cables.push({kind, flow, radius, points: Array.from({length: 17}, (_, i) => { const t = i / 16, at = a.clone().lerp(b, t); at.y -= 4 * t * (1 - t) * length * sag; return at; })});
    return this;
  }
  /** A buried cable that follows the ground between the given points. */
  under(kind, points, {flow = '', lift = .5, step = 12} = {}) {
    const curve = new T.CatmullRomCurve3(points.map(([x, z]) => new T.Vector3(x, 0, z)), false, 'centripetal'), list = curve.getSpacedPoints(Math.max(4, Math.round(curve.getLength() / step))).map(({x, z}) => [x, z]);
    this.cables.push({kind, flow, buried: true, points: list.map(([x, z]) => new T.Vector3(x, this.height(x, z) + lift, z))});
    return this;
  }
  /** A road that follows the ground. */
  track(points, width, look = 0xa9a593, lift = .35) {
    const list = new T.CatmullRomCurve3(points.map(([x, z]) => new T.Vector3(x, 0, z)), false, 'centripetal').getSpacedPoints(Math.max(20, points.length * 24)), position = [], index = [];
    list.forEach((at, i) => { const way = list[Math.min(list.length - 1, i + 1)].clone().sub(list[Math.max(0, i - 1)]).normalize(); for (const s of [-1, 0, 1]) { const x = at.x - way.z * s * width / 2, z = at.z + way.x * s * width / 2; position.push(x, this.height(x, z) + lift, z); } if (i) for (const k of [0, 1]) { const n = i * 3 + k; index.push(n - 3, n - 2, n, n, n - 2, n + 1); } });
    const geometry = new T.BufferGeometry(); geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3)); geometry.setIndex(index); geometry.computeVertexNormals();
    const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({color: look, roughness: 1, side: T.DoubleSide})); mesh.receiveShadow = true; this.extras.add(mesh);
    return this;
  }
  build(found, unit) {
    const stage = new T.Group(), pick = [], details = [], places = new Map();
    stage.add(this.extras, this.parts.build('site'));
    for (const model of this.models) { if (!places.has(model.key)) places.set(model.key, []); places.get(model.key).push(model); }
    const matrix = ({at, turn, tilt = 0, scale = 1}) => new T.Matrix4().compose(V(at), new T.Quaternion().setFromEuler(new T.Euler(tilt, turn, 0, 'YXZ')), new T.Vector3(scale, scale, scale));
    const copies = (mesh, where, own) => { const many = new T.InstancedMesh(mesh.geometry, mesh.material, where.length); where.forEach((place, i) => many.setMatrixAt(i, own ? place.clone().multiply(own) : place)); many.castShadow = many.receiveShadow = true; many.name = mesh.name; stage.add(many); return many; };
    for (const list of places.values()) { const model = siteModel(T, list[0].id, list[0].options), where = list.map(matrix); if (!model) throw Error('NO_MODEL ' + list[0].id); for (const mesh of model.children) {
        // A body that lets the parts inside show.
        if (list[0].options.see && ['body', 'tint', 'dark'].includes(mesh.name)) Object.assign(mesh.material, {transparent: true, opacity: list[0].options.see, depthWrite: false});
        const many = copies(mesh, where); many.userData.shared = false; if (mesh.material.transparent) many.castShadow = false;
      } }
    const rotors = [], inner = [];
    this.devices.forEach((item, index) => { if (this.products[item.id].inside) this.open(found.get(item.id), item, matrix(item), index, stage, pick, inner); });
    for (const id of new Set(this.devices.map(item => item.id))) {
      if (this.products[id].inside) continue;
      const own = this.devices.map((item, index) => ({...item, index})).filter(item => item.id === id), where = own.map(matrix), panel = id.startsWith('PV-');
      found.get(id).traverse(mesh => {
        if (!mesh.isMesh || mesh.userData.part === 'lead') return;
        const turning = id.startsWith('WT-') && mesh.material.name === 'snow' ? blades(mesh, this.products[id].size) : null;
        const many = copies(turning ? {geometry: turning.still, material: mesh.material} : mesh, where, mesh.matrixWorld);
        many.userData.items = own.map(item => item.index); many.userData.shared = !turning; pick.push(many);
        if (panel && !['metal', 'edge', 'glass', 'blue', 'cell'].includes(mesh.material.name)) { many.castShadow = false; details.push(many); }
        if (turning) where.forEach((place, i) => { const holder = new T.Group(), rotor = new T.Mesh(turning.moving, mesh.material); holder.matrixAutoUpdate = false; holder.matrix.copy(place).multiply(mesh.matrixWorld).multiply(new T.Matrix4().makeTranslation(0, turning.hub, 0)); rotor.rotation.z = i * 1.1; rotor.castShadow = true; holder.add(rotor); stage.add(holder); rotors.push(rotor); });
      });
    }
    // The cables themselves, and the coloured routes over them.
    const real = [], routes = new T.Group(), streams = [], groups = new Map();
    for (const {kind, flow, radius, buried, inside, points} of this.cables) {
      if (inside && !inner.length) continue;
      if (!buried) real.push({geometry: tube(points, radius ?? unit * .3, 5), matrix: new T.Matrix4()});
      const key = kind + ':' + flow; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(tube(points, radius ? radius * 1.1 : .012, 6));
    }
    const dark = new T.MeshStandardMaterial({color: 0x2e353b, roughness: .8}), cables = new T.Group();
    for (const {geometry} of real) { const mesh = new T.Mesh(geometry, dark); mesh.castShadow = true; cables.add(mesh); }
    for (const [key, list] of groups) {
      const [kind, flow] = key.split(':'), map = marks(LINES[kind][1]), material = new T.MeshBasicMaterial({map, toneMapped: false});
      // About three points wide from any distance.
      material.onBeforeCompile = shader => { shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', 'transformed += normal * max(0., .0011 * length((modelViewMatrix * vec4(transformed, 1.)).xyz) - .012);\n#include <project_vertex>'); };
      map.repeat.x = 1 / (unit * 34);
      for (const geometry of list) { const mesh = new T.Mesh(geometry, material); mesh.userData.line = kind; mesh.renderOrder = 5; routes.add(mesh); }
      streams.push({kind, flow, map, material, period: unit * 34});
    }
    stage.add(cables);
    return {stage, cables, routes, streams, pick, details, rotors, inner};
  }
  /** The inside of a device: every part has its own name and can be shown alone. */
  open(model, device, place, index, stage, pick, inner) {
    if (!model) { this.refused = true; return; }
    const parts = new Map(), box = new T.Box3();
    model.updateMatrixWorld(true);
    model.traverse(mesh => {
      if (!mesh.isMesh) return;
      let node = mesh; while (node && !node.userData.id) node = node.parent;
      const part = node?.userData.id ?? 'frame', copy = new T.InstancedMesh(mesh.geometry, mesh.material.clone(), 1);
      copy.setMatrixAt(0, place.clone().multiply(mesh.matrixWorld)); copy.castShadow = copy.receiveShadow = true;
      copy.userData = {items: [index], shared: true, own: true}; stage.add(copy); pick.push(copy); inner.push({mesh: copy, part});
      if (!parts.has(part)) parts.set(part, {label: node?.userData.label, box: new T.Box3()});
      parts.get(part).box.union(box.setFromObject(mesh).applyMatrix4(place));
    });
    for (const [id, {label, box}] of parts) if (!/^(frame|rack|W\d+)$/.test(id)) this.labels.push({text: device.names?.[id] ?? label, at: [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.max.z], part: id});
  }
}

/** Takes the blades out of the white parts of a wind turbine: the pieces far from the hub that do not stand on the ground. */
function blades(mesh, [width, top]) {
  const reach = width / 2 / Math.cos(Math.PI / 6), hub = top - reach, geometry = mesh.geometry, at = geometry.getAttribute('position'), index = geometry.index, parent = Array.from({length: at.count}, (_, i) => i);
  const root = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; }, seen = new Map();
  for (let i = 0; i < at.count; i++) { const key = [at.getX(i), at.getY(i), at.getZ(i)].map(value => Math.round(value / width * 2e4)).join(); if (seen.has(key)) parent[root(i)] = root(seen.get(key)); else seen.set(key, i); }
  for (let i = 0; i < index.count; i += 3) { const a = root(index.getX(i)); for (const k of [1, 2]) parent[root(index.getX(i + k))] = a; }
  const parts = new Map();
  for (let i = 0; i < at.count; i++) { const id = root(i), r = Math.hypot(at.getX(i), at.getY(i) - hub), item = parts.get(id) ?? parts.set(id, {far: 0, low: Infinity}).get(id); item.far = Math.max(item.far, r); item.low = Math.min(item.low, at.getY(i)); }
  const lists = [[], []];
  for (let i = 0; i < index.count; i += 3) { const item = parts.get(root(index.getX(i))), moves = item.far > reach * .5 && item.low > hub - reach * 1.02 && item.low > top * .02; lists[+moves].push(index.getX(i), index.getX(i + 1), index.getX(i + 2)); }
  if (!lists[1].length) return null;
  const take = list => { const copy = geometry.clone(); copy.setIndex(list); return copy; };
  return {still: take(lists[0]), moving: take(lists[1]).translate(0, -hub, 0), hub};
}
