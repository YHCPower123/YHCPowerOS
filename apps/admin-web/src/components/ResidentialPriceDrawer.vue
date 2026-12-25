<script setup lang="ts">
/** One place's residential price: the same fields as a row of the workbook. */
import { computed, onMounted, ref } from 'vue';
import { bandNames, bands, savePrice, type Band, type PriceBook, type PriceItem, type PriceSeason, type PriceTier, type ResidentialPrice } from '../api/residentialPrices';
import { errorText } from '../lib/errorText';

const props = defineProps<{ book: PriceBook; item: PriceItem | null; province: string; owner: boolean }>();
const emit = defineEmits<{ close: []; saved: [message: string] }>();
const tierNames = ['第一档', '第二档', '第三档', '第四档'];
const dialog = ref<HTMLDialogElement | null>(null), busy = ref(false), message = ref('');
const emptyTier = (): PriceTier => ({ upTo: null, price: null, PEAK: null, FLAT: null, VALLEY: null });
const newSeason = (months: number[]): PriceSeason => ({ months, tiers: [emptyTier(), emptyTier(), emptyTier()], hours: {} });
const newPrice = (): ResidentialPrice => ({ name: '', priceAreaObjectId: '', regionObjectIds: [], fromMonth: new Date().toISOString().slice(0, 7), toMonth: null, tierBasis: 'YEAR',
  timeOfUse: 'UNKNOWN', seasons: [newSeason(Array.from({ length: 12 }, (_, i) => i + 1))], source: '', sourceUrl: '', note: '' });
const form = ref<ResidentialPrice>(props.item ? JSON.parse(JSON.stringify(props.item.price)) : newPrice());
const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
/** Periods are typed as text and read when saving. */
const hours = ref(form.value.seasons.map(season => Object.fromEntries(bands.map(band => [band, (season.hours[band] ?? []).map(([a, b]) => `${clock(a)}-${clock(b)}`).join('、')])) as Record<Band, string>));
const opened = JSON.stringify([form.value, hours.value]);
const changed = computed(() => JSON.stringify([form.value, hours.value]) !== opened);
const areas = computed(() => props.book.areas.filter(area => !props.province || area.provinces.includes(props.province)));
const area = computed(() => props.book.areas.find(row => row.id === form.value.priceAreaObjectId));
const cities = computed(() => props.book.regions.filter(row => row.province && area.value?.provinces.includes(row.province) && (row.level === 'CITY' || form.value.regionObjectIds.includes(row.id))));
const counties = computed(() => props.book.regions.filter(row => row.level !== 'CITY' && row.province && area.value?.provinces.includes(row.province) && !form.value.regionObjectIds.includes(row.id)));
const regionName = (id: string) => props.book.regions.find(row => row.id === id)?.name ?? '';
const basis = computed(() => form.value.tierBasis === 'YEAR' ? '每年' : '每月');
function pickCounty(event: Event) { const field = event.target as HTMLSelectElement; if (field.value) form.value.regionObjectIds.push(field.value); field.value = ''; }
function toggleMonth(index: number, month: number) {
  form.value.seasons.forEach((season, i) => { const has = season.months.includes(month);
    season.months = i === index ? (has ? season.months.filter(value => value !== month) : [...season.months, month].sort((a, b) => a - b)) : season.months.filter(value => value !== month); });
}
function setTiers(season: PriceSeason, event: Event) {
  const count = Number((event.target as HTMLSelectElement).value);
  while (season.tiers.length < count) season.tiers.push(emptyTier());
  season.tiers.length = count; season.tiers[count - 1]!.upTo = null;
}
function addSeason() { form.value.seasons.push({ ...JSON.parse(JSON.stringify(form.value.seasons.at(-1))), months: [] }); hours.value.push({ ...hours.value.at(-1)! }); }
function removeSeason(index: number) { form.value.seasons.splice(index, 1); hours.value.splice(index, 1); }
function readHours(text: string, name: string): [number, number][] {
  return text.split(/[、,，;；\s]+/).filter(Boolean).flatMap((part): [number, number][] => {
    const found = /^(\d{1,2})[:：](\d{2})[-–—~至](\d{1,2})[:：](\d{2})$/.exec(part);
    const [a, b] = found ? [Number(found[1]) * 60 + Number(found[2]), Number(found[3]) * 60 + Number(found[4])] : [NaN, NaN];
    if (!(a < 1440 && b <= 1440)) throw new Error(`${name}要写成 08:00-22:00 的样子。`);
    return a < b ? [[a, b]] : [[a, 1440], ...(b ? [[0, b] as [number, number]] : [])];
  });
}
async function save(publish: boolean) {
  if (busy.value) return;
  message.value = '';
  try {
    const priced = form.value.timeOfUse === 'YES';
    const empty = (value: string | null) => value === '' ? null : value;
    const price: ResidentialPrice = { ...form.value, toMonth: form.value.toMonth || null, seasons: form.value.seasons.map((season, index) => ({ months: season.months,
      tiers: season.tiers.map(tier => ({ upTo: empty(tier.upTo), price: empty(tier.price), PEAK: priced ? empty(tier.PEAK) : null, FLAT: priced ? empty(tier.FLAT) : null, VALLEY: priced ? empty(tier.VALLEY) : null })),
      hours: priced ? Object.fromEntries(bands.map(band => [band, readHours(hours.value[index]![band], bandNames[band] + '时段')]).filter(([, spans]) => spans!.length)) : {} })) };
    if (!price.name.trim() || !price.priceAreaObjectId) throw new Error('请填写名称并选择电价区域。');
    if (price.seasons.some(season => !season.months.length)) throw new Error('有一个季节还没有选月份。');
    busy.value = true;
    await savePrice(price, publish);
    emit('saved', publish ? `“${price.name}”已发布，桌面端和网页端会随后更新。` : `“${price.name}”已保存为草稿。`);
  } catch (error) { message.value = errorText(error); }
  finally { busy.value = false; }
}
function close() { if (!busy.value && (!changed.value || window.confirm('有未保存的修改，确定放弃吗？'))) emit('close'); }
onMounted(() => dialog.value?.showModal?.());
</script>

<template>
  <dialog ref="dialog" class="drawer" aria-labelledby="price-title" data-price-drawer @cancel.prevent="close" @click.self="close">
    <header><h3 id="price-title">{{ item ? (item.status === 'INACTIVE' ? '重新启用' : '修改') : '新增' }}居民电价</h3><button type="button" class="quiet" aria-label="关闭" @click="close">关闭</button></header>
    <form @submit.prevent="save(owner)">
      <section class="fields">
        <label>名称<input v-model="form.name" maxlength="80" data-price-name placeholder="例如：江苏省" /></label>
        <label>电价区域<select v-model="form.priceAreaObjectId" data-price-area :disabled="!!item" @change="form.regionObjectIds = []"><option value="">请选择</option><option v-for="row in areas" :key="row.id" :value="row.id">{{ row.name }}</option></select></label>
        <label>从哪个月开始<input v-model="form.fromMonth" type="month" min="2023-01" required data-price-from :disabled="item?.status === 'DRAFT'" /></label>
        <label>到哪个月结束<input v-model="form.toMonth" type="month" /></label>
        <label>各档电量按什么算<select v-model="form.tierBasis"><option value="YEAR">按年</option><option value="MONTH">按月</option></select></label>
        <label>峰谷电价<select v-model="form.timeOfUse" data-price-tou><option value="YES">有</option><option value="NONE">没有</option><option value="UNKNOWN">暂未收录</option></select></label>
      </section>
      <p v-if="item?.status === 'PUBLISHED'" class="muted">价格调整时，把开始月份改成新价格执行的月份，以前的月份会保留原来的价格。到期时间没有确定的，结束月份留空。</p>
      <fieldset v-if="area" class="places"><legend>适用城市</legend>
        <p v-if="item">{{ form.regionObjectIds.length ? form.regionObjectIds.map(regionName).join('、') : `${area.name}里没有单独定价的所有城市` }}</p>
        <template v-else>
          <p class="muted">不选就是整个{{ area.name }}。只有部分城市单独定价时才需要选。</p>
          <div class="chips"><label v-for="row in cities" :key="row.id"><input v-model="form.regionObjectIds" type="checkbox" :value="row.id" />{{ row.name }}</label></div>
          <label v-if="counties.length" class="county">只有部分区县适用<select @change="pickCounty"><option value="">选择区县</option><option v-for="row in counties" :key="row.id" :value="row.id">{{ row.name }}</option></select></label>
        </template>
      </fieldset>
      <section v-for="(season, index) in form.seasons" :key="index" class="season" :data-price-season="index">
        <div class="season-head"><strong>{{ season.months.length === 12 ? '全年一个价' : `第 ${index + 1} 个季节` }}</strong>
          <label>分几档<select :value="season.tiers.length" @change="setTiers(season, $event)"><option v-for="n in 4" :key="n" :value="n">{{ n === 1 ? '不分档' : `${n} 档` }}</option></select></label>
          <button v-if="form.seasons.length > 1" type="button" class="quiet" @click="removeSeason(index)">删除这个季节</button></div>
        <div class="months" role="group" aria-label="适用月份"><button v-for="month in 12" :key="month" type="button" :aria-pressed="season.months.includes(month)" @click="toggleMonth(index, month)">{{ month }}月</button></div>
        <table><thead><tr><th>档位</th><th>{{ basis }}用到（度）</th><th>电价（元/度）</th><template v-if="form.timeOfUse === 'YES'"><th v-for="band in bands" :key="band">{{ bandNames[band] }}价</th></template></tr></thead>
          <tbody><tr v-for="(tier, position) in season.tiers" :key="position"><th scope="row">{{ tierNames[position] }}</th>
            <td><input v-if="position < season.tiers.length - 1" v-model="tier.upTo" inputmode="decimal" :aria-label="`${tierNames[position]}上限`" /><span v-else>{{ position ? '以上' : '不限' }}</span></td>
            <td><input v-model="tier.price" inputmode="decimal" :aria-label="`${tierNames[position]}电价`" /></td>
            <template v-if="form.timeOfUse === 'YES'"><td v-for="band in bands" :key="band"><input v-model="tier[band]" inputmode="decimal" :aria-label="`${tierNames[position]}${bandNames[band]}价`" /></td></template></tr>
            <tr v-if="form.timeOfUse === 'YES'"><th scope="row" colspan="3">时段，例如 08:00-22:00</th><td v-for="band in bands" :key="band"><input v-model="hours[index]![band]" :aria-label="`${bandNames[band]}时段`" /></td></tr></tbody></table>
      </section>
      <button type="button" class="quiet" data-add-season @click="addSeason">不同月份价格不同，加一个季节</button>
      <section class="fields"><label>来源文件<input v-model="form.source" maxlength="500" /></label><label>来源链接<input v-model="form.sourceUrl" maxlength="500" placeholder="https://" /></label>
        <label class="wide">备注（只在总后台显示）<textarea v-model="form.note" rows="2" maxlength="500" /></label></section>
      <footer class="save-bar"><p v-if="message" role="alert">{{ message }}</p>
        <button type="submit" class="primary" :disabled="busy" data-price-save>{{ busy ? '正在保存…' : owner ? '保存并发布' : '保存草稿' }}</button>
        <button v-if="owner && item?.status !== 'PUBLISHED'" type="button" class="quiet" :disabled="busy" @click="save(false)">只保存草稿</button></footer>
    </form>
  </dialog>
</template>

<style scoped>
.drawer { width: min(56rem, 100vw); height: 100dvh; max-height: none; margin: 0 0 0 auto; padding: 1.25rem; overflow: auto; color: var(--yhc-text); background: var(--yhc-surface); border: 0; box-shadow: -8px 0 24px rgb(0 0 0 / 16%); }
.drawer::backdrop { background: rgb(16 42 67 / 35%); }
header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 1rem; } header h3 { margin: 0; }
form { display: grid; gap: 1rem; }
.fields { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .9rem; } .fields .wide { grid-column: 1 / -1; }
label { display: grid; gap: .3rem; font-size: .85rem; }
input:not([type=checkbox]), select, textarea { box-sizing: border-box; width: 100%; min-height: var(--yhc-control-height); padding: .4rem .6rem; color: var(--yhc-text); background: var(--yhc-surface); border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
:disabled { opacity: .65; }
.muted { margin: 0; color: var(--yhc-text-muted); font-size: .85rem; }
.places, .season { min-width: 0; margin: 0; padding: .9rem; border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-card); } .places p { margin: 0 0 .6rem; }
.chips { display: flex; flex-wrap: wrap; gap: .5rem 1rem; } .chips label { display: flex; gap: .35rem; align-items: center; } .county { max-width: 16rem; margin-top: .75rem; }
.season-head { display: flex; flex-wrap: wrap; gap: .75rem 1.25rem; align-items: center; } .season-head label { display: flex; gap: .5rem; align-items: center; } .season-head select { width: auto; } .season-head button { margin-left: auto; }
.months { display: flex; flex-wrap: wrap; gap: .35rem; margin: .75rem 0; }
.months button { min-height: 2rem; padding: .2rem .6rem; color: var(--yhc-text-muted); cursor: pointer; background: var(--yhc-surface); border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-control); } .months button[aria-pressed=true] { color: #fff; background: var(--yhc-blue-700); border-color: var(--yhc-blue-700); }
table { width: 100%; border-collapse: collapse; } th, td { padding: .35rem; text-align: left; font-size: .85rem; } td { min-width: 5.5rem; }
button.quiet, .primary { justify-self: start; min-height: var(--yhc-control-height); padding: .4rem .9rem; color: var(--yhc-blue-action); cursor: pointer; background: var(--yhc-surface); border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
.primary { color: #fff; background: var(--yhc-blue-action); border-color: var(--yhc-blue-action); }
footer { display: flex; flex-wrap: wrap; gap: .6rem; align-items: center; } footer p { flex-basis: 100%; margin: 0; color: var(--yhc-danger); }
@media (max-width: 46rem) { .fields { grid-template-columns: 1fr; } .season { overflow-x: auto; } }
</style>
