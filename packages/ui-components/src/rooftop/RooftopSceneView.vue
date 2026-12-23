<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  AmbientLight, BoxGeometry, BufferGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, Object3D, Path, PerspectiveCamera, Raycaster, Scene, Shape, ShapeGeometry,
  Vector2, Vector3, WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { RooftopPoint, RooftopScene } from "./geometry";

const props = defineProps<{ scene: RooftopScene; selected: string }>();
const emit = defineEmits<{ select: [id: string]; fallback: [] }>();
const host = ref<HTMLDivElement>();
let renderer: WebGLRenderer | undefined;
let controls: OrbitControls | undefined;
let observer: ResizeObserver | undefined;
let panels: InstancedMesh | undefined;
let content = new Group();
let sceneSize = 1;
let centreHeight = 0;
let pointerStart: { x: number; y: number } | undefined;
const world = new Scene();
const camera = new PerspectiveCamera(43, 1, 0.01, 1000);
const raycaster = new Raycaster();

function render() {
  renderer?.render(world, camera);
  if (host.value) host.value.dataset.cameraPosition = camera.position.toArray().map(value => value.toFixed(4)).join(",");
}

function face(ring: readonly RooftopPoint[], origin: RooftopPoint, height: number, color: number,
    holes: readonly (readonly RooftopPoint[])[] = []) {
  const vertices = (points: readonly RooftopPoint[]) => points.map(p => new Vector2(p.x - origin.x, origin.y - p.y));
  const shape = new Shape(vertices(ring));
  for (const hole of holes) shape.holes.push(new Path(vertices(hole)));
  const mesh = new Mesh(new ShapeGeometry(shape), new MeshBasicMaterial({ color, side: DoubleSide }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = height;
  return mesh;
}

function walls(roof: readonly RooftopPoint[], origin: RooftopPoint, height: number) {
  const positions: number[] = [];
  roof.forEach((point, index) => {
    const next = roof[(index + 1) % roof.length]!;
    const x = point.x - origin.x, z = point.y - origin.y;
    const u = next.x - origin.x, v = next.y - origin.y;
    positions.push(x, 0, z, u, 0, v, x, height, z, u, 0, v, u, height, v, x, height, z);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return new Mesh(geometry, new MeshStandardMaterial({ color: 0x8b9da7, side: DoubleSide }));
}

function releaseContent() {
  content.traverse(object => {
    if (object instanceof Mesh || object instanceof LineSegments) {
      object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      materials.forEach(material => material.dispose());
    }
    if (object instanceof InstancedMesh) object.dispose();
  });
  world.remove(content);
  panels = undefined;
}

function frame(mode: "orbit" | "top" = "orbit") {
  if (!controls) return;
  if (mode === "top") camera.position.set(0, centreHeight + sceneSize * 1.8, sceneSize * 0.001);
  else camera.position.set(sceneSize * 0.9, centreHeight + sceneSize * 0.9, sceneSize * 1.1);
  controls.target.set(0, centreHeight, 0);
  controls.minDistance = Math.max(.05, sceneSize * .025);
  controls.maxDistance = sceneSize * 6;
  controls.update();
  render();
}

function highlight() {
  if (!panels) return;
  props.scene.modules.forEach((item, index) => panels?.setColorAt(index, new Color(item.id === props.selected ? "#f6a633" : "#176cb9")));
  if (panels.instanceColor) panels.instanceColor.needsUpdate = true;
  render();
}

function drawScene(reset: boolean) {
  if (!renderer) return;
  releaseContent();
  content = new Group();
  const regions = props.scene.regions ?? [{ id: undefined, roof: props.scene.roof, heightM: 0, excluded: props.scene.excluded }];
  const roofs = regions.flatMap(region => region.roof);
  const xs = roofs.map(p => p.x), ys = roofs.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const origin = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const height = Math.max(...regions.map(region => region.heightM));
  const heights = new Map(regions.map(region => [region.id, region.heightM]));
  centreHeight = height / 2;
  sceneSize = Math.max(1, x1 - x0, y1 - y0, height);
  camera.near = sceneSize * .01;
  camera.far = sceneSize * 10;
  camera.updateProjectionMatrix();
  for (const { roof, heightM, excluded } of regions) {
    if (heightM) content.add(walls(roof, origin, heightM));
    content.add(face(roof, origin, heightM, 0xc9d6db));
    for (const [outer, ...inner] of excluded) {
      if (!outer) continue;
      const points = (ring: readonly [number, number][]) => ring.map(([x, y]) => ({ x, y }));
      const exclusion = face(points(outer), origin, heightM, 0xb56562, inner.map(points));
      exclusion.material.polygonOffset = true;
      exclusion.material.polygonOffsetFactor = -2;
      exclusion.material.polygonOffsetUnits = -2;
      content.add(exclusion);
    }
  }
  const { specification, angle } = props.scene.placement;
  panels = new InstancedMesh(new BoxGeometry(specification.width, .06, specification.length),
    new MeshStandardMaterial({ roughness: .65, metalness: .18 }), props.scene.modules.length);
  const transform = new Object3D();
  const frames: number[] = [];
  props.scene.modules.forEach((item, index) => {
    const elevation = heights.get(item.regionId) ?? 0;
    transform.position.set(item.center.x - origin.x, elevation + .05, item.center.y - origin.y);
    transform.rotation.y = -(angle % 360) * Math.PI / 180;
    transform.updateMatrix();
    panels!.setMatrixAt(index, transform.matrix);
    item.corners.forEach((point, i) => {
      const next = item.corners[(i + 1) % item.corners.length]!;
      frames.push(point.x - origin.x, elevation + .081, point.y - origin.y, next.x - origin.x, elevation + .081, next.y - origin.y);
    });
  });
  panels.instanceMatrix.needsUpdate = true;
  content.add(panels);
  const frameGeometry = new BufferGeometry();
  frameGeometry.setAttribute("position", new Float32BufferAttribute(frames, 3));
  content.add(new LineSegments(frameGeometry, new LineBasicMaterial({ color: 0x194063 })));
  content.rotation.y = (props.scene.northDegrees ?? 0) * Math.PI / 180;
  world.add(content);
  if (reset) frame();
  highlight();
}

function resize() {
  if (!host.value || !renderer) return;
  const { clientWidth, clientHeight } = host.value;
  if (!clientWidth || !clientHeight) return;
  renderer.setSize(clientWidth, clientHeight, false);
  camera.aspect = clientWidth / clientHeight;
  camera.updateProjectionMatrix();
  render();
}

function recordPointer(event: PointerEvent) {
  pointerStart = event.button === 0 ? { x: event.clientX, y: event.clientY } : undefined;
}
function pick(event: PointerEvent) {
  const start = pointerStart;
  pointerStart = undefined;
  if (!start || !renderer || !panels || Math.hypot(start.x - event.clientX, start.y - event.clientY) > 5) return;
  const box = renderer.domElement.getBoundingClientRect();
  raycaster.setFromCamera(new Vector2((event.clientX - box.left) * 2 / box.width - 1, 1 - (event.clientY - box.top) * 2 / box.height), camera);
  const picked = raycaster.intersectObject(panels)[0]?.instanceId;
  if (picked !== undefined) emit("select", props.scene.modules[picked]?.id ?? "");
}

function contextLost() { emit("fallback"); }

onMounted(() => {
  if (!host.value) return;
  try {
    renderer = new WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.setAttribute("aria-label", "可旋转屋顶三维图");
    renderer.domElement.addEventListener("webglcontextlost", contextLost, { once: true });
    host.value.appendChild(renderer.domElement);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI / 2;
    controls.addEventListener("change", render);
    world.background = new Color("#eef5f8");
    world.add(new AmbientLight(0xffffff, 1.6));
    const light = new DirectionalLight(0xffffff, 2);
    light.position.set(3, 6, 4);
    world.add(light);
    drawScene(true);
    resize();
    observer = new ResizeObserver(resize);
    observer.observe(host.value);
  } catch { emit("fallback"); }
});
watch(() => props.scene, () => drawScene(false));
watch(() => props.selected, highlight);
onBeforeUnmount(() => {
  observer?.disconnect();
  controls?.dispose();
  releaseContent();
  if (renderer) {
    renderer.domElement.removeEventListener("webglcontextlost", contextLost);
    renderer.dispose();
    renderer.forceContextLoss();
  }
});
</script>

<template>
  <div class="roof-three">
    <div class="roof-three-controls" role="group" aria-label="三维相机">
      <button type="button" @click="frame('top')">俯视</button>
      <button type="button" @click="frame()">鸟瞰</button>
      <button type="button" @click="frame()">重置视角</button>
      <span v-if="scene.northDegrees !== undefined">底图北向 {{ scene.northDegrees }}°</span>
      <span>拖拽旋转 · 滚轮缩放 · 右键拖拽平移</span>
    </div>
    <div ref="host" class="roof-three-host" data-rooftop-webgl @pointerdown="recordPointer" @pointerup="pick"></div>
  </div>
</template>

<style scoped>
.roof-three-controls { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin-bottom: .65rem; }
.roof-three-controls button { font: inherit; padding: .45rem .68rem; background: var(--yhc-surface, #fff); border: 1px solid var(--yhc-line, #dce6ee); border-radius: .5rem; color: inherit; cursor: pointer; }
.roof-three-controls span { color: var(--yhc-text-muted, #526d80); }
.roof-three-host { height: clamp(21rem, 55vh, 43rem); overflow: hidden; border: 1px solid var(--yhc-line, #dce6ee); border-radius: .65rem; }
.roof-three-host :deep(canvas) { display: block; width: 100%; height: 100%; }
</style>
