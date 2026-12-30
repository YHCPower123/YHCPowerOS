// The common models of a site: buildings, plants, roads, vehicles and yard equipment.
// They are drawn from a size and a few colours, so that one model fits every site: a longer hall
// gets more windows, not wider ones. The library, the typical scenes and the site editor use the
// same functions. The Three.js library is passed in; every model stands on y = 0, centred, with its
// front towards +z.

const LOOKS = {
  wall: [0xdfe3e2, .82], wall2: [0xc4ccce, .8], roof: [0x8b9aa3, .55, .35], trim: [0x3f5668, .6, .25], base: [0x9aa3a5, .9],
  window: [0x4f7288, .16, .3], frame: [0xf1f4f4, .5], door: [0x5d7382, .55, .3], dark: [0x27333c, .7], metal: [0xa7b2b8, .38, .7],
  deck: [0xb9bfbd, .92], concrete: [0xb9bfbd, .92], pave: [0xc6cac7, .95], asphalt: [0x565e65, .95], line: [0xf3f3ec, .8], yellow: [0xf0b429, .7], curb: [0xd8dbd6, .9],
  grass: [0x7f9f62, 1], soil: [0x8d7a62, 1], gravel: [0xa9aaa3, 1], water: [0x3f7f9b, .12, .1], bark: [0x6b5645, .95], leaf: [0x5f8f4a, .9],
  body: [0x2f6f9f, .28, .35], glass: [0x47697d, .1, .35], tint: [0x26343d, .1, .4], tyre: [0x1d2023, .9], rim: [0xc3c9cd, .3, .8], lamp: [0xf7f9f4, .2], tail: [0xb3261e, .35],
  red: [0xb5372c, .6], orange: [0xd8762b, .6], blue: [0x1f669a, .5], green: [0x2f8060, .6], white: [0xf2f4f3, .45], porcelain: [0x7a3b2a, .35],
  sand: [0xdccfa8, 1], tile: [0xa4523c, .8], timber: [0xa9825a, .85], brick: [0xb0705a, .9], cargo: [0xe8ebea, .5], panel: [0x22364f, .25, .4], led: [0x36c08e, .4],
};
export const SITE_COLOURS = Object.fromEntries(Object.entries(LOOKS).map(([name, [colour]]) => [name, colour]));
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const random = seed => () => { seed = (seed * 16807 + 11) % 2147483647; return seed / 2147483647; };

/** Collects simple shapes and joins them, one mesh for each look. */
class Parts {
  constructor(T, colours) { this.T = T; this.colours = colours ?? {}; this.lists = new Map(); this.frame = new T.Matrix4(); this.stack = []; }
  push(matrix) { this.stack.push(this.frame); this.frame = this.frame.clone().multiply(matrix); return this; }
  pop() { this.frame = this.stack.pop(); return this; }
  /** Draws in a moved and turned frame. */
  at([x, y, z], turn, draw) {
    const {T} = this;
    this.push(new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(Array.isArray(turn) ? new T.Euler(...turn) : new T.Euler(0, turn, 0)), new T.Vector3(1, 1, 1)));
    draw(); this.pop();
  }
  add(look, geometry, matrix, tint) {
    const own = matrix ? this.frame.clone().multiply(matrix) : this.frame;
    if (!this.lists.has(look)) this.lists.set(look, []);
    this.lists.get(look).push({geometry, matrix: own.clone(), tint});
    return this;
  }
  /** A box given by the middle of its bottom face. */
  box(look, x, y, z, w, h, d, turn = 0, tint) {
    const {T} = this;
    return this.add(look, this.unitBox ??= new T.BoxGeometry(), new T.Matrix4().compose(new T.Vector3(x, y + h / 2, z),
      new T.Quaternion().setFromEuler(Array.isArray(turn) ? new T.Euler(...turn) : new T.Euler(0, turn, 0)), new T.Vector3(w, h, d)), tint);
  }
  rod(look, from, to, radius, radiusTo = radius, sides = 10) {
    const {T} = this, a = new T.Vector3(...from), b = new T.Vector3(...to), way = b.clone().sub(a), length = way.length();
    if (length < 1e-6) return this;
    return this.add(look, new T.CylinderGeometry(radiusTo, radius, length, sides), new T.Matrix4().compose(a.add(b).multiplyScalar(.5),
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), way.normalize()), new T.Vector3(1, 1, 1)));
  }
  bar(look, from, to, w, d = w) {
    const {T} = this, a = new T.Vector3(...from), b = new T.Vector3(...to), way = b.clone().sub(a), length = way.length();
    if (length < 1e-6) return this;
    return this.add(look, this.unitBox ??= new T.BoxGeometry(), new T.Matrix4().compose(a.add(b).multiplyScalar(.5),
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), way.normalize()), new T.Vector3(w, length, d)));
  }
  ball(look, x, y, z, rx, ry = rx, rz = rx, detail = 1) {
    const {T} = this;
    return this.add(look, new T.SphereGeometry(1, 8 + detail * 6, 6 + detail * 4), new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion(), new T.Vector3(rx, ry, rz)));
  }
  /** A flat outline in x and y, drawn through z from the middle. */
  slab(look, points, depth, options = {}) {
    const {T} = this, shape = points instanceof T.Shape ? points : new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
    const geometry = new T.ExtrudeGeometry(shape, {depth, bevelEnabled: false, curveSegments: 10, ...options});
    geometry.translate(0, 0, -depth / 2);
    return this.add(look, geometry, options.matrix);
  }
  build(name) {
    const {T} = this, group = new T.Group();
    group.name = name;
    for (const [look, list] of this.lists) {
      const mesh = new T.Mesh(join(T, list), this.material(look));
      mesh.name = look; mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }
  material(look) {
    const {T} = this, [colour, roughness, metalness = 0] = LOOKS[look];
    const material = new T.MeshStandardMaterial({color: this.colours[look] ?? colour, roughness, metalness});
    material.name = look;
    if (this.lists.get(look).some(item => item.tint || item.geometry.getAttribute('color'))) material.vertexColors = true;
    if (look === 'leaf' || look === 'grass') material.side = T.DoubleSide;
    return material;
  }
}

function join(T, list) {
  const coloured = list.some(item => item.tint || item.geometry.getAttribute('color'));
  let vertices = 0, corners = 0;
  for (const {geometry} of list) { const count = geometry.getAttribute('position').count; vertices += count; corners += geometry.index ? geometry.index.count : count; }
  const position = new Float32Array(vertices * 3), normal = new Float32Array(vertices * 3), color = coloured ? new Float32Array(vertices * 3) : null;
  const index = new (vertices > 65535 ? Uint32Array : Uint16Array)(corners), point = new T.Vector3(), turn = new T.Matrix3();
  let base = 0, next = 0;
  for (const {geometry, matrix, tint} of list) {
    const from = geometry.getAttribute('position'), directions = geometry.getAttribute('normal'), colours = geometry.getAttribute('color');
    turn.getNormalMatrix(matrix);
    for (let i = 0; i < from.count; i++) {
      point.fromBufferAttribute(from, i).applyMatrix4(matrix).toArray(position, (base + i) * 3);
      point.fromBufferAttribute(directions, i).applyMatrix3(turn).normalize().toArray(normal, (base + i) * 3);
      if (color) for (let c = 0; c < 3; c++) color[(base + i) * 3 + c] = (colours ? colours.getComponent(i, c) : 1) * (tint ? tint[c] ?? tint : 1);
    }
    const count = geometry.index ? geometry.index.count : from.count;
    const mirrored = matrix.determinant() < 0;
    for (let i = 0; i < count; i++) {
      const at = mirrored ? i - i % 3 + 2 - i % 3 : i;
      index[next++] = base + (geometry.index ? geometry.index.getX(at) : at);
    }
    base += from.count;
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new T.BufferAttribute(normal, 3));
  if (color) geometry.setAttribute('color', new T.BufferAttribute(color, 3));
  geometry.setIndex(new T.BufferAttribute(index, 1));
  return geometry;
}

// ---------------------------------------------------------------- plants

/** A crown of single leaves over a dark core; light comes from above, so the lower leaves are darker. */
function crown(p, blobs, leaves, leafSize, seed, low, high) {
  const {T} = p, next = random(seed), middle = new T.Vector3();
  for (const [x, y, z] of blobs) middle.add(new T.Vector3(x, y, z));
  middle.divideScalar(blobs.length);
  const area = blobs.reduce((sum, blob) => sum + blob[3] ** 2, 0), position = [], normal = [], color = [];
  const shade = y => .55 + .5 * clamp((y - low) / (high - low), 0, 1);
  for (const [x, y, z, r, flat = 1] of blobs) {
    const core = new T.IcosahedronGeometry(1, 1), tint = .5 * shade(y);
    p.add('leaf', core, new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion(), new T.Vector3(r * .86, r * .86 * flat, r * .86)), [tint, tint, tint]);
    for (let i = 0; i < leaves * r * r / area; i++) {
      const up = next() * 2 - 1, round = next() * Math.PI * 2, flatness = Math.sqrt(1 - up * up);
      const way = new T.Vector3(flatness * Math.cos(round), up, flatness * Math.sin(round));
      const at = new T.Vector3(x, y, z).add(way.clone().multiply(new T.Vector3(r, r * flat, r)).multiplyScalar(.84 + next() * .24));
      if (blobs.some(other => other[3] !== r && at.distanceTo(new T.Vector3(...other)) < other[3] * .8)) continue;
      const size = leafSize * (.7 + next() * .7), side = new T.Vector3(next() - .5, next() - .5, next() - .5).cross(way).normalize(), along = way.clone().cross(side).lerp(way, .45).normalize();
      const out = at.clone().sub(middle).normalize().lerp(way, .5).add(new T.Vector3(0, .35, 0)).normalize();
      const corners = [at.clone().addScaledVector(along, -size), at.clone().addScaledVector(side, size * .55), at.clone().addScaledVector(along, size), at.clone().addScaledVector(side, -size * .55)];
      const light = shade(at.y) * (.82 + next() * .4), warm = .92 + next() * .2;
      for (const corner of [0, 1, 2, 0, 2, 3]) { corners[corner].toArray(position, position.length); out.toArray(normal, normal.length); color.push(light * warm, light, light * .92); }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(color, 3));
  p.add('leaf', geometry);
}
const plants = {
  broad(p, [w, h, d]) {
    const r = Math.min(w, d) / 2, trunk = h * .34;
    p.rod('bark', [0, 0, 0], [0, trunk, 0], r * .1, r * .07, 8);
    for (const [x, z] of [[.4, .2], [-.35, .3], [.05, -.42]]) p.rod('bark', [0, trunk * .8, 0], [x * r, trunk + h * .2, z * r], r * .055, r * .025, 6);
    const c = h * .64;
    crown(p, [[0, c + h * .12, 0, r * .62], [r * .42, c - h * .04, r * .16, r * .5], [-r * .4, c - h * .02, r * .28, r * .52], [r * .06, c - h * .05, -r * .44, r * .52], [-r * .22, c + h * .02, -r * .2, r * .56], [r * .2, c + h * .06, r * .34, r * .46]],
      620, r * .115, 7, h * .32, h);
  },
  street(p, [w, h, d]) {
    const r = Math.min(w, d) / 2;
    p.rod('bark', [0, 0, 0], [0, h * .5, 0], r * .11, r * .07, 8);
    crown(p, [[0, h * .52, 0, r * .86, 1.05], [r * .12, h * .72, -r * .08, r * .8, 1.1], [-r * .08, h * .88, r * .06, r * .5, 1.05]], 560, r * .15, 23, h * .3, h);
  },
  pine(p, [w, h, d]) {
    const {T} = p, r = Math.min(w, d) / 2, next = random(41);
    p.rod('bark', [0, 0, 0], [0, h * .9, 0], r * .09, r * .02, 7);
    const position = [], normal = [], color = [], tiers = 11;
    for (let tier = 0; tier < tiers; tier++) {
      const t = tier / (tiers - 1), y = h * (.16 + .8 * t), reach = r * (1 - t * .93), count = Math.round(15 - 8 * t);
      p.rod('leaf', [0, y - h * .05, 0], [0, y + h * .05, 0], reach * .5, reach * .12, 7);
      for (let i = 0; i < count; i++) {
        const angle = (i + next() * .6) / count * Math.PI * 2 + tier, length = reach * (.86 + next() * .24), width = reach * .3 + r * .04;
        const out = new T.Vector3(Math.cos(angle), 0, Math.sin(angle)), side = new T.Vector3(-out.z, 0, out.x);
        const root = new T.Vector3(0, y + h * .035, 0), tip = out.clone().multiplyScalar(length).setY(y - h * .045), mid = out.clone().multiplyScalar(length * .55).setY(y + h * .008);
        const a = mid.clone().addScaledVector(side, width), b = mid.clone().addScaledVector(side, -width), facing = out.clone().multiplyScalar(.75).setY(.75).normalize(), light = .62 + .4 * t + next() * .2;
        for (const corner of [root, a, tip, root, tip, b]) { corner.toArray(position, position.length); facing.toArray(normal, normal.length); color.push(light * .9, light, light); }
      }
    }
    const geometry = new T.BufferGeometry();
    for (const [name, list] of [['position', position], ['normal', normal], ['color', color]]) geometry.setAttribute(name, new T.Float32BufferAttribute(list, 3));
    p.add('leaf', geometry);
  },
  palm(p, [w, h, d]) {
    const {T} = p, r = Math.min(w, d) / 2, position = [], normal = [], color = [];
    let from = [0, 0, 0];
    for (let i = 1; i <= 6; i++) { const to = [Math.sin(i / 6 * 1.2) * r * .12, h * .84 * i / 6, 0]; p.rod('bark', from, to, r * (.1 - i * .006), r * (.094 - i * .006), 8); from = to; }
    for (let i = 0; i < 13; i++) {
      const angle = i / 13 * Math.PI * 2, out = new T.Vector3(Math.cos(angle), 0, Math.sin(angle)), side = new T.Vector3(-out.z, 0, out.x), rise = i % 2 ? .34 : .1;
      let last = null;
      for (let s = 0; s <= 6; s++) {
        const t = s / 6, at = new T.Vector3(...from).addScaledVector(out, r * t * .98).add(new T.Vector3(0, h * (rise * t * 1.2 - (rise + .2) * t * t), 0)), width = r * .13 * Math.sin(Math.PI * (.12 + t * .86));
        const pair = [at.clone().addScaledVector(side, width).add(new T.Vector3(0, -width * .6, 0)), at, at.clone().addScaledVector(side, -width).add(new T.Vector3(0, -width * .6, 0))];
        if (last) for (const [a, b, c] of [[last[0], last[1], pair[1]], [last[0], pair[1], pair[0]], [last[1], last[2], pair[2]], [last[1], pair[2], pair[1]]]) for (const corner of [a, b, c]) {
          corner.toArray(position, position.length); normal.push(out.x * .3, .95, out.z * .3); const light = .8 + .3 * t; color.push(light, light, light * .8);
        }
        last = pair;
      }
    }
    const geometry = new T.BufferGeometry();
    for (const [name, list] of [['position', position], ['normal', normal], ['color', color]]) geometry.setAttribute(name, new T.Float32BufferAttribute(list, 3));
    p.add('leaf', geometry);
  },
  bush(p, [w, h, d]) {
    crown(p, [[0, h * .5, 0, w * .36, h / w * 1.3], [w * .22, h * .38, d * .1, w * .27, h / w * 1.3], [-w * .2, h * .4, -d * .08, w * .28, h / w * 1.3]], 260, w * .07, 5, 0, h);
  },
  hedge(p, [w, h, d]) {
    const {T} = p, next = random(9), position = [], normal = [], color = [];
    p.box('leaf', 0, 0, 0, w * .985, h * .96, d * .9, 0, [.52, .52, .52]);
    const count = Math.round(clamp(w * h * 90, 160, 2600));
    for (let i = 0; i < count; i++) {
      const face = next(), top = face < .4, end = !top && next() < d / (w + d), sign = next() < .5 ? -1 : 1;
      const way = top ? [0, 1, 0] : end ? [sign, 0, 0] : [0, 0, sign];
      const at = new T.Vector3(top || !end ? (next() - .5) * w : sign * w / 2, top ? h * .97 : next() * h, top || end ? (next() - .5) * d : sign * d / 2);
      const size = .075 + next() * .05, spin = next() * 6.3, side = new T.Vector3(Math.cos(spin), Math.sin(spin), Math.sin(spin * 2)).multiplyScalar(size), up = new T.Vector3(-Math.sin(spin), Math.cos(spin), .3).multiplyScalar(size), light = .62 + .5 * at.y / h + next() * .16;
      for (const corner of [at.clone().sub(side), at.clone().add(up), at.clone().add(side)]) { corner.toArray(position, position.length); normal.push(way[0], way[1] + .4, way[2]); color.push(light, light, light * .9); }
    }
    const geometry = new T.BufferGeometry();
    for (const [name, list] of [['position', position], ['normal', normal], ['color', color]]) geometry.setAttribute(name, new T.Float32BufferAttribute(list, 3));
    p.add('leaf', geometry);
  },
  flowers(p, [w, h, d]) {
    const next = random(3);
    p.box('curb', 0, 0, 0, w, h * .4, d); p.box('soil', 0, h * .4 - .02, 0, w - .24, .04, d - .24);
    for (let i = 0; i < clamp(w * d * 9, 12, 160); i++) {
      const x = (next() - .5) * (w - .5), z = (next() - .5) * (d - .5), top = h * (.7 + next() * .3);
      p.ball('leaf', x, h * .52, z, .13, h * .2, .13, 0); p.ball(['red', 'yellow', 'white'][i % 3], x, top, z, .075, .055, .075, 0);
    }
  },
  crop(p, [w, h, d]) {
    p.box('soil', 0, 0, 0, w, .06, d);
    const rows = Math.max(2, Math.round(d / .8)), next = random(17);
    for (let row = 0; row < rows; row++) for (let i = 0, count = Math.round(w / .55); i < count; i++) {
      const x = -w / 2 + (i + .5) * w / count, z = -d / 2 + (row + .5) * d / rows, height = h * (.75 + next() * .35), light = .8 + next() * .35;
      for (const turn of [0, 1.05, 2.1]) p.box('leaf', x, .05, z, .34, height, .02, turn + next(), [light, light, light * .8]);
    }
  },
  lawn(p, [w, h, d]) {
    const next = random(29), {T} = p;
    p.box('grass', 0, 0, 0, w, h, d);
    const position = [], normal = [], color = [];
    for (let i = 0; i < clamp(w * d * 5, 60, 2600); i++) {
      const x = (next() - .5) * w * .98, z = (next() - .5) * d * .98, turn = next() * 3.2, size = .05 + next() * .07, tall = .1 + next() * .12, light = .78 + next() * .4;
      for (const [a, b] of [[-size, 0], [size, 0], [0, tall]]) { position.push(x + Math.cos(turn) * a, h + b, z + Math.sin(turn) * a); normal.push(0, 1, 0); color.push(light, light, light * .85); }
    }
    const geometry = new T.BufferGeometry();
    for (const [name, list] of [['position', position], ['normal', normal], ['color', color]]) geometry.setAttribute(name, new T.Float32BufferAttribute(list, 3));
    p.add('grass', geometry);
  },
};

// ---------------------------------------------------------------- vehicles

function wheel(p, x, z, r, width) {
  const side = Math.sign(z), out = z + side * width / 2;
  p.rod('tyre', [x, r, z - width / 2], [x, r, z + width / 2], r, r, 24);
  p.rod('rim', [x, r, out - side * .01], [x, r, out + side * .012], r * .66, r * .62, 20);
  p.rod('dark', [x, r, out], [x, r, out + side * .02], r * .52, r * .52, 18);
  for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; p.bar('rim', [x, r, out + side * .022], [x + Math.cos(a) * r * .56, r + Math.sin(a) * r * .56, out + side * .022], r * .17, .03); }
  p.rod('rim', [x, r, out], [x, r, out + side * .045], r * .16, r * .13, 10);
}
/** A car body: the outline from the side, rounded towards the front, the rear and the roof. */
function car(p, [length, height, width], kind) {
  const {T} = p, L = length, H = height, W = width, r = H * (kind === 'suv' ? .225 : .222), wheels = [-L * .29, L * .3];
  // The front points to +x while it is drawn, and is turned to +z at the end.
  const profile = {
    sedan: {hood: .61, belt: .63, base: .13, wind: [.17, -.02], back: [-.27, -.42], nose: .43, tail: .66, roof: 1},
    suv: {hood: .63, belt: .64, base: .15, wind: [.2, .05], back: [-.41, -.47], nose: .47, tail: .64, roof: 1},
    van: {hood: .5, belt: .56, base: .12, wind: [.44, .3], back: [-.488, -.492], nose: .4, tail: .56, roof: 1},
  }[kind];
  const {hood, belt, base, wind, back, nose, tail} = profile;
  const shape = new T.Shape(), arch = r * 1.17, y0 = H * base;
  shape.moveTo(-L * .485, y0 + H * .05);
  shape.lineTo(-L * .47, y0);
  for (const x of wheels) {
    shape.lineTo(x - arch * .985, y0);
    const start = Math.asin(clamp((y0 - r) / arch, -1, 1));
    shape.absarc(x, r, arch, Math.PI - start, start, true);
  }
  shape.lineTo(L * .47, y0);
  shape.quadraticCurveTo(L * .497, y0 + H * .02, L * .497, y0 + H * .12);
  shape.lineTo(L * .497, H * (nose - .04));
  shape.quadraticCurveTo(L * .495, H * nose, L * .455, H * (nose + .035));
  shape.bezierCurveTo(L * .38, H * (hood - .035), L * (wind[0] + .1), H * (hood - .005), L * (wind[0] + .02), H * belt);
  shape.lineTo(L * back[1], H * tail);
  shape.quadraticCurveTo(-L * .493, H * tail, -L * .495, H * (tail - .06));
  shape.lineTo(-L * .495, y0 + H * .1);
  const lower = new T.ExtrudeGeometry(shape, {depth: W, steps: 10, bevelEnabled: false, curveSegments: 14});
  lower.translate(0, 0, -W / 2);
  const bend = (geometry, squeeze) => {
    const at = geometry.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const x = at.getX(i), y = at.getY(i), z = at.getZ(i), side = z / (W / 2), t = clamp(y / H, 0, 1);
      const ends = Math.max(0, (Math.abs(x) / (L / 2) - .62) / .38), tip = 1 - (x > 0 ? .17 : .11) * ends ** 2.2;
      const body = 1 - .1 * Math.max(0, (.34 - t) / .34) - .045 * Math.max(0, (t - .45) / .2) - squeeze * Math.max(0, (t - belt) / (1 - belt)) ** 1.15;
      at.setZ(i, side * W / 2 * tip * body);
      if (y > H * .42) at.setY(i, y - H * .055 * side ** 4 - (x > 0 && y < H * (belt + .02) ? H * .025 * side ** 2 : 0));
      if (Math.abs(x) > L * .4) at.setX(i, x - Math.sign(x) * L * .035 * side ** 4);
    }
    geometry.computeVertexNormals();
    return smooth(T, geometry, .72);
  };
  p.at([0, 0, 0], -Math.PI / 2, () => {
    p.add('body', bend(lower, .17));
    // Cabin: dark glass, with the roof and the pillars over it.
    const cabin = [[L * wind[0] + L * .015, H * (belt - .02)], [L * wind[1], H * .965], [L * (wind[1] - .06), H * .985], [L * (wind[1] + back[0]) / 2, H * .995], [L * (back[0] + .04), H * .975], [L * back[0], H * .955], [L * back[1], H * (tail - .02)]];
    const glass = new T.ExtrudeGeometry(new T.Shape(cabin.map(([x, y]) => new T.Vector2(x, y))), {depth: W * .965, steps: 8, bevelEnabled: false});
    glass.translate(0, 0, -W * .965 / 2);
    p.add('tint', bend(glass, .24));
    const strip = (points, thick, z0, z1, look = 'body') => {
      const outer = points, inner = points.map(([x, y], i) => { const [ax, ay] = points[Math.max(0, i - 1)], [bx, by] = points[Math.min(points.length - 1, i + 1)], l = Math.hypot(bx - ax, by - ay) || 1; return [x + (by - ay) / l * thick, y - (bx - ax) / l * thick]; });
      const piece = new T.ExtrudeGeometry(new T.Shape([...outer, ...inner.reverse()].map(([x, y]) => new T.Vector2(x, y))), {depth: z1 - z0, steps: Math.max(1, Math.round((z1 - z0) / (W * .1))), bevelEnabled: false});
      piece.translate(0, 0, z0); p.add(look, bend(piece, .235));
    };
    const top = [[L * (back[0] - .012), H * .935], ...cabin.slice(1, 6).reverse().map(([x, y]) => [x, y + H * .008]), [L * (wind[1] + .015), H * .945]];
    strip(top, H * .025, -W * .485, W * .485);
    for (const side of [-1, 1]) {
      const z = side * W * .484, thin = W * .016, pillar = (a, b, wide) => { const mid = [a, b]; strip([[mid[0][0] - wide / 2, mid[0][1]], [mid[1][0] - wide / 2, mid[1][1]]], wide, Math.min(z - thin, z + thin), Math.max(z - thin, z + thin)); };
      pillar([L * wind[0], H * belt], [L * wind[1], H * .945], L * .022);
      const middle = (wind[1] + back[0]) / 2 + .03;
      pillar([L * middle, H * belt], [L * middle, H * .97], L * .022);
      if (kind === 'van') strip([[-L * .478, H * .955], [L * .1, H * .955]], H * (.975 - belt), Math.min(side * W * .468, side * W * .494), Math.max(side * W * .468, side * W * .494));
      else pillar([L * (back[1] + .045), H * belt], [L * (back[0] + .005), H * .955], L * (kind === 'suv' ? .06 : .045));
      // Door gaps, handles, sill and mirrors.
      const half = W / 2 * .992;
      for (const x of kind === 'van' ? [.27, .08] : [wind[0] - .02, middle, back[0] + .015]) p.box('dark', L * x, H * .2, side * half * .985, .012, H * (belt - .24), .012);
      for (const x of kind === 'van' ? [.13] : [middle + .035, back[0] + .06]) p.box('metal', L * x, H * (belt - .1), side * half * .972, L * .035, H * .014, .03);
      p.box('dark', 0, H * base - .005, side * half * .9, L * .43, H * .045, .06);
      p.box('body', L * (wind[0] - .025), H * (belt + .005), side * (half + .09), .13, H * .085, .2);
      p.box('dark', L * (wind[0] - .025), H * (belt - .005), side * (half + .0), .05, .03, .12);
      // Lights sit in the corners.
      const from = side > 0 ? W * .2 : -W * .497, till = side > 0 ? W * .497 : -W * .2;
      const lens = (look, points, z0, z1) => { const piece = new T.ExtrudeGeometry(new T.Shape(points.map(([x, y]) => new T.Vector2(L * x, H * y))), {depth: z1 - z0, steps: 5, bevelEnabled: false}); piece.translate(0, 0, z0); p.add(look, bend(piece, .17)); };
      lens('dark', [[.43, nose - .035], [.4995, nose - .075], [.5, nose - .03], [.4985, nose - .012], [.43, nose - .02]], from, till);
      lens('lamp', [[.45, nose - .02], [.5015, nose - .045], [.5015, nose - .022], [.45, nose - .015]], side > 0 ? W * .24 : -W * .5, side > 0 ? W * .5 : -W * .24);
      lens('tail', [[-.44, tail - .07], [-.4975, tail - .07], [-.4985, tail - .15], [-.44, tail - .15]], side > 0 ? W * .26 : -W * .502, side > 0 ? W * .502 : -W * .26);
      for (const x of wheels) wheel(p, x, side * (W / 2 - W * .062), r, W * .115);
    }
    p.box('dark', L * .483, y0 + H * .05, 0, .06, H * .11, W * .6); p.box('dark', -L * .479, y0 + H * .03, 0, .05, H * .07, W * .66);
    p.box('dark', L * .487, H * (nose - .055), 0, .05, H * .05, W * .42); p.box('white', L * .5, y0 + H * .17, 0, .016, H * .05, W * .22); p.box('white', -L * .493, H * (tail - .24), 0, .016, H * .05, W * .22);
    p.box('dark', 0, H * .1, 0, L * .84, H * .1, W * .7);
  });
}
/** Neighbouring faces that meet at a small angle share their shading. */
function smooth(T, geometry, limit) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry, at = flat.getAttribute('position'), faces = [], around = new Map();
  const key = i => `${Math.round(at.getX(i) * 2000)},${Math.round(at.getY(i) * 2000)},${Math.round(at.getZ(i) * 2000)}`;
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
  for (let i = 0; i < at.count; i += 3) {
    a.fromBufferAttribute(at, i); b.fromBufferAttribute(at, i + 1).sub(a); c.fromBufferAttribute(at, i + 2).sub(a);
    const face = b.clone().cross(c); faces.push({area: face.clone(), way: face.normalize().clone()});
    for (let j = 0; j < 3; j++) { const k = key(i + j); if (!around.has(k)) around.set(k, []); around.get(k).push(i / 3); }
  }
  const normal = new Float32Array(at.count * 3), sum = new T.Vector3();
  for (let i = 0; i < at.count; i++) {
    const own = faces[Math.floor(i / 3)]; sum.set(0, 0, 0);
    for (const other of around.get(key(i))) if (faces[other].way.dot(own.way) > limit) sum.add(faces[other].area);
    if (sum.lengthSq() < 1e-16) sum.copy(own.way);
    sum.normalize().toArray(normal, i * 3);
  }
  flat.setAttribute('normal', new T.BufferAttribute(normal, 3)); flat.deleteAttribute('uv');
  return flat;
}
const vehicles = {
  sedan: (p, size) => car(p, size, 'sedan'), suv: (p, size) => car(p, size, 'suv'), van: (p, size) => car(p, size, 'van'),
  truck(p, [w, h, d], {trailer = false} = {}) {
    const r = trailer ? .5 : .42, cab = trailer ? 2.3 : 1.9, front = d / 2, wide = w / 2;
    // Cab with a raked windscreen.
    const y0 = r * 1.1, top = trailer ? h * .82 : h * .78;
    p.at([0, 0, front - cab / 2], -Math.PI / 2, () => {
      p.slab('body', [[-cab / 2, y0], [cab / 2 - .06, y0], [cab / 2, y0 + .35], [cab / 2, top * .52], [cab / 2 - .24, top - .1], [cab / 2 - .4, top], [-cab / 2, top]], w * .96, {bevelEnabled: true, bevelSize: .05, bevelThickness: .05, bevelSegments: 3});
      p.at([cab / 2 - .105, top * .755, 0], [0, 0, .24 / (top * .42)], () => p.box('glass', .04, -top * .19, 0, .05, top * .36, w * .84));
      for (const side of [-1, 1]) {
        p.box('glass', .12, top * .55, side * (w * .48 + .054), cab * .5, top * .3, .02);
        p.box('dark', -.02, y0 + .3, side * (w * .48 + .054), .02, top * .62, .02); p.box('dark', cab / 2 + .02, top * .56, side * (wide + .16), .1, .5, .2);
        p.box('lamp', cab / 2 + .035, y0 + .2, side * w * .36, .05, .2, w * .17);
      }
      p.box('dark', cab / 2 + .02, y0 - .22, 0, .16, .36, w * .96); p.box('dark', cab / 2 + .035, y0 + .55, 0, .04, .4, w * .62);
    });
    const back = -d / 2, load = d - cab - .25;
    p.box('dark', 0, y0 - .07, back + load / 2 + .1, w * .42, .24, load + .6);
    p.box('cargo', 0, y0 + .2, back + load / 2, w, h - y0 - .2, load);
    // Rails along the edges only: a plate over the whole roof would share its plane.
    for (const y of [y0 + .185, h - .1]) {
      for (const side of [-1, 1]) p.box('metal', side * wide, y, back + load / 2, .05, .115, load + .04);
      for (const z of [back, back + load]) p.box('metal', 0, y, z, w - .05, .115, .04);
    }
    for (const side of [-1, 1]) {
      for (let z = back + .05; z <= back + load; z += (load - .1) / Math.max(2, Math.round(load / 1.6))) p.box('metal', side * (wide + .005), y0 + .2, z, .03, h - y0 - .2, .07);
      p.box('dark', side * (wide - .06), y0 - .3, back + load * .55, .05, .36, load * .34);
      p.box('tail', side * w * .4, y0 + .02, back - .02, w * .12, .12, .04);
    }
    p.box('dark', 0, y0 + .2, back - .005, .02, h - y0 - .3, .03);
    const axles = trailer ? [front - 1.35, front - cab - 1.2, back + 1.3, back + 2.6, back + 3.9] : [front - 1.1, back + load * .2];
    for (const z of axles) for (const side of [-1, 1]) p.at([side * (wide - .17), 0, z], Math.PI / 2, () => wheel(p, 0, side * .0001, r, .3));
  },
  semi: (p, size) => vehicles.truck(p, size, {trailer: true}),
  bus(p, [w, h, d]) {
    const {T} = p, r = .48, y0 = .32, shape = new T.Shape();
    const L = d / 2, wheels = [-L * .5, L * .56];
    shape.moveTo(-L, y0 + .1); shape.lineTo(-L + .05, y0);
    for (const x of wheels) { shape.lineTo(x - .57, y0); shape.absarc(x, r, .57, Math.PI + .28, -.28, true); }
    shape.lineTo(L - .06, y0); shape.quadraticCurveTo(L, y0, L, y0 + .2); shape.lineTo(L - .03, h * .5); shape.quadraticCurveTo(L - .1, h - .1, L - .45, h - .06); shape.lineTo(-L + .2, h - .06); shape.quadraticCurveTo(-L, h - .06, -L, h - .3);
    p.at([0, 0, 0], -Math.PI / 2, () => {
      p.slab('body', shape, w - .12, {bevelEnabled: true, bevelSize: .06, bevelThickness: .06, bevelSegments: 3, curveSegments: 14});
      for (const side of [-1, 1]) {
        const z = side * (w / 2 + .004), bays = Math.max(4, Math.round((d - 1.6) / 1.5)), bay = (d - 1.5) / bays;
        for (let i = 0; i < bays; i++) p.box('glass', -L + .55 + bay * (i + .5), h * .44, z, bay - .09, h * .36, .02);
        p.box('white', 0, h * .3, z, d - .5, h * .05, .02);
        if (side > 0) for (const x of [L * .8, -.4]) { p.box('glass', x, y0 + .12, z + .01, 1.15, h * .74, .02); p.box('dark', x, y0 + .12, z + .022, .03, h * .74, .02); }
        for (const x of wheels) wheel(p, x, side * (w / 2 - .17), r, .3);
        p.box('lamp', L + .02, y0 + .35, side * w * .35, .05, .16, .4); p.box('tail', -L - .03, y0 + .6, side * w * .4, .05, .5, .16);
      }
      p.box('glass', L + .02, h * .4, 0, .07, h * .43, w * .9, [0, 0, .035]); p.box('dark', L - .01, h * .86, 0, .08, .24, w * .62); p.box('glass', -L - .05, h * .52, 0, .03, h * .3, w * .8);
      p.box('white', -d * .08, h - .06, 0, d * .34, .26, w * .7);
    });
  },
  forklift(p, [w, h, d]) {
    const body = d * .55, z = -d * .14;
    p.box('orange', 0, .22, z, w * .92, .55, body); p.box('orange', 0, .6, z - body * .32, w * .88, .42, body * .34); p.box('dark', 0, .78, z + .05, .5, .12, .5); p.box('dark', 0, .85, z - .22, .5, .5, .1);
    for (const x of [-1, 1]) {
      p.bar('dark', [x * w * .4, .75, z + body * .42], [x * w * .37, h * .93, z + body * .2], .06); p.bar('dark', [x * w * .4, 1, z - body * .45], [x * w * .37, h * .93, z - body * .36], .06);
      p.box('dark', x * w * .28, .05, d * .19, .09, h * .97, .12); p.box('metal', x * w * .2, .06, d * .36, .12, .05, d * .3);
      p.at([x * w * .42, 0, z + body * .32], Math.PI / 2, () => wheel(p, 0, x * .0001, .29, .2)); p.at([x * w * .42, 0, z - body * .36], Math.PI / 2, () => wheel(p, 0, x * .0001, .24, .18));
    }
    p.box('dark', 0, h * .93, z - body * .08, w * .86, .06, body * .66); p.box('dark', 0, .3, d * .22, w * .7, .5, .06);
  },
};

// ---------------------------------------------------------------- buildings

/** The four walls: draw(length, side) with x along the wall and z pointing out of it. Side 0 is the front. */
function walls(p, w, d, draw) {
  [[0, 0, d / 2, 0, w], [w / 2, 0, 0, Math.PI / 2, d], [0, 0, -d / 2, Math.PI, w], [-w / 2, 0, 0, -Math.PI / 2, d]]
    .forEach(([x, y, z, turn, length], side) => p.at([x, y, z], turn, () => draw(length, side)));
}
function pane(p, x, y, w, h, {frame = .06, bars = 1, cross = 0, sill = true, look = 'window'} = {}) {
  p.box(look, x, y, .012, w, h, .03);
  for (const side of [-1, 1]) p.box('frame', x + side * (w / 2), y - frame / 2, .03, frame, h + frame, .08);
  for (const at of [y - frame / 2, y + h - frame / 2]) p.box('frame', x, at, .03, w + frame, frame, .08);
  for (let i = 1; i <= bars; i++) p.box('frame', x - w / 2 + w * i / (bars + 1), y, .025, frame * .7, h, .06);
  if (cross) p.box('frame', x, y + h * cross, .025, w, frame * .7, .06);
  if (sill) p.box('concrete', x, y - frame / 2 - .08, .07, w + .22, .08, .18);
}
/** A row of equal windows that keeps its proportions when the wall gets longer. */
function windows(p, length, y, w, h, pitch, options = {}) {
  const margin = options.margin ?? .8, count = Math.max(0, Math.floor((length - 2 * margin + (pitch - w)) / pitch)), step = count > 1 ? (length - 2 * margin - w) / (count - 1) : 0;
  for (let i = 0; i < count; i++) {
    const x = count > 1 ? -length / 2 + margin + w / 2 + i * step : 0;
    if (!options.free?.some(([a, b]) => x + w / 2 > a && x - w / 2 < b)) pane(p, x, y, w, h, options);
  }
}
function entrance(p, x, w, h, {canopy = true, look = 'glass'} = {}) {
  p.box(look, x, .15, .045, w, h, .08);
  const leaves = Math.max(1, Math.round(w / 1.1));
  for (let i = 0; i <= leaves; i++) p.box('metal', x - w / 2 + i * w / leaves, .15, .07, .06, h, .07);
  p.box('metal', x, h + .1, .05, w + .06, .08, .08); p.box('concrete', x, 0, .65, w + 1, .15, 1.4);
  if (canopy) { p.box('trim', x, h + .35, .8, w + 1, .16, 1.7); for (const side of [-1, 1]) p.bar('metal', [x + side * (w / 2 + .3), h + .5, 1.4], [x + side * (w / 2 + .3), h + 1.2, .05], .035); }
}
function shutter(p, x, w, h) {
  p.box('white', x, 0, .02, w, h, .06); for (let y = .3; y < h; y += .3) p.box('metal', x, y, .055, w, .025, .02);
  for (const side of [-1, 1]) { p.box('trim', x + side * (w / 2 + .08), 0, .05, .16, h + .1, .14); p.box('yellow', x + side * (w / 2 + .35), 0, .5, .14, 1, .14); }
  p.box('trim', x, h, .1, w + .32, .36, .26);
}
function parapet(p, w, d, y, height = .6, look = 'wall') {
  height = p.parapet ?? height;
  if (!height) return;
  for (const side of [-1, 1]) { p.box(look, 0, y, side * (d / 2 - .1), w, height, .2); p.box(look, side * (w / 2 - .1), y, 0, .2, height, d - .4); }
  for (const side of [-1, 1]) { p.box('trim', 0, y + height, side * (d / 2 - .1), w + .08, .07, .3); p.box('trim', side * (w / 2 - .1), y + height, 0, .3, .07, d - .22); }
}
/** Air conditioning on a roof. */
function unit(p, x, y, z, w = 1.6, h = 1.2, d = 1.1) {
  p.box('white', x, y + .12, z, w, h, d); p.box('dark', x, y, z, w * .8, .12, d * .8);
  p.rod('dark', [x, y + h + .12, z], [x, y + h + .17, z], Math.min(w, d) * .38, Math.min(w, d) * .38, 18);
  for (let i = 1; i < 7; i++) p.box('metal', x, y + .12 + h * i / 7.5, z + d / 2, w * .86, .035, .03);
}
function ribs(p, length, y, h, pitch, look = 'wall2', free = []) {
  for (let i = 1, count = Math.round(length / pitch); i < count; i++) {
    const x = -length / 2 + length * i / count;
    if (!free.some(([a, b]) => x > a && x < b)) p.box(look, x, y, .02, .07, h, .04);
  }
}
/** Two slopes with the ridge along x; `over` is the overhang. Returns the height of the ridge. */
function gable(p, w, d, y, rise, {over = .3, look = 'roof', pitch = .55, thick = .12, ends = 'wall'} = {}) {
  // Where modules are laid out on the roof, its surface is exactly the given slope.
  if (p.bare) y -= thick + .05;
  const run = d / 2 + over, angle = Math.atan2(rise, d / 2), length = run / Math.cos(angle), low = y - over * Math.tan(angle);
  for (const side of [-1, 1]) p.at([0, (low + y + rise) / 2, side * run / 2], [side * angle, 0, 0], () => {
    p.box(look, 0, 0, 0, w + 2 * over, thick, length);
    for (let i = 0, count = Math.round((w + 2 * over) / pitch); i <= count; i++) p.box(look, -(w / 2 + over) + (w + 2 * over) * i / count, thick, 0, .05, .045, length);
  });
  p.box('trim', 0, y + rise + thick * .8, 0, w + 2 * over + .06, .09, .5);
  p.at([w / 2, 0, 0], Math.PI / 2, () => p.slab(ends, [[-d / 2, y], [d / 2, y], [0, y + rise]], .2, {}));
  p.at([-w / 2, 0, 0], -Math.PI / 2, () => p.slab(ends, [[-d / 2, y], [d / 2, y], [0, y + rise]], .2, {}));
  return y + rise;
}
function gutter(p, w, d, y) {
  for (const side of [-1, 1]) {
    p.box('trim', 0, y - .14, side * (d / 2 + .12), w + .1, .16, .18);
    for (let i = 0, count = Math.max(2, Math.round(w / 12)); i < count; i++) { const x = -w / 2 + .35 + (w - .7) * i / (count - 1); p.rod('trim', [x, 0, side * (d / 2 + .1)], [x, y - .1, side * (d / 2 + .1)], .055, .055, 8); }
  }
}
/** Small parts for a building seen from near: rails, ventilators, walkways, ladders, lamps and pipes. */
const extra = {
  rail(p, [x0, z0], [x1, z1], y, h = 1) {
    const length = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(length / 2));
    for (let i = 0; i <= n; i++) p.rod('metal', [x0 + (x1 - x0) * i / n, y, z0 + (z1 - z0) * i / n], [x0 + (x1 - x0) * i / n, y + h, z0 + (z1 - z0) * i / n], .03, .03, 6);
    for (const at of [.52, 1]) p.bar('metal', [x0, y + h * at, z0], [x1, y + h * at, z1], .045);
  },
  /** A ladder with a cage on a wall whose outside is +z. */
  ladder(p, x, h) {
    for (const s of [-1, 1]) p.box('metal', x + s * .24, 0, .22, .05, h + 1, .05);
    for (let y = .3; y < h + .9; y += .32) p.box('metal', x, y, .22, .48, .03, .03);
    for (let y = 2.4; y < h + .9; y += .8) for (let i = 0; i < 6; i++) { const at = k => [x + Math.cos(Math.PI * k / 6) * .36, y, .24 + Math.sin(Math.PI * k / 6) * .55]; p.bar('metal', at(i), at(i + 1), .03, .05); }
    for (const k of [1.5, 3, 4.5]) p.bar('metal', [x + Math.cos(Math.PI * k / 6) * .36, 2.4, .24 + Math.sin(Math.PI * k / 6) * .55], [x + Math.cos(Math.PI * k / 6) * .36, h + .8, .24 + Math.sin(Math.PI * k / 6) * .55], .03);
  },
  louvre(p, x, y, w, h) { p.box('frame', x, y, .05, w + .14, h + .14, .1); p.box('dark', x, y + .07, .07, w, h, .08); for (let k = 0, n = Math.round(h / .13); k < n; k++) p.box('wall2', x, y + .09 + k * h / n, .11, w, .05, .05); },
  lamp(p, x, y) { p.box('dark', x, y, .12, .08, .08, .24); p.box('lamp', x, y - .04, .3, .5, .07, .26); },
  gableRoof(p, w, d, h, rise) {
    const at = z => h + rise * (1 - Math.abs(z) / (d / 2)) + .13;
    // A ventilator along the ridge, and a walkway with a rail beside it.
    const long = w * .86, top = h + rise + .1;
    p.box('wall2', 0, top - .15, 0, long, .75, 1.5); p.box('roof', 0, top + .6, 0, long + .5, .12, 2.3); p.box('trim', 0, top + .72, 0, long + .5, .07, .4);
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) p.box('dark', 0, top + .06 + i * .13, s * .76, long - .3, .05, .03);
    for (let i = 0, n = Math.round(long / 3); i <= n; i++) for (const s of [-1, 1]) p.box('wall2', -long / 2 + long * i / n, top - .1, s * .8, .12, .72, .08);
    const cross = Math.min(1, w * .02);
    for (const s of [-1, 1]) {
      const z0 = s * (d / 2 - .4), z1 = s * 1.4, rows = 18;
      for (let i = 0; i < rows; i++) { const z = z0 + (z1 - z0) * (i + .5) / rows; p.box('metal', 0, at(z) + .06, z, cross, .05, Math.abs(z1 - z0) / rows - .05); }
      for (const e of [-1, 1]) for (let i = 0; i <= 5; i++) { const z = z0 + (z1 - z0) * i / 5; p.rod('metal', [e * cross / 2, at(z), z], [e * cross / 2, at(z) + .95, z], .025, .025, 6); if (i) { const b = z0 + (z1 - z0) * (i - 1) / 5; p.bar('metal', [e * cross / 2, at(b) + .95, b], [e * cross / 2, at(z) + .95, z], .04); } }
      extra.rail(p, [-w / 2, s * (d / 2 + .1)], [w / 2, s * (d / 2 + .1)], h - .05, .85);
      for (let i = 0, n = Math.max(2, Math.round(w / 9)); i < n; i++) { const x = (i + .5) * w / n - w / 2, y = at(1.7) - .1; if (Math.abs(x) < 1.4) continue; p.rod('metal', [x, y, s * 1.75], [x, y + .4, s * 1.75], .24, .24, 12); p.ball('metal', x, y + .56, s * 1.75, .34, .26); }
    }
  },
  hallWalls(p, w, d, h, places, docks) {
    walls(p, w, d, (length, side) => {
      if (side === 0) for (const x of places) { extra.lamp(p, x + 2.5, docks ? h * .62 : Math.min(4.2, h * .62) + .9); p.box('white', x - 2.7, h * .5, .06, .6, .6, .04); p.box('blue', x - 2.7, h * .5 + .1, .09, .4, .4, .02); }
      if (side % 2) { extra.louvre(p, -length * .28, h * .34, 1.8, 1.2); extra.louvre(p, length * .28, h * .34, 1.8, 1.2); }
      if (side === 3) extra.ladder(p, length * .38, h);
      if (side === 2) { extra.ladder(p, length * .42, h); for (let i = -1; i <= 1; i++) extra.louvre(p, i * length * .24, h * .32, 2.6, 1.4); }
      // Conduit and pipe along the wall.
      if (side !== 0) for (const [y, r, look] of [[h * .6, .09, 'metal'], [h * .57, .06, 'blue']]) { p.rod(look, [-length / 2 + .4, y, .24], [length / 2 - .4, y, .24], r, r, 8); for (let x = -length / 2 + 1; x < length / 2; x += 3) p.box('metal', x, y - .1, .14, .06, .24, .26); }
    });
  },
  flatRoof(p, w, d, y) {
    // Plant on the roof: chillers on frames, ducts, hatches and a mast.
    const n = clamp(Math.floor(w / 7), 2, 6), z = d * .2;
    for (let i = 0; i < n; i++) { const x = -w * .38 + i * w * .62 / (n - 1); for (const s of [-1, 1]) p.box('metal', x, y, z + s * .8, 2.4, .3, .12); unit(p, x, y + .28, z, 2.3, 1.35, 1.9); p.rod('dark', [x + .55, y + 1.75, z], [x + .55, y + 1.8, z], .42, .42, 16); }
    p.box('metal', -w * .07, y + .55, -d * .04, w * .7, .5, .6); for (let x = -w * .4; x < w * .27; x += 2) p.box('concrete', x, y, -d * .04, .3, .56, .7);
    for (let i = 0; i < n; i++) p.box('metal', -w * .38 + i * w * .62 / (n - 1), y + .55, d * .06, .5, .4, d * .2);
    for (const x of [-w * .42, w * .44]) { p.box('white', x, y, -d * .32, 1.1, .5, 1.1); p.box('glass', x, y + .5, -d * .32, .95, .08, .95); }
    p.rod('metal', [w * .28, y + 2.7, -d * .12], [w * .28, y + 6, -d * .12], .05, .02, 8); for (const at of [4.2, 5]) p.bar('metal', [w * .28 - .5, y + at, -d * .12], [w * .28 + .5, y + at, -d * .12], .03);
  },
};
/** Rise of the roof of a hall, also used to lay modules on it. */
export const hallRise = depth => Math.max(.5, depth / 2 * Math.tan(6 * Math.PI / 180));
export const houseRise = depth => Math.max(1, depth / 2 * Math.tan(25 * Math.PI / 180));
function hall(p, [w, h, d], {roof = 'gable', doors, docks = false} = {}) {
  const door = Math.min(4.2, h * .62), count = doors ?? clamp(Math.floor(w / (docks ? 7 : 16)), 1, docks ? 14 : 6);
  const places = Array.from({length: count}, (_, i) => (i + .5) * w / count - w / 2), wide = docks ? 3 : 4;
  p.box('wall', 0, 0, 0, w, h, d);
  walls(p, w, d, (length, side) => {
    const free = side === 0 ? places.map(x => [x - wide / 2 - .3, x + wide / 2 + .3]) : [];
    if (side === 0) {
      for (const [i, x] of places.entries()) {
        if (docks) { p.at([x, 1.1, 0], 0, () => shutter(p, 0, wide, Math.min(3.4, h * .5))); p.box('dark', x, .55, .16, wide + .3, .5, .3); }
        else shutter(p, x, wide, door);
        p.box('blue', x, (docks ? 1.1 + Math.min(3.4, h * .5) : door) + .5, .85, wide + 1.2, .1, 1.7, [.08, 0, 0]);
        if (i && !docks) entrance(p, x - w / count / 2, 1.1, 2.1, {canopy: false, look: 'door'});
      }
    }
    // The plinth stops at the doors.
    let from = -length / 2;
    for (const [a, b] of [...free, [length / 2, length / 2]]) { if (a > from) p.box('base', (a + from) / 2, 0, .02, a - from, 1, .08); from = b; }
    ribs(p, length, 1, h - 1, .9, 'wall2', free);
    const high = h > 5 ? h * .68 : h * .6;
    p.box('window', 0, high, .035, length - 2, h * .13, .03);
    for (let i = 0, bars = Math.round((length - 2) / 1.5); i <= bars; i++) p.box('frame', -length / 2 + 1 + (length - 2) * i / bars, high, .05, .06, h * .13, .05);
    for (const y of [high, high + h * .13]) p.box('frame', 0, y - .03, .05, length - 2, .06, .06);
    p.box('trim', 0, h - .5, .04, length + .08, .515, .1);
  });
  if (p.detail) extra.hallWalls(p, w, d, h, places, docks);
  if (roof === 'gable') {
    gable(p, w, d, h, p.rise ?? hallRise(d), {over: .25, pitch: .75});
    gutter(p, w, d, h);
    if (p.detail) extra.gableRoof(p, w, d, h, p.rise ?? hallRise(d));
    for (let i = 0, n = p.bare || p.detail ? 0 : Math.max(1, Math.floor(w / 14)); i < n; i++) { const x = (i + .5) * w / n - w / 2, y = h + hallRise(d); p.rod('metal', [x, y, 0], [x, y + .5, 0], .3, .3, 14); p.ball('metal', x, y + .68, 0, .44, .32); }
  } else if (roof === 'shed') {
    const rise = p.rise ?? Math.max(.6, d * Math.tan(5 * Math.PI / 180)), angle = Math.atan2(rise, d);
    p.at([0, h + rise / 2 - (p.bare ? .2 : 0), 0], [angle, 0, 0], () => { p.box('roof', 0, 0, 0, w + .5, .14, d / Math.cos(angle) + .5); for (let x = -w / 2; x <= w / 2; x += .75) p.box('roof', x, .14, 0, .05, .05, d / Math.cos(angle) + .5); });
    for (const side of [-1, 1]) p.at([side * w / 2, 0, 0], side * Math.PI / 2, () => p.slab('wall', side > 0 ? [[-d / 2, h], [d / 2, h], [d / 2, h + rise]] : [[-d / 2, h], [d / 2, h], [-d / 2, h + rise]], .2));
    p.box('wall', 0, h, -d / 2 + .1, w, rise, .2);
  } else {
    p.box('deck', 0, h - .04, 0, w - .3, .05, d - .3); parapet(p, w, d, h, .7);
    if (p.bare) return;
    if (p.detail) extra.flatRoof(p, w, d, h);
    p.box('wall', -w / 2 + 3.4, h, -d / 2 + 2.6, 4, 2.6, 3); p.box('trim', -w / 2 + 3.4, h + 2.6, -d / 2 + 2.6, 4.3, .12, 3.3);
  }
}
/** Rows of windows on every floor. */
function storeys(p, w, h, d, floors, {width = 1.5, pitch = 2.6, bars = 1, cross = .3, band = true, skip = []} = {}) {
  const storey = h / floors;
  walls(p, w, d, (length, side) => {
    for (let f = 0; f < floors; f++) {
      const y = f * storey;
      windows(p, length, y + storey * .28, width, storey * .52, pitch, {bars, cross, free: side === 0 && f === 0 ? skip : []});
      if (band && f) p.box('trim', 0, y - .06, .02, length + .06, .12, .06);
    }
  });
}
const levels = (h, options, storey = 3.4) => Math.max(1, Math.round(options?.floors ?? h / storey));
const buildings = {
  factoryGable: (p, size) => hall(p, size, {roof: 'gable'}),
  factoryFlat: (p, size) => hall(p, size, {roof: 'flat'}),
  factoryShed: (p, size) => hall(p, size, {roof: 'shed'}),
  warehouse: (p, size) => hall(p, size, {roof: 'gable', docks: true}),
  office(p, [w, h, d], options) {
    const floors = levels(h, options, 3.6), storey = h / floors;
    p.box('wall', 0, 0, 0, w, h, d); p.box('base', 0, 0, 0, w + .1, .45, d + .1);
    walls(p, w, d, (length, side) => {
      const way = Math.min(5, length * .3);
      for (let f = 0; f < floors; f++) {
        const y = f * storey, parts = side === 0 && f === 0 ? [[-length / 2 + .7, -way / 2 - .4], [way / 2 + .4, length / 2 - .7]] : [[-length / 2 + .7, length / 2 - .7]];
        for (const [a, b] of parts) {
          p.box('window', (a + b) / 2, y + storey * .28, .02, b - a, storey * .5, .04);
          for (let i = 0, n = Math.max(1, Math.round((b - a) / 1.35)); i <= n; i++) p.box('frame', a + (b - a) * i / n, y + storey * .28, .05, .06, storey * .5, .08);
          p.box('concrete', (a + b) / 2, y + storey * .28 - .1, .1, b - a + .2, .1, .26); p.box('concrete', (a + b) / 2, y + storey * .78, .14, b - a + .2, .08, .34);
        }
      }
      if (side === 0) { entrance(p, 0, way, storey * .76); p.box('glass', 0, storey + .2, .06, way * .8, h - storey - .5, .1); for (let i = 0; i <= 4; i++) p.box('metal', -way * .4 + way * .2 * i, storey + .2, .1, .06, h - storey - .5, .08); }
    });
    p.box('deck', 0, h - .04, 0, w - .3, .05, d - .3); parapet(p, w, d, h, .8);
    if (p.bare) return;
    p.box('wall', w * .28, h, -d * .12, Math.min(5, w * .22), 2.7, Math.min(4, d * .4)); p.box('trim', w * .28, h + 2.7, -d * .12, Math.min(5, w * .22) + .3, .12, Math.min(4, d * .4) + .3);
    if (p.detail) {
      extra.flatRoof(p, w, d, h);
      // Fins between the floors, a ground floor behind columns, and steps.
      walls(p, w, d, (length, side) => { for (let i = 0, n = Math.max(2, Math.round(length / 5.4)); i <= n; i++) { const x = -length / 2 + .35 + (length - .7) * i / n; if (side || Math.abs(x) > 3.2) p.box('wall2', x, .4, .2, .3, h - .3, .42); } });
      p.at([0, 0, d / 2], 0, () => { p.box('white', 0, storey - .35, 2, 9, .28, 4.2); p.box('trim', 0, storey - .42, 2, 9.1, .08, 4.3); for (const s of [-1, 1]) p.rod('white', [s * 4, 0, 3.6], [s * 4, storey - .35, 3.6], .17, .17, 16); for (let i = 0; i < 3; i++) p.box('concrete', 0, 0, 2.4 - i * .35, 8.6, .07 * (i + 1), 4.6 - i * .1); });
      return;
    }
    for (let i = 0; i < clamp(Math.floor(w / 9), 1, 5); i++) unit(p, -w * .36 + i * 2.3, h + .05, -d * .22);
  },
  tower(p, [w, h, d], options) {
    const floors = levels(h, options, 3.8), storey = h / floors, foot = Math.min(storey * 1.6, h * .14);
    p.box('glass', 0, foot, 0, w - .3, h - foot - .02, d - .3); p.box('wall', 0, 0, 0, w + 2.4, foot * .92, d + 2.4); p.box('trim', 0, foot * .92, 0, w + 2.8, .16, d + 2.8);
    p.at([0, 0, 1.2], 0, () => walls(p, w + 2.4, d, (length, side) => { if (side === 0) { p.box('glass', 0, .3, .02, length * .82, foot * .56, .06); for (let i = 0; i <= 10; i++) p.box('metal', -length * .41 + length * .082 * i, .3, .05, .07, foot * .56, .08); entrance(p, 0, 4, foot * .52); } }));
    walls(p, w - .3, d - .3, length => {
      for (let i = 0, n = Math.round(length / 1.4); i <= n; i++) p.box('metal', -length / 2 + length * i / n, foot, .07, .07, h - foot, .16);
      for (let f = 1; f <= floors; f++) if (f * storey > foot) p.box('window', 0, f * storey - .45, .02, length, .8, .06);
    });
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) p.box('wall', x * (w / 2 - .3), foot, z * (d / 2 - .3), .9, h - foot, .9);
    p.box('deck', 0, h - .29, 0, w - .34, .3, d - .34); parapet(p, w, d, h, 1.6); if (p.bare) return; p.box('wall', 0, h, 0, w * .4, 3.4, d * .4); unit(p, -w * .32, h + .3, d * .1, 2.6, 1.8, 2); unit(p, w * .32, h + .3, d * .1, 2.6, 1.8, 2);
  },
  apartment(p, [w, h, d], options) {
    const floors = levels(h, options, 3), storey = h / floors, homes = Math.max(2, Math.round(w / 7)), bay = w / homes;
    p.box('wall', 0, 0, 0, w, h, d); p.box('base', 0, 0, 0, w + .08, storey * .9, d + .08);
    walls(p, w, d, (length, side) => {
      for (let f = 0; f < floors; f++) {
        const y = f * storey;
        if (side === 0) for (let i = 0; i < homes; i++) {
          const x = -w / 2 + bay * (i + .5);
          pane(p, x - bay * .2, y + .12, bay * .36, storey * .72, {bars: 2, sill: false}); pane(p, x + bay * .27, y + storey * .3, bay * .24, storey * .46);
          if (f) { p.box('concrete', x - bay * .2, y - .1, .75, bay * .46, .14, 1.5); p.box('glass', x - bay * .2, y + .08, 1.46, bay * .45, .85, .03); for (const s of [-1, 1]) p.box('metal', x - bay * .2 + s * bay * .225, y + .08, .75, .03, .85, 1.42); p.box('metal', x - bay * .2, y + .93, 1.46, bay * .46, .05, .06); }
          p.box('white', x + bay * .27, y + .12, .3, .8, .5, .34);
        }
        else windows(p, length, y + storey * .3, 1.2, storey * .46, side === 2 ? 2.8 : 4.5);
        if (f) p.box('trim', 0, y - .08, .015, length + .06, .1, .05);
      }
    });
    p.box('deck', 0, h - .04, 0, w - .3, .05, d - .3); parapet(p, w, d, h, .9);
    if (p.bare) return;
    for (let i = 0; i < Math.max(1, Math.round(homes / 2)); i++) { const x = (i + .5) * w / Math.max(1, Math.round(homes / 2)) - w / 2; p.box('wall', x, h, -d * .18, 3.2, 2.6, d * .42); p.box('trim', x, h + 2.6, -d * .18, 3.5, .12, d * .42 + .3); }
  },
  school(p, [w, h, d], options) {
    const floors = levels(h, options, 3.6), storey = h / floors;
    p.box('wall', 0, 0, -.9, w, h, d - 1.8);
    p.at([0, 0, -.9], 0, () => walls(p, w, d - 1.8, (length, side) => { for (let f = 0; f < floors; f++) windows(p, length, f * storey + storey * .27, 2, storey * .52, 3, {bars: 2, cross: .32}); }));
    // Open corridors along the front.
    for (let f = 0; f <= floors; f++) { const y = f * storey; p.box('concrete', 0, y - (f ? .2 : 0), d / 2 - .9, w, .2, 1.8); if (f && f < floors) { p.box('brick', 0, y, d / 2 - .08, w, 1.02, .16); p.box('trim', 0, y + 1.02, d / 2 - .08, w, .07, .24); } }
    for (let i = 0, n = Math.max(3, Math.round(w / 4)); i <= n; i++) p.box('wall', -w / 2 + .2 + (w - .4) * i / n, 0, d / 2 - .2, .36, h - .02, .36);
    p.box('deck', 0, h - .04, 0, w - .3, .05, d - .3); parapet(p, w, d, h, .8); p.box('brick', -w / 2 + 2.2, 0, 0, 4.6, h + (p.bare ? 0 : 2.6), d + .4); if (!p.bare) p.box('trim', -w / 2 + 2.2, h + 2.6, 0, 4.7, .14, d + .7);
    p.at([-w / 2 + 2.2, 0, d / 2 + .2], 0, () => { for (let f = 0; f < floors; f++) pane(p, 0, f * storey + (f ? .8 : 2.6), 2, storey * .4, {bars: 1}); entrance(p, 0, 2, 2.3); });
  },
  mall(p, [w, h, d]) {
    p.box('wall', 0, 0, 0, w, h, d);
    walls(p, w, d, (length, side) => {
      const glass = side === 0 ? .84 : .5, tall = h * .56;
      p.box('glass', 0, .3, .03, length * glass, tall, .08); p.box('concrete', 0, 0, .1, length, .3, .3);
      for (let i = 0, n = Math.round(length * glass / 1.8); i <= n; i++) p.box('metal', -length * glass / 2 + length * glass * i / n, .3, .09, .08, tall, .1);
      p.box('metal', 0, .3 + tall * .5, .09, length * glass, .1, .1); p.box('trim', 0, h * .66, .12, length + .3, h * .2, .36);
      if (side === 0) { for (const [i, look] of ['red', 'white', 'yellow', 'green'].entries()) p.box(look, -length * .3 + i * length * .2, h * .69, .34, length * .12, h * .13, .1); entrance(p, 0, 5, Math.min(3.4, tall * .6)); }
      ribs(p, length, h * .87, h * .13, 1.2);
    });
    p.box('deck', 0, h - .04, 0, w - .3, .05, d - .3); parapet(p, w, d, h, .9);
    if (p.bare) return;
    for (let i = 0; i < clamp(Math.floor(w / 8), 2, 8); i++) unit(p, -w * .4 + i * w * .8 / Math.max(1, clamp(Math.floor(w / 8), 2, 8) - 1), h + .05, -d * .28, 2.4, 1.6, 1.6);
  },
  houseGable(p, [w, h, d], options) {
    const floors = levels(h, options, 3), storey = h / floors;
    p.box('wall', 0, 0, 0, w, h, d); p.box('base', 0, 0, 0, w + .12, .5, d + .12);
    const door = w * .02; storeys(p, w, h, d, floors, {width: 1.5, pitch: 2.9, band: false, skip: [[door - 1.5, door + 1.5]]});
    p.at([door, 0, d / 2], 0, () => {
      entrance(p, 0, 1.4, 2.25, {canopy: false, look: 'door'});
      p.box('concrete', 0, 0, 1, 3.4, .14, 1.9); for (const x of [-1.5, 1.5]) p.box('white', x, .14, 1.8, .18, 2.6, .18);
      p.at([0, 2.74, .95], [.2, 0, 0], () => p.box('roof', 0, 0, 0, 3.9, .12, 2.3));
    });
    if (floors > 1) p.at([-w * .27, storey, d / 2], 0, () => { p.box('concrete', 0, -.05, .6, w * .3, .14, 1.2); for (let i = 0; i <= 12; i++) p.box('white', -w * .15 + w * .025 * i, .1, 1.16, .04, .9, .04); p.box('white', 0, 1, 1.16, w * .3 + .1, .07, .09); });
    gable(p, w, d, h, p.rise ?? houseRise(d), {over: .55, pitch: .32, thick: .14});
    if (p.bare) return;
    p.box('brick', w * .3, h + houseRise(d) * .4, -d * .16, .7, houseRise(d) * .95, .6); p.box('concrete', w * .3, h + houseRise(d) * 1.35, -d * .16, .9, .1, .8);
    p.at([w / 2 + .1, 0, 0], Math.PI / 2, () => { p.rod('frame', [0, h + houseRise(d) * .42, -.01], [0, h + houseRise(d) * .42, .06], .42, .42, 20); p.rod('window', [0, h + houseRise(d) * .42, 0], [0, h + houseRise(d) * .42, .08], .34, .34, 20); });
  },
  houseFlat(p, [w, h, d], options) {
    const floors = levels(h, options, 3.2), storey = h / floors;
    p.box('wall', 0, 0, 0, w, h, d); p.box('brick', 0, 0, 0, w + .08, .9, d + .08);
    storeys(p, w, h, d, floors, {width: 1.6, pitch: 3, skip: [[-1.5, 1.5]]});
    p.at([0, 0, d / 2], 0, () => { entrance(p, 0, 1.8, 2.35, {canopy: false, look: 'door'});
      if (floors > 1) { p.box('concrete', 0, storey - .12, .8, w * .5, .16, 1.6); for (const x of [-w * .23, w * .23]) p.rod('white', [x, 0, 1.45], [x, storey - .12, 1.45], .14, .14, 14); for (let i = 0; i <= 16; i++) p.box('metal', -w * .25 + w * .5 * i / 16, storey, 1.54, .03, .95, .03); p.box('metal', 0, storey + .95, 1.54, w * .5, .05, .06); } });
    p.box('deck', 0, h - .04, 0, w - .3, .05, d - .3); parapet(p, w, d, h, 1);
    if (p.bare) return;
    p.box('wall', -w / 2 + 1.7, h, -d / 2 + 2, 3, 2.5, 3.6); p.box('trim', -w / 2 + 1.7, h + 2.5, -d / 2 + 2, 3.4, .14, 4); p.at([-w / 2 + 3.2, h, -d / 2 + 2], Math.PI / 2, () => p.box('door', 0, .05, .02, .9, 2, .05));
    p.rod('metal', [w / 2 - 1.3, h + .5, -d / 2 + 1.4], [w / 2 - 1.3, h + 1.9, -d / 2 + 1.4], .6, .6, 20); for (const a of [0, 1, 2, 3]) p.box('dark', w / 2 - 1.3 + Math.cos(a * 1.57) * .45, h, -d / 2 + 1.4 + Math.sin(a * 1.57) * .45, .06, .5, .06);
  },
  villa(p, [w, h, d], options) {
    const main = [w * .62, h, d], side = [w * .42, h * .62, d * .72];
    p.at([-w * .19, 0, 0], 0, () => buildings.houseGable(p, main, options));
    p.at([w * .29, 0, d * .08], 0, () => {
      const [a, b, c] = side;
      p.box('wall', 0, 0, 0, a, b, c); p.box('base', 0, 0, 0, a + .1, .5, c + .06); p.at([0, 0, c / 2], 0, () => shutter(p, 0, Math.min(3.4, a * .66), Math.min(2.6, b * .8)));
      p.box('concrete', 0, b, 0, a + .3, .14, c + .3); for (let i = 0; i <= 14; i++) p.box('white', -a / 2 + a * i / 14, b + .14, c / 2 + .06, .04, .9, .04); p.box('white', 0, b + 1.04, c / 2 + .06, a + .1, .07, .09);
    });
  },
  powerRoom(p, [w, h, d]) {
    p.box('wall', 0, 0, 0, w, h, d); p.box('base', 0, 0, 0, w + .1, .6, d + .1);
    walls(p, w, d, (length, side) => {
      const n = Math.max(1, Math.round(length / 3.4));
      for (let i = 0; i < n; i++) { const x = (i + .5) * length / n - length / 2;
        if (side === 0) { p.box('door', x, .1, .03, 1.8, 2.5, .06); p.box('dark', x, .1, .065, .03, 2.5, .02); for (const s of [-1, 1]) for (let k = 0; k < 6; k++) p.box('metal', x + s * .45, .45 + k * .09, .07, .55, .04, .03); p.box('yellow', x + .45, 1.75, .07, .26, .26, .02); }
        else for (let k = 0; k < 7; k++) p.box('metal', x, h * .58 + k * .11, .04, 1.3, .05, .08); }
    });
    p.box('concrete', 0, h, 0, w + .6, .22, d + .6); p.box('trim', 0, h + .22, 0, w + .7, .08, d + .7);
  },
  guard(p, [w, h, d]) {
    p.box('base', 0, 0, 0, w, .9, d); p.box('glass', 0, .9, 0, w - .1, h - 1.3, d - .1); p.box('trim', 0, h - .4, 0, w + .9, .22, d + .9);
    for (const x of [-1, 1]) for (const z of [-1, 1]) p.box('white', x * (w / 2 - .08), .9, z * (d / 2 - .08), .16, h - 1.3, .16); p.box('door', w / 2, .1, 0, .06, 2, .9);
  },
  carport(p, [w, h, d]) {
    const bays = Math.max(1, Math.round(w / 5.4));
    for (let i = 0; i <= bays; i++) { const x = -w / 2 + .3 + (w - .6) * i / bays; p.box('concrete', x, 0, -d * .28, .6, .25, .6); p.bar('white', [x, .2, -d * .28], [x, h * .86, -d * .2], .2, .26); p.bar('white', [x, h * .55, -d * .25], [x, h * .93, d * .18], .12, .16); p.bar('white', [x, h * .82, -d / 2 + .1], [x, h, d / 2 - .1], .14, .22); }
    const tilt = Math.atan2(h * .18, d - .2);
    p.at([0, h * .91 + .1, 0], [-tilt, 0, 0], () => { p.box('roof', 0, .1, 0, w, .06, d); for (let z = -d / 2 + .2; z <= d / 2; z += (d - .4) / 4) p.box('white', 0, 0, z, w, .1, .08); });
  },
  greenhouse(p, [w, h, d]) {
    const {T} = p, side = h * .45, arcs = Math.max(2, Math.round(w / 2)), ring = t => { const a = Math.PI * t; return [-Math.cos(a) * d / 2, side + Math.sin(a) * (h - side)]; };
    const points = [[-d / 2, 0], ...Array.from({length: 13}, (_, i) => ring(i / 12)), [d / 2, 0]];
    p.at([0, 0, 0], Math.PI / 2, () => p.slab('white', points, w));
    for (let i = 0; i <= arcs; i++) for (let k = 0; k < points.length - 1; k++) p.bar('metal', [-w / 2 + w * i / arcs, points[k][1], points[k][0]], [-w / 2 + w * i / arcs, points[k + 1][1], points[k + 1][0]], .07);
    for (const x of [-1, 1]) { p.box('glass', x * (w / 2 + .01), .1, 0, .04, 2.1, 1.8); p.box('metal', x * (w / 2 + .03), .1, 0, .03, 2.1, .06); }
  },
};

// ---------------------------------------------------------------- roads and yard

const roads = {
  straight(p, [w, h, d], {walks = false} = {}) {
    // Traffic runs along x.
    p.box('asphalt', 0, 0, 0, w, h, d);
    for (const side of [-1, 1]) { p.box('line', 0, h, side * (d / 2 - .3), w, .012, .13); p.box('curb', 0, 0, side * (d / 2 + .1), w, h + .14, .2); if (walks) p.box('pave', 0, 0, side * (d / 2 + 1.2), w, h + .12, 2); }
    if (d > 5) for (let i = 0, n = Math.max(1, Math.round(w / 6)); i < n; i++) p.box('yellow', (i + .5) * w / n - w / 2, h, 0, w / n * .5, .012, .14);
  },
  cross(p, [w, h, d]) {
    const lane = Math.min(w, d) * .4; p.box('asphalt', 0, 0, 0, w, h, lane); for (const s of [-1, 1]) p.box('asphalt', 0, 0, s * (d + lane) / 4, lane, h, (d - lane) / 2);
    for (const [turn, reach] of [[0, w], [Math.PI / 2, d], [Math.PI, w], [-Math.PI / 2, d]]) p.at([0, 0, 0], turn, () => { const a = lane / 2; for (let i = 0; i < 8; i++) p.box('line', a + 1.3, h, -a + .45 + i * (lane - .9) / 7, 2, .012, .4); p.box('line', a + 2.8, h, lane / 4, .3, .012, lane / 2 - .3); p.box('yellow', (a + 3.4 + reach / 2) / 2, h, 0, Math.max(.1, reach / 2 - a - 3.4), .012, .14); });
    for (const x of [-1, 1]) for (const z of [-1, 1]) p.box('pave', x * (w + lane) / 4, 0, z * (d + lane) / 4, (w - lane) / 2, h + .12, (d - lane) / 2);
  },
  curve(p, [w, h, d]) {
    const {T} = p, R = Math.min(w, d), lane = R * .42, arc = (look, r0, r1, y, tall) => { const s = new T.Shape(); s.absarc(0, 0, r1, 0, Math.PI / 2, false); s.absarc(0, 0, r0, Math.PI / 2, 0, true); const g = new T.ExtrudeGeometry(s, {depth: tall, bevelEnabled: false, curveSegments: 26}); g.rotateX(-Math.PI / 2); p.add(look, g, new T.Matrix4().makeTranslation(-w / 2, y, d / 2)); };
    arc('asphalt', R - lane, R, 0, h); arc('yellow', R - lane / 2 - .07, R - lane / 2 + .07, h, .012); arc('line', R - .36, R - .23, h, .012); arc('line', R - lane + .23, R - lane + .36, h, .012); arc('curb', R - lane - .2, R - lane, 0, h + .14);
  },
  parking(p, [w, h, d]) {
    p.box('asphalt', 0, 0, 0, w, h, d); const n = Math.max(1, Math.round(w / 2.5));
    for (let i = 0; i <= n; i++) p.box('line', clamp(-w / 2 + w * i / n, -w / 2 + .06, w / 2 - .06), h, 0, .1, .012, d); p.box('line', 0, h, -d / 2 + .06, w, .012, .1);
    for (let i = 0; i < n; i++) p.box('yellow', -w / 2 + w * (i + .5) / n, h, -d / 2 + .75, 1.5, .11, .14);
  },
  paving(p, [w, h, d]) {
    p.box('pave', 0, 0, 0, w, h, d); const step = Math.max(2, Math.min(w, d) / 8);
    for (let x = -w / 2 + step; x < w / 2 - .1; x += step) p.box('concrete', x, h, 0, .04, .012, d); for (let z = -d / 2 + step; z < d / 2 - .1; z += step) p.box('concrete', 0, h, z, w, .012, .04);
  },
  gravel(p, [w, h, d]) { const next = random(13); p.box('gravel', 0, 0, 0, w, h, d); for (let i = 0; i < clamp(w * d * 2, 30, 700); i++) { const s = .05 + next() * .09; p.box('gravel', (next() - .5) * (w - .2), h - s * .3, (next() - .5) * (d - .2), s, s * .7, s, next() * 3, [.8 + next() * .4, .8 + next() * .4, .8 + next() * .4]); } },
  water(p, [w, h, d]) { p.box('concrete', 0, 0, 0, w, h, d); p.box('water', 0, h - .06, 0, w - .8, .08, d - .8); },
};
function lattice(p, y0, y1, a0, a1, steps, look = 'metal', thick = .12) {
  const corner = (y, i) => { const a = a0 + (a1 - a0) * (y - y0) / (y1 - y0); return [[-a, y, -a], [a, y, -a], [a, y, a], [-a, y, a]][i % 4]; };
  for (let i = 0; i < 4; i++) p.bar(look, corner(y0, i), corner(y1, i), thick);
  for (let s = 0; s < steps; s++) { const low = y0 + (y1 - y0) * s / steps, high = y0 + (y1 - y0) * (s + 1) / steps; for (let i = 0; i < 4; i++) { p.bar(look, corner(low, i), corner(high, i + 1), thick * .6); p.bar(look, corner(low, i + 1), corner(high, i), thick * .6); p.bar(look, corner(high, i), corner(high, i + 1), thick * .6); } }
}
export function insulator(p, from, to, r = .12) {
  const {T} = p, a = new T.Vector3(...from), b = new T.Vector3(...to), n = Math.max(3, Math.round(a.distanceTo(b) / (r * .9))); p.rod('porcelain', from, to, r * .45, r * .45, 8);
  for (let i = 0; i < n; i++) { const u = a.clone().lerp(b, (i + .3) / n), v = a.clone().lerp(b, (i + .62) / n); p.rod('porcelain', u.toArray(), v.toArray(), r, r * .55, 12); }
}
const yard = {
  lamp(p, [w, h]) { p.box('concrete', 0, 0, 0, .5, .16, .5); p.rod('metal', [0, .1, 0], [0, h * .95, 0], .09, .055, 12); p.bar('metal', [0, h * .94, 0], [w - .5, h * .985, 0], .06); p.box('white', w - .45, h * .97, 0, .8, .1, .26); p.box('lamp', w - .45, h * .97 - .03, 0, .66, .03, .2); },
  fence(p, [w, h, d]) {
    const n = Math.max(1, Math.round(w / 2.5));
    for (let i = 0; i <= n; i++) p.box('metal', -w / 2 + w * i / n, 0, 0, .06, h, .06);
    for (const y of [.12, h * .52, h - .12]) p.box('green', 0, y, 0, w, .035, .03);
    for (let i = 0, count = Math.round(w / .16); i <= count; i++) p.box('green', -w / 2 + w * i / count, .1, 0, .014, h - .2, .014);
  },
  wallFence(p, [w, h, d]) { p.box('wall', 0, 0, 0, w, h * .92, d * .7); p.box('trim', 0, h * .92, 0, w, h * .08, d); for (let i = 0, n = Math.max(1, Math.round(w / 4)); i <= n; i++) p.box('wall', -w / 2 + .15 + (w - .3) * i / n, 0, 0, .34, h * .95, d - .03); },
  gate(p, [w, h, d]) {
    for (const s of [-1, 1]) { p.box('wall', s * (w / 2 - .3), 0, 0, .6, h * 1, .6); p.box('trim', s * (w / 2 - .3), h, 0, .76, .12, .76); }
    const n = Math.round((w - 1.4) / .5); for (const y of [.12, h * .42, h * .72]) p.box('metal', 0, y, 0, w - 1.2, .05, .06);
    for (let i = 0; i < n; i++) { const x = -(w - 1.4) / 2 + (w - 1.4) * i / n, step = (w - 1.4) / n; p.bar('metal', [x, .12, .05], [x + step, h * .74, .05], .04); p.bar('metal', [x + step, .12, -.05], [x, h * .74, -.05], .04); }
  },
  tower(p, [w, h, d]) {
    const waist = h * .62, a = d / 2; for (const x of [-1, 1]) for (const z of [-1, 1]) p.box('concrete', x * a, 0, z * a, .9, .3, .9);
    lattice(p, .2, waist, a, a * .3, 6, 'metal', .16); lattice(p, waist, h, a * .3, a * .16, 5, 'metal', .12);
    for (const [y, reach] of [[h * .66, 1], [h * .78, .86], [h * .9, .7]]) for (const s of [-1, 1]) { const tip = [s * w / 2 * reach, y + .1, 0]; for (const z of [-1, 1]) { p.bar('metal', [s * a * .24, y, z * a * .24], tip, .09); p.bar('metal', [s * a * .22, y + h * .035, z * a * .22], tip, .07); } insulator(p, tip, [tip[0], y - h * .05, 0], .13); }
  },
  pole(p, [w, h]) {
    p.rod('concrete', [0, 0, 0], [0, h, 0], .17, .1, 14); for (const y of [h - .5, h - 1.3]) p.box('metal', 0, y, 0, w, .09, .09); p.bar('metal', [0, h - 2, 0], [w * .3, h - 1.3, 0], .05); p.bar('metal', [0, h - 2, 0], [-w * .3, h - 1.3, 0], .05);
    for (const x of [-w * .46, w * .46, 0]) insulator(p, [x, x ? h - .42 : h, 0], [x, (x ? h - .42 : h) + .28, 0], .08);
  },
  mainTransformer(p, [w, h, d]) {
    p.box('gravel', 0, 0, 0, w * 1.25, .1, d * 1.3); p.box('concrete', 0, .05, 0, w * .8, .25, d * .6);
    const y = .3, tall = h * .5, body = d * .42;
    p.box('wall2', 0, y, 0, w * .62, tall, body); p.box('wall2', 0, y + tall, 0, w * .66, .12, body + .24);
    for (let i = 0; i < 6; i++) for (const s of [-1, 1]) p.box('wall2', -w * .27 + i * w * .108, y, s * (body / 2 + .05), .09, tall, .12);
    // Radiators with fans on both long sides.
    for (const s of [-1, 1]) for (let bank = 0; bank < 3; bank++) { const x = -w * .2 + bank * w * .2; for (let i = 0; i < 9; i++) p.box('wall2', x - w * .075 + i * w * .0188, y + .25, s * (d * .39), .045, tall * .84, d * .17); for (const at of [y + .32, y + tall * .84]) p.rod('wall2', [x, at, s * body / 2], [x, at, s * d * .46], .07); p.rod('dark', [x, y + tall * .45, s * d * .485], [x, y + tall * .45, s * d * .5], .36, .36, 18); }
    p.rod('wall2', [-w * .3, h * .82, -body * .1], [w * .16, h * .82, -body * .1], h * .07, h * .07, 20); for (const x of [-w * .22, w * .08]) p.box('metal', x, y + tall, -body * .1, .12, h * .75 - y - tall, .5);
    for (let i = 0; i < 3; i++) { const x = -w * .2 + i * w * .17; insulator(p, [x, y + tall + .1, body * .3], [x, h * .97, body * .55], .15); p.rod('metal', [x, h * .97, body * .55], [x, h, body * .57], .05); insulator(p, [x + .1, y + tall + .1, -body * .36], [x + .1, y + tall + .7, -body * .5], .1); }
    p.box('white', w * .36, y + .2, 0, w * .09, tall * .72, body * .5); p.box('dark', w * .406, y + tall * .5, 0, .02, .3, .4); p.rod('red', [w * .27, y + tall + .1, 0], [w * .27, h * .72, 0], .14, .14, 12);
  },
  switchyard(p, [w, h, d]) {
    // One outdoor bay: gantry, circuit breaker, disconnector, current transformers and arrester.
    p.box('gravel', 0, 0, 0, w, .12, d);
    for (const z of [-d / 2 + .8, d / 2 - .8]) { for (const s of [-1, 1]) p.at([s * (w / 2 - .5), 0, z], 0, () => lattice(p, 0, h, .28, .2, 8, 'metal', .07)); p.at([0, h, z], 0, () => { for (const o of [-1, 1]) { p.bar('metal', [-w / 2 + .5, -.05, o * .2], [w / 2 - .5, -.05, o * .2], .08); p.bar('metal', [-w / 2 + .5, .4, o * .2], [w / 2 - .5, .4, o * .2], .06); } for (let x = -w / 2 + .5, i = 0; x < w / 2 - .6; x += .8, i++) p.bar('metal', [x, i % 2 ? .4 : -.05, .2], [x + .8, i % 2 ? -.05 : .4, .2], .04); }); }
    const gear = [[-d * .3, 2.4, 'plain'], [-d * .12, 2.5, 'plain'], [d * .06, 2.2, 'head'], [d * .26, 2.4, 'plain']];
    for (let i = -1; i <= 1; i++) { const x = i * w * .27; let last = null;
      for (const [z, foot, kind] of gear) { p.box('concrete', x, 0, z, .6, .2, .6); p.box('metal', x, .2, z, .22, foot - .2, .22); insulator(p, [x, foot, z], [x, foot + 1.5, z], .15); if (kind === 'head') { p.rod('metal', [x, foot + 1.5, z], [x, foot + 1.9, z], .22, .22, 14); insulator(p, [x, foot + 1.9, z], [x, foot + 2.9, z], .13); } const top = [x, foot + (kind === 'head' ? 2.9 : 1.5), z]; if (last) p.rod('metal', last, top, .035, .035, 6); last = top; }
      p.rod('metal', [x, h - .1, -d / 2 + .8], [x, gear[0][1] + 1.5, gear[0][0]], .03, .03, 6); p.rod('metal', last, [x, h - .1, d / 2 - .8], .03, .03, 6); }
    p.box('white', w * .27 + .8, .2, d * .06, .7, 1.3, .5);
  },
  trench(p, [w, h, d]) { p.box('concrete', 0, 0, 0, w, h * .7, d); const n = Math.max(1, Math.round(w / .6)); for (let i = 0; i < n; i++) p.box('pave', -w / 2 + w * (i + .5) / n, h * .7, 0, w / n - .03, h * .3, d - .1); },
  tray(p, [w, h, d]) { for (const s of [-1, 1]) p.box('metal', 0, 0, s * d / 2, w, h, .025); for (let i = 0, n = Math.max(2, Math.round(w / .4)); i <= n; i++) p.box('metal', -w / 2 + w * i / n, 0, 0, .05, .03, d); },
  tank(p, [w, h, d]) { const r = Math.min(w, d) / 2; p.rod('concrete', [0, 0, 0], [0, .25, 0], r * 1.06, r * 1.06, 32); p.rod('white', [0, .25, 0], [0, h * .92, 0], r, r, 36); p.rod('white', [0, h * .92, 0], [0, h, 0], r, r * .15, 36); for (const y of [.4, .7]) p.rod('trim', [0, h * y, 0], [0, h * y + .08, 0], r + .02, r + .02, 36); for (let i = 0; i < h / .35; i++) p.box('metal', 0, i * .35 + .2, r + .14, .45, .03, .03); for (const s of [-1, 1]) p.box('metal', s * .24, .2, r + .14, .04, h * .92, .04); },
  camera(p, [w, h]) { p.box('concrete', 0, 0, 0, .4, .14, .4); p.rod('metal', [0, .1, 0], [0, h, 0], .06, .045, 10); p.bar('metal', [0, h - .15, 0], [w * .8, h - .15, 0], .04); p.box('white', w * .75, h - .36, .06, .13, .13, .34); p.box('dark', w * .75, h - .34, .24, .09, .09, .02); p.box('white', 0, h * .42, .1, .34, .44, .18); },
  /** A cooling tower with a fan on top. */
  cooler(p, [w, h, d]) {
    for (const x of [-1, 1]) for (const z of [-1, 1]) p.box('metal', x * (w / 2 - .12), 0, z * (d / 2 - .12), .14, h * .3, .14);
    p.box('dark', 0, h * .16, 0, w - .2, h * .14, d - .2); p.box('wall2', 0, h * .3, 0, w, h * .52, d); p.box('trim', 0, h * .78, 0, w + .06, .1, d + .06);
    for (const s of [-1, 1]) for (let i = 0; i < 9; i++) { p.box('dark', 0, h * .34 + i * h * .046, s * (d / 2 + .01), w - .4, .04, .04); p.box('dark', s * (w / 2 + .01), h * .34 + i * h * .046, 0, .04, .04, d - .4); }
    const r = Math.min(w, d) * .4; p.rod('white', [0, h * .82, 0], [0, h, 0], r * 1.08, r, 28); p.rod('dark', [0, h * .985, 0], [0, h + .01, 0], r * .92, r * .92, 28);
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + .4; p.bar('metal', [0, h + .03, 0], [Math.cos(a) * r * .85, h + .03, Math.sin(a) * r * .85], .05, r * .22); } p.rod('white', [0, h, 0], [0, h + .1, 0], r * .2, r * .2, 14);
  },
  /** A standing gas tank. */
  vessel(p, [w, h, d]) {
    const r = Math.min(w, d) / 2 * .86; p.box('concrete', 0, 0, 0, w, .25, d); for (const a of [.6, 2.7, 4.8]) p.box('metal', Math.cos(a) * r * .8, .25, Math.sin(a) * r * .8, .14, h * .14, .14);
    p.rod('white', [0, h * .18, 0], [0, h * .86, 0], r, r, 30); p.ball('white', 0, h * .86, 0, r, h * .08, r, 3); p.ball('white', 0, h * .18, 0, r, h * .07, r, 3); p.rod('blue', [0, h * .6, 0], [0, h * .66, 0], r + .015, r + .015, 30);
    p.rod('metal', [0, h * .9, 0], [0, h, 0], .06, .06, 8); p.rod('metal', [r, h * .3, 0], [r + .3, h * .3, 0], .07, .07, 8); p.rod('metal', [r + .3, h * .3, 0], [r + .3, 0, 0], .07, .07, 8);
  },
  /** Pipes on a rack; they run along x. */
  rack(p, [w, h, d]) {
    for (let i = 0, n = Math.max(1, Math.round(w / 5)); i <= n; i++) { const x = -w / 2 + w * i / n; for (const s of [-1, 1]) { p.box('metal', x, 0, s * d / 2, .18, h, .18); p.box('concrete', x, 0, s * d / 2, .5, .18, .5); } for (const y of [h * .7, h - .15]) p.box('metal', x, y, 0, .14, .16, d + .3); if (i < n) for (const s of [-1, 1]) p.bar('metal', [x, h * .7, s * d / 2], [x + w / n, h - .1, s * d / 2], .06); }
    for (const s of [-1, 1]) p.box('metal', 0, h - .12, s * d / 2, w, .12, .1);
    [['white', .16], ['blue', .1], ['white', .12], ['green', .1]].forEach(([look, r], i) => p.rod(look, [-w / 2 - .3, h + .05 + r, (i - 1.5) * d * .22], [w / 2 + .3, h + .05 + r, (i - 1.5) * d * .22], r, r, 12));
    for (const [i, r] of [.13, .1].entries()) p.rod(i ? 'yellow' : 'white', [-w / 2 - .3, h * .7 + .17 + r, (i - .5) * d * .4], [w / 2 + .3, h * .7 + .17 + r, (i - .5) * d * .4], r, r, 12);
  },
  /** A shipping container. */
  container(p, [w, h, d]) {
    p.box('body', 0, .12, 0, w, h - .12, d); for (let i = 0, n = Math.round(w / .3); i < n; i++) for (const s of [-1, 1]) p.box('body', -w / 2 + .15 + (w - .3) * (i + .5) / n, .3, s * d / 2, .13, h - .5, .06);
    for (const x of [-1, 1]) for (const z of [-1, 1]) p.box('metal', x * (w / 2 - .06), 0, z * (d / 2 - .06), .16, h + .02, .16);
    for (const z of [-.6, -.25, .25, .6]) p.rod('metal', [w / 2 + .04, .3, z * d / 2], [w / 2 + .04, h - .2, z * d / 2], .025, .025, 6);
  },
  /** Goods on pallets. */
  pallets(p, [w, h, d]) {
    const n = Math.max(1, Math.round(w / 1.5)), rows = Math.max(1, Math.round(d / 1.4)), next = random(19);
    for (let i = 0; i < n; i++) for (let k = 0; k < rows; k++) { const x = (i + .5) * w / n - w / 2, z = (k + .5) * d / rows - d / 2, tall = h * (.5 + next() * .5); p.box('timber', x, 0, z, 1.2, .14, 1); p.box(next() < .5 ? 'cargo' : 'sand', x, .14, z, 1.1, tall - .14, .92, 0, [.9 + next() * .1, .9 + next() * .1, .9]); p.box('metal', x, .14 + tall * .5, z, 1.12, .03, .94); }
  },
  bollard(p, [w, h]) { p.rod('yellow', [0, 0, 0], [0, h, 0], w / 2, w / 2, 14); p.rod('dark', [0, h * .55, 0], [0, h * .72, 0], w / 2 + .004, w / 2 + .004, 14); },
};

// ---------------------------------------------------------------- the list

const CARS = '车辆', PLANT = '植物', ROAD = '道路场地', HOUSE = '建筑', YARD = '场地配套';
/** id, name, group, size (width, height, depth in metres), drawing, colours that may be chosen, options */
const LIST = [
  ['bd-factory-gable', '双坡厂房', HOUSE, [48, 8, 24], buildings.factoryGable], ['bd-factory-flat', '平顶厂房', HOUSE, [48, 8, 24], buildings.factoryFlat],
  ['bd-factory-shed', '单坡厂房', HOUSE, [30, 7, 18], buildings.factoryShed], ['bd-warehouse', '物流仓库', HOUSE, [60, 9, 30], buildings.warehouse],
  ['bd-office', '办公楼', HOUSE, [30, 14.4, 14], buildings.office], ['bd-tower', '高层写字楼', HOUSE, [26, 60, 26], buildings.tower],
  ['bd-mall', '商场', HOUSE, [54, 13, 34], buildings.mall], ['bd-school', '教学楼', HOUSE, [46, 14.4, 12], buildings.school],
  ['bd-apartment', '住宅楼', HOUSE, [36, 18, 13], buildings.apartment], ['bd-house-gable', '坡屋顶住宅', HOUSE, [12, 6, 9], buildings.houseGable],
  ['bd-house-flat', '平屋顶住宅', HOUSE, [13, 6.4, 10], buildings.houseFlat], ['bd-villa', '别墅', HOUSE, [17, 6, 10], buildings.villa],
  ['bd-power-room', '配电房', HOUSE, [10, 4.2, 6], buildings.powerRoom], ['bd-guard', '门卫室', HOUSE, [3.6, 3, 3], buildings.guard],
  ['bd-carport', '停车棚', HOUSE, [16.2, 3.4, 5.6], buildings.carport], ['bd-greenhouse', '农业大棚', HOUSE, [24, 4, 8], buildings.greenhouse],
  ['pl-broad', '阔叶树', PLANT, [6, 8, 6], plants.broad], ['pl-street', '行道树', PLANT, [3, 6, 3], plants.street], ['pl-pine', '松柏', PLANT, [3.4, 8, 3.4], plants.pine],
  ['pl-palm', '棕榈树', PLANT, [5, 8, 5], plants.palm], ['pl-bush', '灌木', PLANT, [1.6, 1.2, 1.6], plants.bush], ['pl-hedge', '绿篱', PLANT, [6, 1, .8], plants.hedge],
  ['pl-flowers', '花坛', PLANT, [4, .6, 1.6], plants.flowers], ['pl-lawn', '草地', PLANT, [12, .08, 8], plants.lawn], ['pl-crop', '农田', PLANT, [16, .9, 10], plants.crop],
  ['rd-straight', '双车道道路', ROAD, [30, .1, 7], roads.straight], ['rd-street', '带人行道的道路', ROAD, [30, .1, 7], (p, size) => roads.straight(p, size, {walks: true})],
  ['rd-cross', '十字路口', ROAD, [24, .1, 24], roads.cross], ['rd-curve', '弯道', ROAD, [16, .1, 16], roads.curve], ['rd-parking', '停车位', ROAD, [15, .08, 5.3], roads.parking],
  ['rd-paving', '硬化地面', ROAD, [20, .08, 14], roads.paving], ['rd-gravel', '碎石地面', ROAD, [12, .1, 8], roads.gravel], ['rd-water', '水池', ROAD, [14, .5, 9], roads.water],
  ['vh-sedan', '轿车', CARS, [4.75, 1.46, 1.86], vehicles.sedan], ['vh-suv', '越野车', CARS, [4.7, 1.68, 1.92], vehicles.suv], ['vh-van', '厢式货车', CARS, [5.3, 2.05, 1.95], vehicles.van],
  ['vh-truck', '货车', CARS, [2.4, 3.4, 7.2], vehicles.truck], ['vh-semi', '重型卡车', CARS, [2.55, 4, 14.5], vehicles.semi], ['vh-bus', '大客车', CARS, [2.55, 3.2, 11.5], vehicles.bus], ['vh-forklift', '叉车', CARS, [1.2, 2.2, 3.4], vehicles.forklift],
  ['yd-main-transformer', '主变压器', '变配电', [7, 5.6, 5.4], yard.mainTransformer], ['yd-switchyard', '户外开关间隔', '变配电', [9, 8.5, 16], yard.switchyard],
  ['yd-tower', '输电铁塔', YARD, [9, 26, 5], yard.tower], ['yd-pole', '电杆', YARD, [2, 11, .4], yard.pole], ['yd-lamp', '路灯', YARD, [2, 7, .5], yard.lamp],
  ['yd-fence', '围栏', YARD, [10, 1.9, .1], yard.fence], ['yd-wall', '围墙', YARD, [12, 2.3, .4], yard.wallFence], ['yd-gate', '伸缩大门', YARD, [8, 1.9, .8], yard.gate],
  ['yd-trench', '电缆沟盖板', YARD, [6, .12, .8], yard.trench], ['yd-tray', '梯式桥架', YARD, [6, .12, .4], yard.tray], ['yd-tank', '储水罐', YARD, [5, 6, 5], yard.tank], ['yd-camera', '监控立杆', YARD, [.8, 4, .4], yard.camera], ['yd-bollard', '防撞柱', YARD, [.2, .9, .2], yard.bollard],
];
/** Equipment that only the twins use; it is not offered in the library. */
const MORE = [
  ['yd-cooler', '冷却塔', YARD, [3, 3.6, 3], yard.cooler], ['yd-vessel', '储气罐', YARD, [2, 5, 2], yard.vessel], ['yd-rack', '管廊', YARD, [30, 4.6, 2.2], yard.rack],
  ['yd-container', '集装箱', YARD, [6.1, 2.6, 2.44], yard.container], ['yd-pallets', '货垛', YARD, [6, 1.7, 2.8], yard.pallets],
];
export const SITE_MODELS = LIST.map(([id, name, group, size]) => ({id, name, group, size}));
const byId = new Map([...LIST, ...MORE].map(item => [item[0], item]));

/** The building that fits what a picture or a person says: kind of building, its roof and what exactly it is. */
export const BUILDING_STYLES = {
  warehouse: ['factory', '物流仓库'], mall: ['office', '商场'], school: ['office', '教学楼'], apartment: ['office', '住宅楼'], tower: ['office', '高层写字楼'], powerRoom: ['factory', '配电房'],
};
export function buildingModel(category, roof, style) {
  if (style === 'warehouse' && roof === 'gable') return 'bd-warehouse';
  const flat = {mall: 'bd-mall', school: 'bd-school', apartment: 'bd-apartment', tower: 'bd-tower', powerRoom: 'bd-power-room'}[style];
  if (roof === 'flat' && flat && BUILDING_STYLES[style][0] === category) return flat;
  return {factory: {gable: 'bd-factory-gable', flat: 'bd-factory-flat', shed: 'bd-factory-shed'}, house: {gable: 'bd-house-gable', flat: 'bd-house-flat'}, office: {flat: 'bd-office'}}[category]?.[roof] ?? null;
}
export const treeModel = type => type === 'conifer' ? 'pl-pine' : type === 'spreading' ? 'pl-broad' : 'pl-street';

/**
 * Draws one of the common models.
 * @param T the Three.js library
 * @param id one of SITE_MODELS
 * @param options size [width, height, depth] in metres, colours by look (wall, roof, body, trim, window, door …), floors;
 *   detail: with the small parts of roofs and walls, for pictures that show the building from near;
 *   for a roof that carries modules: bare (nothing stands on it), rise of the slope and height of the parapet
 */
export function siteModel(T, id, {size, colors, bare, rise, parapet, detail, ...options} = {}) {
  const item = byId.get(id);
  if (!item) return null;
  const p = new Parts(T, colors), whole = item[3].map((value, axis) => size?.[axis] || value);
  Object.assign(p, {bare, rise, parapet, detail});
  // The length of a car is given as its width, its front points to +z like everything else.
  item[4](p, whole, options);
  return p.build(item[1]);
}
/** For equipment that a scene draws itself with the same looks. */
export function siteParts(T, colors) { return new Parts(T, colors); }
