import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const publicRoot = fileURLToPath(new URL("../../apps/desktop/frontend/public", import.meta.url));
const runtimeRoot = join(publicRoot, "visual-v62");
const custody = JSON.parse(await readFile(join(runtimeRoot, "source-custody.json"), "utf8"));
assert.equal(custody.archiveSha256, "dc9daac7ca45f4658134ba4fb5c5fa8000d872704c492002cedafa2cb96250e8");
assert.equal(custody.threeRevision, "170");
const adapted = new Set([
  "site-canvas.js", "site-canvas-storage.js", "site-canvas-viewport.js",
  "site-canvas-reference-panel.js", "site-canvas-reference.css", "site-canvas-render-gallery.js", "site-canvas-render-gallery.css",
  "site-workbench-geometry.js",
  // The shared 3D library, lighting and the simplified editor changed these.
  // The common models of the library: buildings with a kind of their own, trees and roads.
  "site-building-profile.js", "site-canvas-vision.js",
  "site-canvas.css", "pv-systems.js", "energy-systems.js", "pv-asset-guide.js", "storage-interior.js", "wind.js", "charging.js", "site-workbench.js", "site-canvas-actions.js", "viewer.js", "vendor/loaders/GLTFLoader.js", "storage-flow.js", "storage-industry.js", "storage-foundations.js", "industry-chain.js", "charging-application.js", "dc-application.js", "wind-application.js", "hv.js", "grid-application.js", "storage.js", "electrical.js", "household.js", "storage-application.js", "application.js", "source-asset-provenance.json", "site-pv-rack-geometry.js", "assembly.js", "foundations.js", "environment.js", "chain.js"
]);
// Keep original V62 custody and separately pin the reviewed local adaptations.
const productSources = {
  "site-workbench-exchange.js": [
    "da70b083824d79929753667055f6de164884afc672b985b0cc104540016de3ec",
    "33bf6ea2103f3ecd391be952c10246fc7cd9121967486484660ee0a50816b43a"
  ],
  // PH36 already shipped this bounded controller. Both its original and LITE hash must match.
  "lazy-asset-controller.js": [
    "ca65444c2d5089dd79458284bb80542ea8d6716b5a4dcea49d65af62db1457d7",
    "45785f380367f5673bb3f90929347c85251f80b48fd8358d16369138fe07d6cf"
  ],
  "site-canvas.js": [
    "d91444b0f9c2b44de4918fa0382cfbab33366e3f8d36ec63c063f5e1d8a7ca49",
    "fa5a430ebc65404cdcd0d037e1688b79a85a97113bc856d7196412ac2d011f3c"
  ],
  "site-workbench-core.js": [
    "503dd66d25d942982376eac05879ac8342b1d2f33cbd28b627076da92333b675",
    "fd32b97c8ccd539bcf477c70c1846f865fea6226abd679245f0fcf6b940ab0a6"
  ],
  "site-workbench-geometry.js": [
    "0cd3e40399bb4a284003f4172d57022bd58da72e9494c02d72867b6f1d1729b4",
    "f1d8b9be2da7acb072815ec4b377bebf70186dcf64c83d87324c32b691221946"
  ]
};
const policy=JSON.parse(await readFile(join(publicRoot,'..','knowledge-member-tiers.json'),'utf8'));
for (const [name,[original,adaptation]] of Object.entries(productSources)) {
  assert.equal(custody.installedFromSource[name],original);
  assert.equal(policy.files[name].tier,'LITE');
  assert.equal(policy.files[name].sha256,adaptation);
  const actual=await readFile(join(runtimeRoot,name));
  assert.equal(actual.length,policy.files[name].byteLength);
  assert.equal(createHash('sha256').update(actual).digest('hex'),adaptation);
}
for (const [path, hash] of Object.entries(custody.installedFromSource)) {
  const bytes = await readFile(join(runtimeRoot, path));
  if (path.endsWith(".html")) {
    assert(bytes.includes('http-equiv="Content-Security-Policy"'), "Missing CSP in " + path);
  } else if (!adapted.has(path) && !Object.hasOwn(productSources,path)) {
    assert.equal(createHash("sha256").update(bytes).digest("hex"), hash, "Source digest mismatch in " + path);
  }
}
assert.match(await readFile(join(runtimeRoot, "vendor/three.module.js"), "utf8"), /const REVISION = '170';/);
const mime = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".json": "application/json", ".glb": "model/gltf-binary", ".png": "image/png"
};
const checks = async () => {
  const expect = (ok, message) => { if (!ok) throw Error(message); };
  const {buildRenderSceneFacts} = await import("/visual-v62/site-canvas-render-gallery.js");
  const {Matrix4} = await import("/visual-v62/vendor/three.module.js");
  const camera = {projectionMatrix: new Matrix4().makeScale(0.01, 0.01, 0.01).toArray(), worldMatrix: new Matrix4().toArray()};
  const roof = {id: "roof", type: "gable", x: 0, z: 0, w: 20, d: 12, h: 6, yaw: 0, slope: 18};
  const fitted = [-2, 2].map((z, i) => ({id: "pv-pv-" + (i + 1) + "-1", zoneId: "pv", x: 0, y: 8, z,
    w: 2, d: 1.2, tilt: 12, yaw: 0, mountHeight: 0.65, rackType: "raised-tilt"}));
  const describe = modules => buildRenderSceneFacts({camera, scene: {
    buildings: [roof], zones: [{id: "pv", buildingId: "roof"}], calibration: {confirmed: true},
  }, layout: {modules}}).arrays;
  const sameDirection = describe(fitted);
  expect(JSON.stringify(sameDirection.map(a => [a.roofAspectDeg, a.azimuthDeg, a.rows, a.columns])) ===
    JSON.stringify([[0, 180, 1, 1], [180, 180, 1, 1]]), "Two roof faces must retain separate layouts and the same panel direction");
  const oppositeDirection = describe([{...fitted[0], tilt: -18}, fitted[1]]);
  expect(oppositeDirection[0].azimuthDeg === 0 && oppositeDirection[0].tiltDeg === 18,
    "A reversed 3D tilt must turn the panel downhill direction by 180 degrees");
  const setup = async path => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:1200px;height:850px;border:0";
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.src = path;
    const loaded = new Promise(resolve => frame.addEventListener("load", resolve, { once: true }));
    document.body.append(frame);
    await loaded;
    return frame;
  };
  const editorPage = await setup("/visual-v62/site-canvas.html?host=1");
  const child = editorPage.contentWindow;
  const editor = child.yhcV62Editor;
  expect(editor, "Same-origin V62 editor bridge is missing");
  let changes = 0;
  child.addEventListener("yhc-v62-change", () => changes++);
  await editor.loadDesign({ scope: "test:account-a:project" });
  const empty = await editor.getDesign({ outputs: false });
  expect(empty.draft.scene.buildings.length === 0 && empty.capacity.pvKw === null, "Blank design must be unqualified");
  const reference = document.createElement("canvas");
  reference.width = reference.height = 64;
  const context = reference.getContext("2d");
  context.fillStyle = "#acf";
  context.fillRect(0, 0, 64, 64);
  const image = await new Promise(resolve => reference.toBlob(resolve));
  const alignmentPage = await setup("/visual-v62/site-canvas.html?host=1");
  const alignmentWindow = alignmentPage.contentWindow;
  const alignment = alignmentWindow.yhcV62Editor;
  const alignmentDoc = alignmentPage.contentDocument;
  const alignmentScope = "test:account-a:reference-alignment";
  const alignmentDesign = structuredClone(empty);
  alignmentDesign.draft.scene.buildings = [{
    id: "alignment-roof", name: "参考图对齐厂房", type: "flat", x: 0, z: 0, w: 12, d: 8, h: 5, yaw: 0,
  }];
  await alignment.loadDesign({ scope: alignmentScope, fallbackDesign: alignmentDesign });
  await alignment.setReferenceImage(new File([image], "top-alignment.png", { type: "image/png" }));
  const left = alignmentDoc.querySelector('input[data-input-view="left"]');
  const transfer = new alignmentWindow.DataTransfer();
  transfer.items.add(new alignmentWindow.File([image], "left-alignment.png", { type: "image/png" }));
  left.files = transfer.files;
  await left.onchange();
  const beforeAlignment = await alignment.getDesign({ outputs: false });
  alignmentDoc.querySelector('#reference-panel-host button[data-view="top"]').click();
  await new Promise(requestAnimationFrame);
  const alignmentPanel = alignmentDoc.getElementById("reference-alignment");
  expect(alignmentPanel && !alignmentPanel.hidden && alignmentPanel.dataset.view === "top",
    "Selecting a saved top reference must start its alignment");
  const canvasTools = alignmentDoc.getElementById("reference-canvas-tools");
  expect(canvasTools && !canvasTools.hidden && canvasTools.querySelectorAll("button").length === 3,
    "The selected image must show move, scale and rotate tools on the canvas");
  const viewportCanvas = alignmentDoc.querySelector("#viewport canvas");
  const rect = viewportCanvas.getBoundingClientRect();
  const drag = (from, to, end = "pointerup", target = viewportCanvas) => {
    for (const [type, point] of [["pointerdown", from], ["pointermove", to], [end, to]]) {
      target.dispatchEvent(new alignmentWindow.PointerEvent(type, {
        pointerId: 1, button: 0, bubbles: true, clientX: rect.left + point[0], clientY: rect.top + point[1],
      }));
    }
  };
  const canvasTool = name => canvasTools.querySelector('[data-reference-tool="' + name + '"]');
  const handlePoint = name => {
    const box = canvasTool(name).getBoundingClientRect();
    return [box.left - rect.left + box.width / 2, box.top - rect.top + box.height / 2];
  };
  const center = [rect.width / 2, rect.height / 2];
  const start = handlePoint("move");
  expect(alignmentDoc.elementFromPoint(rect.left + start[0], rect.top + start[1]) === canvasTool("move"),
    "The canvas tools must be clickable over the image");
  drag(start, [start[0] + 30, start[1] + 18], "pointerup", canvasTool("move"));
  const moved = (await alignment.getDesign({ outputs: false })).draft.refs.top;
  expect(moved.x > 0 && moved.y > 0, "Top movement must follow the view's right and down axes");
  expect(handlePoint("move")[0] > start[0] && handlePoint("move")[1] > start[1],
    "The toolbar must follow the selected reference as it moves");
  canvasTool("scale").click();
  expect(alignmentPanel.querySelector('[data-reference-tool="scale"]').getAttribute("aria-pressed") === "true",
    "The canvas scale tool must select the same mode in the sidebar");
  const scaleFrom = handlePoint("scale");
  drag(scaleFrom, [scaleFrom[0] + 24, scaleFrom[1]], "pointerup", canvasTool("scale"));
  const scaled = (await alignment.getDesign({ outputs: false })).draft.refs.top;
  expect(scaled.width > moved.width && scaled.x === moved.x && scaled.y === moved.y,
    "Changing reference width must preserve its center");
  alignmentPanel.querySelector('[data-reference-tool="rotate"]').click();
  expect(canvasTool("rotate").getAttribute("aria-pressed") === "true",
    "The sidebar rotation tool must select the same mode on the image");
  const [pivotX, pivotY] = [parseFloat(canvasTools.style.left), parseFloat(canvasTools.style.top)];
  const [rotateX, rotateY] = handlePoint("rotate");
  drag([rotateX, rotateY], [pivotX - (rotateY - pivotY), pivotY + (rotateX - pivotX)], "pointerup", canvasTool("rotate"));
  const rotated = (await alignment.getDesign({ outputs: false })).draft.refs.top;
  expect(Math.abs(rotated.rotationDeg - 90) < 1 && rotated.width === scaled.width,
    "A clockwise quarter turn must preserve the image size");
  const afterAlignment = await alignment.getDesign({ outputs: false });
  expect(JSON.stringify(afterAlignment.draft.scene) === JSON.stringify(beforeAlignment.draft.scene)
    && JSON.stringify(afterAlignment.draft.refs.left) === JSON.stringify(beforeAlignment.draft.refs.left),
    "Image alignment must never move buildings or alter another view");
  alignmentDoc.querySelector('#reference-panel-host button[data-view="left"]').click();
  expect(alignmentPanel.dataset.view === "left" && !canvasTools.hidden &&
    canvasTool("move").getAttribute("aria-pressed") === "true",
    "Selecting a side view must show the canvas tools for its own image");
  drag(center, [center[0] + 32, center[1] + 18], "pointercancel");
  expect(JSON.stringify((await alignment.getDesign({ outputs: false })).draft.refs.left) ===
    JSON.stringify(beforeAlignment.draft.refs.left), "Cancelling a reference drag must restore its prior placement");
  alignmentDoc.getElementById("finish-reference-alignment").click();
  expect(alignmentPanel.hidden && canvasTools.hidden, "Completing alignment must release reference editing");
  alignmentPage.remove();
  const recoveredAlignmentPage = await setup("/visual-v62/site-canvas.html?host=1");
  const recoveredAlignment = recoveredAlignmentPage.contentWindow.yhcV62Editor;
  await recoveredAlignment.loadDesign({ scope: alignmentScope });
  expect(JSON.stringify((await recoveredAlignment.getDesign({ outputs: false })).draft.refs.top) === JSON.stringify(rotated),
    "Reopening must restore the reference translation, proportions and rotation");
  const recoveredDoc = recoveredAlignmentPage.contentDocument;
  const recoveredWindow = recoveredAlignmentPage.contentWindow;
  const referenceTile = (doc, view) => doc.querySelector('#reference-panel-host button[data-view="' + view + '"]');
  referenceTile(recoveredDoc, "top").click();
  const removeReferenceButton = recoveredDoc.getElementById("delete-reference");
  expect(removeReferenceButton && !removeReferenceButton.closest("[hidden]"),
    "The selected view must offer reference image deletion");
  recoveredWindow.confirm = () => false;
  await removeReferenceButton.onclick();
  expect(referenceTile(recoveredDoc, "top").querySelector("img"), "Cancelling deletion must keep the image");
  recoveredWindow.confirm = () => true;
  const removingReference = removeReferenceButton.onclick();
  await recoveredAlignment.getDesign().then(
    () => { throw Error("Cannot save a stale reference during removal"); },
    error => expect(error.message.includes("参考图正在删除"), "Save must wait for the current deletion"),
  );
  await removingReference;
  expect(!referenceTile(recoveredDoc, "top").querySelector("img") &&
    referenceTile(recoveredDoc, "left").querySelector("img") &&
    recoveredDoc.getElementById("reference-canvas-tools").hidden,
    "Deleting the top reference must remove only its image and editing tools");
  const afterRemoval = await recoveredAlignment.getDesign();
  expect(JSON.stringify(afterRemoval.draft.scene) === JSON.stringify(beforeAlignment.draft.scene) &&
    JSON.stringify(afterRemoval.draft.refs) === JSON.stringify(beforeAlignment.draft.refs) &&
    afterRemoval.media.references.map(record => record.view).join() === "left",
    "Project save must retain geometry and the side image and clear the top reference placement");
  recoveredAlignmentPage.remove();
  const afterRemovalPage = await setup("/visual-v62/site-canvas.html?host=1");
  const afterRemovalEditor = afterRemovalPage.contentWindow.yhcV62Editor;
  for (const load of [{ scope: alignmentScope },
    { scope: alignmentScope + ":saved-project", fallbackDesign: afterRemoval }]) {
    await afterRemovalEditor.loadDesign(load);
    expect(!referenceTile(afterRemovalPage.contentDocument, "top").querySelector("img") &&
      referenceTile(afterRemovalPage.contentDocument, "left").querySelector("img"),
      "Reopening a local draft or the saved project must not restore the removed image");
  }
  await afterRemovalEditor.setReferenceImage(new File([image], "replacement.png", { type: "image/png" }));
  expect(JSON.stringify((await afterRemovalEditor.getDesign({ outputs: false })).draft.refs.top) ===
    JSON.stringify(beforeAlignment.draft.refs.top), "A replacement image must start at the default placement");
  afterRemovalPage.remove();
  await editor.setReferenceImage(new File([image], "top", { type: "image/png" }));
  let uploadRequests = 0;
  child.yhcSiteVisionProvider = { destination: "Test provider", recognize: () => { uploadRequests++; return null; } };
  child.confirm = () => false;
  [...child.document.querySelectorAll("button")].find(b => b.textContent === "一键识别建模").click();
  await new Promise(resolve => setTimeout(resolve, 40));
  expect(uploadRequests === 0, "Cancel must leave references local");
  const candidate = {
    schema: "yhc.site-vision.v1", scale: "approximate", orientation: "unknown",
    assets: [{ id: "warehouse", kind: "building", name: "测试厂房",
      points: [[-10, -6], [10, -6], [10, 6], [-10, 6]], height: null,
      profile: { category: "factory", roof: "flat", parapet: false, stairwell: null,
        openings: [], colors: { roof: "#5b747e", wall: "#e0ded4" }, floors: 1, floorHeight: 6 },
      confidence: 0.72 }],
    unknowns: ["测试候选"]
  };
  editor.previewRecognition(candidate);
  expect((await editor.getDesign({ outputs: false })).draft.scene.buildings.length === 0, "Preview changed the stored scene");
  editor.applyRecognition();
  const recognized = await editor.getDesign({ outputs: false });
  expect(recognized.draft.scene.buildings[0]?.referenceEstimate === true && !recognized.capacity.qualified, "Recognition must stay approximate");
  await editor.buildProposal().then(
    () => { throw Error("Unverified geometry was used for deterministic proposal"); },
    error => expect(/尺寸|校准/.test(error.message), "Expected a calibration requirement")
  );
  const qualified = recognized.draft;
  delete qualified.scene.buildings[0].referenceEstimate;
  qualified.scene.calibration = { confirmed: true, source: "Test calibrated dimensions" };
  qualified.scene.settings.pccConfirmed = true;
  qualified.scene.devices = [{ id: "test-pcc", kind: "pcc", name: "测试接入点", x: 15, z: 8 }];
  await editor.loadDesign({ scope: "test:account-a:project", design: { ...recognized, draft: qualified } });
  await editor.setModuleProduct({ widthMm: 1200, lengthMm: 2000, watts: 610 });
  await editor.buildProposal();
  await editor.saveView();
  const renderButton = [...child.document.querySelectorAll("button")].find(b => b.textContent === "一键AI效果图");
  let renderRequests = [];
  child.yhcSiteRenderProvider = { destination: "Test provider", sceneDevices: true, render: body => { renderRequests.push(body); return image; } };
  renderButton.click();
  await new Promise(resolve => setTimeout(resolve, 40));
  expect(renderRequests.length === 0, "Cancel must leave saved views local");
  child.confirm = () => true;
  const rendered = new Promise(resolve => child.addEventListener("yhc-v62-change", resolve, { once: true }));
  renderButton.click();
  await Promise.race([rendered, new Promise((_, reject) => setTimeout(() =>
    reject(Error("Render provider did not finish (" + renderRequests.length + " requests): " +
      child.document.querySelector("#status")?.textContent)), 5000))]);
  const payload = renderRequests[0];
  expect(Object.keys(payload).sort().join(",") === "image,sceneDevices,schema,task" && payload.image.type === "image/png",
    "Render provider must receive only the saved screenshot and allowed equipment metadata");
  expect(payload.sceneDevices.some(device => device.kind === "inverter") &&
    payload.sceneDevices.every(device => Object.keys(device).sort().join(",") === "kind,x,y" &&
      [device.x, device.y].every(position => Number.isInteger(position) && position >= 0 && position <= 100)),
    "Saved equipment kinds and projected positions did not reach the renderer");
  child.document.querySelector('[data-mode="wiring"]').click();
  const captured = await editor.getDesign();
  expect(captured.capacity.qualified && captured.capacity.pvKw > 0 && captured.capacity.moduleCount > 0,
    "Confirmed roof must yield drawing capacity");
  expect(captured.draft.mode === "wiring" && captured.draft.scene.settings.moduleWatt === 610,
    "Diagram mode or explicit product selection changed during capture");
  expect(captured.media.references[0]?.file.name === "top.png", "Top reference did not survive reload");
  expect(captured.outputs.images.length === 2 && captured.outputs.png?.type === "image/png", "Saved PNG view or AI image missing");
  const glb = new DataView(await captured.outputs.glb.arrayBuffer());
  expect(glb.getUint32(0, true) === 0x46546c67 && glb.getUint32(4, true) === 2, "Missing GLB v2 result");
  expect(captured.outputs.topology.includes("<svg") && captured.outputs.wiring.includes("<svg"), "Diagram outputs missing");
  expect(changes > 0, "Host did not receive change events");
  let lateRender;
  child.yhcSiteRenderProvider.render = () => new Promise(resolve => { lateRender = resolve; });
  renderButton.click();
  expect(typeof lateRender === "function", "Expected a pending request before switching draft");
  await editor.loadDesign({ scope: "test:account-b:project" });
  expect((await editor.getDesign()).media.references.length === 0, "Another owner received reference files");
  lateRender(image);
  await editor.loadDesign({ scope: "test:account-a:tool", fallbackDesign: captured });
  expect((await editor.getDesign()).outputs.images.length === 2, "Explicit scope copy lost the gallery");
  await editor.loadDesign({ scope: "test:account-a:tool", fallbackDesign: empty });
  expect((await editor.getDesign()).outputs.images.length === 2, "Fallback overwrote an existing child draft");
  editorPage.remove();
  const reopenedPage = await setup('/visual-v62/site-canvas.html?host=1');
  const reopened = reopenedPage.contentWindow.yhcV62Editor;
  await reopened.loadDesign({ scope: "test:account-a:project" });
  const resumed = await reopened.getDesign();
  expect(resumed.capacity.pvKw === captured.capacity.pvKw && resumed.media.references.length === 1
    && resumed.outputs.images.length === 2, "Reopening lost the draft, capacity or media or restored a late image");
  const { version, draft, capacity, media } = resumed;
  const split = { version, draft, capacity, media: { references: media.references } };
  const deferred = { scope: "test:account-a:deferred", fallbackDesign: split, deferGallery: true };
  await reopened.loadDesign(deferred);
  expect((await reopened.getDesign({ outputs: false })).capacity.pvKw === capacity.pvKw,
    "Large gallery is blocking access to the scene");
  await reopened.getDesign().then(
    () => { throw Error("Partial gallery could be saved"); },
    error => expect(error.message.includes("成果"), "Unexpected save failure")
  );
  await reopened.loadDesign(deferred);
  await reopened.setModuleProduct({ widthMm: 1130, lengthMm: 2280, watts: 600 });
  await reopened.restoreSavedGallery(media.gallery);
  const complete = await reopened.getDesign();
  expect(complete.draft.scene.settings.moduleWatt === 600 && complete.media.references.length === 1
    && complete.outputs.images.length === 2, "Deferred media replaced edits or lost previously saved assets");
  reopenedPage.remove();
  const { createViewport, renderViewContext } = await import("/visual-v62/site-canvas-viewport.js");
  const { PerspectiveCamera, WebGLRenderer } = await import("/visual-v62/vendor/three.module.js");
  const lens = new PerspectiveCamera(40, 2, 0.1, 200);
  lens.position.set(0, 10, 25);
  lens.lookAt(0, 10, 0);
  expect(renderViewContext(lens, "angle").horizonY === 50, "A level perspective should show a centered horizon");
  lens.lookAt(0, 0, 0);
  expect(renderViewContext(lens, "angle").background === "ground", "A downward view with no visible horizon must contain only ground");
  lens.lookAt(0, 35, 0);
  expect(renderViewContext(lens, "angle").background === "sky", "An upward view must keep empty sky above the scene");
  const shadowFrames = [];
  class ShadowRecordingRenderer extends WebGLRenderer {
    constructor(options) {
      super(options);
      const render = this.render.bind(this);
      this.render = (scene, camera) => {
        shadowFrames.push(scene.children.some(object => object.isDirectionalLight && object.castShadow));
        render(scene, camera);
      };
    }
  }
  const shadowHost = document.createElement("div");
  shadowHost.style.cssText = "width: 360px; height: 240px";
  document.body.append(shadowHost);
  const shadowViewport = createViewport(shadowHost, { Renderer: ShadowRecordingRenderer });
  try {
    shadowViewport.setView("top");
    const referenceImage = shadowViewport.exportPng({ clean: true, aiReference: true });
    expect(shadowFrames.slice(-2).join() === "false,true",
      "The AI reference must omit cast shadows and restore them in the editor: " + shadowFrames.slice(-2));
    await referenceImage;
    const savedImage = shadowViewport.exportPng({ clean: true });
    expect(shadowFrames.slice(-2).every(enabled => enabled), "Ordinary saved views must retain lighting");
    await savedImage;
  } finally {
    shadowViewport.destroy();
    shadowHost.remove();
  }
  const desktopPage = await setup("/visual-v62/site-canvas.html?host=1&current-view=1");
  const desktop = desktopPage.contentWindow;
  const desktopEditor = desktop.yhcV62Editor;
  const desktopDoc = desktop.document;
  const {readProjectRenderImages} = await import("/visual-v62/site-canvas-storage.js?load=gallery");
  const waitFor = async (condition, message) => {
    for (let count = 0; count < 200; count++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw Error(message);
  };
  await desktopEditor.loadDesign({ scope: "test:desktop:independent", design: { ...captured, draft: { ...captured.draft, mode: "3d" } } });
  const generate = desktopDoc.querySelector("#save-view");
  const dialog = desktopDoc.querySelector(".site-render-modal");
  expect(generate.textContent.includes("一键出效果图") && generate.textContent.includes("当前视角"), "Desktop needs a single current-view action");
  expect(!desktopDoc.querySelector("#render-gallery").textContent.includes("已保存视图"), "Saved source views must stay out of the desktop library");
  let request, deliver, calls = 0;
  desktop.confirm = () => { throw Error("Desktop generation called native confirmation"); };
  desktop.yhcSiteRenderProvider = {
    destination: "Test provider", sceneDevices: true, viewContext: true, billing: { ruleRevision: 4, points: 600 },
    geometryReferences: true,
    sceneFacts: true,
    render(body, onSubmitted) {
      calls++;
      request = body;
      onSubmitted();
      return new Promise(resolve => { deliver = resolve; });
    }
  };
  desktopDoc.querySelector('[data-camera="left"]').click();
  generate.click();
  generate.click();
  expect(dialog.open && dialog.textContent.includes("保存当前视角"), "Generation should open the preview before image capture");
  await waitFor(() => deliver, "Current view did not reach the render provider");
  expect(calls === 1 && request.image.type === "image/png" && request.billing.ruleRevision === 4, "One action must submit one billable request using the current view");
  expect(request.framing?.standardView.type === "image/jpeg" && request.framing?.regions.type === "image/png" &&
    !request.framing.photo, "The active view needs a standard oblique and a region map without an implicit photo");
  const selectedBuilding = captured.draft.scene.buildings[0];
  const facts = request.framing.sceneFacts;
  expect(facts.calibrated && facts.buildings.some(building => building.widthM === selectedBuilding.w &&
    building.depthM === selectedBuilding.d && building.eaveM === selectedBuilding.h) &&
    facts.arrays.reduce((count, array) => count + array.panelCount, 0) === captured.capacity.moduleCount,
    "The live render request must use the fitted dimensions and module count from the same draft");
  const primaryFrame = await createImageBitmap(request.image), regionFrame = await createImageBitmap(request.framing.regions);
  expect(primaryFrame.width === regionFrame.width && primaryFrame.height === regionFrame.height,
    "The region map must use the active view's exact pixel dimensions");
  const regionCanvas = document.createElement("canvas");
  regionCanvas.width = regionFrame.width;
  regionCanvas.height = regionFrame.height;
  const regionPaint = regionCanvas.getContext("2d");
  regionPaint.drawImage(regionFrame, 0, 0);
  const ids = new Set(regionPaint.getImageData(0, 0, regionFrame.width, regionFrame.height).data.filter((_, index) => index % 4 === 0));
  expect(ids.has(64) && ids.has(128) && ids.has(160) &&
    [...ids].every(id => [0, 32, 64, 96, 128, 160, 192, 224].includes(id)),
    "Side view expects wall, ground and sky with exact region colors: " + [...ids]);
  primaryFrame.close();
  regionFrame.close();
  expect(request.viewContext?.view === "left" && request.viewContext.background === "split" &&
    request.viewContext.horizonY > 30 && request.viewContext.horizonY < 85,
    "Side elevation must advertise the projected ground line: " + JSON.stringify(request.viewContext));
  const pixels = document.createElement("canvas");
  pixels.width = pixels.height = 48;
  const imageData = await createImageBitmap(request.image);
  const sample = pixels.getContext("2d");
  sample.drawImage(imageData, 0, 0, 48, 48);
  imageData.close();
  const skyPixel = sample.getImageData(3, 4, 1, 1).data;
  const groundPixel = sample.getImageData(3, 43, 1, 1).data;
  expect(skyPixel[2] > skyPixel[0] && groundPixel[1] > groundPixel[2], "The submitted PNG must already separate sky from the ground below");
  expect(dialog.textContent.includes("生成效果图") && !dialog.textContent.includes("Test provider"), "The open dialog must show generation progress without provider details");
  deliver(image);
  await waitFor(() => dialog.querySelector('button[aria-pressed="true"]')?.textContent === "效果图",
    "The result should open automatically in the same preview");
  const buttons = [...dialog.querySelectorAll("button")];
  buttons.find(button => button.textContent === "当前视角").click();
  expect(dialog.querySelector('button[aria-pressed="true"]')?.textContent === "当前视角", "Preview should switch to the exact source view");
  const paired = await desktopEditor.getDesign();
  const latest = paired.media.gallery.results[0];
  expect(latest.sourceViewId !== captured.media.gallery.views[0].id && paired.media.gallery.views[0].id === latest.sourceViewId &&
    paired.media.gallery.views[0].snapshot.view === "left",
    "The generated result must be paired with a fresh camera capture");
  const projectImages = await readProjectRenderImages("test:desktop:independent");
  expect(projectImages.some(asset => asset.id === latest.id && asset.label === "左视图 · AI 效果图" && asset.image.size === image.size),
    "The project must see the stored render without exporting the design again");
  expect(await readProjectRenderImages("test:other-account:independent") === undefined,
    "The project reader must stay within the account's own gallery");
  buttons.find(button => button.textContent === "删除这组图片").click();
  await waitFor(() => !dialog.open, "Deleting the selected pair did not close its preview");
  await desktopEditor.loadDesign({ scope: "test:desktop:independent" });
  const afterDelete = await desktopEditor.getDesign();
  expect(afterDelete.media.gallery.views.length === 1 && afterDelete.media.gallery.results.length === 1 &&
    afterDelete.media.gallery.results[0].id === captured.media.gallery.results[0].id, "Pair deletion must persist and retain legacy results");
  const projectAfterDelete = await readProjectRenderImages("test:desktop:independent");
  expect(!projectAfterDelete.some(asset => asset.id === latest.id || asset.id === latest.sourceViewId),
    "The project must no longer show the deleted render or its source view");
  desktopDoc.querySelector('#render-gallery button[aria-label="查看 AI 效果图"]').click();
  expect(dialog.open && dialog.querySelector(".site-render-preview-tabs").textContent === "当前视角效果图",
    "A previously generated effect must open with its original view");
  dialog.close();
  let firstRequestId, retryRequestId;
  desktop.yhcSiteRenderProvider.render = async (body, onSubmitted) => {
    onSubmitted();
    if (!firstRequestId) {
      firstRequestId = body.billing.requestId;
      throw Error("AI_SITE_REQUEST_PENDING");
    }
    retryRequestId = body.billing.requestId;
    return image;
  };
  generate.click();
  const retry = [...dialog.querySelectorAll("button")].find(button => button.textContent === "重试");
  await waitFor(() => dialog.open && !retry.hidden, "An uncertain response must let the user retry");
  retry.click();
  await waitFor(() => dialog.querySelector('button[aria-pressed="true"]')?.textContent === "效果图",
    "Retry should open the effect in the same dialog");
  expect(retryRequestId && firstRequestId === retryRequestId, "Retry must reuse the original billing request");
  desktopPage.remove();
  for (const entry of [
    "pv-systems.html?scene=commercial-lv", "storage-systems.html?scene=storage-ci-cabinet",
    "energy-systems.html?scene=charge-depot", "energy-systems.html?scene=wind-farm",
    "energy-systems.html?scene=microgrid-grid-wind-pv-storage", "system-diagrams.html?scene=pv",
    "charging.html?asset=ev-vehicle-dc", "chain.html?asset=polysilicon"
  ]) {
    const frame = await setup("/visual-v62/" + entry);
    const doc = frame.contentDocument;
    const selector = entry.startsWith("system-diagrams") ? "#drawing svg" : "canvas";
    for (let retry = 0; retry < 80 && !doc.querySelector(selector); retry++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    expect(doc.querySelector(selector),
      "Knowledge visualization did not mount: " + entry + " (" + doc.querySelector("#status")?.textContent + ")");
    frame.remove();
  }
};

const html = `<!doctype html><meta charset="utf-8"><title>V62 runtime test</title><body>
<script type="importmap">{"imports":{"three":"/visual-v62/vendor/three.module.js"}}</script>
<script>(${checks})().then(() => report("PASS"), error => report(error.stack));
function report(message) {
  fetch("/report", { method: "POST", body: message });
}</script></body>`;
const requests = new Set();
const missing = new Set();
let report;
const outcome = new Promise(resolve => { report = resolve; });
const server = createServer(async (request, response) => {
  const path = new URL(request.url, "http://localhost").pathname;
  if (path === "/report") {
    const chunks = [];
    for await (const data of request) chunks.push(data);
    response.end();
    report(Buffer.concat(chunks).toString());
    return;
  }
  if (path === "/") {
    response.writeHead(200, { "content-type": "text/html" }).end(html);
    return;
  }
  if (path === "/favicon.ico") {
    response.writeHead(204).end();
    return;
  }
  requests.add(path);
  const file = resolve(publicRoot, "." + path);
  try {
    assert(file.startsWith(publicRoot + sep));
    const body = await readFile(file);
    response.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream" }).end(body);
  } catch {
    missing.add(path);
    response.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const profile = await mkdtemp(join(tmpdir(), "yhcpower-v62-browser-"));
const browser = [
  process.env.V62_CHROMIUM,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/chromium"
].find(path => path && existsSync(path));
assert(browser, "Set V62_CHROMIUM to a Chromium executable");
const child = spawn(browser, [
  "--headless", "--no-first-run", "--disable-background-networking",
  "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--mute-audio",
  "--window-size=1440,1000", `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}`
], { stdio: "ignore", windowsHide: true });
child.on("error", error => report(error.stack));
child.on("exit", code => report("Chromium exited before verification: " + code));
const timer = setTimeout(() => report("Browser test timed out (" + requests.size + " assets requested)"), 45_000);
try {
  assert.equal(await outcome, "PASS");
  assert.equal(missing.size, 0, "Missing runtime files: " + [...missing].join(", "));
  assert(requests.has("/visual-v62/vendor/three.module.js"), "Bundled Three.js was never loaded");
  assert([...requests].some(path => path.endsWith(".glb")), "Knowledge browser did not request a GLB");
  console.log("V62 browser verified scope isolation, reference alignment and gallery round-trip, recognition consent, capacity, PNG, GLB, diagrams and knowledge routes.");
} finally {
  clearTimeout(timer);
  child.kill();
  server.closeAllConnections();
  server.close();
  assert(resolve(profile).startsWith(resolve(tmpdir()) + sep + "yhcpower-v62-browser-"));
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
}
