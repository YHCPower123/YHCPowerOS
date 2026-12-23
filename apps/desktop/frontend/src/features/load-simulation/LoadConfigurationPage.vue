<script setup lang="ts">
// Scoped modal overrides below deliberately avoid global editor/control selectors.
import {computed,nextTick,onMounted,onUnmounted,reactive,ref,watch} from 'vue';
import LoadPreview from './LoadPreview.vue';
import {convertEnergy,readEnergyUnit,saveEnergyUnit,type EnergyUnit} from '../../application/energyUnit';
import {LoadConfigurations,rollingLoadWindow,type LoadConfigurationPort} from '../../application/loadConfigurations';
const props=defineProps<{port:LoadConfigurationPort|null;countryCode:string;localCatalogUpdate?:{countryCode:string;revision:number}|null}>();
const emit=defineEmits<{back:[]}>();
const workflow=props.port?reactive(new LoadConfigurations(props.port)):null;
const periodWindow=ref(rollingLoadWindow());
const country=ref(props.countryCode),year=ref(new Date().getFullYear()),inputMode=ref<'ANNUAL_ENERGY'|'MONTHLY_ENERGY'>('ANNUAL_ENERGY'),energy=ref(''),month=ref(new Date().getMonth()||12),confirmDelete=ref(false);
const energyUnit=ref<EnergyUnit>(readEnergyUnit());
watch(energyUnit,(unit,previous)=>{saveEnergyUnit(unit);try{energy.value=convertEnergy(energy.value,previous,unit);}catch{if(workflow)workflow.error='请输入有效的电量数值。';}workflow?.changed();});
const settings=computed(()=>workflow?.current?.defaultParameters?.productionSettings);
const holidayViewYear=ref(year.value);
const holidayYears=computed(()=>Array.from(new Set([...periodWindow.value.periods.map(period=>Number(period.slice(0,4))),...(workflow?.current?.defaultParameters?.productionCalendar?.years.map(row=>row.year)??[])])).sort((a,b)=>a-b));
const holidayYear=computed(()=>workflow?.current?.defaultParameters?.productionCalendar?.years.find(row=>row.year===holidayViewYear.value));
watch(holidayViewYear,()=>workflow?.ensureCalendar(holidayViewYear.value));
function holidayRest(id:string){return settings.value?.holidaySelections?.[id]??settings.value?.statutoryHolidayEnabled??true;}
function chooseHoliday(id:string,rest:boolean){if(!settings.value||controls.value)return;settings.value.holidaySelections={...settings.value.holidaySelections,[id]:rest};workflow?.changed();}
const schedule=computed(()=>workflow?.current?.defaultParameters?.productionSchedule);
const nonProductionPercent=ref('');
// Local presentation conversion, independent from the Admin UI implementation.
function shiftPercent(value:string,places:number):string{
 const raw=value.trim();if(!raw)return '';
 if(!/^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(raw)||raw.length>64)return '!invalid-percent';
 const [whole='',fraction='']=raw.split('.');let digits=whole+fraction,point=whole.length+places;
 if(point<=0){digits='0'.repeat(1-point)+digits;point=1;}
 if(point>=digits.length)digits+='0'.repeat(point-digits.length);
 const integer=digits.slice(0,point).replace(/^0+(?=\d)/,'')||'0',decimal=digits.slice(point).replace(/0+$/,'');
 return integer+(decimal?'.'+decimal:'');
}
watch(schedule,value=>{nonProductionPercent.value=value?shiftPercent(value.nonProductionLoadRatio,2):'';},{immediate:true});
function updateNonProduction(event:Event){
 nonProductionPercent.value=(event.target as HTMLInputElement).value;
 if(schedule.value)schedule.value.nonProductionLoadRatio=shiftPercent(nonProductionPercent.value,-2);
}
const settingsPercent=reactive({restLoadRatio:'',weekendRatio:'',statutoryHolidayRatio:''});
const variationPercent=reactive({normalDailyVariation:'',normalHourlyVariation:'',holidayDailyVariation:'',holidayHourlyVariation:''});
// Reading builds display text only; untouched stored decimal strings stay exact.
watch(settings,value=>{for(const key of Object.keys(settingsPercent) as (keyof typeof settingsPercent)[])settingsPercent[key]=value?shiftPercent(value[key],2):'';},{immediate:true});
watch(schedule,value=>{for(const key of Object.keys(variationPercent) as (keyof typeof variationPercent)[])variationPercent[key]=value?shiftPercent(value[key].replace(/^0+(?=[0-9])/,''),2):'';},{immediate:true});
function updateSettingsPercent(key:keyof typeof settingsPercent,event:Event){
 if(!settings.value||controls.value)return;
 settingsPercent[key]=(event.target as HTMLInputElement).value;
 settings.value[key]=shiftPercent(settingsPercent[key],-2);
}
function updateVariationPercent(key:keyof typeof variationPercent,event:Event){
 if(!schedule.value||controls.value)return;
 variationPercent[key]=(event.target as HTMLInputElement).value;
 schedule.value[key]=shiftPercent(variationPercent[key],-2);
}
const policy=computed(()=>workflow?.current?.policySnapshot);
const modal=ref(false),previewView=ref(false),dialog=ref<HTMLElement|null>(null);
const typeFilter=ref(''),shiftFilter=ref(''),lastFocus=ref<HTMLElement|null>(null);
const categories=['正常白班','白班+晚班','晚班+夜班','三班两倒','其他排班'];
const rows=computed(()=>[
 ...(workflow?.platform??[]).map(row=>({id:row.policyId,name:row.name,source:'PLATFORM' as const,current:row.current})),
 ...(workflow?.personal??[]).map(row=>({id:row.id,name:row.name,source:'PERSONAL' as const,current:row.current}))
].filter(row=>(!typeFilter.value||row.source===typeFilter.value)&&(!shiftFilter.value||(row.current.defaultParameters?.configurationInfo?.shiftCategory??'其他排班')===shiftFilter.value)));
async function view(source:'PLATFORM'|'PERSONAL',id:string){
 lastFocus.value=document.activeElement as HTMLElement;await choose(source,id);if(source==='PERSONAL')workflow?.edit();modal.value=true;previewView.value=false;
 await nextTick();dialog.value?.focus();
}
async function closeModal(){if(workflow?.busy)return;if(workflow?.editing)workflow.select(workflow.source,workflow.selectedId);modal.value=false;await nextTick();lastFocus.value?.focus();}
function trap(event:KeyboardEvent){
 if(event.key==='Escape'){event.preventDefault();void closeModal();return;}if(event.key!=='Tab')return;
 const nodes=Array.from(dialog.value?.querySelectorAll<HTMLElement>('button,input,select,textarea,summary,[tabindex="0"]')??[]).filter(node=>{
  if(node.matches(':disabled'))return false;for(let parent:HTMLElement|null=node;parent&&parent!==dialog.value;parent=parent.parentElement){if(parent.hidden||parent.style.display==='none')return false;if(parent.tagName==='DETAILS'&&!parent.hasAttribute('open')&&node.tagName!=='SUMMARY')return false;}return true;
 });
 if(!nodes?.length)return;const first=nodes[0]!,last=nodes[nodes.length-1]!;
 if(event.shiftKey&&(document.activeElement===first||document.activeElement===dialog.value)){event.preventDefault();last.focus();}
 else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
}
const controls=computed(()=>!!workflow?.busy||!workflow?.editing);
const shiftNames={morning:'上午',afternoon:'下午',evening:'晚上',night:'夜间'};
const legacyRatioIds=computed(()=>(['afternoon','evening','night'] as const).filter(id=>settings.value?.shifts.find(shift=>shift.id===id)?.baseLoadRatioPercent===undefined));
const parameterNames={normalDailyVariation:'正常日浮动',normalHourlyVariation:'正常小时浮动',holidayDailyVariation:'节假日日浮动',holidayHourlyVariation:'节假日小时浮动'};
watch([year,inputMode,energy,month],()=>workflow?.changed());
watch(year,()=>workflow?.ensureCalendar(year.value));
async function open(){confirmDelete.value=false;await workflow?.open(country.value,year.value);}
async function choose(source:'PLATFORM'|'PERSONAL',id:string){confirmDelete.value=false;workflow?.select(source,id);await workflow?.ensureCalendar(holidayViewYear.value);}
async function generate(){try{periodWindow.value=rollingLoadWindow();const {periods,...window}=periodWindow.value;await workflow?.generate({year:year.value,...window,inputMode:inputMode.value,energy:convertEnergy(energy.value,energyUnit.value,'kWh'),billingMonth:inputMode.value==='MONTHLY_ENERGY'?periods.find(period=>Number(period.slice(5))===month.value)??null:null});}catch{if(workflow)workflow.error='请输入有效的电量数值。';}}
watch(()=>props.localCatalogUpdate,update=>{if(update?.countryCode===workflow?.country)void workflow?.reloadPlatform();});
function expired(){workflow?.close();}
onMounted(()=>{void open();window.addEventListener('yhcpower:loopback-changing',expired);window.addEventListener('yhcpower:loopback-expired',expired);});
onUnmounted(()=>{workflow?.close();window.removeEventListener('yhcpower:loopback-changing',expired);window.removeEventListener('yhcpower:loopback-expired',expired);});
</script>
<style scoped>
.save-as-action{white-space:nowrap}

.configuration-dialog.configuration-dialog{font-size:var(--desktop-font-body);line-height:1.45;padding:1.1rem}
.configuration-dialog h2{font-size:var(--desktop-font-section);margin:.3em 0}
.configuration-dialog h3{font-size:var(--desktop-font-subheading);margin:.5em 0 .6em}
.configuration-dialog label{min-width:0;gap:.3em;align-content:start}
.configuration-dialog small{font-size:var(--desktop-font-small);color:var(--yhc-text-muted,#526d80)}
.configuration-dialog input,.configuration-dialog select,.configuration-dialog button{min-height:2.35em;padding:.35em .55em;box-sizing:border-box;font:inherit}
.configuration-dialog textarea{min-width:0;width:100%;box-sizing:border-box;font:inherit}
.configuration-dialog input[type=checkbox]{width:1.1em;height:1.1em;min-height:0;min-width:0;padding:0;flex:none;accent-color:var(--yhc-primary,#195d8d)}
.configuration-dialog label:has(>input[type=checkbox]){display:flex;align-items:center;gap:.5em}
.configuration-dialog .configuration-columns{gap:1rem;align-items:start}
.configuration-dialog .configuration-columns>section{padding:.8rem}
.configuration-dialog .configuration-columns label{margin-bottom:.25em}
.configuration-dialog .shift-row{grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem;margin:.65em 0;padding:.6em 0;border-bottom:1px solid var(--yhc-line,#dce6ee)}
.configuration-dialog .shift-row>label:first-child{grid-column:1/-1}
.configuration-dialog .card{padding:.8rem}
.configuration-dialog .month-weights>div{min-width:0}
.configuration-dialog .percent-input{display:flex;align-items:center;gap:.4em;min-width:0}
.configuration-dialog .percent-input input{flex:1;min-width:0}
.configuration-dialog .percent-input .field-unit{flex:none;white-space:nowrap}
@media(max-width:40rem){.modal-backdrop{padding:.5rem}.configuration-dialog{padding:.8rem;max-height:calc(100vh - 1rem)}.configuration-dialog .month-weights{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
<template>
 <section class="load-configuration-page" :aria-busy="workflow?.busy">
  <div class="tool-return"><button type="button" @click="emit('back')">返回工具库</button></div>
  <header class="page-heading"><div><h1>负荷数据模拟</h1><p>选择生产配置，预览负荷曲线。</p></div>
   <div class="page-heading-status" data-page-status>
    <p v-if="!workflow" role="status">请在桌面端使用此工具。</p>
    <template v-else-if="!modal"><p v-if="workflow.busy" role="status">正在读取配置…</p><p v-if="workflow.error" role="alert">{{workflow.error}}</p><p v-if="workflow.message" role="status">{{workflow.message}}</p></template>
   </div></header>
  <template v-if="workflow">
   <div class="card filters">
     <label>国家/地区<select v-model="country" :disabled="workflow.busy||workflow.editing" @change="open"><option value="CN">中国</option><option value="VN">越南</option></select></label>
     <label>配置类型<select v-model="typeFilter"><option value="">全部</option><option value="PLATFORM">系统配置</option><option value="PERSONAL">我的配置</option></select></label>
     <label>排班分类<select v-model="shiftFilter"><option value="">全部</option><option v-for="category in categories" :key="category">{{category}}</option></select></label>
     <p v-if="workflow.defaultName">当前默认：{{workflow.defaultName}}</p>
     <button type="button" :disabled="workflow.busy||workflow.editing" @click="open">刷新配置</button>
   </div>
   <div class="card table-scroll"><table aria-label="负荷模拟配置列表"><thead><tr><th>配置名称</th><th>配置类型</th><th>排班分类</th><th>国家</th><th>配置简介</th><th>操作</th></tr></thead>
    <tbody><tr v-for="row in rows" :key="row.source+row.id"><td>{{row.name}}</td><td>{{row.source==='PLATFORM'?'系统配置':'我的配置'}}</td><td>{{row.current.defaultParameters?.configurationInfo?.shiftCategory??'其他排班'}}</td><td>{{country==='CN'?'中国':country==='VN'?'越南':country}}</td><td>{{row.current.defaultParameters?.configurationInfo?.description||'-'}}</td><td><button type="button" :disabled="workflow.busy" @click="view(row.source,row.id)">{{row.source==='PLATFORM'?'查看与预览':'编辑与预览'}}</button></td></tr>
     <tr v-if="!rows.length"><td colspan="6">暂无符合条件的配置。</td></tr></tbody></table></div>
   <div v-if="modal" class="modal-backdrop"><main ref="dialog" class="configuration-dialog" role="dialog" aria-modal="true" aria-label="负荷模拟配置" tabindex="-1" @keydown="trap">
    <header><h2>{{workflow.name||'我的配置'}}</h2><div class="actions"><button type="button" :disabled="workflow.busy" @click="previewView=!previewView">{{previewView?'返回参数编辑':'负荷预览'}}</button><button type="button" :disabled="workflow.busy" @click="closeModal">关闭</button></div></header>
     <p v-if="workflow.error" class="notice" role="alert">{{workflow.error}}</p><p v-if="workflow.message" role="status">{{workflow.message}}</p>
     <section v-show="!previewView" v-if="workflow.current&&policy&&schedule" class="card" aria-label="负荷模拟参数">
      <div class="actions"><h2>{{workflow.name}}</h2>
       <button v-if="workflow.source==='PLATFORM'" type="button" class="save-as-action" title="点击另存为我的配置" aria-label="点击另存为我的配置" :disabled="workflow.busy" @click="workflow.copyPersonal()">另存为..</button>
       <button v-else-if="!workflow.editing" type="button" :disabled="workflow.busy" @click="workflow.edit()">编辑</button>
       <button type="button" :disabled="workflow.busy||workflow.editing" @click="workflow.setDefault()">设为默认</button>
       <button v-if="workflow.source==='PERSONAL'&&workflow.selectedId&&!workflow.editing" type="button" :disabled="workflow.busy" @click="confirmDelete=true">删除</button>
      </div>
      <div v-if="confirmDelete" class="notice" role="alert"><p>删除此个人配置？已保存项目保持不变。</p><button type="button" @click="workflow.delete();confirmDelete=false">确认删除</button><button type="button" @click="confirmDelete=false">取消</button></div>
      <form @submit.prevent="workflow.save()" @input="workflow.changed()">
       <label v-if="workflow.editing">配置名称<input aria-label="配置名称" v-model.trim="workflow.name" maxlength="120" :disabled="workflow.busy"></label>
       <div v-if="workflow.current.defaultParameters?.configurationInfo" class="form-grid"><label>配置简介<textarea aria-label="配置简介" v-model="workflow.current.defaultParameters.configurationInfo.description" maxlength="1000" :disabled="controls"></textarea></label><label>排班分类<select aria-label="配置排班分类" v-model="workflow.current.defaultParameters.configurationInfo.shiftCategory" :disabled="controls"><option v-for="category in categories" :key="category">{{category}}</option></select></label></div>
       <div class="configuration-columns"><section data-configuration-column><h3>生产排班</h3>
       <label>非生产班次负荷比例<div class="percent-input"><input name="nonProductionLoadRatio" aria-label="非生产班次负荷比例（%）" inputmode="decimal" :value="nonProductionPercent" :disabled="controls" @input="updateNonProduction" aria-describedby="nonproduction-help"><span class="field-unit">%</span></div></label>
       <small id="nonproduction-help">用于未启用班次与未安排生产的时段。0–100%，最多四位小数。</small>
       <fieldset v-if="settings" :disabled="controls">
        <label>排班名称<input v-model="settings.shiftType"></label>
        <div v-for="shift in settings.shifts" :key="shift.id" class="shift-row"><label><input type="checkbox" v-model="shift.enabled">{{shiftNames[shift.id]}}</label><label>开始<input type="number" min="0" max="24" v-model.number="shift.startHour"></label><label>结束<input type="number" min="0" max="24" v-model.number="shift.endHour"></label><template v-if="shift.baseLoadRatioPercent!==undefined&&shift.newProjectRandomAmplitudePercent!==undefined"><label>基础负荷比例<div class="percent-input"><input :aria-label="shiftNames[shift.id]+'基础负荷比例'" inputmode="decimal" v-model="shift.baseLoadRatioPercent"><span class="field-unit">%</span></div></label><label>新项目随机幅度<div class="percent-input"><input data-shift-amplitude :aria-label="shiftNames[shift.id]+'新项目随机幅度'" inputmode="decimal" v-model="shift.newProjectRandomAmplitudePercent"><span class="field-unit">±百分点</span></div></label></template></div>
        <label>休息负荷比例<div class="percent-input"><input aria-label="休息负荷比例（%）" :value="settingsPercent.restLoadRatio" @input="updateSettingsPercent('restLoadRatio',$event)" inputmode="decimal"><span class="field-unit">%</span></div></label>
       </fieldset><p v-else>此配置尚未设置生产排班。</p>
       <p v-if="settings?.shifts.find(shift=>shift.id==='morning')?.baseLoadRatioPercent===undefined">上午倍率：100%</p><fieldset v-if="legacyRatioIds.length" :disabled="controls"><label v-for="key in legacyRatioIds" :key="key">{{{afternoon:'下午倍率',evening:'晚上倍率',night:'夜间倍率'}[key]}}<div class="range"><input :aria-label="key+'下限'" inputmode="decimal" v-model="policy[key].low"><span>至</span><input :aria-label="key+'上限'" inputmode="decimal" v-model="policy[key].high"></div></label></fieldset>
       </section><section data-configuration-column aria-label="节假日开休选择">
        <h3>周休与节假日</h3>
        <fieldset v-if="settings" :disabled="controls"><label>周休<select v-model="settings.weeklyRestType"><option>无休</option><option>单休</option><option>双休</option></select></label><label>周休负荷比例<div class="percent-input"><input aria-label="周休负荷比例（%）" :value="settingsPercent.weekendRatio" @input="updateSettingsPercent('weekendRatio',$event)" inputmode="decimal"><span class="field-unit">%</span></div></label><label><input type="checkbox" v-model="settings.statutoryHolidayEnabled">采用法定节假日</label><label>节假日负荷比例<div class="percent-input"><input aria-label="节假日负荷比例（%）" :value="settingsPercent.statutoryHolidayRatio" @input="updateSettingsPercent('statutoryHolidayRatio',$event)" inputmode="decimal"><span class="field-unit">%</span></div></label></fieldset>
       <label>节假日安排年份<select aria-label="节假日安排年份" v-model.number="holidayViewYear" :disabled="workflow.busy"><option v-for="calendarYear in holidayYears" :key="calendarYear" :value="calendarYear">{{calendarYear}}年</option></select></label>
       <template v-if="holidayYear">
        <h3>节假日安排 · {{holidayViewYear}}年</h3>
        <p v-if="holidayYear.sourceKind==='SIMULATED'">模拟节假日安排，非官方放假通知</p>
        <div v-for="group in holidayYear.holidayGroups" :key="group.id" class="holiday-row">
         <div><strong>{{group.name}}</strong><p>{{group.startDate}} 至 {{group.endDate}}</p></div>
         <div class="actions"><button type="button" :disabled="controls||!settings" :aria-pressed="!holidayRest(group.id)" @click="chooseHoliday(group.id,false)">开工</button><button type="button" :disabled="controls||!settings" :aria-pressed="holidayRest(group.id)" @click="chooseHoliday(group.id,true)">休假</button></div>
        </div>
        <p v-if="holidayYear.adjustedWorkdays.length">调休补班：{{holidayYear.adjustedWorkdays.join('、')}}</p>
       </template></section>
       <section data-configuration-column><h3>日与小时浮动</h3><fieldset :disabled="controls"><div class="parameter-stack"><label v-for="(label,key) in parameterNames" :key="key">{{label}}<div class="percent-input"><input :aria-label="label+'（%）'" :value="variationPercent[key]" @input="updateVariationPercent(key,$event)" inputmode="decimal"><span class="field-unit">%</span></div></label></div></fieldset></section></div>
       <section><h3>月份规律与浮动</h3><fieldset :disabled="controls">
         <label v-if="policy.monthly&&!workflow.current.defaultParameters?.monthlyProfile?.newProjectRandomAmplitudePercent">月份浮动范围<div class="range"><input aria-label="monthly下限" inputmode="decimal" v-model="policy.monthly.low"><span>至</span><input aria-label="monthly上限" inputmode="decimal" v-model="policy.monthly.high"></div></label>
         <div v-if="workflow.current.defaultParameters?.monthlyProfile" class="month-weights"><div v-for="(_,index) in workflow.current.defaultParameters.monthlyProfile.baseRatiosPercent" :key="index"><label>{{index+1}}月权重<div class="percent-input"><input inputmode="decimal" :aria-label="(index+1)+'月权重'" v-model="workflow.current.defaultParameters.monthlyProfile.baseRatiosPercent[index]"><span class="field-unit">%</span></div></label><label v-if="workflow.current.defaultParameters.monthlyProfile.newProjectRandomAmplitudePercent">新项目随机幅度<div class="percent-input"><input data-month-amplitude inputmode="decimal" :aria-label="(index+1)+'月新项目随机幅度'" v-model="workflow.current.defaultParameters.monthlyProfile.newProjectRandomAmplitudePercent[index]"><span class="field-unit">±百分点</span></div></label></div></div>
         <p v-else>此配置尚未设置月份规律。</p>
       </fieldset></section>
       <div v-if="workflow.editing" class="actions"><button class="primary" type="submit" :disabled="workflow.busy">保存配置</button><button type="button" :disabled="workflow.busy" @click="choose(workflow.source,workflow.selectedId)">取消编辑</button></div>
      </form>
     </section>
     <section v-show="previewView" v-if="workflow.current" class="card preview-panel" aria-label="负荷预览">
      <h2>负荷预览</h2><div class="form-grid">
       <label>用电量方式<select v-model="inputMode" :disabled="workflow.busy"><option value="ANNUAL_ENERGY">全年用电量</option><option value="MONTHLY_ENERGY">单月用电量</option></select></label>
       <label>模拟期间<span aria-label="模拟期间">{{periodWindow.periods[0]}} — {{periodWindow.periods.at(-1)}}</span></label>
       <label v-if="inputMode==='MONTHLY_ENERGY'">锚点月份<select v-model.number="month" :disabled="workflow.busy"><option v-for="period in periodWindow.periods" :key="period" :value="Number(period.slice(5))">{{period}}</option></select></label>
       <label>用电量<input aria-label="预览用电量" inputmode="decimal" v-model="energy" :disabled="workflow.busy"></label><label>单位<select aria-label="电量单位" v-model="energyUnit" :disabled="workflow.busy"><option value="kWh">kWh</option><option value="万kWh">万kWh</option></select></label>
      </div><button type="button" class="primary" :disabled="workflow.busy||!energy.trim()" @click="generate">{{workflow.busy?'生成中…':workflow.result?'重新生成':'生成预览'}}</button>
      <LoadPreview v-if="workflow.result" :result="workflow.result" />
     </section>
   </main></div>
  </template>
 </section>
</template>
<style scoped>
.tool-return{display:flex;justify-content:flex-start;margin-bottom:1rem}
.load-configuration-page{padding:1.5rem;color:var(--yhc-text,#17394f)}header,.actions{display:flex;align-items:center;justify-content:space-between;gap:.7rem;flex-wrap:wrap}header p{color:var(--yhc-text-muted,#526d80)}.configuration-layout{display:grid;grid-template-columns:16rem minmax(0,1fr);gap:1.2rem;margin-top:1.2rem}.card{background:var(--yhc-surface,#fff);border:1px solid var(--yhc-line,#dce6ee);border-radius:1rem;padding:1.2rem;margin-bottom:1.2rem}main{min-width:0}.configuration-list button{width:100%;text-align:left;margin:.25rem 0}.configuration-list button span{display:block;font-size:var(--desktop-font-caption)}.configuration-list h2,h3{font-size:var(--desktop-font-section);margin:1.2rem 0 .7rem}button,input,select{font:inherit}button{min-height:2.75rem;padding:.5rem .8rem;border:1px solid var(--yhc-line,#dce6ee);border-radius:.6rem;background:var(--yhc-surface,#fff);color:inherit;cursor:pointer}button[aria-pressed=true],.primary{background:var(--yhc-primary,#195d8d);color:white}button:disabled{cursor:default;opacity:.6}label{display:grid;gap:.4rem}input:not([type=checkbox]),select{min-width:0;width:100%;box-sizing:border-box;padding:.5rem;border:1px solid var(--yhc-line,#dce6ee);border-radius:.5rem;background:var(--yhc-surface,#fff);color:inherit}input[type=checkbox]{width:auto}fieldset{border:0;padding:0;margin:0}.form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(11rem,1fr));gap:1rem;margin-bottom:1rem}.range{display:flex;align-items:center;gap:.5rem}.shift-row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:1rem;margin:1rem 0}.notice{background:var(--yhc-surface-muted,#fff6db);padding:1rem;border-radius:.5rem}.monthly-bars{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:.5rem;align-items:end;padding-top:1rem;overflow:auto}.monthly-bars>div{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:.4rem;min-width:3rem}.monthly-bars span{font-size:var(--desktop-font-caption)}.monthly-bars i{display:block;width:70%;background:var(--yhc-primary,#195d8d);border-radius:.3rem .3rem 0 0}.monthly-curves{display:grid;grid-template-columns:repeat(auto-fit,minmax(17rem,1fr));gap:1rem}.monthly-curves figure{margin:0;border:1px solid var(--yhc-line,#dce6ee);border-radius:.5rem;padding:.6rem}.monthly-curves svg{width:100%;color:var(--yhc-primary,#195d8d)}figcaption{font-size:var(--desktop-font-caption)}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--yhc-primary,#195d8d);outline-offset:2px}@media(max-width:900px){.configuration-layout{grid-template-columns:1fr}.monthly-curves{grid-template-columns:1fr}.shift-row{gap:.5rem}}
</style>
<style scoped>
.configuration-columns{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1.2rem;margin:1.2rem 0}.configuration-columns>section{min-width:0;padding:1rem;border:1px solid var(--yhc-line,#dce6ee);border-radius:.6rem}.configuration-columns label,.parameter-stack label{margin-bottom:.8rem}.month-weights{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:.8rem;margin-top:1rem}textarea{font:inherit;color:inherit;min-height:4rem;padding:.5rem;border:1px solid var(--yhc-line,#dce6ee);border-radius:.5rem;resize:vertical}textarea:focus-visible{outline:2px solid var(--yhc-primary,#195d8d);outline-offset:2px}@media(max-width:65rem){.configuration-columns{grid-template-columns:1fr}.month-weights{grid-template-columns:repeat(3,minmax(0,1fr))}}
</style>
<style scoped>
.filters{display:flex;gap:1.2rem;align-items:end;flex-wrap:wrap}.filters label{min-width:10rem}.table-scroll{overflow:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:.8rem;border-bottom:1px solid var(--yhc-line,#dce6ee)}th{background:var(--yhc-surface-muted,#edf5f9)}.modal-backdrop{position:fixed;inset:0;background:#08243d99;z-index:100;display:flex;align-items:center;justify-content:center;padding:1.5rem}.configuration-dialog{width:min(82rem,100%);max-height:calc(100vh - 3rem);overflow:auto;background:var(--yhc-surface,#fff);border-radius:1rem;padding:1.5rem;box-sizing:border-box}.configuration-dialog>header{margin-bottom:1rem}.configuration-dialog:focus{outline:none}
</style>
