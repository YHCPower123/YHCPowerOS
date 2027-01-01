// The rules behind the site design: roof items, sizes, layouts, overlaps, coordinates, sun. Run: node scripts/local/test-site-design.mjs
import assert from "node:assert/strict";
const at = name => import(new URL("../../apps/desktop/frontend/public/visual-v62/" + name, import.meta.url));
const core = await at("site-workbench-core.js"), actions = await at("site-canvas-actions.js"), shapes = await at("site-canvas-shapes.js");
const checks = await at("site-checks.js"), place = await at("site-place.js"), survey = await at("site-survey.js");

const near = (a, b, by = 1e-6) => assert(Math.abs(a - b) <= by, a + " is not " + b);
const hall = (id, a, b, more = {}) => core.updateBuildingProfile(core.buildingFromShape({ id, name: id, type: "flat", h: 8, yaw: 0, ...more }, shapes.createShape("box", a, b)), { category: "factory" });
const site = (...buildings) => core.validateSite({ ...core.createSite(), calibration: { confirmed: true, source: "test" }, buildings });
const withItem = (scene, kind, from, to) => core.validateSite({ ...scene, buildings: [...scene.buildings, actions.makeRoofItem(scene, kind, kind, from, to)] });
const laid = (scene, options) => { const r = actions.autoPlaceRoofPv(scene, options); return { scene: r.scene, layout: core.computeLayout(r.scene) }; };
const outline = id => scene => core.siteBuildingFootprint(scene.buildings.find(b => b.id === id));

// Roof items rest on the roof, keep modules away and go along with their building.
const plain = site(hall("A", [0, 0], [40, 20])), stair = withItem(plain, "stair", [10, 10]);
assert.equal(stair.buildings[1].base, 8);
const full = laid(plain).layout.modules.length, around = laid(stair).layout.modules;
assert(around.length < full);
assert(around.every(m => !core.polygonsOverlap(core.planRectangle(m.x, m.z, m.w, m.d, m.yaw), outline("stair")(stair))));
const moved = actions.transformSelection(stair, ["A"], { dx: 7, angle: 30 }).buildings;
near(Math.hypot(moved[1].x - moved[0].x, moved[1].z - moved[0].z), 10);
assert.throws(() => actions.transformSelection(stair, ["stair"], { dx: -50 }), /屋顶/);
assert.throws(() => actions.makeRoofItem(plain, "stair", "x", [90, 90]), /屋顶/);
// A frame over a pitched roof stands above the ridge; its modules lie on the frame.
const pitched = site(hall("A", [0, 0], [40, 20], { type: "gable", slope: 10 }));
const framed = withItem(pitched, "steel", [20, 10]), frame = framed.buildings[1], onFrame = laid(framed);
near(frame.base, 8 + Math.tan(Math.PI / 18) * 10, 1e-5);
near(frame.drop, Math.tan(Math.PI / 18) * 10, 1e-5);
assert(onFrame.layout.modules.length > 250 && onFrame.layout.modules.every(m => m.buildingId === "steel" && m.y > frame.base + frame.h));
assert.deepEqual(checks.siteConflicts(withItem(stair, "steel", [20, 10])), []);
// Devices stand on the roof below them, unless they are inside.
const inverter = { id: "i", kind: "inverter", name: "i", x: 30, z: 10 };
assert.equal(core.deviceSupport({ ...plain, devices: [inverter] }, inverter).y, 8);
assert.equal(core.deviceSupport(plain, { ...inverter, indoor: true }), null);
assert(laid(core.validateSite({ ...plain, devices: [inverter] })).layout.modules.length < full);

// Length and width.
const box = shapes.createShape("box", [0, 0], [40, 20]);
assert.deepEqual(shapes.scaleShapeAxes(box, 0, 1.5, 1, [20, 10]).points, [[-10, 0], [50, 0], [50, 20], [-10, 20]]);
assert.deepEqual(shapes.stretchShapeEdge(box, 0, 50).points, [[0, 0], [50, 0], [50, 20], [0, 20]]);
assert.deepEqual(shapes.pullCorner(box, 2, [30, 35]).points, [[0, 0], [30, 0], [30, 35], [0, 35]]);
const turned = { kind: "box", points: core.planRectangle(0, 0, 40, 20, 30) };
near(shapes.shapeEdgeLength(shapes.scaleShapeAxes(turned, 30, 1, 2, [0, 0]), 0), 40);
near(shapes.shapeEdgeLength(shapes.scaleShapeAxes(turned, 30, 1, 2, [0, 0]), 1), 40);
const bent = { kind: "line", closed: true, points: [[0, 0], [40, 0], [40, 20], [0, 20]], bends: [-5, 0, 0, 0] };
near(shapes.shapeEdgeLength(shapes.stretchShapeEdge(bent, 0, 60), 0), 60, 1e-4);
assert.equal(shapes.shapeYaw(shapes.createShape("box", [0, 0], [10, 40])), 0);
near(shapes.shapeYaw({ kind: "line", closed: true, points: core.planRectangle(0, 0, 40, 20, 25) }), 25, .01);

// Layouts: inside the roof, clear of each other, and none of them lost in saving.
for (const key of Object.keys(actions.pvLayouts)) {
  const { scene, layout } = laid(plain, { layout: key, lat: 31 }), edge = scene.zones[0].array.edge ?? 0;
  assert(layout.modules.length > 100, key);
  const polys = layout.modules.map(m => core.planRectangle(m.x, m.z, m.w, m.d * Math.cos(m.tilt * Math.PI / 180), m.yaw));
  for (const p of polys) for (const [x, z] of p) assert(x >= edge - 1e-5 && x <= 40 - edge + 1e-5 && z >= edge - 1e-5 && z <= 20 - edge + 1e-5, key);
  polys.forEach((p, i) => polys.slice(i + 1, i + 60).forEach(q => assert(!core.polygonsOverlap(p, q), key)));
  assert.deepEqual(core.validateSite(JSON.parse(JSON.stringify(core.serializeSite(scene)))).zones, scene.zones);
}
const pairs = laid(plain, { layout: "eastwest" }).layout.modules;
assert.equal(pairs.filter(m => m.tilt > 0).length, pairs.filter(m => m.tilt < 0).length);
assert.deepEqual(actions.pvLayout("full"), core.makePvArray());
const gone = laid(plain).scene;
gone.zones[0].array.skips = ["1-1", "2-3"];
assert.equal(core.computeLayout(gone).modules.length, full - 2);
// Rows that lean south do not shade each other at 9 o'clock in midwinter.
const south = laid(plain, { layout: "south", lat: 31 }).layout.modules, rows = [...new Set(south.map(m => m.z))].sort((a, b) => a - b), one = south[0];
const sun = place.sunPosition({ lat: 31, lon: 120 }, "12-22", 9, true), half = one.d / 2, t = one.tilt * Math.PI / 180;
const gap = rows[1] - rows[0] - one.d * Math.cos(t), reach = 2 * half * Math.sin(t) * sun.vector[2] / sun.vector[1];
assert(gap >= reach - .02, gap + " < " + reach);

// Overlaps.
const two = site(hall("A", [0, 0], [40, 20]), hall("B", [35, 10], [60, 30]));
const [hit] = checks.siteConflicts(two);
assert.deepEqual([hit.a, hit.b], ["A", "B"]);
near(hit.area, 50);
const [dx, dz] = checks.pushOut(checks.plotOf(two, "A"), checks.plotOf(two, "B"));
assert.deepEqual(checks.siteConflicts(actions.transformSelection(two, ["B"], { dx, dz })), []);
assert.deepEqual(checks.siteConflicts(core.validateSite({ ...two, buildings: [two.buildings[0], { ...two.buildings[1], joined: ["A"] }] })), []);
assert.deepEqual(checks.siteConflicts(site(hall("A", [0, 0], [40, 20]), hall("B", [40, 0], [60, 20]))), []);
// A taller neighbour over the roof takes its place; the shaded side is north of it.
const tall = laid(site(hall("A", [0, 0], [40, 20]), hall("T", [10, 15], [30, 30], { h: 25 })));
assert(tall.layout.modules.filter(m => m.buildingId === "A").every(m => !core.pointInPolygon([m.x, m.z], outline("T")(tall.scene))));
const shaded = checks.shadedModules(tall.scene, tall.layout, { lat: 31, lon: 120 });
assert(shaded.size > 0 && ![...shaded].some(id => tall.layout.modules.find(m => m.id === id).buildingId === "T"));

// Sun, checked against almanac values: noon height is 90 - latitude - 23.4 in midwinter.
near(place.sunPosition({ lat: 31.23, lon: 120 }, "12-22", 12, true).altitude, 90 - 31.23 - 23.44, .1);
near(place.sunPosition({ lat: 31.23, lon: 120 }, "06-21", 12, true).altitude, 90 - 31.23 + 23.44, .1);
near(place.sunPosition({ lat: 31.23, lon: 120 }, "12-22", 12, true).azimuth, 180, .1);
assert(place.sunPosition({ lat: 31.23, lon: 121 }, "12-22", 9).azimuth < 180 && place.sunPosition({ lat: 31.23, lon: 121 }, "12-22", 4).altitude < 0);

// Coordinates.
const shifted = place.toGcj({ lat: 31.2304, lon: 121.4737 }), back = place.fromGcj(shifted);
assert(Math.hypot(...place.toSite({ lat: 31.2304, lon: 121.4737 }, shifted)) > 200);
near(back.lat, 31.2304, 1e-8); near(back.lon, 121.4737, 1e-8);
const origin = { lat: 30.1, lon: 120.1 }, [e, s] = place.toSite(origin, { lat: 30.101, lon: 120.101 });
near(e, 96.4, .2); near(s, -110.9, .2);
const read = place.readCoordinates("1号厂房\n120.1,30.1\n30.1，120.1005\n120°6′1.8″E 30°5′59.28″N\n120.1,30.0998\n\n120.2,30.2,40,20,8,180").groups;
assert.deepEqual([read.length, read[0].name, read[0].points.length, read[1].size.facing], [2, "1号厂房", 4, 180]);
near(read[0].points[1].lon, 120.1005); near(read[0].points[2].lat, 30.0998, 1e-6);
assert.equal(place.readCoordinates("<Placemark><name>仓库</name><Polygon><outerBoundaryIs><LinearRing><coordinates>120,30,0 120.1,30,0 120.1,30.1,0 120,30,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>").groups[0].name, "仓库");
assert.deepEqual(place.readCoordinates("3345678.1,512345.2\n3345678.1,512385.2\n3345658.1,512385.2", "metres").groups[0].points[0], [512345.2, -3345678.1]);
assert.throws(() => place.readCoordinates("512345,3345678\n512385,3345678\n512385,3345658"), /米/);
assert.throws(() => place.readCoordinates("没有数字"), /坐标/);
for (const yaw of [-65, 0, 25]) {
  const { rectangle: r } = place.outlineShape(core.planRectangle(5, 6, 30, 12, yaw));
  near(r.w, 30, 1e-6); near(r.d, 12, 1e-6); near(r.yaw, yaw, .01); near(r.x, 5); near(r.z, 6);
}

// A photo from 80 m with a 24 mm lens shows about 115 m.
near(survey.shotWidth({ height: 80, focal: 24 }, 5280, 3956), 115.4, .2);
assert.equal(survey.shotWidth({}, 5280, 3956), null);
assert.deepEqual(survey.readShot(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer), {});
console.log("Site design rules verified.");
