<script setup lang="ts">
import { computed, inject, onMounted, onUnmounted, ref, shallowRef, watch, type Ref } from 'vue';
import { fetchBusinessSummary, fetchOverview, fetchSystemHealth, type AdminProfile, type BusinessSummary, type Overview, type SystemHealth } from '../api/adminStaff';
import { fetchDesktopReleaseStatus } from '../api/version';
import DailyBars from '../components/DailyBars.vue';
import { adminPages, mayOpen } from '../lib/adminMenu';
import { monthsBehind } from '../lib/overview';

const open = inject<(key: string, part?: string) => void>('openAdminPage', () => undefined);
const profile = inject<Ref<AdminProfile | null>>('adminProfile', ref(null));
const overview = shallowRef<Overview | null>(null), business = shallowRef<BusinessSummary | null>(null), health = shallowRef<SystemHealth | null>(null);
const desktopVersion = ref<string | null>(null);
const errors = ref<Readonly<Record<'overview' | 'business' | 'health', string>>>({ overview: '', business: '', health: '' });
const visible = (key: string) => { const page = adminPages.get(key); return !!page && mayOpen(profile.value, page); };
const seesBusiness = computed(() => !!profile.value && visible('accounts')), seesSystem = computed(() => !!profile.value?.owner);
const drafts = computed(() => overview.value?.drafts.filter(row => visible(row.page)) ?? []);
const latest = computed(() => overview.value?.latestMonths.filter(row => visible(row.page)) ?? []);
const behind = computed(() => monthsBehind(overview.value));
const title = (key: string) => adminPages.get(key)?.title ?? '';
const monthLabel = (month: string | null) => month ? `${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月` : '还没有数据';
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' });
const money = (fen: number) => `¥${(fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const people = (count: number) => `${count.toLocaleString('zh-CN')} 人`;
const size = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
function since(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000)), days = Math.floor(minutes / 1440), hours = Math.floor(minutes / 60) % 24;
  return days ? `${days} 天 ${hours} 小时` : hours ? `${hours} 小时 ${minutes % 60} 分钟` : `${minutes} 分钟`;
}
const checks = computed(() => {
  const value = health.value;
  if (!value) return [];
  const { database, disk, backup } = value;
  return [
    { name: '后台服务', ready: true, state: '正常', text: `已连续运行 ${since(value.startedAt)}` },
    { name: '数据库', ready: database.ready, state: database.ready ? '正常' : '连不上', text: database.sizeBytes === null ? '请联系维护人员' : `数据量 ${size(database.sizeBytes)}` },
    { name: '磁盘空间', ready: disk.ready, state: disk.ready ? '正常' : '快满了', text: `已用 ${disk.usedPercent}%，剩余 ${size(disk.freeBytes)}` },
    backup ? { name: '每日备份', ready: backup.ready, state: backup.ready ? '正常' : '没有按时完成', text: backup.lastAt ? `最近一次 ${time(backup.lastAt)}` : '还没有成功的备份' }
      : { name: '每日备份', ready: null, state: '未接入', text: '这台服务器还没有接入备份检查' },
    ...(backup?.offsite ? [{ name: '异地备份', ready: backup.offsite.ready, state: backup.offsite.ready ? '正常' : '没有按时完成', text: backup.offsite.lastAt ? `最近一次存到对象存储 ${time(backup.offsite.lastAt)}` : '还没有成功存到对象存储' }] : []),
  ];
});
async function read<T>(part: 'overview' | 'business' | 'health', work: () => Promise<T>, target: { value: T | null }) {
  try { target.value = await work(); errors.value = { ...errors.value, [part]: '' }; }
  catch (reason) { errors.value = { ...errors.value, [part]: reason instanceof Error ? reason.message : '暂时无法读取。' }; }
}
function load() {
  void read('overview', fetchOverview, overview);
  if (seesBusiness.value) void read('business', fetchBusinessSummary, business);
  if (seesSystem.value) {
    void read('health', fetchSystemHealth, health);
    void fetchDesktopReleaseStatus().then(value => { desktopVersion.value = value.currentVersion; }).catch(() => undefined);
  }
}
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { load(); timer = setInterval(() => { if (!document.hidden) load(); }, 60_000); });
onUnmounted(() => clearInterval(timer));
watch(profile, load);
</script>

<template>
  <div class="rule-panel home" data-home>
    <p v-if="overview?.mapRefused && visible('site-config')" class="notice error" role="status" data-map-refused>天地图今天拒绝了用户的地图请求，多半是今日用量已满，通常第二天恢复。请到天地图控制台查看用量；用量没满时，请检查密钥。<button type="button" class="link" @click="open('site-config', 'map')">查看地图设置</button></p>
    <template v-if="seesBusiness">
      <p v-if="errors.business" class="notice error" role="alert">用户和收款：{{ errors.business }} <button type="button" class="quiet" @click="load">重新读取</button></p>
      <div v-if="business" class="figures" data-business>
        <section class="card"><h3>注册用户</h3><b class="figure">{{ people(business.users.total) }}</b><p>今天新增 {{ business.users.today }}，本月新增 {{ business.users.month }}</p></section>
        <section class="card"><h3>保持登录的用户</h3><b class="figure">{{ people(business.users.signedIn) }}</b><p>还有 {{ business.users.waiting }} 个账号没有激活</p></section>
        <section class="card"><h3>本月收款</h3><b class="figure">{{ money(business.payments.monthFen) }}</b><p>今天 {{ money(business.payments.todayFen) }}，其中本月余额充值 {{ money(business.payments.monthTopUpFen) }}</p></section>
        <section class="card"><h3>累计收款</h3><b class="figure">{{ money(business.payments.totalFen) }}</b><p>{{ business.payments.orders }} 笔，已退款 {{ money(business.payments.refundedFen) }}</p></section>
        <section class="card" data-gifts><h3>累计赠送金</h3><b class="figure">{{ money(business.gifts.totalFen) }}</b><p>{{ business.gifts.count }} 次，本月 {{ money(business.gifts.monthFen) }}，不算收款</p></section>
        <section class="card"><h3>待处理提现</h3><b class="figure">{{ business.withdrawals.waiting }} 笔</b><p>{{ money(business.withdrawals.waitingFen) }} <button type="button" class="link" @click="open('accounts')">去处理</button></p></section>
      </div>
      <div v-if="business" class="tiles">
        <DailyBars title="近 30 天新增用户" :days="business.days.map(row => ({ day: row.day, value: row.users }))" :format="people" empty="近 30 天没有新增用户。" />
        <DailyBars title="近 30 天收款" :days="business.days.map(row => ({ day: row.day, value: row.paidFen }))" :format="money" empty="近 30 天没有收款。" />
      </div>
    </template>
    <section v-if="seesSystem" class="card" data-system><header><h3>系统运行</h3><button type="button" class="link" @click="open('versions')">{{ desktopVersion ? `桌面端已发布 ${desktopVersion}` : '查看版本状态' }}</button></header>
      <p v-if="errors.health" class="notice error" role="alert">{{ errors.health }} <button type="button" class="quiet" @click="load">重新读取</button></p>
      <dl v-if="health" class="checks"><div v-for="row in checks" :key="row.name"><dt>{{ row.name }}</dt><dd><strong :class="row.ready === null ? 'none' : row.ready ? 'good' : 'bad'">{{ row.ready === null ? '○' : row.ready ? '✓' : '!' }} {{ row.state }}</strong><span>{{ row.text }}</span></dd></div></dl>
    </section>
    <p v-if="errors.overview" class="notice error" role="alert">{{ errors.overview }} <button type="button" class="quiet" @click="load">重新读取</button></p>
    <div class="tiles">
      <section class="card"><header><h3>待发布的草稿</h3><button type="button" class="link" @click="open('publications')">查看发布与同步</button></header>
        <p v-if="overview && !drafts.length" class="muted">没有待发布的草稿</p>
        <ul><li v-for="row in drafts" :key="row.page"><button type="button" class="link" @click="open(row.page)">{{ title(row.page) }}</button><b>{{ row.count }}</b></li></ul>
      </section>
      <section v-if="latest.length" class="card"><h3>每月更新的数据</h3>
        <ul><li v-for="row in latest" :key="row.page"><button type="button" class="link" @click="open(row.page)">{{ title(row.page) }}</button>
          <span>更新到 {{ monthLabel(row.month) }}</span><strong v-if="behind.has(row.page)" class="tag">该补数据了</strong></li></ul>
      </section>
    </div>
    <section v-if="overview?.recent.length" class="card"><header><h3>最近的修改</h3><button type="button" class="link" @click="open('logs')">查看全部</button></header>
      <ul class="history"><li v-for="row in overview.recent" :key="row.id"><span>{{ row.person }} · {{ row.module }} · {{ row.action }}{{ row.succeeded ? '' : '（没有成功）' }}</span><small>{{ time(row.at) }}</small></li></ul>
    </section>
  </div>
</template>

<style scoped>
.figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 1rem; }
.figures h3 { margin: 0 0 .35rem; }
.figures p { margin: .35rem 0 0; color: var(--yhc-text-muted); }
.figure { font-size: var(--yhc-text-figure); font-weight: 700; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr)); gap: 1rem; }
.tiles ul { margin: 0; padding: 0; list-style: none; }
.tiles li { display: flex; gap: 1rem; align-items: center; padding: .5rem 0; border-top: 1px solid var(--yhc-line); }
.tiles li:first-child { border-top: 0; }
.tiles li b { margin-left: auto; }
.home .card > header { display: flex; gap: 1rem; justify-content: space-between; align-items: baseline; }
.home .card .link { text-align: left; }
.checks { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: 1rem; margin: 0; }
.checks dt { color: var(--yhc-text-muted); }
.checks dd { display: grid; gap: .2rem; margin: .3rem 0 0; }
.checks strong { font-size: var(--yhc-text-title); }
.good { color: var(--yhc-success); }.bad { color: var(--yhc-danger); }.none { color: var(--yhc-text-muted); }
</style>
