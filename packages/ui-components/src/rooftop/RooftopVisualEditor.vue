<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { assessRooftop, buildRooftopScene, moveModule, type RooftopPoint, type RooftopInput, type RooftopScene, type RooftopRegion } from "./geometry";
import type { RooftopDesign, RooftopProduct, RooftopView } from "./design";

const RooftopSceneView = defineAsyncComponent(() => import("./RooftopSceneView.vue"));
const props = defineProps<{ projectName?: string | undefined; design?: RooftopDesign | undefined;
  initialView?: RooftopView | undefined; saveDesign?: ((design: RooftopDesign) => Promise<void>) | undefined;
  products?: readonly RooftopProduct[] | undefined; projectProductKey?: string | undefined; productReadError?: boolean | undefined }>();
const emit = defineEmits<{ change: [dirty: boolean]; saving: [busy: boolean] }>();
type DrawTool = "reference" | "roof" | "exclusion";
type Source = RooftopDesign["source"] & { url: string; width: number; height: number };
type Vertex = { key: string; point: RooftopPoint; tool: DrawTool; index: number; region?: number };

function imageSource(source: RooftopDesign["source"], size: RooftopInput["image"]): Source {
  return { ...source, width: size.width, height: size.height, url: URL.createObjectURL(source.image) };
}

const saved = props.design;
const placement = saved?.scene.placement;
const source = shallowRef(saved && imageSource(saved.source, saved.input.image));
const busy = ref(false);
const saving = ref(false);
const savedOnDevice = ref(!!saved);
const saveError = ref("");
let uploadKey = 0;
const svg = ref<SVGSVGElement>();
const tool = ref<DrawTool>();
const pending = ref<RooftopPoint[]>([]);
const copyPoints = (ring: readonly RooftopPoint[] = []) => ring.map(point => ({ ...point }));
const reference = ref(copyPoints(saved?.input.reference));
const regions = ref<RooftopRegion[]>(saved?.input.regions?.map(region => ({ ...region, ring: copyPoints(region.ring) }))
  ?? [{ id: "roof-1", heightM: 0, ring: copyPoints(saved?.input.roof) }]);
const activeRegionId = ref(regions.value[0]!.id);
const activeRegion = computed(() => regions.value.find(region => region.id === activeRegionId.value)!);
const roof = computed(() => activeRegion.value.ring);
const northDegrees = ref<number | string>(saved?.input.northDegrees ?? 0);
const exclusions = ref(saved?.input.exclusions.map(copyPoints) ?? []);
const zoom = ref(1);
const imageKind = ref<"" | "plan" | "perspective">(saved ? "plan" : "");
const referenceMetres = ref<number | string>(saved?.input.referenceMetres ?? "");
const modelName = ref(placement?.specification.name ?? "");
const widthMm = ref<number | string>(placement ? placement.specification.width * 1000 : "");
const lengthMm = ref<number | string>(placement ? placement.specification.length * 1000 : "");
const watts = ref<number | string>(placement?.specification.watts ?? "");
const setback = ref<number | string>(placement?.setback ?? 0);
const gap = ref<number | string>(placement?.gap ?? 0.05);
const angle = ref<number | string>(placement?.angle ?? 0);
const limit = ref<number | string>(placement?.limit ?? "");
const productKey = ref(saved?.productKey ?? "");
const error = ref("");
const scene = shallowRef(saved?.scene);
const view = ref<RooftopView>(saved ? props.initialView ?? "plan" : "plan");
const selected = ref("");
const moduleX = ref<number | string>("");
const moduleY = ref<number | string>("");
const tools = [{ key: "reference", label: "参考线" }, { key: "roof", label: "屋顶轮廓" }, { key: "exclusion", label: "禁布区" }] as const;
let drag: { vertex: Vertex; pointer: number; start: RooftopPoint } | undefined;
const input = computed<RooftopInput | undefined>(() => source.value && ({
  image: { width: source.value.width, height: source.value.height },
  planimetric: imageKind.value === "plan", reference: reference.value, referenceMetres: Number(referenceMetres.value),
  roof: regions.value[0]?.ring ?? [], regions: regions.value, northDegrees: Number(northDegrees.value),
  exclusions: exclusions.value,
}));
const assessment = computed(() => {
  if (!input.value || !reference.value.length || !roof.value.length) return undefined;
  try { return assessRooftop(input.value); }
  catch { return undefined; }
});
const vertices = computed<Vertex[]>(() => [
  ...reference.value.map((point, index): Vertex => ({ key: `line-${index}`, point, tool: "reference", index })),
  ...roof.value.map((point, index): Vertex => ({ key: `roof-${index}`, point, tool: "roof", index })),
  ...exclusions.value.flatMap((ring, region) => ring.map((point, index): Vertex => ({ key: `exclude-${region}-${index}`, point, tool: "exclusion", index, region }))),
]);
const viewport = computed(() => {
  if (!source.value) return "";
  const { width, height } = source.value;
  return [width * (1 - 1 / zoom.value) / 2, height * (1 - 1 / zoom.value) / 2, width / zoom.value, height / zoom.value].join(" ");
});
const radius = computed(() => source.value ? Math.max(source.value.width, source.value.height) / (95 * zoom.value) : 4);
const points = (ring: readonly RooftopPoint[], scale = 1) => ring.map(p => `${p.x * scale},${p.y * scale}`).join(" ");
const decimal = (value: number, places = 2) => value.toLocaleString("zh-CN", { maximumFractionDigits: places });

function selectProduct(key: string) {
  productKey.value = key;
  const product = props.products?.find(item => item.key === key);
  if (!product) return;
  modelName.value = product.model;
  widthMm.value = product.widthMm;
  lengthMm.value = product.lengthMm;
  watts.value = product.watts;
}
watch(() => [props.projectProductKey, props.products] as const, ([key]) => {
  if (!saved && !modelName.value && key) selectProduct(key);
}, { immediate: true });

watch([input, modelName, widthMm, lengthMm, watts, setback, gap, angle, limit, productKey], () => {
  scene.value = undefined;
  selected.value = "";
  view.value = "plan";
  savedOnDevice.value = false;
  saveError.value = "";
  if (source.value) emit("change", true);
}, { deep: true });

async function openImage(event: Event) {
  const picker = event.target as HTMLInputElement;
  const file = picker.files?.[0];
  picker.value = "";
  if (!file) return;
  const key = ++uploadKey;
  busy.value = true;
  error.value = "";
  try {
    if (file.size > 25 * 1024 * 1024) throw Error("图片须小于或等于 25 MB。");
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const png = [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => head[i] === v);
    if (!png && !(head[0] === 255 && head[1] === 216 && head[2] === 255)) throw Error("请选择 PNG 或 JPEG 图片。");
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    try {
      if (bitmap.width * bitmap.height > 25_000_000 || Math.max(bitmap.width, bitmap.height) > 8192) {
        throw Error("图片尺寸过大。请使用边长不超过 8192 像素且总像素不超过 2500 万的底图。");
      }
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      if (!context) throw Error("无法读取底图。");
      context.drawImage(bitmap, 0, 0);
      const normalized = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, png ? "image/png" : "image/jpeg", 0.94));
      if (!normalized) throw Error("无法读取底图。");
      if (key !== uploadKey) return;
      if (source.value) URL.revokeObjectURL(source.value.url);
      source.value = imageSource({ name: file.name, image: normalized }, bitmap);
      reference.value = [];
      regions.value = [{ id: "roof-1", heightM: 0, ring: [] }];
      activeRegionId.value = "roof-1";
      northDegrees.value = 0;
      exclusions.value = [];
      imageKind.value = "";
      referenceMetres.value = "";
      zoom.value = 1;
      begin("reference");
      emit("change", true);
    } finally { bitmap.close(); }
  } catch (failure) {
    if (key === uploadKey) error.value = failure instanceof Error ? failure.message : "图片无法读取。";
  } finally { if (key === uploadKey) busy.value = false; }
}
onBeforeUnmount(() => {
  uploadKey++;
  if (source.value) URL.revokeObjectURL(source.value.url);
});

function begin(mode?: DrawTool) {
  tool.value = mode;
  pending.value = [];
  error.value = "";
}
function selectRegion(id: string) {
  activeRegionId.value = id;
  begin();
}
function addRegion() {
  const id = crypto.randomUUID();
  regions.value.push({ id, heightM: 0, ring: [] });
  activeRegionId.value = id;
  begin("roof");
}
function removeRegion() {
  regions.value = regions.value.filter(region => region.id !== activeRegionId.value);
  selectRegion(regions.value[0]!.id);
}
function imagePoint(event: MouseEvent, clamp = false) {
  const matrix = svg.value?.getScreenCTM();
  if (!matrix || !source.value) return;
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  const { width, height } = source.value;
  const edgeTolerance = 0.75;
  if (!clamp && (point.x < -edgeTolerance || point.y < -edgeTolerance ||
    point.x > width + edgeTolerance || point.y > height + edgeTolerance)) return;
  const withinImage = (value: number, size: number) => value < edgeTolerance ? 0 : value > size - edgeTolerance ? size : value;
  return { x: withinImage(point.x, width), y: withinImage(point.y, height) };
}
function addPoint(event: MouseEvent) {
  if (!tool.value || pending.value.length >= 200) return;
  const point = imagePoint(event);
  if (!point) return;
  pending.value.push(point);
  if (tool.value === "reference" && pending.value.length === 2) {
    reference.value = [...pending.value];
    begin();
  }
}
function closeRing() {
  if (pending.value.length < 3) return;
  if (tool.value === "roof") activeRegion.value.ring = [...pending.value];
  if (tool.value === "exclusion") exclusions.value.push([...pending.value]);
  begin();
}
function startDrag(event: PointerEvent, vertex: Vertex) {
  if (tool.value || event.button !== 0) return;
  drag = { vertex, pointer: event.pointerId, start: { ...vertex.point } };
  svg.value?.setPointerCapture(event.pointerId);
}
function dragVertex(event: PointerEvent) {
  if (!drag || drag.pointer !== event.pointerId) return;
  const point = imagePoint(event, true);
  if (point) Object.assign(drag.vertex.point, point);
}
function endDrag(event: PointerEvent) {
  if (!drag || drag.pointer !== event.pointerId) return;
  if (event.type === "pointercancel") Object.assign(drag.vertex.point, drag.start);
  drag = undefined;
}
function removeAnnotation(mode: DrawTool) {
  begin();
  if (mode === "reference") reference.value = [];
  if (mode === "roof") activeRegion.value.ring = [];
  if (mode === "exclusion") exclusions.value.pop();
}
async function retainScene() {
  if (!props.saveDesign || !source.value || !input.value || !scene.value) return;
  const { name, image } = source.value;
  const { roof: boundary, exclusions: forbidden, reference: line } = input.value;
  const currentScene = scene.value;
  const design = {
    source: { name, image },
    input: {
      ...input.value, roof: copyPoints(boundary), exclusions: forbidden.map(copyPoints), reference: copyPoints(line),
      regions: regions.value.map(region => ({ ...region, ring: copyPoints(region.ring) })),
    },
    scene: currentScene,
    ...(productKey.value ? { productKey: productKey.value } : {}),
  };
  saving.value = true;
  emit("saving", true);
  savedOnDevice.value = false;
  saveError.value = "";
  try {
    await props.saveDesign(design);
    if (scene.value === currentScene) {
      savedOnDevice.value = true;
      emit("change", false);
    }
  } catch {
    saveError.value = "效果图未保存。请重试保存。";
  } finally {
    saving.value = false;
    emit("saving", false);
  }
}

function generate() {
  if (!input.value) return;
  try {
    if (tool.value && pending.value.length) throw Error("请先完成或取消当前标注。");
    scene.value = buildRooftopScene(input.value, {
      specification: { name: modelName.value.trim(), width: Number(widthMm.value) / 1000, length: Number(lengthMm.value) / 1000, watts: Number(watts.value) },
      setback: Number(setback.value), gap: Number(gap.value), angle: Number(angle.value),
      ...(limit.value === "" ? {} : { limit: Number(limit.value) }),
    });
    error.value = scene.value.modules.length ? "" : "当前条件下没有可放置位置。请核对尺寸或退距。";
    selected.value = "";
    emit("change", true);
    void retainScene();
  } catch (failure) { error.value = (failure as Error).message; }
}
function selectModule(id: string) {
  selected.value = id;
  const module = scene.value?.modules.find(item => item.id === id);
  moduleX.value = module?.center.x ?? "";
  moduleY.value = module?.center.y ?? "";
}
function applyMove() {
  if (!scene.value || !selected.value) return;
  try {
    if (moduleX.value === "" || moduleY.value === "") throw Error("请输入组件中心的 X 和 Y 坐标。");
    scene.value = moveModule(scene.value, selected.value, { x: Number(moduleX.value), y: Number(moduleY.value) });
    error.value = "";
    emit("change", true);
    void retainScene();
  } catch (failure) { error.value = (failure as Error).message; }
}
</script>

<template>
  <section class="rooftop-editor" aria-label="屋顶光伏场地设计">
    <p v-if="props.projectName" class="rooftop-project">{{ props.projectName }}</p>
    <div class="rooftop-layout">
      <aside class="rooftop-settings" aria-label="场地参数">
        <label class="roof-upload">
          <span>{{ source ? "更换底图" : "上传底图" }}</span>
          <input type="file" accept="image/png,image/jpeg" aria-label="上传底图" :disabled="busy || saving" @change="openImage">
        </label>
        <p v-if="busy" role="status">正在读取底图…</p>
        <p v-else-if="source" class="roof-filename">{{ source.name }} · {{ source.width }} × {{ source.height }} px</p>
        <template v-if="source">
          <label>底图类型
            <select v-model="imageKind" aria-label="底图类型">
              <option value="">待确认</option><option value="plan">等比例底图</option><option value="perspective">透视参考照片</option>
            </select>
          </label>
          <p v-if="imageKind === 'perspective'" class="roof-note">可继续圈选。请换等比例底图后再定标和排布。</p>
          <label>参考线实际长度（m） <input v-model.number="referenceMetres" type="number" min="0" step="any" /></label>
          <label>指北角度（°，由图片上方向顺时针）
            <input v-model.number="northDegrees" type="number" step="any" />
          </label>
          <div class="roof-rule"></div>
          <h3>屋顶区域</h3>
          <label>当前区域
            <select aria-label="当前区域" :value="activeRegionId"
              @change="selectRegion(($event.target as HTMLSelectElement).value)">
              <option v-for="(region, index) in regions" :key="region.id" :value="region.id">区域 {{ index + 1 }}</option>
            </select>
          </label>
          <label>建筑高度（m） <input v-model.number="activeRegion.heightM" type="number" min="0" step="any" /></label>
          <div class="roof-region-actions">
            <button type="button" :disabled="roof.length < 3 || !!pending.length" @click="addRegion">添加区域</button>
            <button v-if="regions.length > 1" type="button" @click="removeRegion">删除当前区域</button>
          </div>
          <div class="roof-rule"></div>
          <h3>组件规格与排布</h3>
          <p v-if="productReadError" role="status">暂时无法读取场景组件，可手动填写参数。</p>
          <label v-if="products?.length">场景组件
            <select :value="productKey" aria-label="场景组件" @change="selectProduct(($event.target as HTMLSelectElement).value)">
              <option value="">手动填写</option>
              <option v-if="productKey && !products.some(item => item.key === productKey)" :value="productKey">已保存的组件</option>
              <option v-for="item in products" :key="item.key" :value="item.key">{{ item.label }}</option>
            </select>
          </label>
          <label>组件型号 <input v-model.trim="modelName" maxlength="100" @input="productKey = ''" /></label>
          <div class="roof-fields">
            <label>宽（mm） <input v-model.number="widthMm" type="number" min="1" @input="productKey = ''" /></label>
            <label>长（mm） <input v-model.number="lengthMm" type="number" min="1" @input="productKey = ''" /></label>
            <label>额定功率（W） <input v-model.number="watts" type="number" min="1" @input="productKey = ''" /></label>
            <label>屋边退距（m） <input v-model.number="setback" type="number" min="0" step="any" /></label>
            <label>组件间距（m） <input v-model.number="gap" type="number" min="0" step="any" /></label>
            <label>平面转角（°） <input v-model.number="angle" type="number" step="any" /></label>
            <label>组件数量上限 <input v-model.number="limit" type="number" min="1" placeholder="可选" /></label>
          </div>
          <button type="button" class="roof-primary" :disabled="busy || saving" @click="generate">生成排布</button>
        </template>
        <p v-if="error" class="roof-error" role="alert">{{ error }}</p>
        <p v-if="saving" role="status">正在保存效果图…</p>
        <p v-else-if="savedOnDevice" role="status">已保存到本机</p>
        <p v-if="saveError" class="roof-error" role="alert">{{ saveError }}
          <button type="button" :disabled="saving || !scene" @click="retainScene">重试保存</button>
        </p>
      </aside>

      <div class="rooftop-workspace">
        <div class="roof-view-header">
          <div role="group" aria-label="场地视图">
            <button type="button" :aria-pressed="view === 'plan'" @click="view = 'plan'">标注与平面</button>
            <button type="button" :aria-pressed="view === 'three'" :disabled="!scene" @click="view = 'three'">三维预览</button>
          </div>
          <p v-if="scene" data-rooftop-capacity><strong>{{ scene.modules.length }} 块</strong> · {{ scene.installedKwp.toFixed(2) }} kWp</p>
        </div>
        <div v-if="source && view === 'plan'" class="roof-toolbar" aria-label="底图标注工具">
          <button v-for="item in tools" :key="item.key" type="button" :aria-pressed="tool === item.key" @click="begin(item.key)">{{ item.label }}</button>
          <template v-if="tool">
            <button v-if="tool !== 'reference'" type="button" :disabled="pending.length < 3" @click="closeRing">完成轮廓</button>
            <button type="button" :disabled="!pending.length" @click="pending.pop()">撤销一点</button>
            <button type="button" @click="begin()">取消绘制</button>
          </template>
          <template v-else>
            <button type="button" :disabled="!reference.length" @click="removeAnnotation('reference')">移除参考线</button>
            <button type="button" :disabled="!roof.length" @click="removeAnnotation('roof')">移除屋顶</button>
            <button type="button" :disabled="!exclusions.length" @click="removeAnnotation('exclusion')">移除末个禁布区</button>
          </template>
          <label>缩放 <input v-model.number="zoom" type="range" min="1" max="4" step=".25" aria-label="底图缩放"></label>
        </div>
        <p v-if="source && view === 'plan'" class="roof-note">
          {{ tool === 'reference' ? '在图上点击参考线的两个端点。' : tool ? '依次点击轮廓顶点，再点「完成轮廓」。' : '拖动已完成的标注顶点可微调，点击蓝色组件可查看或调整位置。' }}
        </p>
        <div v-if="!source" class="roof-empty">上传地图截图、航拍图或现场照片后开始绘制。</div>
        <div v-else-if="view === 'plan'" class="roof-map">
        <svg ref="svg" :viewBox="viewport" class="roof-canvas" :class="{ drawing: tool }"
          aria-label="屋顶平面图" data-rooftop-plan @click="addPoint" @pointermove="dragVertex" @pointerup="endDrag" @pointercancel="endDrag">
          <image :href="source.url" :width="source.width" :height="source.height" />
          <polygon v-for="region in regions.filter(item => item.ring.length)" :key="region.id" :points="points(region.ring)"
            class="roof-boundary" :class="{ 'roof-inactive': region.id !== activeRegionId }" />
          <polygon v-for="(region, i) in exclusions" :key="i" :points="points(region)" class="roof-exclusion" />
          <polyline :points="points(reference)" class="roof-reference" />
          <template v-if="scene">
            <polygon v-for="module in scene.modules" :key="module.id" :points="points(module.corners, 1 / scene.metresPerPixel)"
              class="roof-module" :class="{ selected: selected === module.id }" :data-rooftop-module="module.id"
              @click.stop="!tool && selectModule(module.id)"><title>{{ module.id }}</title></polygon>
          </template>
          <polyline :points="points(pending)" class="roof-pending" />
          <circle v-for="(p, i) in pending" :key="`pending-${i}`" :cx="p.x" :cy="p.y" :r="radius / 2" class="roof-point" />
          <circle v-for="vertex in vertices" :key="vertex.key" :cx="vertex.point.x" :cy="vertex.point.y" :r="radius" class="roof-point"
            @pointerdown="startDrag($event, vertex)" />
        </svg>
        <div class="roof-north" aria-label="指北针" :title="`北方 · ${northDegrees}°`">
          <svg viewBox="0 0 40 40" :style="{ transform: `rotate(${Number(northDegrees)}deg)` }" aria-hidden="true">
            <path d="M20 3 28 28 20 22 12 28Z" fill="currentColor" />
          </svg>
          <span>北</span>
        </div>
        </div>
        <RooftopSceneView v-else-if="scene" :scene="scene" :selected="selected" @select="selectModule" @fallback="view = 'plan'; error = '当前设备无法打开 WebGL2 三维，仍可查看和调整平面图。'" />
        <dl v-if="assessment" class="roof-metrics">
          <div><dt>定标</dt><dd>{{ decimal(assessment.metresPerPixel, 6) }} m/px</dd></div>
          <div><dt>屋顶面积</dt><dd>{{ decimal(assessment.roofArea) }} m²</dd></div>
          <div><dt>禁布面积</dt><dd>{{ decimal(assessment.excludedArea) }} m²</dd></div>
          <div><dt>退距前可用面积</dt><dd>{{ decimal(assessment.usableArea) }} m²</dd></div>
        </dl>
        <div v-if="selected && scene" class="roof-selection">
          <strong>{{ selected }} · {{ scene.placement.specification.name }}</strong>
          <label>中心 X（m） <input v-model.number="moduleX" type="number" step="any" /></label>
          <label>中心 Y（m） <input v-model.number="moduleY" type="number" step="any" /></label>
          <button type="button" :disabled="saving" @click="applyMove">调整位置</button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped src="./rooftopVisual.css"></style>
