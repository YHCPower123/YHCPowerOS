<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { knowledgeCoverImage, knowledgeReaderImage, type KnowledgeCard } from "../../../../../../packages/domain/src/platformKnowledge";
import { shippedName } from "../../application/desktopBrand";
import { knowledgeBrandToken } from "../../application/knowledgeBrand";
import { teamCategory } from "../../infrastructure/teamLibrary";
import KnowledgeScene from "./figure/KnowledgeScene.vue";
import NativeKnowledgeImage from "./NativeKnowledgeImage.vue";

const props = defineProps<{ card: KnowledgeCard; brandName: string; category?: string | undefined; keywords?: string[] | undefined; available?: boolean; connected?: boolean }>();
const failed = ref(false);
const thumbnail = computed(() => knowledgeReaderImage(props.card.reader?.thumbnail, "thumbs"));
const thumbnailIdentity = computed(() => JSON.stringify([props.card.id, props.card.version, thumbnail.value, props.available, props.connected]));
const image = computed(() => failed.value ? null : thumbnail.value ?? knowledgeCoverImage(props.card.coverImage));
watch(() => [props.card.id, props.card.version, props.card.coverImage, props.card.reader?.thumbnail, props.available, props.connected], () => { failed.value = false; });
const shapes = {
  panel: 'M9 40h44l11 30H0z M17 40l-5 30m21-30v30m13-30 6 30M5 55h55M32 70v12m-14 0h28',
  battery: 'M7 39h45v36H7z M52 49h7v16h-7 M33 46 22 60h10l-5 10',
  wind: 'M31 48v40m-15 0h30 M31 48 26 23q5-8 10 0zm0 0 25 6q5 8-4 9zm0 0L15 67q-9 1-7-8z',
  charger: 'M12 34h30v48H12z M18 42h18v14H18z M42 47h6q8 0 8 9v12q0 8-8 8h-6 M6 84h43 M22 64h10',
  grid: 'M15 90 30 26h7l15 64M11 49h45M17 63h33M21 78h25m-27-1 26-14m-24 0 24 15 M30 26l-16 15h39L37 26',
  transformer: 'M7 49h50v31H7z M13 49V34m14 15V34m14 15V34m12 15V34M11 37h5m9 0h5m9 0h5m7 0h5 M17 59v14m7-14v14m7-14v14m7-14v14m7-14v14 M3 84h58',
  network: 'M32 43 8 62l24 20 25-20z M32 43v39 M8 62h49 M32 36a7 7 0 1 0 0 .1 M1 62a7 7 0 1 0 0 .1 M64 62a7 7 0 1 0 0 .1 M32 89a7 7 0 1 0 0 .1',
  book: 'M8 36h39q8 0 8 8v39H15q-7 0-7-7z M8 72h47 M18 48h24m-24 10h19',
  curve: 'M4 76 18 60l12 6 13-25 10 12 11-14 M5 85h58',
  bars: 'M5 82h58 M12 78V65h8v13m9 0V53h8v25m9 0V36h8v42',
} as const;
type Icon = keyof typeof shapes;
type Theme = { label: string; ink: string; tint: string; icons: Icon[]; terms?: RegExp };
const themes = {
  'pv-storage-charge': { label: '光储充', ink: '#126454', tint: '#e0f4e8', icons: ['panel', 'battery', 'charger'], terms: /光储充|光伏.*储能.*充电|光伏.*充电.*储能/ },
  'pv-storage': { label: '光伏＋储能', ink: '#246047', tint: '#e8f1d9', icons: ['panel', 'battery'], terms: /光储|光伏.*储能|储能.*光伏/ },
  pv: { label: '光伏', ink: '#8b551a', tint: '#fff1ce', icons: ['panel'], terms: /光伏|太阳能发电|组件|逆变器/ },
  storage: { label: '储能', ink: '#17695c', tint: '#dff2eb', icons: ['battery'], terms: /储能|充放电|荷电状态|电池/ },
  wind: { label: '风电', ink: '#235d83', tint: '#e2f2fa', icons: ['wind'], terms: /风电|风机|风力|风速/ },
  charge: { label: '充电桩', ink: '#554581', tint: '#eee7f9', icons: ['charger'], terms: /充电桩|充电站|充电设施/ },
  grid: { label: '电网', ink: '#3d5c71', tint: '#e6eff2', icons: ['grid'], terms: /电网|并网|接网|产权分界/ },
  transformer: { label: '变压器', ink: '#83472a', tint: '#f7e9df', icons: ['transformer'], terms: /变压器|配变|变配电/ },
  vpp: { label: '虚拟电厂', ink: '#244c81', tint: '#e3ebfa', icons: ['network'], terms: /零碳园区|虚拟电厂|\bvpp\b/i },
  tariff: { label: '电价', ink: '#855916', tint: '#fbefda', icons: ['bars'], terms: /电价|峰谷|电费单/ },
  load: { label: '用电负荷', ink: '#235d83', tint: '#e4f2fa', icons: ['curve'], terms: /负荷|用电曲线/ },
  system: { label: '使用指南', ink: '#e0f7ff', tint: '#164d67', icons: ['book'], terms: /项目问答|方案|教程|知识引用/ },
  basics: { label: '基础知识', ink: '#286383', tint: '#e7eff7', icons: ['bars'], terms: /电量|功率|\b(?:mw|kwh|kw)\b/i },
  team: { label: teamCategory.label, ink: '#1b6b3a', tint: '#e3f1ea', icons: ['book'] },
} satisfies Record<string, Theme>;
const priority = ['pv-storage-charge', 'pv-storage', 'vpp', 'transformer', 'grid', 'pv', 'storage', 'wind', 'charge', 'tariff', 'load', 'system', 'basics'] as const;
const themeKey = computed(() => {
  if (props.card.categoryId === teamCategory.id) return "team";
  for (const field of [props.card.title, props.category, ...props.keywords ?? [], props.card.summary]) {
    if (!field) continue;
    const normalized = field.normalize('NFKC');
    const hit = priority.find(key => themes[key].terms?.test(normalized) || key === 'system' && (
      normalized.includes(knowledgeBrandToken) || normalized.includes(shippedName)));
    if (hit) return hit;
  }
  return 'basics';
});
const theme = computed<Theme>(() => themes[themeKey.value]);
const coverLabel = computed(() => themeKey.value === 'system' && props.card.kind !== 'WECHAT'
  ? `${props.brandName}指南` : theme.value.label);
const coverGlyphs = computed(() => Array.from(coverLabel.value));
</script>

<template>
  <span class="knowledge-cover" :data-cover-theme="card.reader?.scene || image ? 'custom' : themeKey" :style="{ backgroundColor: theme.tint }" aria-hidden="true">
    <KnowledgeScene v-if="card.reader?.scene" :scene="card.reader.scene" cover />
    <NativeKnowledgeImage v-else-if="image && thumbnail" :key="thumbnailIdentity" :path="thumbnail" :article-id="card.id" :article-version="card.version"
      size="thumbs" :available="available === true" :connected="connected === true" alt="" loading="lazy" decoding="async" @unavailable="failed = true" />
    <img v-else-if="image" :src="image" alt="" loading="lazy" decoding="async" @error="failed = true" />
    <svg v-else viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" focusable="false" :style="{ color: theme.ink }">
      <path d="M320 15 196 139h124z" fill="currentColor" opacity=".06" />
      <path d="M14 25h292M14 136h292M22 0v180M298 0v180M172 107h123" fill="none" stroke="currentColor" opacity=".15" />
      <circle cx="245" cy="82" r="53" fill="currentColor" opacity=".09" />
      <g fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path v-for="(icon, index) in theme.icons" :key="icon" :d="shapes[icon]"
          :transform="theme.icons.length === 1 ? 'translate(203 9) scale(1.3)' : `translate(${168 + index * 42} 39) scale(.62)`" />
      </g>
      <text x="32" y="55" fill="currentColor" opacity=".7" font-size="10" font-weight="700" letter-spacing="2">知识专题</text>
      <text x="30" y="92" fill="currentColor" :font-size="coverGlyphs.length > 6 ? 17 : 25" font-weight="700" font-family="system-ui, sans-serif">{{ coverGlyphs.length > 9 ? `${coverGlyphs.slice(0, 8).join('')}…` : coverLabel }}</text>
      <path d="M32 109h28" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
    </svg>
  </span>
</template>

<style scoped>
.knowledge-cover { display: block; width: 100%; aspect-ratio: 16 / 9; overflow: hidden; }
.knowledge-cover :is(img, svg) { display: block; width: 100%; height: 100%; object-fit: cover; }
</style>
