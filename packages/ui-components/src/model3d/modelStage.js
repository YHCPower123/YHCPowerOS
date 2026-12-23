// The one place where a single product is shown: product library, admin and the small preview pictures.
import {createSceneRenderer} from './sceneQuality.js';
import {disposeModel} from './modelFile.js';

/** @param canvas {HTMLCanvasElement} */
export function createModelStage(T, canvas, {OrbitControls = null, transparent = false, pixelRatio = 1} = {}) {
  const renderer = createSceneRenderer(T, {canvas, antialias: true, alpha: transparent, preserveDrawingBuffer: transparent}, {light: .42});
  renderer.setPixelRatio(pixelRatio);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(30, 1, .1, 100);
  if (!transparent) scene.background = new T.Color(0xeef3f5);
  const sky = new T.HemisphereLight(0xffffff, 0xaab6ba, 1.1);
  const sun = new T.DirectionalLight(0xfff6e8, 2.3), side = new T.DirectionalLight(0xdcebff, .7);
  sun.castShadow = true;
  const floor = new T.Mesh(new T.CircleGeometry(1, 64), new T.ShadowMaterial({opacity: .2}));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
  const holder = new T.Group();
  scene.add(sky, sun, sun.target, side, floor, holder);
  const controls = OrbitControls ? new OrbitControls(camera, canvas) : null;
  let model = null, home = null, frame = 0, disposed = false;

  function draw() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { if (!disposed) renderer.render(scene, camera); });
  }
  controls?.addEventListener('change', draw);

  function bounds() {
    const box = new T.Box3();
    // Cables that lead away would make the device itself small.
    holder.traverse(object => { if (object.isMesh && object.userData.part !== 'lead') box.expandByObject(object); });
    return box.isEmpty() ? box.setFromObject(holder) : box;
  }
  function reset() {
    if (!home) return;
    const {center, radius, flat} = home;
    const angle = Math.atan(Math.tan(camera.fov * Math.PI / 360) * Math.min(1, camera.aspect));
    camera.position.set(.62, flat ? .5 : .42, 1).normalize().multiplyScalar(radius / Math.sin(angle) * .98).add(center);
    camera.lookAt(center);
    if (controls) { controls.target.copy(center); controls.minDistance = radius * .15; controls.maxDistance = radius * 14; controls.update(); }
    draw();
  }
  return {
    scene, camera, renderer,
    show(root, {leads = false} = {}) {
      disposeModel(model);
      holder.rotation.set(0, 0, 0); holder.clear();
      model = root; holder.add(root);
      root.traverse(object => { if (object.isMesh && object.userData.part === 'lead') object.visible = leads; });
      let box = bounds();
      const size = box.getSize(new T.Vector3()), flat = size.y < Math.min(size.x, size.z) * .16 && Math.max(size.x, size.z) < 4;
      // A panel lying on its back shows nothing; it is put up like on a stand. Roads and grounds stay down.
      if (flat) { holder.rotation.x = 58 * Math.PI / 180; holder.updateMatrixWorld(true); box = bounds(); }
      const sphere = box.getBoundingSphere(new T.Sphere());
      home = {center: sphere.center, radius: Math.max(.001, sphere.radius), flat};
      floor.position.set(sphere.center.x, box.min.y - sphere.radius * .002, sphere.center.z);
      floor.scale.setScalar(sphere.radius * 4);
      sun.position.set(-.55, 1.25, .8).multiplyScalar(sphere.radius * 3).add(sphere.center);
      sun.target.position.copy(sphere.center);
      side.position.set(1.2, .5, .6);
      reset();
    },
    setLeads(visible) {
      model?.traverse(object => { if (object.isMesh && object.userData.part === 'lead') object.visible = visible; });
      draw();
    },
    /** One part in colour, the rest faint; `null` shows everything again. */
    highlight(part) {
      model?.traverse(object => {
        if (!object.isMesh || object.userData.part === 'lead') return;
        const own = object.userData.ownMaterial ??= object.material;
        if (part === null || object.userData.part === part) object.material = own;
        else {
          const faint = object.userData.faintMaterial ??= Object.assign(own.clone(), {transparent: true, opacity: .1, depthWrite: false});
          object.material = faint;
        }
      });
      draw();
    },
    turn(degrees) {
      if (!home) return;
      const offset = camera.position.clone().sub(home.center).applyAxisAngle(new T.Vector3(0, 1, 0), degrees * Math.PI / 180);
      camera.position.copy(home.center).add(offset); camera.lookAt(home.center); controls?.update(); draw();
    },
    zoom(factor) {
      const target = controls?.target ?? home?.center;
      if (!target) return;
      camera.position.sub(target).multiplyScalar(factor).add(target); controls?.update(); draw();
    },
    resize(width, height) {
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height; camera.updateProjectionMatrix();
      draw();
    },
    reset,
    renderNow() { renderer.render(scene, camera); },
    dispose() {
      disposed = true; cancelAnimationFrame(frame); controls?.dispose();
      model?.traverse(object => object.userData.faintMaterial?.dispose());
      disposeModel(model); floor.geometry.dispose(); floor.material.dispose();
      scene.environment?.dispose(); renderer.dispose(); renderer.forceContextLoss();
    },
  };
}
