<script setup lang="ts">
import { computed, reactive, ref, shallowRef } from 'vue';
import { buildFault, daysText, deviceKinds, dueKinds, dueTitle, serialsFrom, type BuildPort, type Device, type DeviceKind, type DueDate, type DueKind, type Upkeep } from '../../application/buildRecords';
import type { ProjectRecord } from '../../application/projectRecords';

/** 设备和质保, 到期提醒 of one project. Mounted anew for every project and every account. */
const props = defineProps<{ project: ProjectRecord; port: BuildPort; /** Inside the energy pages there is no way back to the cards. */ inside?: boolean }>();
const emit = defineEmits<{ back: [] }>();
const answer = shallowRef<Upkeep | null>(null), busy = ref(false), fault = ref(''), done = ref(''), wrong = ref('');
/** The entry that is about to be removed. */
const dropping = ref(''), seen = ref<{ id: string; serials: string[] } | null>(null), old = ref(false);
interface DeviceForm { id: string; kind: DeviceKind; name: string; brand: string; model: string; serials: string; quantity: number | ''; deliveredOn: string; warrantyUntil: string; note: string }
interface DateForm { id: string; kind: DueKind; title: string; dueOn: string; daysBefore: number | '' }
const device = ref<DeviceForm | null>(null), due = ref<DateForm | null>(null);

async function run(method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET', tail = '', body?: Record<string, unknown>, said = '') {
  if (busy.value) return false;
  busy.value = true; fault.value = done.value = '';
  try { answer.value = await props.port.upkeep(props.project.id, method, tail, body); done.value = said; dropping.value = ''; seen.value = null; return true; }
  catch (reason) { fault.value = buildFault(reason); return false; }
  finally { busy.value = false; }
}
async function serialsOf(id: string) {
  fault.value = done.value = '';
  try { return (await props.port.serials(props.project.id, id)).serials; }
  catch (reason) { fault.value = buildFault(reason); return null; }
}
async function look(row: Device) {
  if (seen.value?.id === row.id) { seen.value = null; return; }
  const serials = await serialsOf(row.id);
  if (serials) seen.value = { id: row.id, serials };
}
async function editDevice(row?: Device) {
  const serials = row?.serialCount ? await serialsOf(row.id) : [];
  if (!serials) return;
  wrong.value = ''; due.value = null;
  device.value = reactive<DeviceForm>({ id: row?.id ?? '', kind: row?.kind ?? 'MODULE', name: row?.name ?? '', brand: row?.brand ?? '', model: row?.model ?? '', serials: serials.join('\n'), quantity: row?.quantity ?? 1,
    deliveredOn: row?.deliveredOn ?? '', warrantyUntil: row?.warrantyUntil ?? '', note: row?.note ?? '' });
}
function editDate(row?: DueDate) {
  wrong.value = ''; device.value = null;
  due.value = reactive<DateForm>({ id: row?.id ?? '', kind: row?.kind ?? 'INSURANCE', title: row?.title ?? '', dueOn: row?.dueOn ?? '', daysBefore: row?.daysBefore ?? 30 });
}
const serialCount = computed(() => device.value ? serialsFrom(device.value.serials).length : 0);
async function saveDevice() {
  const now = device.value;
  if (!now) return;
  const name = now.name.trim() || deviceKinds[now.kind], serials = serialsFrom(now.serials), quantity = Number(now.quantity);
  wrong.value = !Number.isInteger(quantity) || quantity < 1 || quantity > 9_999_999 ? '数量请填写 1 或更大的整数。' : serials.length > 2000 ? '一条设备最多填 2000 个序列号，请分成几条。'
    : serials.some(row => row.length > 60) ? '有一行序列号超过 60 个字，请检查是不是每行一个。' : now.deliveredOn && now.warrantyUntil && now.warrantyUntil < now.deliveredOn ? '质保到期日不能早于交付日期。' : '';
  if (wrong.value) return;
  const body = { kind: now.kind, name, brand: now.brand, model: now.model, serials, quantity, deliveredOn: now.deliveredOn || null, warrantyUntil: now.warrantyUntil || null, note: now.note };
  if (await run(now.id ? 'PUT' : 'POST', `/devices${now.id ? `/${now.id}` : ''}`, body, '设备已保存。')) device.value = null;
}
async function saveDate() {
  const now = due.value;
  if (!now) return;
  const daysBefore = Number(now.daysBefore);
  wrong.value = !now.dueOn ? '请选择到期日期。' : now.daysBefore === '' || !Number.isInteger(daysBefore) || daysBefore < 0 || daysBefore > 365 ? '提前天数请填写 0 到 365。' : '';
  if (wrong.value) return;
  if (await run(now.id ? 'PUT' : 'POST', `/dates${now.id ? `/${now.id}` : ''}`, { kind: now.kind, title: now.title.trim() || dueKinds[now.kind], dueOn: now.dueOn, daysBefore }, '到期提醒已保存。')) due.value = null;
}
const place = (row: DueDate) => `/${row.device ? 'devices' : 'dates'}/${row.id}`;
const open = computed(() => answer.value?.dates.filter(row => !row.handledOn) ?? []), handled = computed(() => answer.value?.dates.filter(row => row.handledOn) ?? []);
void run();
</script>

<template>
  <div class="upkeep" data-upkeep>
    <header class="library-heading"><div><h1>设备和到期</h1><p>{{ project.name }}　{{ project.code }}</p></div><button v-if="!inside" type="button" data-upkeep-back @click="emit('back')">返回项目档案</button></header>
    <p v-if="fault" class="fault" role="alert">{{ fault }} <button v-if="!answer" type="button" @click="run()">重试</button></p>
    <p v-if="done" class="done" role="status">{{ done }}</p>
    <p v-if="!answer && busy" role="status">正在读取…</p>

    <template v-if="answer">
      <p v-if="answer.retired" class="card" data-retired>项目已经退役，只能查看，也不再提醒。</p>
      <section class="card" data-section="dates">
        <header><h2>到期提醒</h2><button v-if="!due && !answer.retired" type="button" class="library-primary" data-date-new @click="editDate()">添加日期</button></header>
        <p class="soft">备案、许可证、保险、合同等快到期时，会在项目卡片上显示，并通过小程序消息提醒项目负责人和团队管理人员。设备的质保日期会自动出现在这里。</p>
        <form v-if="due" class="form" data-date-form novalidate @submit.prevent="saveDate">
          <div class="pair"><label>类型<select v-model="due.kind" data-date-kind><option v-for="(title, key) in dueKinds" :key="key" :value="key">{{ title }}</option></select></label>
            <label>名称<input v-model="due.title" maxlength="60" placeholder="例如：财产一切险" data-date-title></label>
            <label>到期日期<input v-model="due.dueOn" type="date" data-date-day></label>
            <label>提前几天提醒<input v-model.number="due.daysBefore" type="number" min="0" max="365" data-date-before></label></div>
          <p v-if="wrong" class="fault" role="alert">{{ wrong }}</p>
          <div class="actions"><button type="submit" class="library-primary" :disabled="busy">保存</button><button type="button" :disabled="busy" @click="due = null">取消</button></div></form>
        <p v-if="!open.length && !handled.length">还没有要提醒的日期。</p>
        <ul class="dates"><li v-for="row in old ? [...open, ...handled] : open" :key="row.id" :data-due="row.id">
          <span class="what"><b>{{ dueTitle(dueKinds[row.kind], row.title) }}</b><small>{{ row.dueOn }} 到期，提前 {{ row.daysBefore }} 天提醒{{ row.device ? '（来自设备清单）' : row.certificate ? '（来自绿证，请在绿证页面处理）' : '' }}</small></span>
          <span class="tag" :class="{ over: !row.handledOn && row.days <= 0, near: !row.handledOn && row.days > 0 && row.days <= row.daysBefore }">{{ row.handledOn ? `${row.handledOn} 已处理` : daysText(row.days) }}</span>
          <span v-if="row.canChange" class="actions">
            <template v-if="dropping === row.id">确定删除吗？<button type="button" class="danger" :disabled="busy" data-drop-sure @click="run('DELETE', place(row), undefined, '已删除。')">删除</button><button type="button" @click="dropping = ''">取消</button></template>
            <template v-else><button type="button" :disabled="busy" data-handled @click="run('PUT', `${place(row)}/handled`, { handled: !row.handledOn }, row.handledOn ? '已恢复提醒。' : '已标为处理过，不再提醒。')">{{ row.handledOn ? '恢复提醒' : '标为已处理' }}</button>
              <template v-if="!row.device"><button type="button" data-date-edit @click="editDate(row)">修改</button><button type="button" data-drop @click="dropping = row.id">删除</button></template></template></span></li></ul>
        <button v-if="handled.length" type="button" class="plain" data-old @click="old = !old">{{ old ? '收起处理过的' : `查看处理过的 ${handled.length} 项` }}</button>
      </section>

      <section class="card" data-section="devices">
        <header><h2>设备和质保</h2><button v-if="!device && !answer.retired" type="button" class="library-primary" data-device-new @click="editDevice()">添加设备</button></header>
        <form v-if="device" class="form" data-device-form novalidate @submit.prevent="saveDevice">
          <div class="pair"><label>种类<select v-model="device.kind" data-device-kind><option v-for="(title, key) in deviceKinds" :key="key" :value="key">{{ title }}</option></select></label>
            <label>名称<input v-model="device.name" maxlength="60" placeholder="例如：1 号逆变器" data-device-name></label>
            <label>品牌<input v-model="device.brand" maxlength="60"></label><label>型号<input v-model="device.model" maxlength="60"></label>
            <label>数量<input v-model.number="device.quantity" type="number" min="1" step="1" data-device-quantity></label>
            <label>交付日期<input v-model="device.deliveredOn" type="date" data-device-delivered></label><label>质保到期<input v-model="device.warrantyUntil" type="date" data-device-warranty></label>
            <label>备注<input v-model="device.note" maxlength="300"></label></div>
          <label class="wide">序列号<textarea v-model="device.serials" rows="4" placeholder="可以不填。每行一个，可以从 Excel 整列复制过来粘贴" data-device-serials></textarea></label>
          <p v-if="serialCount" class="soft">共 {{ serialCount }} 个序列号<template v-if="serialCount !== device.quantity">，和数量不一样。<button type="button" data-same @click="device.quantity = serialCount">数量改成 {{ serialCount }}</button></template></p>
          <p v-if="wrong" class="fault" role="alert">{{ wrong }}</p>
          <div class="actions"><button type="submit" class="library-primary" :disabled="busy">保存</button><button type="button" :disabled="busy" @click="device = null">取消</button></div></form>
        <p v-if="!answer.devices.length">还没有设备。交付时把设备记在这里，质保快到期会自动提醒。</p>
        <div v-else class="scroll" tabindex="0" role="region" aria-label="设备清单"><table><thead><tr><th>设备</th><th>品牌和型号</th><th>数量</th><th>序列号</th><th>交付日期</th><th>质保到期</th><th>备注</th><th></th></tr></thead>
          <tbody><template v-for="row in answer.devices" :key="row.id"><tr :data-device="row.id"><td><b>{{ row.name }}</b><small>{{ deviceKinds[row.kind] }}</small></td><td>{{ [row.brand, row.model].filter(Boolean).join(' ') || '—' }}</td><td>{{ row.quantity }}</td>
            <td><button v-if="row.serialCount" type="button" data-serials @click="look(row)">{{ seen?.id === row.id ? '收起' : `查看 ${row.serialCount} 个` }}</button><template v-else>—</template></td>
            <td>{{ row.deliveredOn ?? '—' }}</td><td>{{ row.warrantyUntil ?? '—' }}</td><td class="note">{{ row.note || '—' }}</td>
            <td><span v-if="row.canChange" class="actions"><template v-if="dropping === row.id">确定删除吗？<button type="button" class="danger" :disabled="busy" data-drop-sure @click="run('DELETE', `/devices/${row.id}`, undefined, '已删除。')">删除</button><button type="button" @click="dropping = ''">取消</button></template>
              <template v-else><button type="button" data-device-edit @click="editDevice(row)">修改</button><button type="button" data-drop @click="dropping = row.id">删除</button></template></span></td></tr>
            <tr v-if="seen?.id === row.id"><td colspan="8" class="serials">{{ seen.serials.join('　') }}</td></tr></template></tbody></table></div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.library-heading { flex-wrap: wrap; } .library-heading button { white-space: nowrap; }
.upkeep { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; } .library-heading, p, h2 { margin: 0; } h2 { font-size: 1.05rem; }
.card { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; padding: 14px 16px; border: 1px solid var(--approved-line); border-radius: 12px; background: #fff; }
.card > header { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; } .actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; padding: 12px; background: #f6f9fc; border-radius: 10px; } .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: 10px; } .form label { display: grid; gap: 4px; align-content: start; color: #2b465f; }
input, select, textarea { box-sizing: border-box; width: 100%; min-width: 0; min-height: 36px; padding: 0 10px; font: inherit; color: #16263a; background: #fff; border: 1px solid #c9dbee; border-radius: 8px; } textarea { padding: 8px 10px; resize: vertical; }
.dates { display: grid; margin: 0; padding: 0; list-style: none; } .dates li { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; padding: 8px 0; border-top: 1px solid #e6edf4; } .what { flex: 1 1 14rem; min-width: 0; overflow-wrap: anywhere; } small { display: block; }
.tag { padding: 1px 8px; font-size: 12px; color: #42566b; background: #eef3f7; border-radius: 6px; } .tag.near { color: #7a4a05; background: #fdeecf; } .tag.over { color: #a11d10; background: #fde4e0; }
.scroll { overflow-x: auto; } table { width: 100%; border-collapse: collapse; } th, td { padding: 8px 10px; text-align: left; vertical-align: top; white-space: nowrap; border-top: 1px solid #e6edf4; } th { font-weight: 500; color: #5a6b7f; border-top: 0; } td.note { min-width: 8rem; white-space: normal; } td .actions { flex-wrap: nowrap; }
.serials { white-space: normal; overflow-wrap: anywhere; background: #f6f9fc; } .plain { justify-self: start; }
.soft, small { color: #5a6b7f; } small { font-size: 12px; } .fault { color: #b42318; } p.done { color: #1b6b3a; } .danger { color: #fff; background: #b42318; border-color: #b42318; }
</style>
