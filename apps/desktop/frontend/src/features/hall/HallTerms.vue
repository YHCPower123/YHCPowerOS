<script setup lang="ts">
import { reactive, ref } from 'vue';
import { soughtNames, type HallCard, type HallTerms, type Sought } from '../../application/projectHall';
import { bpsOf, fenOf } from '../../application/projectSale';

/** What the owner offers: whom they look for, the 居间费, the deposit and until when to quote. */
const props = defineProps<{ name: string; before?: HallCard; busy: boolean }>();
const emit = defineEmits<{ save: [terms: HallTerms]; cancel: [] }>();
const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10), old = props.before;
const form = reactive({ sought: (old?.sought ?? '') as Sought | '', brokerage: old ? String(old.brokerageFen / 100) : '', first: old ? String(old.firstBps / 100) : '', deposit: old ? String(old.depositFen / 100) : '', until: old?.quoteUntil ?? '', note: old?.note ?? '', noTender: false });
const wrong = ref('');
function save() {
  const brokerageFen = fenOf(form.brokerage), firstBps = bpsOf(form.first), depositFen = fenOf(form.deposit);
  wrong.value = !form.sought ? '请选择要找谁。' : !brokerageFen ? '请填写居间费。' : !firstBps ? '签约时先付的比例请填 0 到 100 之间的数。' : !depositFen ? '请填写保证金。' : !form.until || form.until < today ? '报价截止日不能早于今天。' : !form.noTender ? '请确认招标声明。依法必须招标的项目不能进入大厅。' : '';
  if (!wrong.value) emit('save', { sought: form.sought as Sought, brokerageFen: brokerageFen!, firstBps: firstBps!, depositFen: depositFen!, quoteUntil: form.until, note: form.note.trim(), noTender: true });
}
</script>

<template>
  <form class="card" data-hall-terms novalidate @submit.prevent="save">
    <h2>{{ before ? '修改条件' : `让「${name}」进入大厅` }}</h2>
    <p class="soft">保存后是草稿，再上传测算报告等资料，提交平台核实。核实通过后，别人只能看到“地区 + 类型 + 容量”；交了保证金、接受您的邀请或确认担任角色的人，才能看到名称、位置和您公开的资料。</p>
    <fieldset><legend>找谁合作</legend><div class="choices"><label v-for="(title, key) in soughtNames" :key="key" class="choice" :class="{ chosen: form.sought === key }"><input v-model="form.sought" type="radio" name="sought" :value="key"><span>{{ title }}</span></label></div></fieldset>
    <div class="pair"><label>居间费总额（元）<input v-model="form.brokerage" inputmode="decimal" name="brokerage"><small>由选定的合作方付给平台公司</small></label><label>签约时先付（%）<input v-model="form.first" inputmode="decimal" name="first"><small>其余在完工后付</small></label>
      <label>每家保证金（元）<input v-model="form.deposit" inputmode="decimal" name="deposit"><small>付到平台公司账户，没选上的退回</small></label><label>报价截止日<input v-model="form.until" type="date" :min="today" name="until"></label></div>
    <label class="wide">补充说明<textarea v-model="form.note" maxlength="1000" rows="3" name="note" /><small>能看到项目详情的人才看得到</small></label>
    <label class="choice"><input v-model="form.noTender" type="checkbox" name="no-tender"><span>我声明：这个项目不属于依法必须招标的项目。</span></label>
    <p v-if="wrong" class="fault" role="alert">{{ wrong }}</p>
    <div class="actions"><button type="submit" class="library-primary" :disabled="busy">{{ busy ? '正在保存…' : '保存' }}</button><button type="button" :disabled="busy" @click="emit('cancel')">取消</button></div>
  </form>
</template>

<style scoped src="../projects/sale.css"></style>
<style scoped src="./real.css"></style>
