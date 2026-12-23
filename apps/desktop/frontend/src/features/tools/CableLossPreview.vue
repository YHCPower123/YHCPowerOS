<script setup lang="ts">
import {computed,onUnmounted,ref,watch} from 'vue';
import {cableParameters,copyFormal,displayDecimal,displayLossPercent,formalMessage,lengthToMetres,metresToLength,voltageToVolts,voltsToVoltage,selectPreset,selectPresetForKey,presetProjectTypes,type FormalSimulationPort,type PresetRelease,type ProjectType} from '../../application/simulationPresets';
const props=defineProps<{port:FormalSimulationPort|null;countryCode:string;contextKey:string}>();
defineEmits<{back:[]}>();
const type=ref<ProjectType>('COMMERCIAL_INDUSTRIAL'),currentKind=ref<'AC'|'DC'>('AC'),rows=ref<PresetRelease[]>([]),selectedId=ref(''),length=ref(''),lengthUnit=ref<'m'|'km'>('m'),voltageUnit=ref<'V'|'kV'>('V');
const fields=[['operatingVoltageV','工作电压'],['referenceInputKw','参考输入有功功率'],['referenceCurrentA','参考电流'],['powerFactor','功率因数'],['resistanceOhmPerKm','参考电阻'],['sectionMm2','截面积'],['parallelCount','并联回路数']] as const;
const advanced=ref<Record<string,string>>({}),edited=ref<Record<string,boolean>>({}),lengthEdited=ref(false),message=ref(''),reading=ref(false),busy=ref(false);
const checkedLatest=ref(false),readFailed=ref(false),hasAvailable=ref(false);
// Only input events replace these physical values. Unit changes are UI projections.
const lengthMetres=ref<string|null>(null),voltageVolts=ref<string|null>(null);
interface CableResult{referenceInputKw:string;outputKw:string;lossKw:string;lossRatio:string|null}
const circuitRows=computed(()=>rows.value.filter(row=>cableParameters(row).currentKind===currentKind.value));
const result=ref<CableResult|null>(null),selected=computed(()=>selectedId.value?selectPreset(circuitRows.value,selectedId.value):null);
let timer:ReturnType<typeof setTimeout>|null=null,epoch=0,readEpoch=0,activeId:string|null=null,preferredKey:string|null=null;
function invalidate(){epoch++;result.value=null;busy.value=false;if(timer){clearTimeout(timer);timer=null;}const id=activeId;activeId=null;if(id&&props.port)void props.port.cancel(id).catch(()=>{message.value='上一项测算正在退出，请稍后重试。';});}
function resetFields(){const row=selected.value;if(!row){if(!lengthEdited.value)length.value='';for(const [key] of fields)if(!edited.value[key])delete advanced.value[key];return;}const p=cableParameters(row);
 if(!lengthEdited.value)length.value=displayDecimal(metresToLength(p.oneWayLengthM,lengthUnit.value),4);
 for(const [key] of fields)if(!edited.value[key]){const value=p[key];advanced.value[key]=value===null?'':key==='operatingVoltageV'?displayDecimal(voltsToVoltage(String(value),voltageUnit.value),4):displayDecimal(String(value),4);}
}
function payload(){const row=selected.value;if(!row)throw Error('FORMAL_PRESET_REQUIRED');const overrides:Record<string,unknown>={};
 if(lengthEdited.value){if(lengthMetres.value===null)throw Error('FORMAL_INPUT_INVALID');overrides.oneWayLengthM=lengthMetres.value;}
 for(const [key] of fields)if(edited.value[key]){const value=advanced.value[key]??'';
  if(key==='operatingVoltageV'){if(voltageVolts.value===null)throw Error('FORMAL_INPUT_INVALID');overrides[key]=voltageVolts.value;continue;}
  if(!/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(value))throw Error('FORMAL_INPUT_INVALID');
  overrides[key]=key==='parallelCount'?Number(value):value;
  if(key==='parallelCount'&&(!Number.isSafeInteger(overrides[key])||Number(value)<1)||key==='powerFactor'&&(!Number(value)||Number(value)>1))throw Error('FORMAL_INPUT_INVALID');
 }
 return {contractVersion:'1.0.0',profile:copyFormal(row),overrides};
}
function schedule(){invalidate();if(!props.port||reading.value||!selected.value)return;let request:Record<string,unknown>;
 try{request=payload();}catch(error){message.value=lengthEdited.value&&!length.value?'请填写单程长度。':formalMessage(error);return;}
 message.value='正在更新测算…';const ticket=epoch;timer=setTimeout(async()=>{timer=null;if(ticket!==epoch||!props.port)return;const port=props.port,id=crypto.randomUUID();activeId=id;busy.value=true;
  try{const value=await port.calculate<CableResult>('CABLE_LOSS_REFERENCE_V1',id,request);if(ticket===epoch){result.value=value;message.value='';}}
  catch(error){if(ticket===epoch)message.value=formalMessage(error);}finally{if(ticket===epoch){busy.value=false;activeId=null;}}
 },250);
}
async function read(refresh=false){const ticket=++readEpoch;invalidate();reading.value=true;message.value='';checkedLatest.value=false;readFailed.value=false;const scope={countryCode:props.countryCode,category:'CABLE_LOSS_PROFILE' as const,projectType:type.value};
 if(!props.port){reading.value=false;message.value='请使用桌面端进行本机测算。';return;}
 try{const response=await props.port.current(scope,refresh);if(ticket!==readEpoch)return;rows.value=response.items;checkedLatest.value=refresh;hasAvailable.value=rows.value.length>0;
  const next=selectPresetForKey(circuitRows.value,preferredKey);selectedId.value=next?.releaseId??'';if(next)preferredKey=next.presetKey;resetFields();
  if(!circuitRows.value.length)message.value='暂无适用的线缆参考工况。';else if(!selected.value)message.value='请选择参考工况。';
 }catch(error){if(ticket===readEpoch){rows.value=[];selectedId.value='';readFailed.value=true;message.value=formalMessage(error);}}
 finally{if(ticket===readEpoch){reading.value=false;schedule();}}
}
function editLength(event:Event){length.value=(event.target as HTMLInputElement).value;lengthEdited.value=true;try{lengthMetres.value=lengthToMetres(length.value,lengthUnit.value);}catch{lengthMetres.value=null;}schedule();}
function editAdvanced(key:string,event:Event){advanced.value[key]=(event.target as HTMLInputElement).value;edited.value[key]=true;if(key==='operatingVoltageV'){try{voltageVolts.value=voltageToVolts(advanced.value[key]!,voltageUnit.value);}catch{voltageVolts.value=null;}}schedule();}
function chooseDefault(){preferredKey=selected.value?.presetKey??null;lengthEdited.value=false;edited.value={};lengthMetres.value=null;voltageVolts.value=null;resetFields();schedule();}
function chooseCircuit(){invalidate();preferredKey=null;selectedId.value=selectPresetForKey(circuitRows.value,null)?.releaseId??'';chooseDefault();message.value=circuitRows.value.length?'请选择参考工况。':'暂无适用的线缆参考工况。';}
function changeLengthUnit(event:Event){const target=event.target as HTMLSelectElement,unit=target.value as 'm'|'km';try{const metres=lengthEdited.value?lengthMetres.value:cableParameters(selected.value!).oneWayLengthM;if(metres===null)throw Error('FORMAL_INPUT_INVALID');length.value=displayDecimal(metresToLength(metres,unit),4);lengthUnit.value=unit;schedule();}catch(error){target.value=lengthUnit.value;message.value=formalMessage(error);}}
function changeVoltageUnit(event:Event){const target=event.target as HTMLSelectElement,unit=target.value as 'V'|'kV';try{const volts=edited.value.operatingVoltageV?voltageVolts.value:cableParameters(selected.value!).operatingVoltageV;if(volts===null)throw Error('FORMAL_INPUT_INVALID');advanced.value.operatingVoltageV=displayDecimal(voltsToVoltage(volts,unit),4);voltageUnit.value=unit;schedule();}catch(error){target.value=voltageUnit.value;message.value=formalMessage(error);}}
watch(()=>[props.countryCode,props.contextKey,props.port,type.value],()=>{preferredKey=null;hasAvailable.value=false;readFailed.value=false;checkedLatest.value=false;lengthEdited.value=false;edited.value={};lengthMetres.value=null;voltageVolts.value=null;selectedId.value='';lengthUnit.value='m';voltageUnit.value='V';void read();},{immediate:true});
const disconnect=()=>{readEpoch++;invalidate();rows.value=[];selectedId.value='';reading.value=false;hasAvailable.value=false;readFailed.value=false;checkedLatest.value=false;message.value='请检查网络和登录状态。';};
window.addEventListener('yhcpower:loopback-changing',disconnect);window.addEventListener('yhcpower:loopback-expired',disconnect);
onUnmounted(()=>{readEpoch++;invalidate();window.removeEventListener('yhcpower:loopback-changing',disconnect);window.removeEventListener('yhcpower:loopback-expired',disconnect);});
</script>
<template>
 <section class="cable-page" aria-label="线损模拟仿真"><div class="expert-panel-heading"><h1>线损模拟仿真</h1><button type="button" @click="$emit('back')">返回工具库</button></div>
  <section class="info-panel"><div class="expert-panel-heading"><h2>参考工况</h2><button type="button" data-refresh :disabled="reading" @click="read(true)">更新默认参数</button></div>
   <p v-if="selected">{{ checkedLatest?'参数已更新':'正在使用已下载的参数' }}</p><button v-if="readFailed&&hasAvailable" type="button" data-use-local :disabled="reading" @click="read(false)">使用已下载的参数</button>
   <div class="formal-fields"><label>项目类型<select v-model="type"><option v-for="[value,label] in presetProjectTypes" :key="value" :value="value">{{ label }}</option></select></label>
    <label>电流类型<select v-model="currentKind" aria-label="电流类型" @change="chooseCircuit"><option value="AC">交流</option><option value="DC">直流</option></select></label>
    <label>参考工况<select v-model="selectedId" :disabled="reading" @change="chooseDefault"><option value="" disabled>请选择</option><option v-for="row in circuitRows" :key="row.releaseId" :value="row.releaseId">{{ row.configuration.name }}</option></select></label>
    <label>单程长度<span class="unit-input"><input aria-label="单程长度" inputmode="decimal" :value="length" :disabled="!selected" @input="editLength"><select aria-label="长度单位" :value="lengthUnit" :disabled="!selected" @change="changeLengthUnit"><option>m</option><option>km</option></select></span></label>
   </div>
   <details v-if="selected"><summary>调整本次参考条件</summary><p>按参考工况测算，不改变产品参数。</p><div class="formal-fields"><label v-for="[key,label] in fields" :key="key">{{ label }}<span class="unit-input"><input :aria-label="label" inputmode="decimal" :value="advanced[key]" @input="editAdvanced(key,$event)"><select v-if="key==='operatingVoltageV'" aria-label="电压单位" :value="voltageUnit" @change="changeVoltageUnit"><option>V</option><option>kV</option></select><span v-else>{{ ({referenceInputKw:'kW',referenceCurrentA:'A',resistanceOhmPerKm:'Ω/km',sectionMm2:'mm²'} as Record<string,string>)[key]??'' }}</span></span></label></div></details>
   <p v-if="message" role="status">{{ message }}</p><button v-if="busy" type="button" @click="invalidate();message='已取消本次测算。'">取消</button>
  </section>
  <section v-if="result" class="info-panel" data-result aria-label="本次线缆测算结果"><h2>本次测算</h2><dl><div><dt>输入有功功率</dt><dd>{{ displayDecimal(result.referenceInputKw,4) }} kW</dd></div><div><dt>输出有功功率</dt><dd>{{ displayDecimal(result.outputKw,4) }} kW</dd></div><div><dt>损耗功率</dt><dd>{{ displayDecimal(result.lossKw,4) }} kW</dd></div><div><dt>损耗比例</dt><dd>{{ displayLossPercent(result.lossRatio) }} %</dd></div></dl></section>
 </section>
</template>
<style scoped>
.cable-page{padding:2rem;display:grid;gap:1.25rem}.formal-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(13rem,1fr));gap:1rem;margin:1rem 0}label{display:grid;gap:.5rem;color:var(--yhc-text,#17394f)}input,select,button{font:inherit;color:inherit;border:1px solid var(--yhc-line,#dce6ee);border-radius:.6rem;padding:.65rem;background:var(--yhc-surface,#fff);min-width:0}button,summary{cursor:pointer}button:disabled{opacity:.6;cursor:default}.unit-input{display:flex;align-items:center;gap:.5rem}.unit-input input{width:100%}details{margin-top:1rem}p{line-height:1.6;color:var(--yhc-text-muted,#526d80)}dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:1rem}dt{color:var(--yhc-text-muted,#526d80)}dd{margin:.5rem 0;font-size:var(--desktop-font-metric)}
</style>
