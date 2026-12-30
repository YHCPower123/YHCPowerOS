<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, shallowRef } from 'vue';
import { energyMapApi, type MapCompany, type MapCompanyForm, type MapNames } from '../api/energyMap';
import PlaceFields from '../components/map/PlaceFields.vue';
import FilterRow from '../components/filters/FilterRow.vue';
import RegionFilter from '../components/filters/RegionFilter.vue';
import ListPager from '../components/ListPager.vue';
import { useMapPlace } from '../lib/mapPlace';

const names = shallowRef<MapNames>(), rows = shallowRef<readonly MapCompany[]>(), total = ref(0), page = ref(0), busy = ref(false), error = ref('');
const category = ref(''), state = ref(''), search = ref('');
const place = useMapPlace(() => query());
const { province, city, county, provinces, cities, counties } = place;
const all = { value: '', label: '全部' };
const categories = computed(() => [all, ...Object.entries(names.value?.categories ?? {}).map(([value, label]) => ({ value, label }))]);
const states = [all, { value: 'UNCHECKED', label: '资料还没核对' }, { value: 'CHANGED', label: '还没发布的修改' }, { value: 'HIDDEN', label: '不在地图上显示' }];
let turn = 0, asked = '';
async function load() {
  const own = ++turn;
  busy.value = true; error.value = '';
  try {
    names.value ??= await energyMapApi.names();
    const found = await energyMapApi.companies({ category: category.value, region: place.code.value, state: state.value, search: asked, page: page.value + 1 });
    if (own === turn) { rows.value = found.items; total.value = found.total; }
  } catch (reason) { if (own === turn) error.value = reason instanceof Error ? reason.message : '暂时不能读取，请稍后重试。'; }
  finally { if (own === turn) busy.value = false; }
}
function query() { page.value = 0; asked = search.value.trim(); void load(); }

const blank = (): MapCompanyForm => ({ fullName: '', creditCode: '', category: 'MAKING', products: '', region: '', serves: [], website: '', phone: '', source: '', sourceDate: null, licence: 'PUBLIC', checked: false, shown: true });
const form = reactive<{ -readonly [key in keyof MapCompanyForm]: MapCompanyForm[key] } & { serves: string[] }>({ ...blank(), serves: [] });
const dialog = ref<HTMLDialogElement>(), opened = ref<string | null>(null), saving = ref(false), refused = ref('');
async function open(row: MapCompany | null) {
  opened.value = row?.id ?? null; refused.value = '';
  for (const key of Object.keys(blank()) as (keyof MapCompanyForm)[]) Object.assign(form, { [key]: key === 'serves' ? [...row?.serves ?? []] : (row ?? blank())[key] });
  await nextTick();
  dialog.value?.showModal();
}
async function save() {
  saving.value = true; refused.value = '';
  try { await energyMapApi.saveCompany(opened.value, { ...form, sourceDate: form.sourceDate || null }); dialog.value?.close(); await load(); }
  catch (reason) { refused.value = reason instanceof Error ? reason.message : '没有保存，请重试。'; } finally { saving.value = false; }
}
onMounted(load);
</script>

<template>
  <div class="rule-panel" data-map-companies>
    <RegionFilter :provinces="provinces" :province="province" :cities="cities" :city="city" city-placeholder="全省" :counties="counties" :county="county" @province="place.pickProvince" @city="place.pickCity" @county="place.pickCounty">
      <FilterRow label="分类" :options="categories" :model-value="category" @update:model-value="category = $event; query()" />
      <FilterRow label="情况" :options="states" :model-value="state" @update:model-value="state = $event; query()" />
      <form class="filter-row" @submit.prevent="query"><strong>查找</strong><div class="search"><input v-model="search" name="company-search" type="search" maxlength="80" aria-label="公司名称、产品或信用代码" placeholder="公司名称、产品或信用代码"><button class="primary">查询</button></div></form>
    </RegionFilter>
    <section class="card">
      <div class="toolbar-line"><h3>公司列表</h3><button type="button" class="primary" data-add :disabled="!names" @click="open(null)">添加公司</button><button type="button" class="quiet" :disabled="busy" @click="load">重新读取</button></div>
      <p v-if="error" class="notice error" role="alert">{{ error }} <button type="button" class="quiet" @click="load">重试</button></p>
      <div v-if="rows?.length && names" class="table-scroll" tabindex="0" :aria-busy="busy"><table>
        <thead><tr><th>公司</th><th>分类</th><th>地区</th><th>来源</th><th>资料</th><th>用户能看到</th><th>操作</th></tr></thead>
        <tbody><tr v-for="row in rows" :key="row.id" :data-company="row.id"><td class="name"><strong>{{ row.fullName }}</strong><small>{{ row.products }}</small></td><td>{{ names.categories[row.category] }}</td><td>{{ row.place }}</td>
          <td class="name">{{ row.source }}<small>{{ row.sourceDate }}</small></td><td>{{ row.checked ? '已核对' : '还没核对' }}</td><td>{{ row.checked && row.shown ? '是' : '否' }}</td>
          <td><button type="button" aria-haspopup="dialog" :aria-label="`查看${row.fullName}`" @click="open(row)">查看</button></td></tr></tbody>
      </table></div>
      <p v-else-if="busy" class="muted" role="status">正在读取…</p>
      <p v-else-if="rows" class="muted">还没有公司。可以逐个添加，或在“数据更新和展示范围”里用表格导入。</p>
      <ListPager v-if="total" :model-value="page" :total="total" unit="家公司" :disabled="busy" @update:model-value="page = $event; load()" />
    </section>
    <dialog ref="dialog" class="drawer" aria-labelledby="company-title" @cancel="saving && $event.preventDefault()">
      <div role="dialog" aria-labelledby="company-title">
        <header><h2 id="company-title">{{ opened ? form.fullName || '公司' : '添加公司' }}</h2><button type="button" class="quiet" :disabled="saving" @click="dialog?.close()">关闭</button></header>
        <form data-company-form @submit.prevent="save">
          <div class="fields">
            <label>公司全称<input v-model="form.fullName" name="full-name" minlength="2" maxlength="120" required></label>
            <label>统一社会信用代码<input v-model="form.creditCode" name="credit-code" maxlength="18" placeholder="18 位，尽量填写"></label>
            <label>分类<select v-model="form.category" name="category"><option v-for="(title, key) in names?.categories" :key="key" :value="key">{{ title }}</option></select></label>
            <label class="wide">主要产品和服务<input v-model="form.products" name="products" maxlength="200" placeholder="例如：逆变器、储能柜"></label>
            <PlaceFields v-model="form.region" />
            <label>官网<input v-model.trim="form.website" name="website" type="url" maxlength="200" placeholder="https://"></label>
            <label>公开电话<input v-model.trim="form.phone" name="phone" type="tel" maxlength="40" placeholder="不要填写个人手机号"></label>
            <label>许可类别<select v-model="form.licence" name="licence"><option v-for="(title, key) in names?.licences" :key="key" :value="key" :hidden="String(key) === 'OPEN_LINES'">{{ title }}</option></select></label>
            <label>资料来源<input v-model="form.source" name="source" maxlength="120" required></label>
            <label>资料日期<input v-model="form.sourceDate" name="source-date" type="date"></label>
            <fieldset><legend>服务省份（不选表示全国）</legend><div class="provinces"><label v-for="row in provinces" :key="row.value"><input v-model="form.serves" type="checkbox" :value="row.value">{{ row.label }}</label></div></fieldset>
            <label class="check"><input v-model="form.checked" name="checked" type="checkbox">资料已核对：已对照国家企业信用信息公示系统和公司官网</label>
            <label class="check"><input v-model="form.shown" name="shown" type="checkbox">在地图上显示</label>
          </div>
          <p v-if="refused" class="notice error" role="alert">{{ refused }}</p>
          <div class="actions"><button class="primary" :disabled="saving || !form.region">保存</button><button type="button" class="quiet" :disabled="saving" @click="dialog?.close()">取消</button></div>
        </form>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.search { display: flex; flex-wrap: wrap; gap: .5rem; padding-block: .25rem; }
.search input { width: 17rem; }
.table-scroll table { min-width: 56rem; }
.name { max-width: 20rem; overflow-wrap: anywhere; }
.provinces { display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: .4rem; }
[aria-busy=true] tbody { opacity: .55; }
</style>
