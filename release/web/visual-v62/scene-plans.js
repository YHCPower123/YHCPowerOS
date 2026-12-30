// The typical sites. Metres; x to the east, z to the south, y up; every device stands with its front to the south
// unless it is turned. Devices come from the product library, everything around them from the common models.
import * as T from 'three';

const PI = Math.PI, HALF = PI / 2;
const DAY = 'day', NIGHT = 'night', DUSK = 'dusk';
const cars = ['#e8eaeb', '#2d3b47', '#8d9aa3', '#a83a32', '#2f6489', '#d9dcdd', '#3f6b5c'];
export const car = (site, id, at, turn, i = 0) => site.kit(id, at, turn, {colors: {body: cars[i % cars.length]}});
export const trees = (site, id, list, size) => list.forEach(([x, z], i) => site.kit(id, [x, z], i * 1.7 % 6, size ? {size: size.map(value => Math.round(value * (.88 + (i % 3) * .12) * 10) / 10)} : {}));
export const row = (n, from, step) => Array.from({length: n}, (_, i) => from + i * step);
export const line = (n, [x, z], [dx, dz]) => row(n, 0, 1).map(i => [x + dx * i, z + dz * i]);
/** A meter or distribution box on a wall, front to +z before it is turned. */
const wallBox = (site, at, turn, [w, h, d] = [.5, .7, .2]) => site.draw(at, turn, p => { p.box('white', 0, 0, d / 2, w, h, d); p.box('metal', 0, .04, d + .005, w - .08, h - .08, .012); p.box('dark', w * .3, h * .45, d + .02, .03, .09, .02); p.box('window', -w * .12, h * .66, d + .015, w * .36, h * .16, .01); });
/** Outdoor yard with a fence and one opening to the south. */
export function yard(site, [x, z], w, d, {look = 'rd-paving', gate = 5, h = 2} = {}) {
  site.kit(look, [x, 0, z], 0, {size: [w, .08, d]});
  const side = (w - gate) / 2;
  site.kit('yd-fence', [x, z - d / 2], 0, {size: [w, h, .1]});
  for (const s of [-1, 1]) { site.kit('yd-fence', [x + s * w / 2, z], HALF, {size: [d, h, .1]}); if (side > .5) site.kit('yd-fence', [x + s * (gate + side) / 2, z + d / 2], 0, {size: [side, h, .1]}); }
}
/** Line from a tower: three wires to the point. */
export const overhead = (site, from, to, {flow = 'grid', gap = 1.1, sag = .04} = {}) => { for (const i of [-1, 0, 1]) site.wire('MV', [from[0] + i * gap, from[1], from[2]], [to[0] + i * Math.min(gap, .8), to[1], to[2]], {flow, sag}); };

/** The solar system of a house: array, inverter, meter and the line to the poles. */
function household(site) {
  const roof = site.roof([0, 6.04, 4.72], 9, 2);
  // Direct current: from the end of the array along the gable to the inverter.
  site.device('INV-H-012', [6.2, 1.35, 1.48], HALF);
  wallBox(site, [6, 1.25, -1.48], HALF);
  for (const lane of [0, 1]) site.cable('DC', [roof.put(roof.wide / 2 - .3, 2.4 + lane * .5, .1), roof.put(roof.wide / 2 + .5, 2.4 + lane * .5, .1), [6.7, 6.2, 2.75 - lane * .5], [6.12, 5.7, 1.72 - lane * .1], [6.12, 2.6, 1.72 - lane * .1], [6.12, 1.1, 1.72 - lane * .1], [6.2, 1.1, 1.6 - lane * .08], [6.2, 1.36, 1.6 - lane * .08]], {flow: 'pv', radius: .018, bend: .15});
  site.wallTurn = 0; site.draw([6.06, 2.2, 1.67], HALF, p => p.box('white', 0, 0, 0, .3, 3.6, .05));
  site.cable('AC', [[6.2, 1.36, 1.34], [6.2, .62, 1.34], [6.1, .62, 1.2], [6.1, .62, -1.38], [6.1, 1.26, -1.38]], {flow: 'ac', radius: .02, bend: .12});
  site.cable('AC', [[6.1, 1.95, -1.6], [6.1, 2.75, -1.6], [6.1, 2.75, -3.9], [5.7, 2.75, -3.9]], {flow: 'home', radius: .02, bend: .12});
  site.kit('yd-pole', [14, 9.2], .5, {size: [2, 9, .4]}).kit('yd-pole', [-17, 9.2], 0, {size: [2, 9, .4]});
  for (const x of [-.9, .9]) site.wire('AC', [-17 + x, 8.9, 9.2], [14 + x * .9, 8.9, 9.2 - x * .45], {flow: 'net', sag: .02});
  site.wire('AC', [13.2, 8.8, 9.6], [6.15, 5.6, -1.4], {flow: 'grid', sag: .03, radius: .02}).cable('AC', [[6.15, 5.6, -1.4], [6.1, 5.3, -1.4], [6.1, 1.95, -1.4]], {flow: 'grid', radius: .02, bend: .1});
  site.label('光伏组件', -2, 8.6, 2).label('逆变器', 6.4, 2.3, 1.48).label('并网箱和电表', 6.4, 2.2, -1.48);
}

const house = {
  id: 'house', title: '户用屋顶光伏', caption: '自家屋顶发电，先自己用，多的卖给电网', tall: 10, eye: [.72, .5, 1],
  facts: '18 块组件铺在朝南的屋面上，共 11.7 千瓦。逆变器挂在东墙，旁边是并网配电箱和电表。',
  modes: [
    {name: '白天 有太阳', light: DAY, text: '屋顶发的直流电经逆变器变成家里能用的交流电。家里用不完的，经电表送进电网。', flows: {pv: 1, ac: 1, home: .6, grid: -.8}},
    {name: '晚上', light: NIGHT, text: '晚上不发电，家里的电全部从电网来。', flows: {pv: 0, ac: 0, home: .6, grid: .8}},
  ],
  views: [['逆变器和电表', [6.2, 1.6, 0], 5.5, [1, .28, .45]], ['屋顶组件', [0, 7, 3], 12, [.15, .75, 1]], ['进户线路', [9, 5, 6], 16, [1, .35, .6]]],
  build(site) {
    site.ground(40, 32);
    site.kit('bd-house-gable', [0, 0], 0, {size: [12, 6, 9], colors: {wall: '#ece6da', roof: '#6f7f8a'}});
    site.kit('rd-straight', [0, 0, 12.4], 0, {size: [40, .08, 5]}).kit('rd-paving', [10, 0, 5.8], 0, {size: [4.4, .06, 8.2]}).kit('rd-paving', [.24, 0, 7.6], 0, {size: [1.6, .06, 4.2]});
    car(site, 'vh-sedan', [10, .06, 5], 0, 0);
    for (const [x, w] of [[-10.6, 18], [15.8, 6.4]]) site.kit('pl-hedge', [x, 9.4], 0, {size: [w, .9, .7]});
    site.kit('yd-wall', [0, -14.6], 0, {size: [39, 1.8, .3]});
    trees(site, 'pl-broad', [[-13, -7], [-15, 3], [15.6, -9]]); trees(site, 'pl-street', [[-8.6, -9.4], [16.4, 6]]); trees(site, 'pl-bush', [[-7.4, 5.6], [-6.4, 6.2], [7.2, -5.4], [-3, 5.4], [4, 5.6]]);
    site.kit('pl-flowers', [-3.4, 7.4], 0, {size: [4, .5, 1.2]});
    household(site);
  },
};

const houseStorage = {
  id: 'house-storage', title: '户用光储', caption: '白天存电，晚上自己用，停电也有电', tall: 9, eye: [.8, .5, 1],
  facts: '屋顶 24 块组件，共 15.6 千瓦。光储一体机挂在墙上，下面的电池存 10 度电，车位旁有一台家用充电桩。',
  modes: [
    {name: '白天 有太阳', light: DAY, text: '光伏先供家里和汽车用，多的存进电池，电池满了再卖给电网。', flows: {pv: 1, bat: .7, home: .6, car: .7, grid: -.5}},
    {name: '晚上', light: NIGHT, text: '电池放电供家里用，不够的部分才从电网买。', flows: {pv: 0, bat: -.8, home: .6, car: .5, grid: .3}},
    {name: '电网停电', light: DUSK, text: '一体机断开电网，用光伏和电池给家里供电。汽车先不充。', flows: {pv: .5, bat: -.6, home: .6, car: 0, grid: 0}},
  ],
  views: [['储能和一体机', [6.9, 1.2, 1.2], 5, [1, .25, .5]], ['充电桩和车位', [10, 1, 4.6], 8, [.5, .4, 1]], ['屋顶组件', [0, 7, 1], 13, [.35, .8, 1]]],
  build(site) {
    site.ground(40, 32);
    site.kit('bd-house-flat', [0, 0], 0, {size: [13, 6.4, 10], colors: {wall: '#e9e4d8'}});
    site.kit('rd-straight', [0, 0, 12.8], 0, {size: [40, .08, 5]}).kit('rd-paving', [10.6, 0, 5], 0, {size: [6, .06, 10.4]}).kit('rd-paving', [0, 0, 8], 0, {size: [2, .06, 4.4]});
    car(site, 'vh-suv', [10.9, .06, 5.4], PI, 4);
    for (const [x, w] of [[-10.6, 18], [16.9, 5.4]]) site.kit('pl-hedge', [x, 9.8], 0, {size: [w, .9, .7]});
    site.kit('yd-wall', [0, -14.6], 0, {size: [39, 1.8, .3]});
    trees(site, 'pl-broad', [[-13.4, -5], [15, -9]]); trees(site, 'pl-pine', [[-15.6, 4], [-11, -11], [17.4, -2]]); trees(site, 'pl-bush', [[-7.6, 5.8], [-5.6, 6.2], [4.2, 6.2], [8, -4.4]]);
    site.kit('pl-flowers', [-3.6, 7.6], 0, {size: [4, .5, 1.2]});
    const racks = [site.rack([.6, 4.5], 9, 1, {y: 6.45, tilt: 12, low: .55}), site.rack([.6, 1.6], 9, 1, {y: 6.45, tilt: 12, low: .55}), site.rack([1.2, -1.3], 6, 1, {y: 6.45, tilt: 12, low: .55})];
    // Everything meets at the east wall, below a duct.
    const wall = 6.55;
    racks.forEach((rack, i) => { const [x, y, z] = rack.end(1); if (i < 2) site.cable('DC', [[x - .2, y, z], [6.1, y, z], [6.1, 6.62, z], [6.1, 6.62, 1.9 + i * .1], [6.1, 7.5, 1.9 + i * .1], [wall + .06, 7.52, 1.9 + i * .1], [wall + .06, 2.2, 1.9 + i * .1], [wall + .22, 1.5, 1.9 + i * .1], [wall + .22, 1.75, 1.85 + i * .08]], {flow: 'pv', radius: .018, bend: .12}); });
    site.draw([wall, 2.3, 1.95], HALF, p => p.box('white', 0, 0, 0, .32, 4.6, .05));
    site.device('INV-HY-010', [wall + .2, 1.75, 1.75], HALF).device('ESS-H-010', [wall + .32, .1, 1.75], HALF); site.draw([wall + .35, 0, 1.75], 0, p => p.box('concrete', 0, 0, 0, .8, .1, 1));
    site.cable('DC', [[wall + .3, 1.76, 1.6], [wall + .3, 1.3, 1.6], [wall + .3, .88, 1.6]], {flow: 'bat', radius: .022, bend: .05});
    wallBox(site, [wall - .04, 1.3, -1.7], HALF, [.6, .9, .2]);
    site.cable('AC', [[wall + .2, 1.76, 1.45], [wall + .2, 1.2, 1.45], [wall + .06, .6, 1.3], [wall + .06, .6, -1.6], [wall + .06, 1.32, -1.6]], {flow: 'ac', radius: .022, bend: .12});
    site.cable('AC', [[wall + .06, 2.18, -1.85], [wall + .06, 2.95, -1.85], [wall + .06, 2.95, -4.3], [wall - .3, 2.95, -4.3]], {flow: 'home', radius: .02, bend: .12});
    // Charging point at the parking space.
    site.draw([8.2, .06, 1.2], 0, p => { p.box('metal', 0, 0, -.08, .14, 1.5, .1); p.box('concrete', 0, 0, 0, .4, .08, .4); }); site.device('AC-B-001', [8.2, 1, 1.24]);
    site.cable('AC', [[wall + .06, 1.32, -1.5], [wall + .06, .3, -1.5], [wall + .5, .1, -1.5], [8.2, .1, -1.5], [8.2, .1, 1.06], [8.2, 1, 1.1]], {flow: 'car', radius: .02, bend: .15});
    site.cable('AC', [[8.24, 1.02, 1.3], [8.3, .5, 1.5], [9, .12, 2.1], [9.7, .5, 3.2], [10, .95, 3.7]], {flow: 'car', radius: .022, bend: .5});
    site.kit('yd-pole', [15, 9.6], .5, {size: [2, 9, .4]}).kit('yd-pole', [-17, 9.6], 0, {size: [2, 9, .4]});
    for (const x of [-.9, .9]) site.wire('AC', [-17 + x, 8.9, 9.6], [15 + x * .9, 8.9, 9.6 - x * .45], {flow: 'net', sag: .02});
    site.wire('AC', [14.2, 8.8, 10], [wall + .1, 5.6, -1.7], {flow: 'grid', sag: .03, radius: .02}).cable('AC', [[wall + .1, 5.6, -1.7], [wall + .06, 5.3, -1.7], [wall + .06, 2.18, -1.7]], {flow: 'grid', radius: .02, bend: .1});
    site.label('光伏组件', -1, 8, 3).label('光储一体机', 7, 2.6, 1.75).label('家用电池', 7.1, .6, 1.75).label('充电桩', 8.2, 2, 1.24).label('配电箱', 6.9, 2.5, -1.7);
  },
};
for (const mode of houseStorage.modes) mode.flows.ac = mode.name.startsWith('白天') ? .8 : mode.flows.bat ? .7 : 0;

const ciStorage = {
  id: 'ci-storage', title: '工商业储能', caption: '电价低时充电，电价高时放电', tall: 11, eye: [.62, .55, 1],
  facts: '4 台 261 度的储能柜，合计 1044 度电，接到厂区配电房的低压母线，和车间共用一台变压器。',
  modes: [
    {name: '低价时段 充电', light: NIGHT, text: '夜里电价低，电网一边供车间，一边给储能柜充电。', flows: {grid: 1, bus: 1, bat: -1, load: .4}},
    {name: '高价时段 放电', light: DAY, text: '白天电价高，储能柜放电给车间用，从电网买的电就少了。', flows: {grid: .3, bus: .3, bat: 1, load: .9}},
  ],
  views: [['储能柜', [8, 1.2, 10], 15, [.35, .4, 1]], ['配电房和变压器', [26, 2, -2], 20, [.5, .45, 1]], ['电缆沟', [14, 0, 5], 16, [.4, .9, .8]]],
  build(site) {
    site.ground(92, 66);
    site.kit('bd-factory-flat', [-16, -14], 0, {size: [50, 9, 26], colors: {trim: '#2f6688', wall: '#e4e7e6'}}).kit('bd-office', [-34, 13], 0, {size: [18, 10.8, 11], floors: 3});
    site.kit('rd-straight', [0, 0, 27], 0, {size: [92, .08, 8]}).kit('rd-paving', [-12, 0, 3.4], 0, {size: [66, .06, 8.6]}).kit('rd-paving', [36, 0, 11], 0, {size: [8, .06, 24]});
    site.kit('bd-power-room', [22, -9], 0, {size: [12, 4.4, 7]});
    site.device('BX-D-1250', [36, .3, -9], 0); site.draw([36, -9], 0, p => p.box('concrete', 0, 0, 0, 6.6, .3, 3.2));
    yard(site, [8, 11.5], 20, 9);
    const xs = row(4, 2.4, 3.3);
    for (const x of xs) { site.draw([x, 11], 0, p => p.box('concrete', 0, 0, 0, 2, .25, 1.6)); site.device('ESS-C-261', [x, .25, 11], 0); }
    site.draw([15.4, 10.9], 0, p => p.box('concrete', 0, 0, 0, 1.3, .25, 1.2)); site.device('MAT-PRIMARY-0001', [15.4, .25, 10.9], 0);
    // The trench runs behind the cabinets, then to the switch room.
    site.channel([[1.6, .08, 9], [18.8, .08, 9]], .7).channel([[18.8, .08, 9], [18.8, .08, -5.2]], .7);
    xs.forEach((x, i) => site.cable('AC', [[x, .3, 10.4], [x, .16, 9], [15.4, .16, 9], [15.4, .3, 10.4]], {flow: 'bat', lane: i - 1.5, space: .12, buried: true, bend: .2}));
    site.cable('AC', [[15.7, .3, 10.4], [15.7, .16, 9], [18.8, .16, 9], [18.8, .16, -5.4]], {flow: 'bat', buried: true, bend: .3});
    site.cable('SIG', [[2.1, .3, 10.4], [2.1, .16, 8.76], [19.05, .16, 8.76], [19.05, .16, -5.4]], {buried: true, bend: .3, flow: 'sig'});
    site.channel([[28.2, .08, -9], [33, .08, -9]], .7); site.cable('AC', [[33.2, .16, -9], [28, .16, -9]], {flow: 'bus', buried: true});
    // The workshop is supplied over a tray along its wall.
    site.channel([[16, 3.6, -9], [9.2, 3.6, -9]], .4, 'tray').channel([[9.3, 3.6, -9], [9.3, 6.4, -9]], .4, 'tray'); for (const lane of [-1, 1]) site.cable('AC', [[15.9, 3.7, -9], [9.4, 3.7, -9], [9.4, 6.4, -9], [8.8, 6.4, -9]], {flow: 'load', lane, space: .08, radius: .035, bend: .3});
    site.kit('yd-pole', [42, -20], 0, {size: [2.4, 12, .4]}); overhead(site, [42, 11.7, -20], [37.5, 3.6, -9.6], {gap: 1.05}); site.kit('yd-pole', [42, -31], 0, {size: [2.4, 12, .4]}); overhead(site, [42, 11.7, -31], [42, 11.7, -20], {gap: 1.05, sag: .02});
    site.kit('vh-truck', [-24, .06, 3.6], HALF, {colors: {body: '#e2e5e6'}}).kit('vh-semi', [-16, .08, 28.7], HALF, {colors: {body: '#365f7d'}}).kit('vh-forklift', [-3, .06, 2.4], -.7);
    car(site, 'vh-sedan', [24, .08, 25.2], -HALF, 0); site.kit('rd-parking', [-14, 0, 15.5], 0, {size: [15, .08, 5.3]}); [-19.9, -14.9, -12.4, -9.9].forEach((x, i) => car(site, i % 2 ? 'vh-suv' : 'vh-sedan', [x + .15, .08, 15.6], PI, i));
    trees(site, 'pl-street', line(10, [-42, 21.5], [8.6, 0]).filter(([x]) => x < 0 || x > 20)); trees(site, 'pl-broad', [[-43, -4], [-43, 4], [28, -26], [20, -26]]); site.kit('pl-hedge', [8, 18.6], 0, {size: [20, .8, .7]});
    row(5, -36, 18).forEach(x => site.kit('yd-lamp', [x, 22.4], -HALF));
    site.label('储能柜 4 台', 6.6, 3, 11).label('并网柜', 15.4, 3, 11).label('配电房', 22, 5.6, -9).label('变压器', 36, 4.2, -9).label('生产车间', -16, 10.6, -4);
  },
};

/** Roofed parking with chargers; returns where the cables enter. */
export function charging(site, [x, z], bays, {pv = true, chargers = 'DC-F-H-120', first = 0} = {}) {
  const w = bays * 5.4 + .6, d = 5.6, h = 3.6;
  site.kit('rd-parking', [x, 0, z + .4], 0, {size: [bays * 5.4, .08, 5.4]}).kit('bd-carport', [x, 0, z], 0, {size: [w, h, d]});
  if (pv) site.roof([x, h * .91 - Math.tan(Math.atan2(h * .18, d - .2)) * 2.4 + .2, z - 2.4], Math.floor((w - .3) / 1.154), 2, {tilt: Math.atan2(h * .18, d - .2) * 180 / PI, turn: PI, lift: .1});
  const ports = [];
  for (let i = 0; i < bays; i++) {
    const cx = x - bays * 2.7 + 5.4 * (i + .5);
    site.draw([cx, 0, z - 2.75], 0, p => { p.box('concrete', 0, 0, 0, 1.7, .22, 1.1); for (const s of [-1, 1]) p.rod('yellow', [s * 1.05, 0, .75], [s * 1.05, .8, .75], .06); });
    site.device(chargers, [cx, .22, z - 2.75]); ports.push([cx, .12, z - 3.2]);
    for (const s of [-1, 1]) {
      if ((i * 2 + (s > 0) + first) % 4 === 3) continue;
      const spot = cx + s * 1.35; car(site, (i + (s > 0)) % 3 ? 'vh-sedan' : 'vh-suv', [spot, .08, z + .65], PI, i * 2 + (s > 0) + first);
      site.cable('DC', [[cx + s * .5, 1.2, z - 2.35], [cx + s * .62, .5, z - 2.2], [cx + s * .85, .3, z - 1.95], [spot - s * .45, .8, z - 1.62]], {flow: 'car', radius: .028, bend: .4});
    }
  }
  return ports;
}

const charge = {
  id: 'charge', title: '光储充电站', caption: '车棚发电，储能调节，给汽车快充', tall: 7, eye: [.55, .6, 1],
  facts: '12 个车位、6 台双枪快充桩。车棚顶上铺光伏，旁边两台储能柜，由一台箱式变电站接入电网。',
  modes: [
    {name: '白天', light: DAY, text: '车棚发的电先给汽车充，储能柜补上高峰时不够的部分，向电网少要电。', flows: {pv: 1, bat: -.5, car: 1, feed: 1, grid: .5}},
    {name: '夜里低价', light: NIGHT, text: '电网一边给车充电，一边把储能柜充满，留到白天用。', flows: {pv: 0, bat: .8, car: .7, feed: .7, grid: 1}},
  ],
  views: [['充电车位', [-6, 1.4, -1], 13, [.35, .3, 1]], ['储能柜和箱变', [18, 1.2, -11], 15, [-.5, .75, .8]], ['车棚屋顶', [-6, 3.4, -2], 20, [.25, 1, .7]]],
  build(site) {
    site.ground(72, 52);
    site.kit('rd-paving', [0, 0, -1.6], 0, {size: [66, .06, 34]}).kit('rd-street', [0, 0, 21.4], 0, {size: [72, .08, 8]});
    for (const x of [-20, 14]) site.kit('rd-paving', [x, 0, 16], 0, {size: [8, .07, 4]});
    const west = charging(site, [-15.4, -2], 3), east = charging(site, [2.6, -2], 3, {first: 2});
    site.kit('bd-mall', [24, 0, 4.4], -HALF, {size: [16, 5, 9], colors: {trim: '#2f7a62'}}); site.label('休息室', 22, 6.2, 4.4);
    site.kit('pl-lawn', [18, 0, -11.8], 0, {size: [21, .1, 9]}); site.kit('rd-gravel', [18, 0, -11.8], 0, {size: [19, .14, 7]});
    site.draw([22.6, -11.6], 0, p => p.box('concrete', 0, 0, 0, 5.6, .35, 3)); site.device('BX-D-0800', [22.6, .35, -11.6]);
    for (const x of [12.6, 15.4]) { site.draw([x, -11.6], 0, p => p.box('concrete', 0, 0, 0, 2, .3, 1.6)); site.device('ESS-C-233', [x, .3, -11.6]); }
    site.draw([18, -11.6], 0, p => p.box('concrete', 0, 0, 0, 1.5, .3, 1)); site.device('INV-C-100', [18, .95, -11.5]); site.draw([18, -11.6], 0, p => { for (const s of [-1, 1]) p.box('metal', s * .4, .3, 0, .07, 1.7, .07); });
    // One trench behind the chargers, and on to the transformer.
    const z = -7.2;
    site.channel([[-22.6, .06, z], [24, .06, z]], 1);
    [...west, ...east].forEach(([x, y, from], i) => site.cable('AC', [[22, .5, -10.4], [22, .16, z], [x, .16, z], [x, .16, from + .2]], {flow: 'feed', lane: 2 - i * .75, space: .15, buried: true, bend: .3}));
    [12.6, 15.4].forEach((x, i) => site.cable('AC', [[22, .5, -10.2], [22, .16, z], [x, .16, z], [x, .4, -11]], {flow: 'bat', lane: -2.6 - i * .5, space: .15, buried: true, bend: .25}));
    // From the roofs down the end posts, then in the trench to the inverter.
    [[-23.2, -4.9], [11, -4.9]].forEach(([x, back], i) => site.cable('DC', [[x + (i ? -.6 : .6), 3.25, back + .6], [x, 3.1, back + .6], [x, .16, back + .6], [x, .16, z], [17.8, .16, z], [17.8, .16, -11], [17.8, .9, -11.4]], {flow: 'pv', lane: 3.2 + i * .5, space: .1, radius: .03, bend: .3}));
    site.cable('AC', [[18.2, .9, -11.4], [18.2, .16, -10.6], [18.2, .16, -9.4], [21.4, .16, -9.4], [21.4, .5, -10.4]], {flow: 'pv', buried: true, bend: .25});
    site.kit('yd-pole', [31, -21], 0, {size: [2.4, 12, .4]}).kit('yd-pole', [2, -21], 0, {size: [2.4, 12, .4]}); overhead(site, [2, 11.7, -21], [31, 11.7, -21], {flow: 'net', gap: 1.05, sag: .02}); overhead(site, [31, 11.7, -21], [23.6, 3.7, -12.2], {gap: 1.05});
    site.kit('pl-lawn', [-4, .06, 9.6], 0, {size: [24, .12, 3.4]}); trees(site, 'pl-bush', line(7, [-14, 9.6], [3.3, 0])); site.kit('pl-flowers', [-4, 12.6], 0, {size: [16, .5, 1.2]});
    car(site, 'vh-suv', [-8, .08, 23.2], HALF, 3); car(site, 'vh-sedan', [24, .08, 19.5], -HALF, 5); site.kit('vh-bus', [-26, .08, 19.5], -HALF, {colors: {body: '#2f7f6b'}}); car(site, 'vh-sedan', [14, .08, 10], 2.7, 6);
    trees(site, 'pl-street', line(9, [-33, 16.2], [3.2, 0]).filter(([x]) => x < -25 || x > -15.5).concat(line(6, [20, 16.2], [2.8, 0]))); trees(site, 'pl-broad', [[-32, -21], [-20, -22], [-8, -21.6], [14, -22]]); site.kit('pl-hedge', [-8, -18.6], 0, {size: [40, .9, .8]});
    row(4, -30, 20).forEach(x => site.kit('yd-lamp', [x, 14.6], -HALF)); site.kit('yd-camera', [-26.5, 4], .8);
    site.label('光伏车棚', -15.4, 4.8, -2).label('快充桩', 2.6, 2.7, -4.6).label('储能柜', 14, 3.5, -11.6).label('光伏逆变器', 18, 2.7, -11.6).label('箱式变电站', 22.9, 4.4, -11.6);
  },
};

/** Step-up station: control building, main transformer, outdoor switchgear, line tower. The collecting cables arrive at [x - 17, z + 4]. */
function substation(site, [x, z], {flow = 'grid', width = 40, depth = 34, y} = {}) {
  const at = (a, b) => y === undefined ? [x + a, z + b] : [x + a, y, z + b], base = y ?? 0;
  site.kit('rd-paving', y === undefined ? [x, 0, z] : [x, y - .05, z], 0, {size: [width, .1, depth]});
  for (const s of [-1, 1]) { site.kit('yd-wall', at(s * width / 2, 0), HALF, {size: [depth, 2.3, .4]}); site.kit('yd-wall', at(s * (width / 4 + 2), depth / 2), 0, {size: [width / 2 - 4, 2.3, .4]}); }
  site.kit('yd-wall', at(0, -depth / 2), 0, {size: [width, 2.3, .4]}).kit('yd-gate', at(0, depth / 2), 0, {size: [8, 1.8, .8]});
  site.kit('bd-power-room', at(-9, 5), 0, {size: [16, 5, 8]}).kit('bd-office', at(10, 8.4), 0, {size: [15, 7.4, 9], floors: 2});
  site.kit('yd-main-transformer', at(-6, -7), 0).kit('yd-switchyard', at(8, -6), HALF, {size: [9, 9, 15]});
  site.kit('yd-tower', at(width / 2 + 11, -6), HALF, {size: [9, 28, 5]});
  // Medium voltage from the switch room to the transformer, high voltage through the yard to the tower.
  site.channel([[x - 9, base + .1, z + 1], [x - 9, base + .1, z - 3.6]], .8);
  for (const lane of [-1, 0, 1]) { site.cable('MV', [[x - 9, base + .18, z + 1.1], [x - 9, base + .18, z - 4.2], [x - 8.4, base + 1.2, z - 4.8]], {flow, lane, space: .22, buried: true}); site.wire('MV', [x - 7.4 + (lane + 1) * 1.19, base + 5.6, z - 5.4], [x + 1, base + 8.8, z - 6 + lane * 2.4], {flow, sag: .02, radius: .03}); site.wire('MV', [x + 15, base + 8.8, z - 6 + lane * 2.4], [x + width / 2 + 11, base + (24 - Math.abs(lane) * 3), z - 6 + lane * 4], {flow, sag: .03, radius: .03}); }
  site.label('开关室', x - 9, base + 6.6, z + 5).label('主变压器', x - 6, base + 7.4, z - 7).label('升压站', x + 8, base + 11, z - 6);
}

export const field = {
  id: 'field', title: '集中式光伏电站', caption: '成片组件发电，升压后送进大电网', tall: 14, eye: [.62, .55, 1],
  facts: '画出其中一个发电单元：18 组支架，936 块组件，共 608 千瓦。组串逆变器挂在支架端头，箱变升到 35 千伏，再进升压站。',
  modes: [
    {name: '晴天', light: DAY, text: '组件发的直流电就近变成交流电，汇到箱变升压，再由升压站送上高压线路。', flows: {pv: 1, ac: 1, grid: 1}},
    {name: '多云', light: DUSK, text: '云遮住太阳时出力跟着下降，流向不变，只是电少了。', flows: {pv: .35, ac: .35, grid: .35}},
  ],
  views: [['组件和逆变器', [-7, 1.5, 10], 16, [.55, .3, 1]], ['箱式变电站', [-4, 1.6, 0], 13, [.5, .45, 1]], ['升压站', [66, 3, -4], 46, [.35, .5, 1]], ['支架背面', [-34, 1.4, 5], 12, [.35, .22, -1]]],
  build(site) {
    site.ground(196, 88);
    const zs = row(6, 33, -11), mid = -4;
    site.kit('rd-gravel', [mid, 0, 4], 0, {size: [6, .08, 76]}).kit('rd-gravel', [12, 0, 41], 0, {size: [160, .08, 5]}).kit('rd-gravel', [38, 0, -4], 0, {size: [5, .08, 84]});
    const west = [], east = [];
    zs.forEach((z, k) => {
      for (const [x, list, side] of [[-60, null, 1], [-24.6, west, 1], [16.4, east, -1]]) {
        const cols = x === -60 ? 26 : 26, rack = site.rack([x, z], cols, 2, {tilt: 22, low: .7});
        if (!list) { // The far table is wired through to the next one.
          for (const lane of [0, 1]) site.cable('DC', [rack.put(rack.wide / 2 - 1, 3.4 + lane * .2, -.16), rack.put(rack.wide / 2 + .3, 3.4 + lane * .2, -.16), [-43.3, .1, z - 3.1 - lane * .2], [-41.2, .1, z - 3.1 - lane * .2], [-39.8, 1.5, z - 3.15 - lane * .2], [-9.6, 2, z - 3.15 - lane * .2]], {flow: 'pv', radius: .03});
          continue;
        }
        const px = x + side * (rack.wide / 2 + .9);
        site.draw([px, z - 3.1], 0, p => { for (const s of [-1, 1]) p.box('metal', s * .42, 0, 0, .08, 2.1, .08); p.box('metal', 0, 1.9, 0, 1, .06, .08); p.box('metal', 0, 1.1, 0, 1, .06, .08); p.box('trim', 0, 2.15, .15, 1.5, .05, .9); });
        site.device('INV-G-320', [px, .82, z - 2.9], 0);
        for (const lane of [0, 1, 2]) site.cable('DC', [rack.put(side * rack.wide * .3, 3.1 + lane * .14, -.18), rack.put(side * rack.wide / 2, 3.1 + lane * .14, -.18), [px - side * .35, 1.2, z - 3 - lane * .12], [px - side * (.2 + lane * .08), .5, z - 2.9], [px - side * (.2 + lane * .08), .84, z - 2.85]], {flow: 'pv', radius: .026, bend: .25});
        list.push([px, z - 2.9]);
      }
    });
    site.draw([mid, -.4], 0, p => p.box('concrete', 0, 0, 0, 8.2, .4, 3.4)); site.device('BX-R-3150', [mid, .4, -.4]);
    site.channel([[mid - 4.6, .08, 31], [mid - 4.6, .08, -25]], .8).channel([[mid + 4.6, .08, 31], [mid + 4.6, .08, -25]], .8);
    for (const [list, side] of [[west, -1], [east, 1]]) list.forEach(([px, z], i) => site.cable('AC', [[px + side * .3, .84, z], [px + side * .3, .16, z], [mid + side * 4.6, .16, z], [mid + side * 4.6, .16, -.4], [mid + side * 3.3, .5, -.4]], {flow: 'ac', lane: (i - 2.5) * (z > 0 ? 1 : 1), space: .12, buried: true, bend: .3}));
    site.channel([[mid, .1, -2.4], [mid, .1, -5]], .7).channel([[mid, .1, -5], [48, .1, -5]], .7);
    for (const lane of [-1, 0, 1]) site.cable('MV', [[mid, .5, -1.8], [mid, .18, -5], [50, .18, -5], [50, .18, 1], [54, .18, 1]], {flow: 'grid', lane, space: .18, buried: true});
    substation(site, [66, -4], {width: 34});
    site.kit('yd-fence', [-30, 42.8], 0, {size: [134, 2, .1]}).kit('yd-fence', [-30, -34], 0, {size: [134, 2, .1]}).kit('yd-fence', [-96.4, 4.4], HALF, {size: [76.8, 2, .1]});
    trees(site, 'pl-broad', [[60, 32], [72, 30], [84, 34], [52, -36], [88, 20]]); trees(site, 'pl-pine', line(9, [-90, -39], [15, 0]));
    row(4, -80, 34).forEach(x => site.kit('yd-camera', [x, 40.5], PI)); car(site, 'vh-suv', [38, .08, 22], 0, 0); site.kit('vh-van', [2, .08, 41], HALF, {colors: {body: '#e8ebec'}});
    site.label('光伏方阵', -30, 5, 15).label('组串逆变器', -8.8, 3.6, 19).label('箱式变电站', mid, 4.8, 0);
  },
};

const bigStorage = {
  id: 'big-storage', title: '集中式储能电站', caption: '给大电网存电，低谷充电、高峰放电', tall: 14, eye: [.62, .6, 1],
  facts: '12 个 5 兆瓦时的储能集装箱，合计约 60 兆瓦时。每两个集装箱配一台变流升压舱，汇到升压站。',
  modes: [
    {name: '充电', light: NIGHT, text: '电网用电少的时候，把富余的电存进集装箱。', flows: {grid: -1, bat: -1, mv: -1}},
    {name: '放电', light: DAY, text: '用电高峰时，集装箱里的电经变流升压舱送回电网。', flows: {grid: 1, bat: 1, mv: 1}},
  ],
  views: [['储能集装箱', [-26, 2, 13], 17, [.4, .4, 1]], ['变流升压舱', [-26, 2, -.5], 17, [.6, .6, 1]], ['升压站', [48, 3, -2], 46, [.35, .5, 1]]],
  build(site) {
    site.ground(156, 80);
    site.kit('rd-gravel', [-26, 0, -1], 0, {size: [86, .1, 62]}).kit('rd-straight', [0, 0, 34.8], 0, {size: [156, .1, 7]}).kit('rd-straight', [19.6, 0, 0], HALF, {size: [62, .17, 5]}).kit('rd-straight', [-26, 0, -1], 0, {size: [84, .16, 5]});
    const units = [-56, -36, -16, 4];
    // Three containers' depth on each side of the middle road; six units in all.
    const spots = [[-52, 15], [-26, 15], [0, 15], [-52, -17], [-26, -17], [0, -17]], routes = [];
    for (const [x, z] of spots) {
      const s = z > 0 ? 1 : -1;
      for (const dx of [-5, 5]) { site.draw([x + dx, z], 0, p => p.box('concrete', 0, 0, 0, 7, .4, 3.4)); site.device('ESS-L-5015', [x + dx, .4, z], s > 0 ? 0 : PI); }
      const bz = z - s * 7;
      site.draw([x, bz], 0, p => p.box('concrete', 0, 0, 0, 8, .4, 3.4)); site.device('BX-R-3150', [x, .4, bz], s > 0 ? 0 : PI);
      site.channel([[x - 5, .12, z - s * 3.4], [x + 5, .12, z - s * 3.4]], .8);
      for (const dx of [-5, 5]) for (const lane of [0, 1]) site.cable('DC', [[x + dx, .45, z - s * 1.4], [x + dx, .2, z - s * 3.4], [x + dx * .25, .2, z - s * 3.4], [x + dx * .25, .5, bz + s * 1.4]], {flow: 'bat', lane: lane ? .8 : -.8, space: .2, buried: true});
      site.draw([x, z], 0, p => { p.box('concrete', 0, 0, 0, .3, 4.4, 5); });
      routes.push([x, bz - s * 1.8, s]);
    }
    for (const s of [1, -1]) site.channel([[-54, .12, -1 + s * 3.8], [17, .12, -1 + s * 3.8]], .8);
    routes.forEach(([x, z, s], i) => site.cable('MV', [[x, .5, z + s * .3], [x, .2, -1 + s * 3.8], [16.4 + (s > 0 ? 0 : .5), .2, -1 + s * 3.8], [16.4 + (s > 0 ? 0 : .5), .2, 3], [33, .22, 3], [33, .22, 5.6]], {flow: 'mv', lane: (i % 3) - 1, space: .2, buried: true}));
    substation(site, [48, 0], {width: 40});
    site.kit('yd-tank', [-70.6, 0, 22], 0, {size: [6, 6, 6]}).kit('bd-power-room', [-70.6, 0, 12], HALF, {size: [7, 4, 5]});
    site.kit('yd-fence', [-29, 30.6], 0, {size: [92, 2.2, .1]}).kit('yd-fence', [-29, -33], 0, {size: [92, 2.2, .1]}).kit('yd-fence', [-75, -1.2], HALF, {size: [63.6, 2.2, .1]});
    row(6, -66, 16).forEach(x => { site.kit('yd-lamp', [x, 2.4], HALF); }); trees(site, 'pl-street', line(11, [-72, 38.8], [14, 0])); trees(site, 'pl-pine', line(8, [-68, -37], [12, 0]));
    site.kit('vh-semi', [-10, .1, 36.4], HALF, {colors: {body: '#a83a32'}}); site.kit('vh-van', [-38, .12, -.2], HALF, {colors: {body: '#eceeee'}}); car(site, 'vh-suv', [56, .1, 14.6], HALF, 1);
    site.label('储能集装箱', -31, 5.4, 15).label('变流升压舱', -26, 4.8, 8).label('消防水罐', -70.6, 7.4, 22);
  },
};

const hill = (x, z) => 62 * Math.exp(-((x + 420) ** 2 + (z + 210) ** 2) / 90000) + 78 * Math.exp(-((x - 120) ** 2 + (z + 330) ** 2) / 120000) + 44 * Math.exp(-((x - 560) ** 2 + (z + 60) ** 2) / 70000)
  + 7 * Math.sin(x / 95) * Math.cos(z / 80) + 2.4 * Math.sin(x / 41 + z / 53);
// The ground is level where the station stands.
const land = (x, z) => { const near = Math.max(Math.abs(x + 330) / 70, Math.abs(z - 330) / 60), t = Math.min(1, Math.max(0, near - 1)); return hill(x, z) * t * t * (3 - 2 * t) + 3 * (1 - t * t * (3 - 2 * t)); };
const wind = {
  id: 'wind', title: '风电场', caption: '山地上的 6 台大风机，汇到一座升压站', tall: 150, eye: [.42, .3, 1],
  facts: '6 台 6 兆瓦风机，共 36 兆瓦，叶轮直径约 165 米。塔底各有一台箱变，电缆沿道路埋地，汇到升压站。',
  modes: [
    {name: '风大', light: DAY, spin: 1, text: '叶轮转动带动发电机，塔底箱变升压后，沿埋地电缆汇到升压站，再送进电网。', flows: {mv: 1, grid: 1}},
    {name: '风小', light: DUSK, spin: .3, text: '风小时转得慢，出力随之下降。', flows: {mv: .35, grid: .35}},
    {name: '没有风', light: DUSK, spin: 0, text: '风机停下等风，场站自己用的电从电网来。', flows: {mv: 0, grid: -.2}},
  ],
  views: [['风机塔底', [-452, 20, -48], 120, [.5, .3, 1]], ['升压站', [-330, 6, 330], 110, [.35, .55, 1]], ['叶轮', [-60, 130, -220], 260, [.4, .08, 1]]],
  unit: 2.6,
  build(site) {
    site.terrain(1640, 1000, land, 110);
    const at = [[-640, -170], [-452, -60], [-60, -230], [150, -80], [430, -180], [640, 40]];
    const spine = [[-330, 262], [-300, 170], [-180, 70], [40, 30], [270, 60], [480, 0], [590, 78]];
    site.track(spine, 16); site.track([[-300, 170], [-420, 60], [-540, -60], [-606, -136]], 13); site.track([[-180, 70], [-120, -60], [-84, -196]], 13); site.track([[270, 60], [340, -50], [400, -148]], 13); site.track([[-330, 262], [-360, 420], [-380, 500]], 16);
    at.forEach(([x, z]) => {
      const y = land(x, z); site.draw([x, y - 1.2, z], 0, p => p.rod('concrete', [0, 0, 0], [0, 1.6, 0], 11, 9, 28)); site.device('WT-L-6000', [x, y + .3, z], .12);
      site.draw([x + 16, z + 12], 0, p => { p.box('gravel', 0, -.6, 0, 34, 1, 24); p.box('concrete', 0, .3, 0, 9, .6, 4); }); site.device('BX-R-3150', [x + 16, land(x + 16, z + 12) + .9, z + 12]);
    });
    const e = {flow: 'mv', lift: 1.6};
    site.under('MV', [[-624, -154], [-600, -128], [-534, -52], [-436, -46]], e).under('MV', [[-436, -46], [-412, 66], [-292, 176], [-322, 268], [-322, 318]], e)
      .under('MV', [[-44, -216], [-76, -192], [-112, -56], [-170, 78], [-292, 182], [-316, 268], [-316, 318]], e).under('MV', [[656, 52], [598, 88], [480, 10], [446, -160]], e).under('MV', [[446, -160], [408, -142], [348, -44], [276, 68], [166, -66]], e).under('MV', [[166, -66], [166, 50], [40, 42], [-172, 88], [-286, 186], [-310, 268], [-310, 318]], e);
    substation(site, [-300, 330], {width: 40, y: 3.4});
    for (const [x, z] of [[-150, 370], [20, 400], [220, 380]]) site.kit('yd-tower', [x, z], HALF, {size: [12, 40, 7]});
    for (const lane of [-1, 0, 1]) { site.wire('MV', [-269, 24, 324 + lane * 4], [-150, land(-150, 370) + 33, 370 + lane * 3], {flow: 'grid', radius: .2}); site.wire('MV', [-150, land(-150, 370) + 33, 370 + lane * 3], [20, land(20, 400) + 33, 400 + lane * 3], {flow: 'grid', radius: .2}); site.wire('MV', [20, land(20, 400) + 33, 400 + lane * 3], [220, land(220, 380) + 33, 380 + lane * 3], {flow: 'grid', radius: .2}); }
    const next = (() => { let seed = 5; return () => (seed = seed * 16807 % 2147483647) / 2147483647; })();
    for (let i = 0, n = 0; n < 230 && i < 2000; i++) { const x = (next() - .5) * 1580, z = (next() - .5) * 940; if (Math.abs(x + 320) < 80 && Math.abs(z - 330) < 70 || at.some(([a, b]) => Math.hypot(x - a, z - b) < 60) || spine.some(([a, b], k) => k && toLine(x, z, spine[k - 1], [a, b]) < 24) || Math.sin(x / 130) + Math.cos(z / 90) < .1) continue; n++; site.kit(n % 3 ? 'pl-pine' : 'pl-broad', [x, z], n, {size: n % 3 ? [9, 18 + n % 2 * 5, 9] : [15, 15, 15]}); }
    site.label('6 兆瓦风机', -452, land(-452, -60) + 195, -60).label('箱变', -436, land(-436, -48) + 16, -48);
  },
};
function toLine(x, z, [a, b], [c, d]) { const t = Math.max(0, Math.min(1, ((x - a) * (c - a) + (z - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2))); return Math.hypot(x - a - t * (c - a), z - b - t * (d - b)); }

/** An industrial park with its own network. The parts decide which microgrid it is. */
export function park(site, {cabinets, bays, inverters = 3, wind: turbines = [], ev = false, diesel = false, centre = false, building = 'factory'} = {}) {
  site.ground(124, 92);
  site.kit('rd-street', [0, 0, 8], 0, {size: [124, .08, 7]}).kit('rd-straight', [10.5, 0, -19.6], HALF, {size: [46, .09, 6]});
  // Building with modules on both slopes.
  const [bw, bh, bd] = building === 'factory' ? [54, 8, 26] : [58, 9, 28], bx = -26, bz = -19;
  site.kit(building === 'factory' ? 'bd-factory-gable' : 'bd-warehouse', [bx, bz], 0, {size: [bw, bh, bd], colors: building === 'factory' ? {trim: '#2e6485'} : {trim: '#2c7a63', wall: '#e6e8e4'}});
  site.kit('rd-paving', [bx, 0, .6], 0, {size: [bw, .06, 7]});
  const rise = bd / 2 * Math.tan(6 * PI / 180), arrays = [];
  for (const side of [0, 1]) for (const s of [-1, 1]) arrays.push(site.roof([bx + s * bw * .245, bh + .2 + rise * .06, bz + (side ? -1 : 1) * (bd / 2 - .8)], Math.floor(bw * .44 / 1.154), 4, {tilt: 6, turn: side ? PI : 0}));
  const wall = bx + bw / 2 + .06;
  site.draw([wall + .06, .9, bz], HALF, p => { for (const y of [.35, 1.25]) p.box('metal', 0, y, 0, 6.6, .07, .06); });
  // Up to eight inverters beside each other.
  const beside = row(inverters, -(inverters - 1) / 2, 1).map(k => k * Math.min(1.8, 14 / inverters));
  beside.forEach(dz => site.device('INV-C-110', [wall + .3, 1.2, bz + dz], HALF));
  // Tray over the ridge end down to the inverters.
  site.channel([[wall - .5, bh + .5, bz + bd / 2 - 1], [wall - .5, bh + rise + .4, bz]], .5, 'tray').channel([[wall - .5, bh + .5, bz - bd / 2 + 1], [wall - .5, bh + rise + .4, bz]], .5, 'tray');
  site.draw([wall + .04, 2.4, bz], HALF, p => { for (const s of [-1, 1]) p.box('metal', s * .3, 0, 0, .05, bh - 1.6, .12); for (let y = .3; y < bh - 1.8; y += .5) p.box('metal', 0, y, 0, .6, .04, .05); });
  [1, -1].forEach(s => beside.forEach((dz, k) => site.cable('DC', [[wall - 2.4, bh + .55, bz + s * (bd / 2 - 1.2)], [wall - .5, bh + .6, bz + s * (bd / 2 - 1.2)], [wall - .5, bh + rise + .55, bz + s * .3], [wall + .14, bh + rise + .3, bz + s * (.06 + k * .24 / inverters)], [wall + .14, 2.6, bz + s * (.06 + k * .24 / inverters)], [wall + .14, 2.45, bz + dz + s * .2], [wall + .3, 2.3, bz + dz + s * .2]], {flow: 'pv', lane: k - (inverters - 1) / 2, space: Math.min(.12, .24 / inverters), radius: .03, bend: .2})));
  // Equipment yard south of the road.
  yard(site, [-24, 27], 56, 20, {gate: 7});
  const trunk = 18.4, room = [-4, 24.4];
  site.kit('bd-power-room', room, 0, {size: [13, 4.4, 7]}); site.label(centre ? '微电网配电房' : '配电房和并离网切换', room[0], 5.8, room[1]);
  site.channel([[-49, .08, trunk], [room[0] - 4, .08, trunk]], 1.1).channel([[room[0] - 4, .08, trunk], [room[0] + 4.6, .08, trunk]], 1.1);
  const enter = (x, lane = 0) => [[x + lane * .16, .16, trunk], [x + lane * .16, .2, room[1] - 3.6]];
  const xs = row(cabinets ?? (centre ? 5 : 4), -46, 3.4);
  xs.forEach((x, i) => { site.draw([x, 22.6], 0, p => p.box('concrete', 0, 0, 0, 2.1, .25, 1.6)); site.device('ESS-C-261', [x, .25, 22.6]); site.cable('AC', [[x, .3, 22], [x, .16, trunk - .24 + i * .12], [room[0] - 4.3 + i * .14, .16, trunk - .24 + i * .12], [room[0] - 4.3 + i * .14, .2, room[1] - 3.5]], {flow: 'bat', buried: true, bend: .2}); });
  site.label('储能柜', xs[1] + 1.7, 3.3, 22.6);
  const ix = xs.at(-1) + 5; site.draw([ix, 22.6], 0, p => p.box('concrete', 0, 0, 0, 2.6, .25, 1.6)); site.device('INV-OFF-250', [ix, .25, 22.6]); site.label('离网变流器', ix, 3.9, 22.6);
  site.cable('AC', [[ix, .3, 22.1], [ix, .16, trunk + .36], [room[0] - 3.4, .16, trunk + .36], [room[0] - 3.4, .2, room[1] - 3.5]], {flow: 'form', buried: true, bend: .2});
  // Solar output: down the wall, under the road, into the trench.
  site.channel([[wall + .9, .06, bz + 2.6], [wall + .9, .06, 3.4]], .6);
  beside.forEach((dz, i) => site.cable('AC', [[wall + .3, 1.2, bz + dz + .2], [wall + .3, .2, bz + dz + .2], [wall + .9, .16, bz + dz + .2], [wall + .9, .16, 4], [wall + .9, .16, trunk], [wall + .9, .2, room[1] - 3.5]].map((point, k) => k > 1 ? [point[0] + (i - (inverters - 1) / 2) * .42 / inverters, point[1], point[2]] : point), {flow: 'pvac', buried: true, bend: .25}));
  // Supply of the building and of the offices.
  site.cable('AC', [[-6.6, .2, room[1] - 3.5], [-6.6, .16, 12.4], [-6.6, .16, -5.9]], {flow: 'load', buried: true, bend: .3});
  const office = [36, -21]; site.kit(centre ? 'bd-office' : building === 'factory' ? 'bd-office' : 'bd-school', office, 0, {size: centre ? [32, 18, 15] : building === 'factory' ? [30, 14.4, 13] : [36, 14.4, 12], ...(centre ? {floors: 5} : {}), colors: {wall: '#e7e8e6'}});
  site.label(centre ? '能源调度中心' : '办公楼', office[0], centre ? 20.4 : 17, office[1]);
  site.cable('AC', [[.6, .2, room[1] - 3.5], [.6, .16, 13.4], [36, .16, 13.4], [36, .16, 3], [36, .16, -13.6]], {flow: 'load', buried: true, bend: .4});
  site.channel([[.6, .08, 13.4], [36, .08, 13.4]], .7);
  // Grid side.
  site.draw([13, 25], 0, p => p.box('concrete', 0, 0, 0, 6.6, .35, 3.2)); site.device('BX-D-1250', [13, .35, 25]); site.channel([[2.6, .08, 25], [10, .08, 25]], .7);
  for (const lane of [-1, 1]) site.cable('AC', [[10, .3, 25], [9, .16, 25], [2.4, .2, 25]], {flow: 'grid', lane, space: .14, buried: true});
  site.kit('yd-pole', [20, 38], 0, {size: [2.4, 12, .4]}).kit('yd-pole', [54, 38], 0, {size: [2.4, 12, .4]}); overhead(site, [54, 11.7, 38], [20, 11.7, 38], {gap: 1.05, sag: .02}); overhead(site, [20, 11.7, 38], [14.4, 3.7, 25.6], {gap: 1.05}); site.label('公共电网', 20, 13.4, 38);
  if (ev) {
    const at = [38, 24], ports = charging(site, at, bays ?? (centre ? 4 : 3)); site.kit('rd-paving', [at[0], 0, 32.6], 0, {size: [28, .06, 10]}).kit('rd-paving', [54.6, 0, 21], 0, {size: [5, .06, 19]});
    site.channel([[1.4, .08, 17.6], [at[0] + 10, .08, 17.6]], .7);
    ports.forEach(([x, y, z], i) => site.cable('AC', [[1.2 + i * .14, .2, room[1] - 3.5], [1.2 + i * .14, .16, 17.8 - i * .13], [x, .16, 17.8 - i * .13], [x, y + .04, z + .2]], {flow: 'evac', buried: true, bend: .25})); site.label('充电车位', at[0], 5, at[1]);
  } else site.kit('rd-parking', [40, 0, 18], 0, {size: [20, .08, 5.3]}), [0, 1, 3, 4, 6].forEach(i => car(site, i % 2 ? 'vh-suv' : 'vh-sedan', [31.25 + i * 2.5, .08, 18], PI, i));
  if (diesel) {
    site.draw([-26, 31.6], 0, p => { p.box('concrete', 0, 0, 0, 5.4, .25, 3); for (const x of [-2.5, 2.5]) for (const z of [-1.3, 1.3]) p.box('metal', x, .25, z, .12, 3.9, .12); p.box('trim', 0, 4.15, 0, 6, .12, 3.6); });
    site.device('DG-500-B', [-26, .25, 31.6]); site.label('柴油发电机', -26, 5.4, 31.6);
    site.channel([[-23, .08, 31.6], [-11.8, .08, 31.6]], .6).channel([[-11.8, .08, 31.6], [-11.8, .08, 25]], .6); site.cable('AC', [[-24.4, .4, 31.6], [-11.8, .16, 31.6], [-11.8, .16, 25], [-10.4, .2, 25]], {flow: 'diesel', buried: true});
  }
  turbines.forEach(([x, z], i) => {
    site.draw([x, z], 0, p => p.box('concrete', 0, 0, 0, 3.4, .3, 3.4)); site.device('WT-S-050', [x, .3, z], .1); if (!i) site.label('风机', x, 31, z);
    site.draw([x + 2.6, z + .6], 0, p => p.box('concrete', 0, 0, 0, 1.2, .25, 1)); site.device('MAT-PRIMARY-0001', [x + 2.6, .25, z + .6]);
    site.cable('AC', [[x + .6, .35, z], [x + 2.2, .3, z]], {flow: 'wind', buried: true});
    const out = [x + 2.8, .16, z + 1.4];
    site.cable('AC', x < 10 ? [[x + 2.8, .3, z + 1], out, [x + 2.8, .16, -36.4 - i * .3], [5.4 + i * .3, .16, -36.4 - i * .3], [5.4 + i * .3, .16, 13], [-1.4 + i * .3, .16, 15.6], [-1.4 + i * .3, .2, room[1] - 3.5]] : [[x + 2.8, .3, z + 1], out, [x + 2.8, .16, -35.4 + i * .3], [5.4 + i * .3, .16, -35.4 + i * .3], [5.4 + i * .3, .16, 13], [-1.4 + i * .3, .16, 15.6], [-1.4 + i * .3, .2, room[1] - 3.5]], {flow: 'wind', buried: true, bend: .5});
  });
  if (centre) {
    // The dispatch centre talks to every part.
    const home = [30, .16, -13.4], s = {flow: 'sig', buried: true, bend: .4};
    site.cable('SIG', [home, [30, .16, 4], [30, .16, 14.2], [-.4, .16, 14.2], [-.4, .2, room[1] - 3.5]], s).cable('SIG', [[-.6, .16, 14.5], [-.6, .16, trunk - .5], [xs[0] + .4, .16, trunk - .5], [xs[0] + .4, .3, 22]], s)
      .cable('SIG', [[30.4, .16, 14.2], [30.4, .16, 17.1], [45, .16, 17.1], [45, .16, 20.6]], s).cable('SIG', [[29.4, .16, -13.4], [29.4, .16, -10], [wall + 1.8, .16, -10], [wall + 1.8, .16, bz + 1.8], [wall + .4, 1.2, bz + 1.8]], s);
    site.kit('yd-camera', [-50, 35], .7).kit('yd-camera', [16, 15.6], PI);
    site.draw([office[0], 18, office[1]], 0, p => { p.box('dark', 0, 1.4, 7.4, 14, 2.6, .25); p.box('led', -4.5, 1.9, 7.55, 3, 1.6, .06); p.box('blue', 0, 1.9, 7.55, 4, 1.6, .06); p.box('orange', 4.6, 1.9, 7.55, 3, 1.6, .06); });
  }
  trees(site, 'pl-street', [...line(7, [-57, 13.6], [7.6, 0]), ...line(5, [15.8, 2.6], [9.6, 0])]); trees(site, 'pl-broad', [[-58, -10], [-58, -26], [57, -8], [57, -34], [20, -36], [26, 38], [-56, 41]]); trees(site, 'pl-bush', [[22, -12], [25, -12.4], [47, -12], [50, -12.4], [20, 30], [6.4, 29.4]]);
  site.kit('pl-flowers', [27, -10.6], 0, {size: [7, .5, 1.4]}).kit('pl-flowers', [45, -10.6], 0, {size: [7, .5, 1.4]}); row(6, -52, 21).forEach(x => site.kit('yd-lamp', [x, 12.9], -HALF));
  car(site, 'vh-sedan', [22, .08, 6.2], -HALF, 3); car(site, 'vh-suv', [-8, .08, 9.8], HALF, 0); site.kit('vh-truck', [-33, .06, .4], HALF, {colors: {body: '#e6e9ea'}}).kit('vh-forklift', [-20, .06, .2], .5);
}
const parkViews = [['储能和配电房', [-22, 2, 23], 36, [.3, .5, 1]], ['屋顶光伏和逆变器', [0, 5, -18], 24, [1, .55, .5]]];
const sunny = {pv: 1, pvac: 1, load: .8, sig: .5}, dark = {pv: 0, pvac: 0, load: .6, sig: .5};

const gridSolar = {
  id: 'grid-solar', title: '光储充微电网', caption: '厂房屋顶光伏、储能和充电车位连成一张小电网', tall: 14, eye: [.6, .55, 1], views: [...parkViews, ['充电车位', [38, 1.6, 24], 20, [.35, .35, 1]]],
  facts: '厂房两面坡都铺光伏，4 台储能柜，6 个充电车位。平时和电网连着，电网停电时自己组成小电网。',
  modes: [
    {name: '白天 有太阳', light: DAY, text: '光伏先供厂房、办公楼和汽车，多的存进储能，再多才卖给电网。', flows: {...sunny, bat: -.7, form: 0, evac: .8, car: .8, grid: -.3}},
    {name: '晚上', light: NIGHT, text: '储能先放电，不够的从电网补。', flows: {...dark, bat: .8, form: 0, evac: .6, car: .6, grid: .5}},
    {name: '电网停电', light: DUSK, text: '切换开关断开电网，离网变流器撑起小电网，光伏和储能继续供电，充电桩先停。', flows: {...sunny, pv: .5, pvac: .5, load: .5, bat: .7, form: .8, evac: 0, car: 0, grid: 0}},
  ],
  build(site) { park(site, {ev: true}); },
};
const gridWind = {
  id: 'grid-wind', title: '风光储微电网', caption: '白天靠光，夜里靠风，储能补空缺', tall: 30, eye: [.6, .5, 1], views: [...parkViews, ['风机', [-20, 14, -38], 44, [.3, .25, 1]]],
  facts: '3 台 50 千瓦风机、仓库屋顶光伏和 4 台储能柜。风和光常常错开，合起来出力更平稳。',
  modes: [
    {name: '白天 有太阳', light: DAY, spin: .5, text: '光伏是主力，风机也在发，多的存进储能。', flows: {...sunny, wind: .4, bat: -.8, form: 0, grid: -.4}},
    {name: '夜里 有风', light: NIGHT, spin: 1, text: '没有太阳，风机接着发电，储能补足，向电网买得很少。', flows: {...dark, wind: 1, bat: .5, form: 0, grid: .2}},
    {name: '电网停电', light: DUSK, spin: .8, text: '断开电网，离网变流器撑起小电网，风、光、储一起供电。', flows: {...sunny, pv: .4, pvac: .4, wind: .8, load: .6, bat: .5, form: .8, grid: 0}},
  ],
  build(site) { park(site, {wind: [[-48, -39], [-20, -40], [48, -39]], building: 'warehouse'}); },
};
const smart = {
  id: 'smart', title: '智能微电网', caption: '风、光、储、充、柴由调度中心统一安排', tall: 30, eye: [.6, .55, 1], views: [...parkViews, ['能源调度中心', [36, 9, -20], 36, [.3, .35, 1]], ['柴油发电机', [-26, 2, 31], 14, [.4, .4, 1]], ['充电车位', [38, 1.6, 24], 24, [.35, .35, 1]]],
  facts: '调度中心随时知道每台设备的情况，按天气、电价和用电安排谁发电、谁充电。柴油发电机只在最后备用。',
  modes: [
    {name: '晴天 省钱', light: DAY, spin: .5, text: '风和光先用，储能存起多余的电，电价高时少买电，还能卖一点。', flows: {...sunny, wind: .5, bat: -.7, form: 0, evac: .8, car: .8, diesel: 0, grid: -.3}},
    {name: '夜里 低价', light: NIGHT, spin: .8, text: '电价低，调度中心安排储能充电、汽车充电，为第二天做准备。', flows: {...dark, wind: .8, bat: -.8, form: 0, evac: .9, car: .9, diesel: 0, grid: 1}},
    {name: '电网停电', light: DUSK, spin: .6, text: '断开电网自己运行，先保重要用电，充电桩暂停。', flows: {...sunny, pv: .4, pvac: .4, wind: .6, load: .5, bat: .6, form: .8, evac: 0, car: 0, diesel: 0, grid: 0}},
    {name: '停电又没风没光', light: NIGHT, spin: 0, text: '储能快用完时，柴油发电机自动启动，一边供电一边给储能补电。', flows: {...dark, wind: 0, load: .5, bat: -.3, form: 0, evac: 0, car: 0, diesel: 1, grid: 0}},
  ],
  build(site) { park(site, {wind: [[-48, -39], [-20, -40], [52, -39]], ev: true, diesel: true, centre: true}); },
};

const island = {
  id: 'island', title: '离网微电网（海岛）', caption: '没有大电网，全靠自己发电', tall: 22, eye: [.55, .55, 1],
  facts: '岛上 5 户人家和一座储水罐。36 千瓦光伏、2 台 20 千瓦风机、2 台储能柜，柴油发电机做后备。',
  modes: [
    {name: '白天 有太阳', light: DAY, spin: .5, text: '光伏和风机供全岛用电，多的存进储能柜。', flows: {pv: 1, wind: .5, bat: -.8, load: .7, diesel: 0, out: -.8}},
    {name: '晚上', light: NIGHT, spin: .6, text: '储能柜放电，风机帮一把，家家有灯。', flows: {pv: 0, wind: .6, bat: .8, load: .7, diesel: 0, out: .8}},
    {name: '连续阴天', light: DUSK, spin: 0, text: '光和风都不够，储能也快空了，柴油发电机启动，给全岛供电并给储能补电。', flows: {pv: .1, wind: 0, bat: -.4, load: .7, diesel: 1, out: -.4}},
  ],
  views: [['储能和变流器', [-6, 1.6, 5], 16, [.35, .4, 1]], ['光伏方阵', [-24, 2, 8], 24, [.4, .5, 1]], ['村庄', [22, 3, -2], 32, [.4, .45, 1]]],
  build(site) {
    site.width = 112; site.depth = 84;
    const blob = (rx, rz, seed) => { const shape = new T.Shape(); for (let i = 0; i <= 72; i++) { const a = i / 72 * PI * 2, r = 1 + .05 * Math.sin(3 * a + seed) + .035 * Math.sin(5 * a + seed * 2); shape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * rx * r, Math.sin(a) * rz * r); } return shape; };
    const lay = (look, shape, y, depth) => { const geometry = new T.ExtrudeGeometry(shape, {depth, bevelEnabled: false}); geometry.rotateX(-HALF); site.parts.add(look, geometry, new T.Matrix4().makeTranslation(0, y, 0)); };
    site.parts.box('water', 0, -1.6, 0, 112, .9, 84); lay('sand', blob(50, 36, 1), -1.4, 1.05); lay('soil', blob(47.4, 33.4, 1), -.7, .5); lay('grass', blob(47, 33, 1), -.5, .5);
    const base = [-6, 4];
    site.kit('rd-paving', [base[0], 0, base[1]], 0, {size: [25, .08, 12]});
    site.kit('bd-power-room', [2.4, 0, 1.6], 0, {size: [7, 3.8, 5]}); site.label('配电房', 2.4, 5, 1.6);
    for (const x of [-15.6, -12.6]) { site.draw([x, 3.4], 0, p => p.box('concrete', 0, 0, 0, 2, .3, 1.6)); site.device('ESS-C-233', [x, .3, 3.4]); } site.label('储能柜', -14, 3.5, 3.4);
    site.draw([-8.6, 3.4], 0, p => p.box('concrete', 0, 0, 0, 2, .3, 1.4)); site.device('INV-OFF-100', [-8.6, .3, 3.4]); site.label('离网变流器', -8.6, 3.6, 3.4);
    site.draw([-5, 3.4], 0, p => p.box('concrete', 0, 0, 0, 3.4, .25, 2)); site.device('DG-100-B', [-5, .25, 3.4]); site.draw([-5, 3.4], 0, p => { for (const x of [-1.7, 1.7]) for (const z of [-1, 1]) p.box('metal', x, 0, z, .1, 3.2, .1); p.box('trim', 0, 3.2, 0, 4, .1, 2.6); }); site.label('柴油发电机', -5, 4.3, 3.4);
    const trunk = -.6; site.channel([[-30, .08, trunk], [-1.8, .08, trunk]], .9);
    [-15.6, -12.6].forEach((x, i) => site.cable('DC', [[x, .35, 2.8], [x, .16, trunk + .2 + i * .14], [-8.9 + i * .3, .16, trunk + .2 + i * .14], [-8.9 + i * .3, .35, 2.9]], {flow: 'bat', buried: true, bend: .2}));
    site.cable('AC', [[-8.2, .35, 2.9], [-8.2, .16, trunk + .2], [-1.2, .16, trunk + .2], [-1, .2, 1]], {flow: 'out', buried: true, bend: .25}); site.cable('AC', [[-4.4, .35, 2.5], [-4.4, .16, trunk + .36], [-1.2, .16, trunk + .36], [-1, .2, 1.4]], {flow: 'diesel', buried: true, bend: .25});
    // Two rows of modules, two string inverters.
    [13.4, 7.2].forEach((z, i) => { const rack = site.rack([-27.6, z], 14, 2, {tilt: 15, low: .9}), x = -18.6; site.draw([x, z - 2.9], 0, p => { for (const s of [-1, 1]) p.box('metal', s * .3, 0, 0, .07, 1.9, .07); p.box('trim', 0, 1.95, .1, 1.1, .05, .7); }); site.device('INV-C-050', [x, .9, z - 2.75]);
      for (const lane of [0, 1]) site.cable('DC', [rack.put(rack.wide * .3, 3.1 + lane * .15, -.17), rack.put(rack.wide / 2, 3.1 + lane * .15, -.17), [x - .3, 1.2, z - 2.9], [x - .2 + lane * .1, .6, z - 2.8], [x - .2 + lane * .1, .92, z - 2.75]], {flow: 'pv', radius: .026, bend: .2});
      site.cable('AC', [[x + .15, .92, z - 2.75], [x + .15, .14, z - 2.75], [-17.6 + i * .16, .14, z - 2.75], [-17.6 + i * .16, .16, trunk - .1 - i * .14], [-1.2, .16, trunk - .1 - i * .14], [-1, .2, .4 - i * .2]], {flow: 'pv', buried: true, bend: .25}); });
    site.label('光伏方阵', -27, 4.6, 12);
    [[-30, -14], [-14, -20]].forEach(([x, z], i) => { site.draw([x, z], 0, p => p.box('concrete', 0, 0, 0, 2.4, .3, 2.4)); site.device('WT-S-020', [x, .3, z], .15); site.cable('AC', [[x + .4, .35, z + .4], [x + .4, .14, z + 1.6], [x + .4, .16, trunk - .4], [-1.2, .16, trunk - .4], [-1, .2, .1]], {flow: 'wind', lane: i * -.6, buried: true, bend: .4}); }); site.label('风机', -14, 23, -20);
    // The village: poles along the lane, a drop to every house.
    site.kit('rd-paving', [21, 0, 3.4], 0, {size: [36, .06, 3.4]});
    const homes = [[12, -6, 'bd-house-gable', '#e9dcc4'], [26, -7, 'bd-house-flat', '#e6e3da'], [37, -4, 'bd-house-gable', '#dfe5e2'], [14, 13, 'bd-house-gable', '#e3e6e8'], [27, 14, 'bd-house-gable', '#ecdcc8']];
    homes.forEach(([x, z, id, wall], i) => site.kit(id, [x, z], z > 0 ? PI : 0, {size: [9, 5.6, 7.4], floors: 2, colors: {wall, ...(id === 'bd-house-gable' ? {roof: ['#a5583f', '#6f8794', '#a5583f'][i % 3]} : {})}}));
    const poles = [8, 20, 32].map(x => [x, 6.2]); poles.forEach(at => site.kit('yd-pole', at, HALF, {size: [1.8, 8, .4]}));
    for (const s of [-.8, .8]) { site.wire('AC', [5.6, 3.6, 2.2], [8, 7.9, 6.2 + s], {flow: 'load', radius: .025}); for (let i = 1; i < 3; i++) site.wire('AC', [poles[i - 1][0], 7.9, 6.2 + s], [poles[i][0], 7.9, 6.2 + s], {flow: 'load', radius: .025}); }
    homes.forEach(([x, z]) => { const pole = poles.reduce((a, b) => Math.abs(a[0] - x) <= Math.abs(b[0] - x) ? a : b); site.wire('AC', [pole[0], 7.6, 6.2 + Math.sign(z) * .8], [x + (z > 0 ? 2 : 2), 5.3, z + (z > 0 ? -3.8 : 3.8)], {flow: 'load', radius: .02}); });
    site.kit('yd-tank', [38, 0, 9], 0, {size: [4, 4.6, 4]});
    trees(site, 'pl-palm', [[-41, 6], [-38, 17], [-24, 25], [-8, 27], [6, 27], [38, 18], [43, 2], [34, -18], [18, -24], [2, -27], [-34, -20], [-42, -8], [20, 24]]); trees(site, 'pl-bush', [[-20, 20], [8, 18], [32, -13], [6, -14], [-24, -8], [-38, -2], [0, -18]]); trees(site, 'pl-broad', [[3, -10], [20, -14], [-22, -24]], [5, 6, 5]);
    site.kit('vh-van', [16, .06, 3.4], HALF, {colors: {body: '#dfe4e4'}});
    // A pier.
    site.draw([44, 0, 16], -.6, p => { p.box('timber', 7, -.25, 0, 16, .16, 2.4); for (const x of [1, 5, 9, 13]) for (const z of [-1, 1]) p.rod('timber', [x, -1.6, z], [x, .5, z], .13); });
  },
};

/** Floor of a display, with a plinth for what stands on it. */
const plinth = (site, [x, z], w, d, h = .12) => site.draw([x, z], 0, p => { p.box('concrete', 0, 0, 0, w, h, d); p.box('trim', 0, h, 0, w - .06, .01, d - .06); });

const cabinet = {
  id: 'cabinet', title: '储能柜内部', caption: '同一台储能柜，左边是外观，右边打开看里面', tall: 2.6, eye: [.16, .24, 1], fine: true,
  facts: '一台 233 度的液冷储能柜。电池包一层层叠着，上面是控制和变流，侧面是散热。',
  modes: [
    {name: '整体看一看', light: DAY, text: '电池存的是直流电，厂里用的是交流电，中间靠变流器来回转换。', flows: {dc: 1, ac: 1, sig: .5}},
    {name: '1 电池包：存电', light: DAY, text: '四个电池包串在一起，电压一级级加上去。柜子能存多少度电，看的就是它们。', flows: {dc: 1}, parts: ['p0', 'p1', 'p2', 'p3'], view: [[1.77, .66, 0], 2, [.35, .2, 1]]},
    {name: '2 机架控制：把关', light: DAY, text: '电池的电先经过这里。发现过流、过热或电压不对，它会马上断开电池。', flows: {dc: 1, sig: .5}, parts: ['rc'], view: [[1.77, 1.37, 0], 1.5, [.35, .2, 1]]},
    {name: '3 变流器：换电', light: DAY, text: '放电时把直流变成交流，充电时反过来。它决定这台柜子一次能出多大的力。', flows: {dc: 1, ac: 1}, parts: ['pcs', 'q', 'grid'], view: [[1.5, 1.6, 0], 1.7, [.35, .15, 1]]},
    {name: '4 液冷：管温度', light: DAY, text: '冷却液流过每个电池包，把热量带到侧面的散热器吹走。温度均匀，电池更耐用。', flows: {}, parts: ['tm', 'W3', 'W4', 'W7', 'W8', 'W11', 'W12', 'W14', 'W15', 'W0', 'W1'], view: [[1.1, 1, 0], 2.4, [-.3, .2, 1]]},
    {name: '5 监控：看数据', light: DAY, text: '每个电池包的电压和温度都汇到这里，再传给能量管理系统。有异常会先报警。', flows: {sig: 1}, parts: ['log', 'rc', 'W5', 'W9', 'W13', 'W16', 'W23'], view: [[1.45, .9, 0], 2.1, [.3, .2, 1]]},
  ],
  views: [['看里面', [1.45, 1.05, 0], 2.7, [.2, .15, 1]], ['看外面', [-1.5, 1.05, 0], 2.7, [.4, .2, 1]]],
  build(site) {
    site.ground(6.8, 3.2, 'pave', .12);
    plinth(site, [-1.5, -.2], 1.7, 1.4); plinth(site, [1.35, -.2], 2.3, 1.4);
    site.device('ESS-C-233', [-1.5, .13, -.25]).device('ESS-C-233-INSIDE', [1.6, .13, .1], 0, 0, {names: {tm: '液冷温控', rc: '机架控制', pcs: '变流器', q: '交流开关'}});
    const x = 1.6, y = .13, z = .18;
    // Along the wires of the cabinet: from pack to pack, up to the control, through the converter and down to the grid side.
    site.cable('DC', [[x + .08, y + .2, z], [x + .02, y + .5, z + .03], [x + .08, y + .8, z], [x + .02, y + 1.1, z + .03], [x + .04, y + 1.4, z], [x + .32, y + 1.4, z + .02], [x + .3, y + 1.64, z]], {flow: 'dc', radius: .008, bend: .08, inside: true});
    site.cable('AC', [[x - .1, y + 1.62, z], [x - .3, y + 1.82, z + .03], [x - .47, y + 1.82, z], [x - .47, y + 1.6, z + .02], [x - .4, y + 1.2, z], [x - .4, y + .12, z], [x - .4, .03, z + .5]], {flow: 'ac', radius: .012, bend: .1, inside: true});
    site.cable('AC', [[x - .4, .03, z + .5], [3.2, .03, z + .5], [3.2, .4, -.2]], {flow: 'ac', radius: .012, bend: .1});
    site.cable('SIG', [[x + .42, y + .22, z], [x + .42, y + .8, z + .02], [x + .42, y + 1.36, z], [x + .1, y + 1.5, z + .05], [x - .42, y + 1.3, z + .04], [x - .5, y + .44, z + .02]], {flow: 'sig', radius: .006, bend: .08, inside: true});
    wallBox(site, [3.2, .35, -.3], 0, [.5, .8, .2]); site.draw([3.2, -.3], 0, p => { for (const s of [-1, 1]) p.box('metal', s * .2, 0, .05, .05, .4, .05); });
    site.label('外观', -1.5, 2.5, .2).label('厂区配电', 3.2, 1.35, -.2);
  },
};

const fastCharge = {
  id: 'charging', title: '充电桩和汽车', caption: '电网的交流电，怎样变成汽车电池里的直流电', tall: 2.6, eye: [.24, .42, 1], fine: true,
  facts: '一台 120 千瓦双枪快充桩和一辆电动轿车。车身画成半透明，能看到底部的电池。',
  modes: [
    {name: '1 插枪：先对暗号', light: DAY, text: '插上枪以后，桩和车先通信：车说自己能收多大电压、多大电流，桩确认安全才合闸。', flows: {sig: 1}, parts: ['com', 'ctrl', 'gun']},
    {name: '2 快充：直流直接进电池', light: DAY, text: '桩里先把交流电变成直流电，再按汽车要求的电压和电流送进电池，所以快。', flows: {ac: 1, dc: 1, sig: .4}, parts: ['in', 'q', 'pfc', 'iso', 'bus', 'measure', 'k', 'gun', ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(i => 'W' + i)]},
    {name: '3 快充满：慢慢收尾', light: DAY, text: '电量到八成左右，车会要求把电流降下来，保护电池。所以最后两成要等得久一些。', flows: {ac: .3, dc: .3, sig: .4}, parts: ['ctrl', 'com', 'iso']},
    {name: '4 看桩里面', light: DAY, text: '从下往上看左边一列：进线、开关、整流、隔离变换；右边一列：母排、计量、接触器，最后到充电枪。', flows: {ac: 1, dc: 1}, view: [[-4.3, .82, 0], 1.9, [.12, .12, 1]]},
  ],
  views: [['桩里面', [-4.3, .82, 0], 1.9, [.12, .12, 1]], ['充电枪和接口', [-1.3, .9, 1], 3, [-.1, .35, 1]], ['车底电池', [1, .4, .4], 4.6, [.5, .6, 1]]],
  build(site) {
    site.ground(12.6, 5.8, 'pave', .16);
    site.kit('rd-parking', [.9, 0, .5], HALF, {size: [2.6, .04, 5.6]});
    plinth(site, [-4.3, -.1], 1.3, .8, .14); plinth(site, [-2.5, -.35], 1.5, 1, .14);
    site.device('DC-F-H-120-INSIDE', [-4.3, .15, .1]).device('DC-F-H-120', [-2.5, .15, -.35]);
    // The car with its battery under the floor, front to the right.
    site.kit('vh-sedan', [.95, .04, .5], HALF, {colors: {body: '#7fa9bf'}, see: .3});
    site.draw([.95, .26, .5], 0, p => { p.box('metal', .02, 0, 0, 2.2, .05, 1.36); for (let i = 0; i < 5; i++) for (const s of [-1, 1]) p.box('green', -.84 + i * .43, .05, s * .33, .4, .11, .62); p.box('orange', 1.5, .1, 0, .34, .26, .5); p.box('orange', -1.62, .1, .42, .16, .18, .3); });
    const port = [-.98, .86, 1.36];
    site.draw([port[0], port[1] - .07, port[2] - .06], 0, p => p.box('dark', 0, 0, 0, .16, .15, .1));
    site.cable('DC', [[-2.02, 1.2, .02], [-1.9, .7, .5], [-1.75, .22, 1.2], [-1.4, .3, 1.75], [-1.05, .75, 1.7], port], {flow: 'dc', radius: .022, bend: .4});
    site.cable('DC', [[port[0], port[1], 1.3], [-.9, .6, 1], [-.66, .42, .9], [-.3, .42, .83]], {flow: 'dc', radius: .02, bend: .15});
    site.cable('SIG', [[-2.06, 1.24, .06], [-1.94, .74, .56], [-1.79, .26, 1.27], [-1.42, .35, 1.83], [-1.03, .82, 1.76], [port[0], .92, 1.4]], {flow: 'sig', radius: .008, bend: .4});
    // Supply from the distribution box behind.
    wallBox(site, [-5.9, .5, -1.4], 0, [.7, 1, .25]); site.draw([-5.9, -1.4], 0, p => { for (const s of [-1, 1]) p.box('metal', s * .28, 0, .05, .05, .55, .05); });
    site.cable('AC', [[-5.9, .52, -1.25], [-5.9, .05, -1.25], [-2.5, .05, -1.25], [-2.5, .3, -.8]], {flow: 'ac', radius: .02, bend: .15});
    // Inside: up the left column and down the right one.
    const x = -4.3, y = .15, z = .24;
    site.cable('AC', [[x - .23, y + .13, z], [x - .23, y + .36, z + .03], [x - .23, y + .58, z]], {flow: 'ac', radius: .008, bend: .05, inside: true});
    site.cable('DC', [[x - .23, y + .6, z], [x - .23, y + .82, z + .03], [x + .22, y + .84, z], [x + .22, y + .61, z + .03], [x + .22, y + .37, z], [x + .22, y + .14, z]], {flow: 'dc', radius: .008, bend: .06, inside: true});
    trees(site, 'pl-bush', [[5.5, -2.2], [4.5, -2.4], [-5.8, 2.3]]); site.kit('pl-hedge', [1.6, -2.4], 0, {size: [4.6, .7, .5]});
    site.label('快充桩', -2.5, 2.25, -.35).label('配电箱', -5.9, 1.75, -1.3).label('车上的充电口', -.98, 1.15, 1.4).label('动力电池', 1, .6, 1.2);
  },
};

const turbine = {
  id: 'turbine', title: '风机结构', caption: '左边是整台风机，右边把塔顶机舱打开放大看', tall: 9, eye: [.2, .3, 1], fine: true,
  facts: '6 兆瓦陆上风机，塔筒加叶片总高约 180 米。右边是机舱里的传动和发电部分，两边不按同一比例。',
  modes: [
    {name: '整体看一看', light: DAY, text: '风推动叶片，叶片带动主轴，发电机把转动变成电，再送到塔底升压。', flows: {ac: 1}, spin: .8},
    {name: '1 桨毂：接住风', light: DAY, text: '三片叶片装在桨毂上。风大时叶片会转个角度少接一点风，保护风机。', flows: {}, spin: 1, parts: ['hub'], view: [[.6, 2.9, 0], 4.2, [-.5, .25, 1]]},
    {name: '2 主轴和增速箱：转得更快', light: DAY, text: '叶片每分钟只转十来圈，增速箱用大齿轮带小齿轮，让发电机转得快得多。', flows: {}, spin: 1, parts: ['shaft', 'gear'], view: [[2.8, 2, 0], 4.4, [-.2, .3, 1]]},
    {name: '3 发电机：把转动变成电', light: DAY, text: '转子在线圈里转，线圈里就有了电。风忽大忽小，所以发出来的电频率也在变。', flows: {ac: 1}, spin: 1, parts: ['gen'], view: [[5.5, 2, 0], 4, [.15, .3, 1]]},
    {name: '4 变流器：变成电网要的电', light: DAY, text: '先整成直流，再变回频率稳定的交流电，才能送进电网。', flows: {ac: 1}, spin: 1, parts: ['conv', 'out', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'], view: [[7.1, 1.6, 0], 3.2, [.25, .25, 1]]},
    {name: '5 控制：看风行事', light: DAY, text: '测风速和风向，让机舱对准来风，调节叶片角度。风太大时会停机。', flows: {sig: 1}, spin: .5, parts: ['control', 'W9', 'W10'], view: [[6.2, 3.2, 0], 3, [.2, .3, 1]]},
  ],
  views: [['看机舱里面', [4, 2.1, 0], 9, [.1, .3, 1]], ['看整机', [-6, 4.6, 0], 10, [.25, .1, 1]]],
  build(site) {
    site.ground(23, 9, 'grass', .3);
    site.kit('rd-paving', [4.6, 0, 0], 0, {size: [12.4, .06, 6]}); site.kit('rd-gravel', [-6, 0, 0], 0, {size: [4, .05, 4]});
    site.device('WT-L-6000', [-6, .05, 0], 0, 0, {scale: .05});
    plinth(site, [4, 0], 8.6, 3.2, .16);
    site.device('WT-L-6000-INSIDE', [4, .17, 0], 0, 0, {scale: 4.1});
    site.draw([10, .2], 0, p => p.box('concrete', 0, 0, 0, 2, .12, 1.2)); site.device('BX-R-3150', [10, .12, .1], 0, 0, {scale: .3});
    site.cable('AC', [[7.2, 1.05, .35], [8, .8, .6], [8.5, .1, .8], [9.4, .1, .8], [9.5, .4, .4]], {flow: 'ac', radius: .035, bend: .3});
    trees(site, 'pl-bush', [[-9.6, -3], [-8.8, 2.9], [10.4, -3.2]]); trees(site, 'pl-pine', [[-10.4, -.6], [-3.2, -3.3]], [1, 2, 1]);
    site.label('塔底箱变', 10, 1.5, .1).label('机舱在塔顶', -6, 5.6, .3);
  },
};

const connect = {
  id: 'connect', title: '光伏怎么并网', caption: '规模不同，接进电网的位置和电压也不同', tall: 12, eye: [.3, .5, 1],
  facts: '左边是户用，中间是工商业，右边是集中式电站。接在哪一级电压由当地供电公司答复为准。',
  modes: [
    {name: '三种一起看', light: DAY, text: '共同点是都要经过逆变器、开关和电表。不同的是规模越大，接入的电压越高。', flows: {h_pv: 1, h_ac: 1, h_home: .6, h_grid: -.8, f_pv: 1, f_ac: 1, f_load: .8, f_grid: -.4, s_pv: 1, s_ac: 1, s_grid: 1}},
    {name: '户用：接到家门口的低压线', light: DAY, text: '几千瓦到几十千瓦，接 220 或 380 伏。家里先用，多的经电表送到门口的线路上。', flows: {h_pv: 1, h_ac: 1, h_home: .6, h_grid: -.8}, view: [[-37, 3, 1], 25, [.7, .45, 1]]},
    {name: '工商业：接到厂里的配电房', light: DAY, text: '几百千瓦到几兆瓦，多数接在厂里变压器的 380 伏一侧。车间先用，用不完再经变压器上网。', flows: {f_pv: 1, f_ac: 1, f_load: .8, f_grid: -.4}, view: [[-3, 3, 0], 36, [.4, .55, 1]]},
    {name: '集中式：升压后进高压电网', light: DAY, text: '几十兆瓦起步，自己不用电。先由箱变升到 35 千伏，再经升压站送进 110 千伏或更高的线路。', flows: {s_pv: 1, s_ac: 1, s_grid: 1}, view: [[36, 3, 0], 40, [.3, .5, 1]]},
  ],
  views: [['户用', [-37, 3, 1], 25, [.7, .45, 1]], ['工商业', [-3, 3, 0], 36, [.4, .55, 1]], ['集中式', [36, 3, 0], 40, [.3, .5, 1]]],
  build(site) {
    site.ground(122, 44);
    site.kit('rd-straight', [0, 0, 17.4], 0, {size: [122, .08, 6]});
    for (const x of [-24, 18.6]) site.kit('pl-hedge', [x, -2], HALF, {size: [28, 1, .8]});
    site.from([-40, 1.5], 'h_', () => {
      site.kit('bd-house-gable', [0, 0], 0, {size: [12, 6, 9], colors: {wall: '#ece6da', roof: '#6f7f8a'}}).kit('rd-paving', [10, 0, 6.4], 0, {size: [4.4, .06, 12.8]});
      car(site, 'vh-sedan', [10, .06, 4], 0, 0); trees(site, 'pl-broad', [[-13, -8], [-14, 3]]); trees(site, 'pl-bush', [[-7.4, 5.6], [-6.4, 6.2], [4, 5.6]]);
      household(site);
    });
    site.from([-4, 0], 'f_', () => {
      const h = 6.5, d = 14;
      site.kit('bd-factory-gable', [-4, -5], 0, {size: [28, h, d], colors: {trim: '#2e6485'}}).kit('rd-paving', [0, 0, 7.6], 0, {size: [38, .06, 11]});
      const rise = d / 2 * Math.tan(6 * PI / 180), roofs = [-1, 1].map(s => site.roof([-4 + s * 6.8, h + .2 + rise * .1, 1.2], 11, 2, {tilt: 6}));
      const wall = 10.06;
      site.device('INV-C-110', [wall + .3, 1.1, -3], HALF);
      for (const lane of [0, 1]) site.cable('DC', [roofs[1].put(roofs[1].wide / 2 - .4, 2 + lane * .4, .1), [wall - .3, h + .75, -.8 - lane * .4], [wall + .12, h + .3, -2.6 - lane * .2], [wall + .12, 2.6, -2.6 - lane * .2], [wall + .3, 2.2, -2.7 - lane * .2]], {flow: 'pv', radius: .03, bend: .2});
      site.draw([14, 1], 0, p => { p.box('concrete', 0, 0, 0, 1.3, .2, 1.2); }); site.device('MAT-PRIMARY-0001', [14, .2, 1], 0);
      site.cable('AC', [[wall + .3, 1.1, -2.8], [wall + .3, .14, -2.8], [14, .14, -2.4], [14, .4, .6]], {flow: 'ac', buried: true, bend: .3});
      site.draw([14.6, 8], 0, p => p.box('concrete', 0, 0, 0, 6.6, .3, 3.2)); site.device('BX-D-1250', [14.6, .3, 8], 0);
      site.cable('AC', [[14, .4, 1.4], [14, .12, 2.4], [14, .12, 5.8], [14, .5, 7]], {flow: 'ac', buried: true, bend: .3});
      site.cable('AC', [[12.6, .5, 7.2], [12.6, .12, 5.4], [6, .12, 4.6], [6, .5, 2.1]], {flow: 'load', buried: true, bend: .3});
      site.kit('yd-pole', [16.6, 12.6], 0, {size: [2.4, 12, .4]}).kit('yd-pole', [-14, 12.6], 0, {size: [2.4, 12, .4]});
      overhead(site, [-14, 11.7, 12.6], [16.6, 11.7, 12.6], {flow: 'net', gap: 1.05, sag: .02}); overhead(site, [16.6, 11.7, 12.6], [16, 3.7, 8], {gap: .9});
      site.kit('vh-truck', [-8, .06, 6], HALF, {colors: {body: '#e2e5e6'}});
      site.label('厂房屋顶光伏', -4, 9.4, -3).label('逆变器', wall + .5, 2.8, -3).label('并网柜', 14, 3, 1).label('厂区变压器', 14.6, 4.3, 8);
    });
    site.from([0, 0], 's_', () => {
      const ends = [];
      for (const z of [11, 2, -7]) {
        const rack = site.rack([28.6, z], 14, 2, {tilt: 22, low: .7}), px = 28.6 + rack.wide / 2 + .9;
        site.draw([px, z - 3.1], 0, p => { for (const s of [-1, 1]) p.box('metal', s * .42, 0, 0, .08, 2.1, .08); p.box('metal', 0, 1.9, 0, 1, .06, .08); p.box('metal', 0, 1.1, 0, 1, .06, .08); });
        site.device('INV-G-320', [px, .82, z - 2.9], 0); ends.push([px, z - 2.9]);
        for (const lane of [0, 1]) site.cable('DC', [rack.put(rack.wide * .3, 3.1 + lane * .14, -.18), rack.put(rack.wide / 2, 3.1 + lane * .14, -.18), [px - .35, 1.2, z - 3 - lane * .12], [px - .2 - lane * .08, .5, z - 2.9], [px - .2 - lane * .08, .84, z - 2.85]], {flow: 'pv', radius: .026, bend: .25});
      }
      site.draw([43.4, -1], 0, p => p.box('concrete', 0, 0, 0, 8.2, .4, 3.4)); site.device('BX-R-3150', [43.4, .4, -1]);
      ends.forEach(([px, z], i) => site.cable('AC', [[px + .3, .84, z], [px + .3, .14, z], [38.8 + i * .16, .14, z], [38.8 + i * .16, .14, -1], [40.2, .5, -1]], {flow: 'ac', buried: true, bend: .3}));
      site.kit('rd-paving', [50, 0, -12], 0, {size: [18, .08, 13]}).kit('yd-fence', [50, -18.4], 0, {size: [18, 2, .1]}).kit('yd-fence', [41.2, -12], HALF, {size: [12.8, 2, .1]});
      site.kit('yd-main-transformer', [47.4, -12], 0).kit('yd-tower', [56, -12], HALF, {size: [6, 16, 4]});
      for (const lane of [-1, 0, 1]) { site.cable('MV', [[45.8, .5, -1.6], [45.8, .14, -4], [45.8, .14, -8.4], [45.8, 1.2, -9.8]], {flow: 'grid', lane, space: .2, buried: true}); site.wire('MV', [46 + (lane + 1) * 1.19, 5.6, -10.4], [56, 13.4 - Math.abs(lane) * 1.6, -12 + lane * 2.4], {flow: 'grid', sag: .03, radius: .03}); }
      site.label('光伏方阵', 27, 4.4, 9).label('箱变 升到 35 千伏', 43.4, 4.8, -1).label('主变压器', 47.4, 7, -12).label('高压线路', 56, 17, -12);
    });
    trees(site, 'pl-street', line(9, [-56, 12.6], [14, 0]).filter(([x]) => Math.abs(x + 30) > 6 && Math.abs(x - 11) > 8)); trees(site, 'pl-broad', [[-30, -14], [8, -17], [-54, -14], [30, -17]]);
    car(site, 'vh-suv', [-12, .08, 18.8], HALF, 1); site.kit('vh-bus', [24, .08, 16], -HALF, {colors: {body: '#2f7f6b'}});
  },
};

export const plans = [house, houseStorage, ciStorage, charge, field, bigStorage, wind, gridSolar, gridWind, island, smart, cabinet, fastCharge, turbine, connect];
