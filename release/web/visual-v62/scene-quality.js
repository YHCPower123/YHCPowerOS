// One way to draw every 3D scene of the platform: the rendering editor, the product viewer
// and the teaching scenes. The Three.js library is passed in, because the static pages and the
// applications carry their own copy. The static pages use the copy that scripts/models3d/sync.mjs makes.
//
// It removes the two faults the scenes had in common:
//  - flicker: the camera started 1 cm in front of the lens and ended kilometres away, which leaves
//    no precision for surfaces close to each other. The start now follows the nearest visible object,
//    and faces that share a plane are drawn in a fixed order.
//  - wrong shadows: the shadow map covered a fixed area, so large sites lost their shadows at the edge
//    and small ones got blurred bands. It now covers exactly the objects that are there.

const NEAREST = .02;
const states = new WeakMap();

function drawable(object) {
  return Boolean((object.isMesh || object.isLine || object.isPoints || object.isSprite) && object.geometry && object.material);
}

/** World boxes of everything visible. Measured again only when something may have moved. */
function measure(T, scene, state) {
  const boxes = [], casters = new T.Box3(), box = new T.Box3();
  scene.traverseVisible(object => {
    // Backdrops that are always drawn (sky, distant photo) do not take part in the depth range.
    if (!drawable(object) || !object.frustumCulled || object.userData.sceneBackdrop) return;
    if (object.isInstancedMesh) {
      const version = object.instanceMatrix.version + ':' + object.count;
      if (!object.boundingBox || state.instances.get(object) !== version) {
        object.computeBoundingBox();
        state.instances.set(object, version);
      }
      box.copy(object.boundingBox);
    } else {
      if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
      box.copy(object.geometry.boundingBox);
    }
    if (box.isEmpty()) return;
    box.applyMatrix4(object.matrixWorld);
    if (![box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].every(Number.isFinite)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    const onTop = materials.every(material => material.depthTest === false);
    if (!onTop) boxes.push(box.clone());
    if (state.plain && object.isMesh && !onTop && materials.every(material => material.isMeshStandardMaterial)) {
      object.receiveShadow = true;
      object.castShadow = materials.every(material => !material.transparent);
    }
    if (object.castShadow && !onTop) casters.union(box);
    for (const material of materials) separate(material, state);
  });
  state.boxes = boxes;
  state.casters = casters;
}

/** Two materials on the same plane: always the same one in front, instead of a pattern that changes with the view. */
function separate(material, state) {
  if (state.materials.has(material)) return;
  state.materials.add(material);
  if (material.polygonOffset || material.transparent || material.isLineBasicMaterial || material.isSpriteMaterial) return;
  material.polygonOffset = true;
  material.polygonOffsetFactor = 0;
  material.polygonOffsetUnits = (state.order++ % 12) * 2;
}

function fitDepth(T, camera, state) {
  if (!state.boxes.length || !(camera.isPerspectiveCamera || camera.isOrthographicCamera)) return;
  const {eye, forward, corner} = state;
  camera.getWorldPosition(eye);
  camera.getWorldDirection(forward);
  let near = Infinity, far = 0;
  for (const box of state.boxes) {
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(eye);
      const depth = corner.dot(forward);
      low = Math.min(low, depth); high = Math.max(high, depth);
    }
    if (high <= 0 && camera.isPerspectiveCamera) continue;
    far = Math.max(far, high);
    if (camera.isPerspectiveCamera) {
      // The distance to the box, not its lowest depth: a wide floor passes under the camera.
      low = Math.max(low, box.distanceToPoint(eye) * .45);
    }
    near = Math.min(near, low);
  }
  if (!Number.isFinite(near)) return;
  if (camera.isPerspectiveCamera) {
    near = Math.max(NEAREST, near * .9);
    far = Math.max(near * 4, far * 1.05 + .5);
  } else {
    const margin = Math.max(.5, (far - near) * .02);
    near -= margin; far += margin;
  }
  if (Math.abs(camera.near - near) < near * .004 && Math.abs(camera.far - far) < far * .004) return;
  camera.near = near; camera.far = far;
  camera.updateProjectionMatrix();
}

function fitShadows(T, scene, state) {
  const casters = state.casters;
  if (casters.isEmpty()) return;
  scene.traverseVisible(light => {
    if (!light.isDirectionalLight || !light.castShadow || light.userData.ownShadow) return;
    const {eye, forward, corner, across, upward} = state, shadow = light.shadow, camera = shadow.camera;
    light.updateWorldMatrix(true, false);
    light.target.updateWorldMatrix(true, false);
    eye.setFromMatrixPosition(light.matrixWorld);
    corner.setFromMatrixPosition(light.target.matrixWorld);
    // The same axes the renderer gives the shadow camera.
    state.view.lookAt(eye, corner, camera.up);
    across.setFromMatrixColumn(state.view, 0); upward.setFromMatrixColumn(state.view, 1);
    forward.setFromMatrixColumn(state.view, 2).negate();
    let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity, near = Infinity, far = -Infinity;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? casters.max.x : casters.min.x, i & 2 ? casters.max.y : casters.min.y,
        i & 4 ? casters.max.z : casters.min.z).sub(eye);
      const x = corner.dot(across), y = corner.dot(upward), z = corner.dot(forward);
      left = Math.min(left, x); right = Math.max(right, x);
      bottom = Math.min(bottom, y); top = Math.max(top, y);
      near = Math.min(near, z); far = Math.max(far, z);
    }
    const edge = Math.max(right - left, top - bottom) * .02 + .05;
    // A low sun throws shadows far behind the objects.
    far += (casters.max.y - casters.min.y) / Math.max(.08, Math.abs(forward.y)) + edge;
    const next = {left: left - edge, right: right + edge, bottom: bottom - edge, top: top + edge, near: near - edge, far};
    const span = Math.max(next.right - next.left, next.top - next.bottom);
    const size = Math.min(state.maxShadow, span > 45 ? 4096 : 2048);
    if (shadow.mapSize.x !== size) {
      shadow.mapSize.set(size, size);
      shadow.map?.dispose(); shadow.map = null;
    }
    if (Object.keys(next).some(key => Math.abs(camera[key] - next[key]) > span * .001)) {
      Object.assign(camera, next);
      camera.updateProjectionMatrix();
    }
    const texel = span / size;
    shadow.normalBias = texel * 1.6;
    shadow.bias = -texel * .5 / (next.far - next.near);
    shadow.radius = light.userData.softness ?? 1.6;
  });
}

/** Soft light from all sides. Without it metal parts turn black. */
function surroundings(T, renderer) {
  const room = new T.Scene(), sphere = new T.SphereGeometry(10, 24, 16), colors = [];
  const position = sphere.getAttribute('position');
  const ground = new T.Color(0x8d989c), horizon = new T.Color(0xe9eff2), sky = new T.Color(0xffffff), color = new T.Color();
  for (let i = 0; i < position.count; i++) {
    const height = position.getY(i) / 10;
    if (height < 0) color.lerpColors(horizon, ground, Math.min(1, -height * 3)); else color.lerpColors(horizon, sky, height);
    colors.push(color.r, color.g, color.b);
  }
  sphere.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  room.add(new T.Mesh(sphere, new T.MeshBasicMaterial({vertexColors: true, side: T.BackSide})));
  for (const [x, y, z, width, height, strength] of [[-5, 6, 5, 4, 3, 5], [6, 5, 2, 2.5, 4, 3], [0, 7, -5, 6, 1.5, 3]]) {
    const lamp = new T.Mesh(new T.PlaneGeometry(width, height),
      new T.MeshBasicMaterial({color: new T.Color(strength, strength, strength), side: T.DoubleSide}));
    lamp.position.set(x, y, z); lamp.lookAt(0, 0, 0); room.add(lamp);
  }
  const generator = new T.PMREMGenerator(renderer), texture = generator.fromScene(room, .03).texture;
  generator.dispose();
  room.traverse(object => { object.geometry?.dispose(); object.material?.dispose(); });
  return texture;
}

/**
 * Makes the renderer look after depth range, shadows and surrounding light by itself.
 * `light`: strength of the surrounding light; 0 leaves it out.
 */
export function useSceneQuality(T, renderer, {light = .24} = {}) {
  const draw = renderer.render.bind(renderer);
  let room = null, preparing = false;
  // Pages that place something relative to the camera's range call this before they do so.
  renderer.prepareView = (scene, camera) => {
    let state = states.get(scene);
    if (!state) {
      state = {materials: new WeakSet(), instances: new WeakMap(), order: 0, boxes: [], casters: new T.Box3(), measured: -Infinity,
        eye: new T.Vector3(), forward: new T.Vector3(), corner: new T.Vector3(), across: new T.Vector3(),
        upward: new T.Vector3(), view: new T.Matrix4(), maxShadow: Math.min(4096, renderer.capabilities?.maxTextureSize ?? 2048)};
      states.set(scene, state);
      // A page that never chose how bright colours are shown: white parts came out as flat white areas
      // and nothing threw a shadow. It gets the same picture as the others.
      state.plain = renderer.toneMapping === T.NoToneMapping;
      if (state.plain) {
        renderer.toneMapping = T.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = T.PCFShadowMap;
        let sun = null;
        scene.traverse(object => { if (object.isDirectionalLight && (!sun || object.intensity > sun.intensity)) sun = object; });
        if (sun) sun.castShadow = true;
      }
      if (light && !scene.environment) {
        preparing = true;
        try { room ??= surroundings(T, renderer); } finally { preparing = false; }
        if (room) { scene.environment = room; scene.environmentIntensity = light; }
      }
    }
    scene.updateMatrixWorld();
    if (!camera.parent) camera.updateMatrixWorld();
    // Moving parts change slowly compared to the margins, so a running scene is not measured for every frame.
    const now = performance.now(), count = renderer.info?.memory?.geometries ?? 0;
    if (now - state.measured > (state.cost > 4 ? 400 : 100) || count !== state.count) {
      measure(T, scene, state);
      state.count = count; state.cost = performance.now() - now; state.measured = performance.now();
      fitShadows(T, scene, state);
    }
    fitDepth(T, camera, state);
  };
  renderer.render = (scene, camera) => {
    if (scene?.isScene && !preparing) renderer.prepareView(scene, camera);
    draw(scene, camera);
  };
  return renderer;
}

/** For the static pages: the same as `new WebGLRenderer(options)`, with the shared quality settings. */
export function createSceneRenderer(T, options, quality) {
  return useSceneQuality(T, new T.WebGLRenderer(options), quality);
}
