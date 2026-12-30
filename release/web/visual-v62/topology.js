// Topology drawings: what is connected to what inside a device, and between the devices of a site.
// One drawing code for the applications and the scene pages; it needs nothing but a browser.

export const LINE_KINDS = {DC: ['直流电', '#e2551f'], AC: ['交流电', '#2f6fe4'], MV: ['接入电网', '#b93bb3'], SIG: ['监控通信', '#0a9b7c'],
  MECH: ['机械传动', '#6f7f8c'], MAG: ['磁感应', '#a06a16'], COOL: ['冷却管路', '#2aa3c4'], WATER: ['水流', '#2a8bc4'], PE: ['保护接地', '#6d9b2f']};

const H = 40, GAP_X = 26, GAP_Y = 34, SIDE = 30;

/**
 * Places the parts of a device: the way of the energy runs from top to bottom, control and protection stand on the right.
 * @param graph {parts: [[id, label]], lines: [[from, to, kind, label]], main?: 'SIG'}
 */
export function layoutDevice({parts, lines, main}) {
  const strong = main ? new Set([main]) : new Set(['DC', 'AC', 'MECH', 'MAG', 'WATER']);
  const names = new Map(parts), pairs = new Map();
  for (const [a, b, kind, label] of lines) { const key = `${a}>${b}>${kind}`; if (a !== b && !pairs.has(key)) pairs.set(key, {a, b, kind, label}); }
  const all = [...pairs.values()], power = all.filter(line => strong.has(line.kind));
  const inside = new Set(power.flatMap(({a, b}) => [a, b])), level = new Map([...inside].map(id => [id, 0])), before = new Map();
  for (let turn = 0; turn < inside.size; turn++) for (const {a, b} of power) if (level.get(b) < level.get(a) + 1 && level.get(a) + 1 < inside.size) { level.set(b, level.get(a) + 1); before.set(b, a); }
  // The longest way is the trunk.
  const trunk = [];
  for (let id = [...level].sort((x, y) => y[1] - x[1])[0]?.[0]; id && !trunk.includes(id); id = before.get(id)) trunk.unshift(id);
  // A source that joins late stands right above the place where it joins.
  for (let turn = 0; turn < 3; turn++) for (const id of inside) if (!trunk.includes(id)) {
    const next = power.filter(line => line.a === id).map(line => level.get(line.b)); if (next.length) level.set(id, Math.min(...next) - 1);
  }
  const low = Math.min(0, ...level.values()), rows = [];
  for (const id of parts.map(([key]) => key).filter(key => inside.has(key))) (rows[level.get(id) - low] ??= []).push(id);
  const aside = parts.map(([id]) => id).filter(id => !inside.has(id) && all.some(({a, b}) => a === id || b === id));
  // Parts that branch off stand left of the trunk; without control parts both sides are free.
  const column = new Map();
  for (const row of rows) { let left = 0, right = 0; for (const id of row ?? []) if (trunk.includes(id)) column.set(id, 0); else if (!aside.length && right < left) column.set(id, ++right); else column.set(id, -++left); }
  const first = Math.min(0, ...column.values()), last = Math.max(0, ...column.values());
  const skipping = power.filter(({a, b}) => level.get(b) - level.get(a) !== 1), indent = 14 + skipping.length * 12;
  const W = last - first > 2 ? 104 : 148, box = new Map();
  for (const [id, at] of column) box.set(id, {x: indent + (at - first) * (W + GAP_X), y: 10 + (level.get(id) - low) * (H + GAP_Y)});
  const edge = indent + (last - first + 1) * (W + GAP_X) - GAP_X, sideX = edge + SIDE + aside.length * 9;
  const wanted = id => { const near = all.flatMap(({a, b}) => a === id ? [b] : b === id ? [a] : []).map(other => box.get(other)?.y).filter(y => y !== undefined); return near.length ? near.reduce((sum, y) => sum + y, 0) / near.length : 1e4; };
  let free = 10;
  for (const {id, y} of aside.map(id => ({id, y: wanted(id)})).sort((x, y) => x.y - y.y)) { const top = Math.max(free, y === 1e4 ? free : y); box.set(id, {x: sideX, y: top}); free = top + H + 18; }
  const paths = [], order = new Map(aside.map((id, i) => [id, i]));
  let lane = 0, outer = 0;
  for (const {a, b, kind, label} of all) {
    const from = box.get(a), to = box.get(b); if (!from || !to) continue;
    const mid = point => point.x + W / 2;
    let points, tag = null;
    if (inside.has(a) && inside.has(b)) {
      const down = to.y - from.y, shared = power.filter(line => line.a === a || line.b === b).length > 1, beside = strong.has(kind) ? 0 : 16;
      if (Math.abs(down - H - GAP_Y) < 1) {
        const y = from.y + H + GAP_Y / 2; points = Math.abs(mid(from) - mid(to)) < 1 ? [[mid(from) - beside, from.y + H], [mid(to) - beside, to.y]] : [[mid(from), from.y + H], [mid(from), y], [mid(to), y], [mid(to), to.y]];
        if (points.length === 2 && !shared && !beside) tag = [mid(from) + 7, y + 4, 'start'];
      } else { const x = 6 + lane++ * 12; points = [[from.x, from.y + H / 2], [x, from.y + H / 2], [x, to.y + H / 2], [to.x, to.y + H / 2]]; }
    } else if (!inside.has(a) && !inside.has(b)) {
      const [top, bottom] = from.y < to.y ? [from, to] : [to, from];
      if (bottom.y - top.y < H + 60 && ![...box.values()].some(({x, y}) => x === sideX && y > top.y && y < bottom.y)) points = from.y < to.y ? [[mid(from), from.y + H], [mid(to), to.y]] : [[mid(from), from.y], [mid(to), to.y + H]];
      else { const x = sideX + W + 8 + outer++ * 9; points = [[sideX + W, from.y + H / 2], [x, from.y + H / 2], [x, to.y + H / 2], [sideX + W, to.y + H / 2]]; }
    } else {
      // Lines to the same control part share one way.
      const part = inside.has(a) ? to : from, other = inside.has(a) ? from : to, id = inside.has(a) ? b : a, x = edge + 14 + order.get(id) * 9;
      const shift = order.get(id) * 7 % 15, covered = [...column.keys()].some(key => box.get(key).y === other.y && box.get(key).x > other.x);
      const start = covered ? [[other.x + W - 16, other.y + H], [other.x + W - 16, other.y + H + 9], [x, other.y + H + 9]] : [[other.x + W, other.y + H / 2 + shift], [x, other.y + H / 2 + shift]];
      points = [...start, [x, part.y + H / 2], [part.x, part.y + H / 2]].filter(([, y], i, list) => !i || i > list.length - 2 || y !== list[i - 1][1] || list[i][0] !== list[i - 1][0]);
      if (!inside.has(a)) points.reverse();
    }
    paths.push({a, b, kind, label, points, tag});
  }
  const xs = [...box.values()].map(({x}) => x + W), ys = [...box.values()].map(({y}) => y + H);
  return {width: Math.max(...xs) + 10 + (outer ? 8 + outer * 9 : 0), height: Math.max(...ys) + 14, boxes: [...box].map(([id, at]) => ({id, label: names.get(id), ...at, w: W, h: H})), paths};
}

const SW = 132, SH = 74, GAP = 48, BAR = 9, BAR_NAME = 104;
/**
 * A site: every device has its place in a grid.
 * @param graph {nodes: [[id, label, icon, column, row, last column of a bar]], lines: [[from, to, kind, flow, way?]], gap: room between the columns}.
 * The icon 'bar' makes a busbar over several columns; lines reach it straight up or down. Way 'v' leaves upwards or downwards first, 'z' turns half way.
 */
export function layoutSite({nodes, lines, gap = 58}) {
  const bars = new Set(nodes.filter(node => node[2] === 'bar').map(node => node[4])), top = [12];
  for (let row = 0; row <= Math.max(...nodes.map(node => node[4])); row++) top.push(top[row] + (bars.has(row) ? BAR + GAP - 8 : SH + GAP));
  const step = SW + gap, box = new Map(nodes.map(([id, label, icon, x, y, last]) => [id, icon === 'bar'
    ? {id, label, bar: true, x: 12 + x * step, y: top[y], w: (last - x) * step + SW + BAR_NAME, h: BAR}
    : {id, label, icon, x: 12 + x * step, y: top[y], w: SW, h: SH}])), count = new Map();
  const paths = lines.map(([a, b, kind, flow, way]) => {
    const p = box.get(a), q = box.get(b); if (!p || !q) throw Error(`NO_NODE ${a} ${b}`);
    const key = [a, b].sort().join(), turn = count.get(key) ?? 0, by = turn * 14; count.set(key, turn + 1);
    if (p.bar || q.bar) {
      // Signal lines keep beside the power line of the same device.
      const other = p.bar ? q : p, bar = p.bar ? p : q, x = other.x + SW / 2 + (kind === 'SIG' ? 42 : by), under = Math.sign(bar.y - other.y), from = [x, under > 0 ? other.y + SH : other.y], to = [x, bar.y + BAR / 2];
      return {a, b, kind, flow, points: p.bar ? [to, from] : [from, to]};
    }
    const cx = p.x + SW / 2, cy = p.y + SH / 2, dx = q.x + SW / 2, dy = q.y + SH / 2, right = Math.sign(dx - cx), under = Math.sign(dy - cy);
    let points;
    if (!right) points = [[cx + by, cy + under * SH / 2], [dx + by, dy - under * SH / 2]];
    else if (!under) points = [[cx + right * SW / 2, cy + by], [dx - right * SW / 2, dy + by]];
    else if (way === 'v') points = [[cx + by, cy + under * SH / 2], [cx + by, dy], [dx - right * SW / 2, dy]];
    else if (way === 'z') { const mid = (cx + dx) / 2; points = [[cx + right * SW / 2, cy], [mid, cy], [mid, dy], [dx - right * SW / 2, dy]]; }
    else points = [[cx + right * SW / 2, cy], [dx + by, cy], [dx + by, dy - under * SH / 2]];
    return {a, b, kind, flow, points};
  });
  const list = [...box.values()];
  return {width: Math.max(...list.map(({x, w}) => x + w)) + 12, height: Math.max(...list.map(({y, h}) => y + h)) + 12, boxes: list, paths};
}

/** The cross-section of a cable: the cores by their size, in one ring or two. */
export function layoutSection({cores, armoured}) {
  const size = value => Math.sqrt(value) * 1.0 + 1.6, r = cores.map(size), big = Math.max(...r), n = cores.length;
  const ring = n === 1 ? 0 : Math.max(big / Math.sin(Math.PI / Math.min(n, 24)), big * 1.05), scale = 118 / (ring + big + 1);
  const at = cores.map((value, i) => { const angle = -Math.PI / 2 + i / n * Math.PI * 2; return {x: 170 + Math.cos(angle) * ring * scale, y: 160 + Math.sin(angle) * ring * scale, r: r[i] * scale * .95, value}; });
  return {width: 340, height: 320, armoured, cores: at};
}

/** Small line pictures, 24 by 24. */
const ICONS = {
  pv: 'M4 5h16l1 12H3zM9 5l-1 12M15 5l1 12M4 11h16M12 17v3M8 20h8', inverter: 'M4 4h16v16H4zM4 20 20 4M7 8h4M14 15c1-2 2-2 2.5 0s1.5 2 2.5 0', battery: 'M5 6h14v15H5zM9 3h2v3H9zM14 3h2v3h-2zM12 9l-2.5 5h5L12 18',
  cabinet: 'M6 3h12v18H6zM12 3v18M9 11v2M15 11v2', transformer: 'M9 5a4 4 0 1 0 .01 0M15 11a4 4 0 1 0 .01 0M9 2v3M15 19v3', grid: 'M12 2 7 22M12 2l5 20M9 13h6M8 17h8M5 8h14M7 8l5-3 5 3M9.5 13l5 4M14.5 13l-5 4',
  house: 'M3 12 12 4l9 8M5 10.5V21h14V10.5M10 21v-6h4v6', factory: 'M3 21V10l6 4v-4l6 4v-4l6 4v7zM6 17h2M11 17h2M16 17h2', office: 'M5 21V3h14v18zM9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2M11 21v-3h2v3',
  car: 'M3 16v-4l2-1 2-4h9l3 4 2 1v4zM7 18.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3M17 18.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3', charger: 'M5 3h9v18H5zM7.5 6h4v4h-4zM14 12h2.5v5a1.5 1.5 0 0 0 3 0V9L17 6.5', wind: 'M12 10v12M9 22h6M12 9 12 2M12 9l6 4M12 9l-6 4M12 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3',
  gear: 'M12 8a4 4 0 1 0 .01 0M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2', generator: 'M12 5a7 7 0 1 0 .01 0M8 12c1.3-3 2.7-3 4 0s2.7 3 4 0M9 19l-2 3M15 19l2 3', cool: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5',
  diesel: 'M3 8h13v10H3zM16 11h5v7h-5M6 8V5h3v3M6 13h6M5 21h2M16 21h2', meter: 'M4 4h16v16H4zM7.5 12a4.5 4.5 0 0 1 9 0M12 12l2.5-2.5M8 16h8', brain: 'M4 5h16v11H4zM9 20h6M12 16v4M7 12l3-3 3 2 4-3', switch: 'M4 4h16v16H4zM12 4v4M12 16v4M12 16 8.5 8.5',
};

const NS = 'http://www.w3.org/2000/svg';
const STYLE = `.topology{display:block;width:100%;height:auto;font-family:inherit}.topology text{fill:#243f50;font-size:13px}.topology .box rect{fill:#fff;stroke:#a9bfcb;stroke-width:1.2}
.topology .bar rect{fill:#3b5b6d}.topology .bar text{fill:#4b6474;font-size:12px}
.topology .box.pick{cursor:pointer}.topology .box.pick:hover rect,.topology .box:focus-visible rect{stroke:#155b93;stroke-width:2}.topology .box:focus{outline:none}.topology .box[aria-pressed=true] rect{fill:#e3f0f8;stroke:#155b93;stroke-width:2}
.topology .line{fill:none;stroke-width:2.4;stroke-linejoin:round}.topology .line.quiet{stroke-width:1.4;stroke-dasharray:4 3}.topology .run{fill:none;stroke:#fff;stroke-width:2.4;stroke-dasharray:5 13;animation:topology-run 1.1s linear infinite}
.topology .run.back{animation-direction:reverse}.topology .tag{font-size:11px;fill:#6a7f8c;paint-order:stroke;stroke:#f7fafb;stroke-width:3px}.topology .icon{fill:none;stroke:#2c6285;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
@keyframes topology-run{to{stroke-dashoffset:-18}}@media(prefers-reduced-motion:reduce){.topology .run{animation:none}}`;
const make = (name, attributes = {}, ...inside) => { const node = document.createElementNS(NS, name); for (const [key, value] of Object.entries(attributes)) if (value !== undefined && value !== null) node.setAttribute(key, value); node.append(...inside); return node; };

/** Corners become small arcs. */
function round(points, radius = 7) {
  let way = `M${points[0]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]], toward = (to, limit) => { const x = to[0] - b[0], y = to[1] - b[1], l = Math.hypot(x, y) || 1, r = Math.min(limit, l / 2); return [b[0] + x / l * r, b[1] + y / l * r]; };
    way += `L${toward(a, radius)}Q${b} ${toward(c, radius)}`;
  }
  return way + `L${points.at(-1)}`;
}

/**
 * Draws into `holder`, in place of what was there.
 * @param options pick(id) makes the parts clickable, can(id) says which, chosen is the marked one, flows {name: strength and direction}
 */
export function drawTopology(holder, drawing, {title = '拓扑图', pick, can = () => true, chosen = null, flows = null} = {}) {
  const svg = make('svg', {viewBox: `0 0 ${Math.ceil(drawing.width)} ${Math.ceil(drawing.height)}`, class: 'topology', role: pick ? 'group' : 'img', 'aria-label': title, style: `max-width:${Math.ceil(drawing.width * 1.15)}px`}, make('style', {}, STYLE));
  if (drawing.cores) { section(svg, drawing); holder.replaceChildren(svg); return; }
  const quiet = new Set(['SIG', 'PE', 'COOL']), tags = [];
  for (const {a, b, kind, label, points, tag, flow} of drawing.paths) {
    const d = round(points), value = flows ? flows[flow] ?? 0 : null, still = flows && !value && flow !== 'always', colour = still ? '#b9c4ca' : LINE_KINDS[kind]?.[1] ?? '#6f7f8c';
    const line = make('path', {d, stroke: colour, class: quiet.has(kind) ? 'line quiet' : 'line'});
    if (label) line.append(make('title', {}, label));
    svg.append(line); line.dataset.from = a; line.dataset.to = b;
    if (value && !quiet.has(kind)) svg.append(make('path', {d, class: value < 0 ? 'run back' : 'run'}));
    if (tag && label) tags.push(make('text', {x: tag[0], y: tag[1], class: 'tag', 'text-anchor': tag[2]}, label));
  }
  svg.append(...tags);
  for (const {id, label, icon, bar, x, y, w, h} of drawing.boxes) {
    const node = make('g', {class: bar ? 'bar' : pick && can(id) ? 'box pick' : 'box', ...(pick && !bar && can(id) && {tabindex: 0, role: 'button', 'aria-pressed': String(id === chosen)})}, make('rect', {x, y, width: w, height: h, rx: bar ? 2 : 8}));
    if (bar) { node.append(make('text', {x: x + w, y: y - 8, 'text-anchor': 'end'}, label)); svg.append(node); continue; }
    if (icon) node.append(make('path', {d: ICONS[icon] ?? ICONS.cabinet, class: 'icon', transform: `translate(${x + w / 2 - 15} ${y + 7}) scale(1.25)`}));
    node.append(make('text', {x: x + w / 2, y: icon ? y + h - 13 : y + h / 2 + 5, 'text-anchor': 'middle', ...(label.length * 13 > w - 8 && !/[a-z]/i.test(label) && {textLength: w - 12, lengthAdjust: 'spacingAndGlyphs'})}, label));
    if (pick && can(id)) { node.addEventListener('click', () => pick(id)); node.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(id); } }); }
    svg.append(node);
  }
  holder.replaceChildren(svg);
}
function section(svg, {cores, armoured}) {
  const ring = (r, fill) => svg.append(make('circle', {cx: 170, cy: 160, r, fill}));
  ring(148, '#22333f'); if (armoured) { ring(139, '#93a3ad'); ring(133, '#22333f'); } ring(127, '#e3e6e3');
  const colours = ['#d9a441', '#3e8f57', '#c74f38', '#2f6fa8', '#8fae3c', '#6f7f8c'];
  cores.forEach(({x, y, r}, i) => {
    svg.append(make('circle', {cx: x, cy: y, r, fill: cores.length === 1 ? '#c74f38' : colours[i % colours.length]}), make('circle', {cx: x, cy: y, r: r * .8, fill: '#c98a55'}));
    for (let ringNumber = 0; ringNumber < 3; ringNumber++) for (let k = 0, n = ringNumber * 6 || 1; k < n; k++) { const angle = k / n * Math.PI * 2, far = ringNumber * r * .31; svg.append(make('circle', {cx: x + Math.cos(angle) * far, cy: y + Math.sin(angle) * far, r: r * .145, fill: '#a9632c'})); }
  });
}
