<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef } from 'vue';
import { dataGrants, placeNames, size, type DataGrant, type DataGrants } from '../api/dataSupply';
import { beijing } from '../api/messages';

const saved = shallowRef<DataGrants | null>(null), error = ref(''), busy = ref(false);
const editing = ref<DataGrant | 'NEW' | null>(null), renewing = ref<DataGrant | null>(null), code = ref<{ name: string; code: string } | null>(null), copied = ref(false);
const form = reactive({ name: '', kinds: [] as string[], places: {} as Record<string, { on: boolean; whole: boolean; provinces: string[] }>, expiresOn: '', active: true, note: '' });
const regional = computed(() => saved.value?.kinds.some(kind => kind.regional && form.kinds.includes(kind.key)));
const chosen = computed(() => Object.entries(form.places).flatMap(([code, row]) => !row.on ? [] : row.whole || !regional.value ? [code] : row.provinces));
const complete = computed(() => chosen.value.length > 0 && Object.values(form.places).every(row => !row.on || row.whole || !regional.value || row.provinces.length));

const kindNames = (row: DataGrant) => saved.value!.kinds.filter(kind => row.kinds.includes(kind.key)).map(kind => kind.title).join('、');
const places = (row: DataGrant) => placeNames(saved.value!.countries.flatMap(country => {
  const some = country.provinces.filter(item => row.provinces.includes(item.code)).map(item => item.name);
  return row.provinces.includes(country.code) ? [{ name: `${country.name}（全国）`, provinces: [] }] : some.length ? [{ name: country.name, provinces: some }] : [];
}));
const state = (row: DataGrant) => !row.active ? '已停用' : row.expired ? '更新服务已到期' : '可以下载';

async function run(work: () => Promise<DataGrants>, name = '') {
  if (busy.value) return;
  busy.value = true; error.value = '';
  try {
    const value = await work();
    saved.value = value; editing.value = renewing.value = null;
    if (value.code) { code.value = { name, code: value.code }; copied.value = false; }
  } catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; }
  finally { busy.value = false; }
}
function edit(row: DataGrant | 'NEW') {
  const from = row === 'NEW' ? null : row, all = saved.value!.countries;
  const places = Object.fromEntries(all.map(country => {
    const provinces = country.provinces.map(item => item.code).filter(code => from?.provinces.includes(code)), whole = from?.provinces.includes(country.code) ?? false;
    return [country.code, { on: from ? whole || provinces.length > 0 : country === all[0], whole: whole || !provinces.length, provinces: whole ? [] : provinces }];
  }));
  Object.assign(form, { name: from?.name ?? '', kinds: [...from?.kinds ?? saved.value!.kinds.map(kind => kind.key)], places,
    expiresOn: from?.expiresOn ?? '', active: from?.active ?? true, note: from?.note ?? '' });
  editing.value = row; code.value = renewing.value = null; error.value = '';
}
function save() {
  const row = editing.value!, name = form.name.trim();
  const input = { name, kinds: [...form.kinds], provinces: [...chosen.value], expiresOn: form.expiresOn || null, active: form.active, note: form.note.trim() };
  return run(() => row === 'NEW' ? dataGrants.create(input) : dataGrants.change(row.id, row.revision, input), name);
}
async function copy() { try { await navigator.clipboard.writeText(code.value!.code); copied.value = true; } catch { error.value = '没有复制成功，请手动选中复制。'; } }
onMounted(() => run(dataGrants.load));
</script>

<template>
  <div class="rule-panel" data-data-grants>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!saved" type="button" class="quiet" @click="run(dataGrants.load)">重新读取</button></p>
    <template v-if="saved">
      <section v-if="code" class="card" data-code role="status">
        <h3>{{ code.name }}的授权码</h3>
        <p><code>{{ code.code }}</code></p>
        <p>请现在复制并发给对方，离开这个页面后不再显示。对方在自己的总后台“系统管理 → 数据更新”里填写。</p>
        <div class="actions"><button type="button" @click="copy">{{ copied ? '已复制' : '复制' }}</button><button type="button" class="quiet" @click="code = null">我已保存</button></div>
      </section>

      <form v-if="editing" class="card" data-form @submit.prevent="save">
        <h3>{{ editing === 'NEW' ? '新建授权' : `修改“${editing.name}”` }}</h3>
        <label class="field">名称<input v-model="form.name" required maxlength="80" placeholder="对方的公司或网站名称"></label>
        <fieldset><legend>可以下载的数据</legend>
          <label v-for="kind in saved.kinds" :key="kind.key" class="choice"><input v-model="form.kinds" type="checkbox" :value="kind.key"><span><b>{{ kind.title }}</b><small>{{ kind.text }}</small></span></label>
        </fieldset>
        <fieldset><legend>国家和地区</legend>
          <div v-for="country in saved.countries" :key="country.code" :data-country="country.code">
            <label class="choice"><input v-model="form.places[country.code]!.on" type="checkbox"><span><b>{{ country.name }}</b><small v-if="!country.ready">这个国家还没有电价和气候数据，补齐并发布后，对方会自动收到</small></span></label>
            <div v-if="form.places[country.code]!.on && regional && country.provinces.length" class="inside">
              <label class="choice"><input v-model="form.places[country.code]!.whole" type="radio" :name="'whole-' + country.code" :value="true">全国</label>
              <label class="choice"><input v-model="form.places[country.code]!.whole" type="radio" :name="'whole-' + country.code" :value="false" data-some>只选几个省</label>
              <div v-if="!form.places[country.code]!.whole" class="provinces"><label v-for="place in country.provinces" :key="place.code"><input v-model="form.places[country.code]!.provinces" type="checkbox" :value="place.code">{{ place.name }}</label></div>
            </div>
          </div>
        </fieldset>
        <label class="field">更新服务到期日<input v-model="form.expiresOn" type="date"><small>到这一天为止可以下载和更新，不填就长期有效。到期后，对方已有的数据照常使用</small></label>
        <label class="field">备注<input v-model="form.note" maxlength="500" placeholder="只有您能看到"></label>
        <label v-if="editing !== 'NEW'" class="choice"><input v-model="form.active" type="checkbox">允许下载</label>
        <div class="actions"><button :disabled="busy || !form.name.trim() || !form.kinds.length || !complete" data-save>{{ editing === 'NEW' ? '生成授权码' : '保存' }}</button>
          <button type="button" class="quiet" :disabled="busy" @click="editing = null">取消</button></div>
      </form>
      <div v-else class="actions"><button type="button" data-new @click="edit('NEW')">新建授权</button>
        <span class="muted">{{ saved.builtAt ? `最近一次准备数据：${beijing(saved.builtAt)}，发布新内容后十分钟内自动更新` : '正在准备数据，大约十分钟后可以下载' }}</span></div>

      <section v-for="row in saved.grants" :key="row.id" class="card" :data-grant="row.id">
        <h3>{{ row.name }} <span class="state" :class="{ off: !row.active || row.expired }">{{ state(row) }}</span></h3>
        <p v-if="row.sample">新装的网站不填授权码就能下载这一份，用来试用。</p>
        <dl>
          <dt>数据</dt><dd>{{ kindNames(row) }}</dd>
          <dt>国家和地区</dt><dd>{{ places(row) }}</dd>
          <template v-if="!row.sample"><dt>更新服务到期日</dt><dd>{{ row.expiresOn ?? '长期有效' }}</dd><dt>授权码</dt><dd>末四位 {{ row.hint }}</dd></template>
          <template v-if="row.bytes !== null"><dt>全部下载</dt><dd>约 {{ size(row.bytes) }}</dd></template>
          <dt>最近下载</dt><dd>{{ row.last ? `${beijing(row.last.at)}${row.sample ? '' : `，${row.last.site || row.last.address}`}，30 天内共 ${size(row.monthBytes)}` : '还没有下载过' }}</dd>
          <template v-if="row.note"><dt>备注</dt><dd>{{ row.note }}</dd></template>
        </dl>
        <div v-if="renewing?.id === row.id" role="group" aria-label="确认换授权码"><p>换了以后，原来的授权码马上不能用，对方要填写新的。</p>
          <div class="actions"><button type="button" :disabled="busy" data-renew-confirm @click="run(() => dataGrants.newCode(row.id), row.name)">换授权码</button><button type="button" class="quiet" @click="renewing = null">取消</button></div></div>
        <div v-else class="actions"><button type="button" class="quiet" :disabled="busy" data-edit @click="edit(row)">修改</button>
          <button v-if="!row.sample" type="button" class="quiet" :disabled="busy" data-renew @click="renewing = row">换授权码</button></div>
      </section>
    </template>
  </div>
</template>

<style scoped>
code { font-size: 1.05rem; user-select: all; overflow-wrap: anywhere; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; margin-top: 1rem; }
.field { display: grid; gap: .3rem; max-width: 26rem; margin-bottom: 1rem; }
small { color: var(--yhc-text-muted); }
fieldset { margin: 0 0 1rem; padding: 0; border: 0; }
legend { margin-bottom: .4rem; padding: 0; }
.choice { display: flex; align-items: flex-start; gap: .5rem; padding: .3rem 0; }
.choice small { display: block; }
input[type='checkbox'], input[type='radio'] { width: auto; min-height: 0; margin-top: .25rem; }
.inside { padding-left: 1.5rem; }
.provinces { display: grid; grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr)); gap: .3rem .8rem; padding: .5rem 0 0 1.5rem; }
.provinces label { display: flex; gap: .4rem; }
.state { margin-left: .5rem; font-size: .85rem; font-weight: 400; color: var(--yhc-text-muted); }
.state.off { font-weight: 600; color: var(--yhc-text); }
dl { display: grid; grid-template-columns: max-content 1fr; gap: .35rem 1rem; margin: 0; }
dt { color: var(--yhc-text-muted); }
dd { margin: 0; overflow-wrap: anywhere; }
</style>
