<script setup lang="ts">
import { ref } from "vue";

import type { CatalogImportType } from "../api/catalogImport";

type PendingCategory = "real-time-price";
type BaseDataCategory=CatalogImportType | "esg-basic-data" | "wind-solar-resource" | "real-time-price";

type BaseDataCard = Readonly<{
  key: BaseDataCategory | PendingCategory;
  sequence: string;
  title: string;
  subtitle: string;
  description: string;
  availability: "available" | "pending";
  facts: readonly string[];
  icon: "region" | "clock" | "price" | "pulse" | "resource";
}>;

const emit = defineEmits<{ select: [catalogType: BaseDataCategory] }>();
const pendingMessage = ref("");

const cards: readonly BaseDataCard[] = [
  {
    key: "geo-grid",
    sequence: "01",
    title: "行政区与电网",
    subtitle: "GEO / GRID",
    description: "按省、市、区县查看全国行政层级，并核对电网区域与来源状态。",
    availability: "available",
    facts: ["全国行政层级", "省市区县级联", "来源与问题审查"],
    icon: "region",
  },
  {
    key: "tou-plans",
    sequence: "02",
    title: "分时时段",
    subtitle: "TIME OF USE",
    description: "查看并核对 12×24 分时矩阵；保留尖、峰、平、谷、深谷和缺失状态。",
    availability: "available",
    facts: ["12×24 矩阵", "分钟区间", "审核草稿"],
    icon: "clock",
  },
  {
    key: "proxy-tariffs",
    sequence: "03",
    title: "代理购电价",
    subtitle: "PROXY TARIFF",
    description: "按账期和业务维度查看电价趋势、价格组成及冲突候选。",
    availability: "available",
    facts: ["年月筛选", "价格趋势", "明细表格"],
    icon: "price",
  },
  {
    key: "real-time-price",
    sequence: "04",
    title: "实时电价",
    subtitle: "REAL-TIME PRICE",
    description: "按省、市、区县和节点查看逐小时参考电价、每日曲线及年度分段价格，并维护上传数据。",
    availability: "available",
    facts: ["逐小时电价", "每日曲线", "节点维护"],
    icon: "pulse",
  },
  {
    key: "wind-solar-resource",
    sequence: "05",
    title: "风光资源",
    subtitle: "WIND / SOLAR RESOURCE",
    description: "按省、市、区县查看风光与气象的月内每日曲线、来源与实际覆盖。",
    availability: "available",
    facts: ["逐小时资源", "分层空间平均", "覆盖与缺失可见"],
    icon: "resource",
  },
{key:"esg-basic-data",sequence:"06",title:"碳排放及ESG基础数据",subtitle:"CARBON / ESG",description:"查询维护省级碳因子、全国CEA参考价格、机制结算与上网交易参考。",availability:"available",facts:["缺值可见","来源及发布身份","独立维护"],icon:"resource"},
];
const availableCount = cards.filter(card => card.availability === "available").length;

function openCard(card: BaseDataCard) {
  pendingMessage.value = "";
  if (card.availability === "available") {
    emit("select", card.key as BaseDataCategory);
    return;
  }
  pendingMessage.value = `${card.title}尚未接入全国审查区。当前缺少已确认的后台权威来源和数据合同，不会展示样例数据或伪造可用状态。`;
}
</script>

<template>
  <section class="base-data-page" aria-labelledby="base-data-title">
    <header class="base-data-hero">
      <div>
        <p class="base-data-kicker">PLATFORM CATALOG · REVIEW &amp; MAINTENANCE</p>
        <h1 id="base-data-title">基础数据管理</h1>
        <p>选择需要审查和维护的数据类别。已接入类别进入全国数据工作台，待接入类别只展示真实建设状态。</p>
      </div>
      <aside class="base-data-boundary" aria-label="当前操作边界">
        <span class="boundary-mark" aria-hidden="true" />
        <div><strong>审核草稿与正式发布分离</strong><small>本区域不会自动发布，也不会进入正式计算。</small></div>
      </aside>
    </header>


    <div class="catalog-summary" aria-label="基础数据接入概览">
      <div><strong>{{ cards.length }}</strong><span>基础数据类别</span></div>
      <div><strong>{{ availableCount }}</strong><span>已进入全国审查</span></div>
      <div><strong>{{ cards.length - availableCount }}</strong><span>等待权威来源</span></div>
    </div>

    <div class="base-data-grid">
      <button
        v-for="card in cards"
        :key="card.key"
        type="button"
        class="base-data-card"
        :class="{ 'base-data-card--pending': card.availability === 'pending' }"
        data-base-data-card
        :aria-describedby="`base-data-description-${card.key}`"
        @click="openCard(card)"
      >
        <span class="card-topline">
          <span class="card-sequence">{{ card.sequence }}</span>
          <span class="card-status" :data-status="card.availability">
            {{ card.availability === "available" ? "已接入" : "待接入" }}
          </span>
        </span>

        <span class="card-icon" aria-hidden="true">
          <svg v-if="card.icon === 'region'" viewBox="0 0 48 48"><path d="M8 11h13v11H8zM27 7h13v15H27zM8 28h13v11H8zM27 28h13v11H27z"/><path d="M21 16h6M14 22v6M34 22v6"/></svg>
          <svg v-else-if="card.icon === 'clock'" viewBox="0 0 48 48"><circle cx="24" cy="24" r="16"/><path d="M24 14v11l8 5M8 24h4M36 24h4"/></svg>
          <svg v-else-if="card.icon === 'price'" viewBox="0 0 48 48"><path d="M9 36h30M13 31l8-8 6 5 9-12"/><path d="M30 16h6v6"/></svg>
          <svg v-else-if="card.icon === 'pulse'" viewBox="0 0 48 48"><path d="M6 25h9l4-10 8 20 5-10h10"/><path d="M8 10h32v28H8z"/></svg>
          <svg v-else viewBox="0 0 48 48"><circle cx="17" cy="16" r="6"/><path d="M17 5v4M17 23v4M6 16h4M24 16h4M9 8l3 3M22 21l3 3M25 11l3-3"/><path d="M12 38c5-8 12-12 24-12-2 8-8 12-18 12h-6z"/></svg>
        </span>

        <span class="card-subtitle">{{ card.subtitle }}</span>
        <strong class="card-title">{{ card.title }}</strong>
        <span :id="`base-data-description-${card.key}`" class="card-description">{{ card.description }}</span>
        <span class="card-facts">
          <span v-for="fact in card.facts" :key="fact">{{ fact }}</span>
        </span>
        <span class="card-action">
          {{ card.availability === "available" ? "进入审查" : "查看接入条件" }}
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7 4 6 6-6 6"/></svg>
        </span>
      </button>
    </div>

    <p v-if="pendingMessage" class="pending-notice" role="status" tabindex="-1">{{ pendingMessage }}</p>
  </section>
</template>

<style scoped>
.base-data-page {
  width: min(100%, 84rem);
  margin: 0 auto;
  color: var(--ink);
}

.base-data-hero {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(18rem, .55fr);
  gap: 2rem;
  align-items: end;
  margin-bottom: 1.5rem;
}

.base-data-kicker,
.card-subtitle {
  margin: 0 0 .65rem;
  color: var(--accent);
  font: 750 .72rem/1.2 var(--yhc-font-mono);
  letter-spacing: .12em;
}

.base-data-hero h1 {
  margin: 0 0 .7rem;
  font-size: clamp(1.5rem, 3vw, 1.625rem);
  font-weight: 700;
  letter-spacing: -.025em;
  line-height: 1.25;
}

.base-data-hero > div > p:last-child {
  max-width: 48rem;
  margin: 0;
  color: var(--muted);
  font-size: 1rem;
  line-height: 1.75;
}

.base-data-boundary {
  display: flex;
  gap: .9rem;
  align-items: flex-start;
  padding: 1rem;
  background: var(--yhc-surface);
  border: 1px solid var(--yhc-line);
  border-radius: var(--yhc-radius-card);
  box-shadow: var(--yhc-shadow-card);
}

.boundary-mark {
  flex: 0 0 auto;
  width: .65rem;
  height: .65rem;
  margin-top: .3rem;
  background: var(--yhc-blue-600);
  border-radius: 50%;
  box-shadow: 0 0 0 .35rem rgba(36, 91, 167, .12);
}

.base-data-boundary strong,
.base-data-boundary small { display: block; }
.base-data-boundary small { margin-top: .35rem; color: var(--muted); line-height: 1.5; }

.catalog-summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1px;
  margin-bottom: 1rem;
  overflow: hidden;
  background: var(--line);
  border: 1px solid var(--line);
  border-radius: .9rem;
}

.catalog-summary > div {
  display: flex;
  gap: .7rem;
  align-items: baseline;
  padding: .9rem 1rem;
  background: var(--yhc-surface);
}

.catalog-summary strong { font-size: 1.35rem; }
.catalog-summary span { color: var(--muted); font-size: .8rem; }

.base-data-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 1rem;
}

.base-data-card {
  position: relative;
  display: flex;
  grid-column: span 2;
  min-height: 24rem;
  padding: 1.25rem;
  overflow: hidden;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  background: var(--yhc-surface);
  border: 1px solid var(--yhc-line);
  border-radius: var(--yhc-radius-card);
  box-shadow: var(--yhc-shadow-card);
  transition: border-color 160ms ease, box-shadow 160ms ease, transform 160ms ease;
  flex-direction: column;
}

.base-data-card:nth-child(n + 4) { grid-column: span 3; min-height: 20rem; }
.base-data-card:hover { border-color: #91b9da; box-shadow: 0 14px 30px rgba(21, 61, 91, .12); transform: translateY(-.12rem); }
.base-data-card:active { transform: translateY(0); }
.base-data-card:focus-visible { outline: 3px solid var(--yhc-focus-color); outline-offset: 3px; }

.base-data-card--pending {
  background: var(--yhc-paper);
}

.card-topline { display: flex; justify-content: space-between; align-items: center; }
.card-sequence { color: #8297aa; font: 650 .72rem/1 var(--yhc-font-mono); }
.card-status { padding: .32rem .55rem; color: var(--yhc-success); background: var(--yhc-success-bg); border: 1px solid var(--yhc-success-line); border-radius: 999rem; font-size: .7rem; font-weight: 750; }
.card-status[data-status="pending"] { color: #725523; background: #fff4da; border-color: #ead49e; }

.card-icon {
  display: grid;
  width: 4.5rem;
  height: 4.5rem;
  margin: 2rem 0 1.35rem;
  color: var(--yhc-blue-600);
  background: var(--yhc-selected-soft);
  border: 1px solid #c8daeb;
  border-radius: 1rem;
  place-items: center;
}

.card-icon svg { width: 2.65rem; height: 2.65rem; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; }
.base-data-card--pending .card-icon { color: #7d7057; background: #f7f2e8; border-color: #e6dcc7; }
.card-title { display: block; margin-bottom: .7rem; font-size: 1.55rem; letter-spacing: -.025em; }
.card-description { display: block; color: var(--muted); font-size: .88rem; line-height: 1.7; }

.card-facts { display: flex; gap: .4rem; margin: 1.2rem 0; flex-wrap: wrap; }
.card-facts > span { padding: .3rem .5rem; color: #526d80; background: var(--yhc-paper); border: 1px solid var(--yhc-line); border-radius: .4rem; font-size: .68rem; }
.card-action { display: flex; gap: .4rem; align-items: center; margin-top: auto; color: var(--yhc-blue-action); font-size: .82rem; font-weight: 750; }
.card-action svg { width: 1rem; height: 1rem; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; transition: transform 160ms ease; }
.base-data-card:hover .card-action svg { transform: translateX(.2rem); }
.base-data-card--pending .card-action { color: #725523; }

.pending-notice {
  margin: 1rem 0 0;
  padding: 1rem 1.1rem;
  color: #654b1f;
  background: #fff8e7;
  border: 1px solid #e9d7aa;
  border-left: .35rem solid #b98728;
  border-radius: .75rem;
  line-height: 1.65;
}

@media (max-width: 64rem) {
  .base-data-hero { grid-template-columns: 1fr; }
  .base-data-card, .base-data-card:nth-child(n + 4) { grid-column: span 3; }
}

@media (max-width: 44rem) {
  .catalog-summary { grid-template-columns: 1fr; }
  .base-data-card, .base-data-card:nth-child(n + 4) { grid-column: 1 / -1; min-height: 19rem; }
}

@media (prefers-reduced-motion: reduce) {
  .base-data-card, .card-action svg { transition: none; }
  .base-data-card:hover { transform: none; }
}
</style>
