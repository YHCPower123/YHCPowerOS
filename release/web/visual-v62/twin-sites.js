// The sites a digital twin can be drawn on. Metres; x to the east, z to the south, y up. The number of inverters,
// cabinets and chargers follows the project; every one of them is a place where a reading is shown.
import {car, charging, field, line, overhead, park, row, trees, yard} from './scene-plans.js';

const HALF = Math.PI / 2;
const slab = (site, x, z, w = 2, d = 1.6) => site.draw([x, z], 0, p => p.box('concrete', 0, 0, 0, w, .25, d));
const poles = (site, from, to, down, flow) => {
  for (const at of [from, to]) site.kit('yd-pole', at, 0, {size: [2.4, 12, .4]});
  overhead(site, [from[0], 11.7, from[1]], [to[0], 11.7, to[1]], {gap: 1.05, sag: .02, flow});
  overhead(site, [to[0], 11.7, to[1]], down, {gap: 1.05, flow});
};

/** `most`: how many devices of a kind have room. `at`: where the sum of a kind is shown. `focus`: middle, width and direction of the view of one kind. */
export const sites = {
  factory: {
    tall: 12, eye: [.6, .62, 1], most: {pv: 8, storage: 8, charger: 5}, usual: {pv: 3, storage: 4, charger: 3},
    view: [[-52, 56], [-33, 36]],
    build(site, count) {
      park(site, {ev: count.charger > 0, inverters: count.pv, cabinets: count.storage, bays: count.charger});
      // The road goes on past the site; a lane leads to the back.
      for (const s of [-1, 1]) site.kit('rd-street', [s * 107, 0, 8], 0, {size: [90, .08, 7]});
      site.kit('rd-straight', [10.5, 0, -75], HALF, {size: [64, .09, 6]});
      // Behind and beside the hall: cooling, compressed air and the pipes that lead there.
      site.kit('rd-paving', [-26, 0, -36.4], 0, {size: [54, .06, 8]});
      for (const x of [-46, -42.4, -38.8]) site.kit('yd-cooler', [x, .06, -37]);
      site.kit('bd-power-room', [-25, .06, -37], 0, {size: [10, 4, 5]}); for (const x of [-17.5, -15, -12.5]) site.kit('yd-vessel', [x, .06, -37]);
      site.kit('yd-rack', [-27, .06, -33.9], 0, {size: [42, 5, 1.8]});
      site.kit('yd-cooler', [4.6, .06, -37]).kit('yd-cooler', [4.6, .06, -33.4]).kit('rd-paving', [3.6, 0, -24], 0, {size: [6, .06, 17]});
      // Goods in front of the doors and in the yard.
      site.kit('yd-pallets', [-46.4, .06, -3.6], 0, {size: [6, 1.6, 2.6]}).kit('yd-pallets', [-26, .06, -3.8], 0, {size: [5, 1.5, 2.4]}); site.kit('vh-semi', [-12, .06, .4], HALF, {colors: {body: '#4f7f9f'}});
      if (count.storage < 6) { site.kit('yd-container', [-44, .08, 32.6], 0, {colors: {body: '#6f9cbd'}}).kit('yd-container', [-37, .08, 32.6], 0, {colors: {body: '#dfe5e8'}}); }
      site.kit('yd-pallets', [-20, .08, 33], 0, {size: [7, 1.4, 2.6]}).kit('yd-camera', [-50.4, 35.4], .8).kit('yd-camera', [3, 35.6], -.8);
      // Offices: forecourt, visitors' cars, beds.
      site.kit('rd-paving', [36, 0, -9.6], 0, {size: [20, .07, 9]}).kit('rd-parking', [36, 0, -2.6], 0, {size: [25, .08, 5]});
      [0, 1, 3, 4, 6, 8, 9].forEach((k, i) => car(site, i % 3 ? 'vh-sedan' : 'vh-suv', [24.75 + k * 2.5, .08, -2.6], i % 2 ? 0 : Math.PI, i * 2));
      for (const x of [18.6, 53.4]) site.kit('pl-hedge', [x, -9.6], 0, {size: [9, .8, 1]});
      site.kit('yd-wall', [56.5, -22], HALF, {size: [40, 2, .3]}).kit('yd-wall', [36, -42], 0, {size: [41, 2, .3]});
      site.kit('rd-street', [0, 0, 50], 0, {size: [300, .08, 7]}).kit('rd-paving', [54.6, 0, 38.4], 0, {size: [5, .06, 16]}); trees(site, 'pl-street', line(13, [-90, 57.4], [15, 0]));
      // Gate, guard and planting along the front.
      site.kit('bd-guard', [48.6, 13.8]).kit('pl-hedge', [30, 34.8], 0, {size: [24, .8, .9]});
      trees(site, 'pl-broad', [[8, 33], [27, 38.6], [49, 38.4], [58.6, 30], [-56, 12.8], [-57.4, 33], [58.8, -36], [20, -38], [60, -12]]); trees(site, 'pl-street', [...line(7, [-54, 40.4], [8.4, 0]), ...line(5, [24, -36.6], [7, 0])]); trees(site, 'pl-bush', [[-52, 38.8], [-40, 39], [-31, 38.6], [-19, 39], [-8, 38.8], [22.6, 33], [6, 31.4], [57, 12.6]]);
      site.around((x, z, [w, , d]) => Math.abs(z - 8) < d / 2 + 9 || Math.abs(z - 50) < d / 2 + 9 || Math.abs(x - 10.5) < w / 2 + 7 && z < 0);
    },
    at: {load: [-30, 11, -8], pv: [-12, 11.5, -19], storage: [-40, 3, 22.6], charger: [38, 5, 24], grid: [20, 13, 38]},
    focus: {pv: [[-5, 6, -18], 20, [.75, .5, .85]], storage: [null, 0, [.3, .42, 1]], charger: [null, 0, [.3, .42, 1]]},
    flows: {pv: ['pv', 'pvac'], storage: ['bat'], charger: ['evac', 'car'], load: ['load'], grid: ['grid']},
  },
  pv: {
    view: [[-80, 84], [-36, 40]],
    tall: 12, eye: [.5, .62, 1], most: {pv: 12}, usual: {pv: 12},
    build(site) {
      field.build(site);
      // Fields, trees and a farm road around the station.
      site.kit('rd-gravel', [0, 0, 50], 0, {size: [420, .1, 6]});
      trees(site, 'pl-broad', line(16, [-150, 58], [20, 0]).map(([x, z], i) => [x + i * 7 % 11, z + i * 9 % 14])); trees(site, 'pl-pine', line(22, [-170, -47], [16, 0]).map(([x, z], i) => [x + i * 5 % 9, z - i * 7 % 22]));
    },
    at: {pv: [-30, 3.5, 10], grid: [74, 10, -4]}, focus: {pv: [[-4, 1, 4], 70, [.35, .7, 1]]},
    flows: {pv: ['pv', 'ac'], grid: ['grid']},
  },
  storage: {
    tall: 8, eye: [.5, .5, 1], most: {storage: 12}, usual: {storage: 5},
    build(site, count) {
      site.ground(64, 46); for (const x of [-72, 72]) site.kit('rd-street', [x, 0, 17.5], 0, {size: [80, .08, 7]});
      site.kit('rd-street', [0, 0, 17.5], 0, {size: [64, .08, 7]}).kit('rd-paving', [13, 0, 10], 0, {size: [8, .07, 8]});
      yard(site, [-3, 1], 40, 18, {gate: 7});
      for (let i = 0; i < count.storage; i++) {
        const x = -19 + (i % 6) * 3.7, back = i < 6, z = back ? 1.6 : 6.6;
        slab(site, x, z); site.device('ESS-C-261', [x, .25, z]);
        site.cable('AC', [[x, .3, z - .6], ...back ? [] : [[x, .16, z - 1.6], [x + 1.6, .16, z - 1.6]], [back ? x : x + 1.6, .16, -1.2 - i * .06], [6, .16, -1.2 - i * .06], [6, .3, -2]], {flow: 'bat', buried: true, bend: .2});
      }
      site.channel([[-20, .08, -1.5], [6.6, .08, -1.5]], 1.1);
      site.kit('bd-power-room', [9, -3.4], 0, {size: [11, 4.2, 6]});
      slab(site, 24, -3, 6.6, 3.2); site.device('BX-D-1250', [24, .3, -3]);
      site.channel([[14.6, .08, -3], [21, .08, -3]], .7); site.cable('AC', [[14.4, .2, -3], [21.2, .2, -3]], {flow: 'grid', buried: true});
      poles(site, [-10, -17], [27, -17], [25, 3.7, -3.4], 'grid');
      site.kit('yd-tank', [-27, 0, -9], 0, {size: [5, 5, 5]}).kit('yd-camera', [-22, 8], .8);
      car(site, 'vh-van', [13, .08, 9], 0, 0); car(site, 'vh-sedan', [-14, .08, 19.2], HALF, 4);
      trees(site, 'pl-street', line(9, [-29, 12.6], [4.2, 0]).filter(([x]) => x < -22 || x > 20)); trees(site, 'pl-broad', [[-28, 2], [29, 6], [-22, -17], [6, -18]]);
      row(3, -22, 20).forEach(x => site.kit('yd-lamp', [x, 13.4], -HALF)); site.kit('yd-pallets', [-19, .08, -5.4], 0, {size: [5, 1.4, 2.4]}).kit('yd-container', [15.4, .08, 7.6], HALF, {colors: {body: '#dfe5e8'}}); trees(site, 'pl-bush', [[20, 8], [23, 9], [27, 2], [-26, 6]]);
      site.around((x, z, [, , d]) => Math.abs(z - 17.5) < d / 2 + 8, {step: 22, high: 14});
    },
    at: {storage: [-9, 4.6, 1], grid: [24, 4.2, -3]}, focus: {storage: [null, 0, [.22, .5, 1]]},
    flows: {storage: ['bat'], grid: ['grid']},
  },
  charger: {
    tall: 8, eye: [.45, .62, 1], most: {charger: 10}, usual: {charger: 6},
    build(site, count) {
      const west = Math.ceil(count.charger / 2), east = count.charger - west;
      site.ground(82, 52);
      site.kit('rd-paving', [0, 0, -2], 0, {size: [74, .06, 32]}).kit('rd-street', [0, 0, 21], 0, {size: [260, .08, 8]});
      for (const x of [-28, 28]) site.kit('rd-paving', [x, 0, 15.5], 0, {size: [8, .07, 4]});
      const ports = [...charging(site, [-16, -5], west, {pv: false}), ...east ? charging(site, [15, -5], east, {pv: false, first: 1}) : []];
      site.channel([[-30, .06, -10.4], [30, .06, -10.4]], 1);
      ports.forEach(([x, , z], i) => site.cable('AC', [[32, .5, -13.6], [32, .16, -10.2 - i * .06], [x, .16, -10.2 - i * .06], [x, .16, z + .2]], {flow: 'evac', buried: true, bend: .3}));
      slab(site, 32, -15, 6.6, 3.2); site.device('BX-D-1250', [32, .3, -15]);
      poles(site, [0, -23], [36, -23], [33, 3.7, -15.6], 'grid');
      site.kit('bd-mall', [0, 0, 8], 0, {size: [14, 4.6, 7], colors: {trim: '#2e6485'}});
      car(site, 'vh-suv', [-12, .08, 22.8], HALF, 3); car(site, 'vh-sedan', [18, .08, 19.2], -HALF, 5); site.kit('vh-bus', [-30, .08, 19], -HALF, {colors: {body: '#2f6f9f'}});
      trees(site, 'pl-street', line(12, [-38, 15.8], [7, 0]).filter(([x]) => Math.abs(Math.abs(x) - 28) > 5)); trees(site, 'pl-broad', [[-37, -22], [-24, -23], [-12, -22.6], [15, -23]]);
      row(4, -30, 20).forEach(x => site.kit('yd-lamp', [x, 14.4], -HALF)); site.kit('pl-hedge', [-8, -19.6], 0, {size: [60, .9, .8]}).kit('pl-flowers', [0, 13.6], 0, {size: [16, .5, 1.2]}); trees(site, 'pl-broad', [[38, 4], [39, -6], [-39, 2], [-39, -10]]);
      site.around((x, z, [, , d]) => Math.abs(z - 21) < d / 2 + 9, {step: 25, high: 20});
    },
    at: {charger: [-1, 6.4, -5], grid: [36, 12.5, -23]}, focus: {charger: [null, 0, [.16, .5, 1]]},
    flows: {charger: ['evac', 'car'], grid: ['grid']},
  },
  // Several companies on one ground. The readings belong to the companies.
  park: {
    tall: 12, eye: [.45, .72, 1], most: {company: 3}, usual: {},
    view: [[-76, 82], [-46, 56]],
    build(site) {
      site.ground(178, 128);
      site.kit('rd-street', [0, 0, 6], 0, {size: [420, .08, 8]}).kit('rd-straight', [2, 0, -74], HALF, {size: [152, .09, 7]}).kit('rd-street', [0, 0, 70], 0, {size: [420, .08, 7]}).kit('rd-straight', [1, 0, 38.4], HALF, {size: [56, .09, 7]});
      const works = (x, z, [w, h, d], id, trim) => {
        site.kit(id, [x, z], 0, {size: [w, h, d], colors: {trim}});
        const rise = d / 2 * Math.tan(6 * Math.PI / 180);
        for (const side of [0, 1]) for (const s of [-1, 1]) site.roof([x + s * w * .245, h + .2 + rise * .06, z + (side ? -1 : 1) * (d / 2 - .8)], Math.floor(w * .44 / 1.154), 4, {tilt: 6, turn: side ? Math.PI : 0});
      };
      works(-44, -32, [60, 9, 30], 'bd-factory-gable', '#2e6485'); works(46, -32, [52, 8, 26], 'bd-warehouse', '#2c7a63'); works(-40, 40, [56, 8.5, 26], 'bd-factory-gable', '#7a5a2e');
      for (const [x, z, w] of [[-44, -10, 62], [46, -10, 56], [-40, 18, 60]]) site.kit('rd-paving', [x, 0, z], 0, {size: [w, .06, 9]});
      for (const [x, z, n] of [[-66, -9.5, 4], [64, -9.5, 2], [-66, 19, 3]]) {
        yard(site, [x + (n - 1) * 1.7, z], n * 3.4 + 4, 7, {gate: 4});
        row(n, x, 3.4).forEach(at => { slab(site, at, z); site.device('ESS-C-261', [at, .25, z]); });
      }
      charging(site, [14, 20], 3); charging(site, [36, 20], 3, {first: 2});
      site.kit('bd-power-room', [18, 44], 0, {size: [14, 4.6, 8]}); slab(site, 34, 44, 7.6, 3.4); site.device('BX-R-3150', [34, .3, 44]);
      site.kit('bd-office', [66, 42], 0, {size: [30, 18, 15], floors: 5});
      poles(site, [80, 59], [40, 59], [35, 3.7, 45], 'grid');
      for (const [points, flow] of [
        [[[-14, .16, -20], [-3, .16, -20], [-3, .16, 10], [14, .16, 12], [14, .16, 40]], 'c0'],
        [[[20, .16, -20], [7.5, .16, -20], [7.5, .16, 11], [15, .16, 12.6], [15, .16, 40]], 'c1'],
        [[[-11, .16, 34], [13, .16, 34], [13, .16, 40]], 'c2'], [[[24.5, .2, 44], [31, .2, 44]], 'grid']]) site.cable('AC', points, {flow, buried: true, bend: .6});
      // Each works has its own ground, plant at the back, goods and cars; walls part them.
      for (const [x, z, w] of [[-44, -51.6, 60], [46, -49.6, 52]]) {
        site.kit('rd-paving', [x, 0, z], 0, {size: [w, .06, 7]}); site.kit('yd-rack', [x, .06, z + 2.4], 0, {size: [w * .7, 5, 1.8]});
        for (const k of [0, 1, 2]) site.kit('yd-cooler', [x - w * .4 + k * 3.6, .06, z - 1]); for (const k of [0, 1]) site.kit('yd-vessel', [x + w * .34 + k * 2.6, .06, z - 1]);
        site.kit('bd-power-room', [x + 4, .06, z - 1], 0, {size: [9, 3.8, 4.6]});
      }
      for (const [x, z, w] of [[-44, -57.6, 82], [46, -57.6, 80]]) site.kit('yd-wall', [x, z], 0, {size: [w, 2, .3]});
      for (const x of [-86, 86]) site.kit('yd-wall', [x, -28.6], HALF, {size: [58, 2, .3]});
      site.kit('rd-paving', [-40, 0, 58.6], 0, {size: [56, .06, 9]}); for (const x of [-60, -42, -24]) site.kit('yd-pallets', [x, .06, 56.4], 0, {size: [6, 1.6, 2.6]});
      site.kit('vh-truck', [-51, .06, 60], HALF, {colors: {body: '#4f7f9f'}}).kit('yd-container', [-32, .06, 60.4], 0, {colors: {body: '#6f9cbd'}}).kit('yd-container', [-14.6, .06, 48], HALF, {colors: {body: '#dfe5e8'}});
      site.kit('yd-pallets', [-24, .06, -13], 0, {size: [8, 1.6, 2.6]}).kit('yd-pallets', [28, .06, -14], 0, {size: [6, 1.6, 2.6]});
      // Offices: forecourt, cars, a pond and beds.
      site.kit('rd-paving', [66, 0, 55.4], 0, {size: [34, .07, 9]}).kit('rd-parking', [66, 0, 62.6], 0, {size: [30, .08, 5]}).kit('rd-water', [66, 0, 24], 0, {size: [26, .4, 9]});
      [0, 1, 2, 4, 5, 7, 8, 10, 11].forEach((n, i) => car(site, i % 3 ? 'vh-sedan' : 'vh-suv', [52.25 + n * 2.5, .08, 62.6], i % 2 ? 0 : Math.PI, i * 3));
      for (const [x, z, w] of [[66, 30.6, 28], [24, 28.6, 34], [-40, 25.4, 56]]) site.kit('pl-hedge', [x, z], 0, {size: [w, .8, .9]});
      site.kit('bd-guard', [-7.4, 62]).kit('yd-gate', [1, .1, 64], 0, {size: [8, 1.8, .8]});
      trees(site, 'pl-broad', [[84, 40], [48, 34], [47, 54], [-76, 28], [-76, 40], [-76, 52], [10, 60], [22, 60], [34, 61], [12, 52], [-10, -18], [84, -20], [84, -40], [-83, -20], [-83, -40]]); trees(site, 'pl-bush', [[10, 34], [26, 37], [42, 38], [-9, 30], [-9, 54], [50, 19], [82, 19]]);
      site.around((x, z, [w, , d]) => Math.abs(z - 6) < d / 2 + 10 || Math.abs(z - 70) < d / 2 + 10 || Math.abs(x - 2) < w / 2 + 8, {step: 34, low: 7, high: 24});
      trees(site, 'pl-street', [...line(11, [-84, 11.8], [8, 0]).filter(([x]) => x < -6), ...line(9, [12, .4], [9, 0]), ...line(9, [-82, .4], [9, 0])]);
      trees(site, 'pl-broad', [[-84, -54], [-10, -56], [12, -56], [84, -54], [-84, 54], [84, 26], [84, 8]]);
      row(8, -80, 22).forEach(x => site.kit('yd-lamp', [x, 11], -HALF));
      site.kit('vh-semi', [-30, .1, 8], HALF, {colors: {body: '#365f7d'}}).kit('vh-truck', [-40, .08, -10], HALF, {colors: {body: '#e2e5e6'}}).kit('vh-truck', [40, .08, -9], -HALF, {colors: {body: '#e2e5e6'}});
      [[30, 4], [-62, 4], [64, 8]].forEach(([x, z], i) => car(site, 'vh-sedan', [x, .08, z], z > 6 ? HALF : -HALF, i + 1));
    },
    at: {grid: [40, 13, 59]}, units: {company: [[-44, 13, -32], [46, 12, -32], [-40, 12.5, 40]]}, focus: {},
    flows: {grid: ['grid']},
  },
};
/** Which kind of device a place belongs to. */
export const kindOf = id => id.startsWith('INV-') && !id.startsWith('INV-OFF') ? 'pv' : id.startsWith('ESS-') ? 'storage' : /^[AD]C-/.test(id) ? 'charger' : null;
