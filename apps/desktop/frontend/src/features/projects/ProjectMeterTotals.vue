<script setup lang="ts">
import {gridCapacityWording} from '../../application/gridCapacity';
import {computed,ref,shallowRef,watch} from 'vue';
import {meterProposalPort,type MeterProposalSource} from '../proposals/meterProposal';
import type {MeterTotalMetrics} from '../../application/projectMeterTotals';
import {Exact} from '../../application/economicDecimal';
import {businessValue,metricValue,modelLabel} from '../../application/couplingProjection';
import {financialSummary} from '../../application/financialSummary';
import type {WorkspacePage} from '../../application/couplingTypes';
import {meterLabel,meterAnnualEnergy,meterTransformer,meterCapacityWording,meterInputOverview,meterConfigurationFields,meterConfigurationValue,meterOperatingTotals,mergeMeterAnalysis,mergeMeterFinance,type MeterRead,type MeterScope} from '../../application/projectMeterTotals';
import CouplingAnalysis from '../coupling/CouplingAnalysis.vue';
import WorkspaceNavigation from '../coupling/WorkspaceNavigation.vue';
import WorkspacePanel from '../coupling/WorkspacePanel.vue';

const props=defineProps<{projectId:string;sources:MeterProposalSource[];savedMetrics:MeterTotalMetrics|'HISTORICAL'|null;page:WorkspacePage;points:readonly MeterScope[];data:readonly (MeterRead|null)[];analysisData?:readonly (MeterRead|null)[];analysisBusy?:boolean;busy:boolean;scopeConfirmed?:boolean;switching?:boolean}>();
const emit=defineEmits<{'confirm-scope':[];page:[page:WorkspacePage];'project-settings':[];'open-meter':[id:string,page:'BASICS'|'ASSUMPTIONS']}>();
const pages:readonly [WorkspacePage,string][]=[['BASICS','基础信息'],['ASSUMPTIONS','模拟假设'],['ANALYSIS','仿真分析'],['FINANCE','财务分析'],['OPTIMIZATION','寻优分析'],['PROPOSAL','方案输出']];
const market=ref(false),section=ref('');
const format=(v:string|null|undefined,precision=2)=>v==null?'—':businessValue(v,precision).replace(/\B(?=(\d{3})+(?:\.|$))/g,',');
const meterEditHint='请切换到具体计量点进行设置。';
const overview=computed(()=>!['BASICS','ASSUMPTIONS'].includes(props.page)?null:meterInputOverview(props.points.map((_,i)=>props.data[i]??null),props.scopeConfirmed));
const overviewValue=(v:string|null)=>v!==null&&/^[+-]?0+(?:\.0+)?$/u.test(v)?'0':format(v);
const withUnit=(v:string|null,unit:string)=>v===null?'—':overviewValue(v)+' '+unit;
const capacityWording=computed(()=>meterCapacityWording(props.data));
const assumptions=computed(()=>!overview.value?[]:props.points.map((point,i)=>{
 const meter=props.data[i]??null,transformer=meterTransformer(meter);
 const capacities=meterConfigurationFields.filter(([model])=>meter?.models.includes(model))
  .map(field=>field[2]+' '+withUnit(meterConfigurationValue(meter,field),field[3]));
 const diesel=meter?.models.includes('DIESEL')?meter.modelInputs?.DIESEL:undefined;
 if(diesel)capacities.push('柴油机 '+(diesel.count??'—')+' 台，单台 '+(diesel.ratedPowerKw??'—')+' kW');
 const tilt=meter?.models.includes('PV')?meter.modelInputs?.PV?.tiltDeg:null;
 return {tilt:typeof tilt==='number'||typeof tilt==='string'&&tilt.trim()!==''?String(tilt)+'°':'—',id:point.workspaceId,label:meterLabel({...point,number:point.number??meter?.common.meteringPoint?.number??null}),
  models:meter?.models.map(modelLabel).join('、')||'—',capacities:capacities.join(' · ')||'—',
  transformer:withUnit(transformer.value,gridCapacityWording(meter?.common).unit)+(transformer.estimated?'（估算）':''),energy:meter?overviewValue(meterAnnualEnergy(meter)):'—',
  years:meter?.evaluation?.operatingYears??'—',discount:meter?.evaluation?.discountRate==null?'—':format(Exact.of(meter.evaluation.discountRate).mul('100').text())+' %'};
}));
const totalMetrics=shallowRef<MeterTotalMetrics|'HISTORICAL'|null>(null);
const readingMetrics=ref(false),metricsFailed=ref(false);
watch(()=>[props.page,props.projectId,props.sources,props.savedMetrics,props.scopeConfirmed] as const,async([page,projectId,sources,saved],_,onCleanup)=>{
 let active=true;
 onCleanup(()=>{active=false;});
 totalMetrics.value=null;readingMetrics.value=false;metricsFailed.value=false;
 if(!props.scopeConfirmed||page!=='FINANCE'||sources.length<2||sources.length!==props.points.length)return;
 if(saved){totalMetrics.value=saved;return;}
 readingMetrics.value=true;
 try{
  const receipt=await meterProposalPort.preview(projectId,sources,props.scopeConfirmed);
  if(active)totalMetrics.value=receipt;
 }catch{if(active)metricsFailed.value=true;}
 finally{if(active)readingMetrics.value=false;}
},{immediate:true});
const finance=computed(()=>props.scopeConfirmed&&totalMetrics.value&&props.data.length===props.points.length&&props.data.every(p=>p!==null)
 ?mergeMeterFinance(props.data as MeterRead[],market.value,totalMetrics.value):null);
watch(finance,value=>{if(value&&!['FIRST','LIFECYCLE'].includes(section.value)&&!value.tables.some(t=>t.sectionId===section.value))section.value='FIRST';},{immediate:true});
const statement=computed(()=>finance.value?.tables.find(t=>t.sectionId===section.value));
const operations=computed(()=>finance.value&&['FIRST','LIFECYCLE'].includes(section.value)
 ?meterOperatingTotals(props.data as MeterRead[],section.value==='LIFECYCLE',finance.value.evaluation.operatingYears):null);
const financeSummary=computed(()=>finance.value?financialSummary({scopeCode:'COMBINED',status:'COMPLETE',tables:finance.value.tables,metrics:finance.value.metrics},undefined,undefined,false,market.value):[]);
const reportTabs=computed(()=>[['FIRST','首年收支'],['LIFECYCLE','全周期收支'],...(finance.value?.tables.map(t=>[t.sectionId,t.label])??[])]);
const reportGroups=[['INCOME','收入'],['EXPENSE','支出'],['POTENTIAL','潜在收益'],['OWNER','业主收益']] as const;
// Each meter keeps its own simulation. This only adds the saved series and statistics.
const analysis=computed(()=>props.page==='ANALYSIS'&&props.scopeConfirmed&&!props.analysisBusy&&props.analysisData?.length===props.points.length
 ?mergeMeterAnalysis(props.analysisData):null);
const analysisModels=computed(()=>analysis.value?.models??[...new Set(props.data.flatMap(point=>point?.models??[]))]);
const analysisStatus=computed(()=>{
 if(!props.scopeConfirmed)return '请先核实各表用电范围独立、无重叠。';
 const saved=props.analysisData?.filter(point=>point?.analysis).length??0;
 return saved<props.points.length?`已保存 ${saved} / ${props.points.length} 个计量点的仿真结果。请到相应计量点完成并保存测算。`
  :'各计量点的业务年度或测算年限不一致，暂不相加。';
});
const savedCount=computed(()=>props.data.filter(p=>p?.finance).length);
</script>
<template>
 <section class="meter-totals coupling-workspace project-mode" aria-label="项目计量点合计">
  <WorkspaceNavigation :pages="pages" :page="page" project-mode @change="emit('page',$event)">
   <slot name="input-export"/>
  </WorkspaceNavigation>
  <div :id="'workspace-panel-'+page" role="tabpanel" :aria-labelledby="'workspace-tab-'+page" :aria-busy="busy||undefined">
  <p v-if="busy" role="status">正在读取各计量点资料…</p>
  <p v-else-if="data.some(p=>p===null)" role="alert">部分计量点读取失败，请切换到对应计量点检查。</p>
  <div v-if="['FINANCE','PROPOSAL','BASICS','ASSUMPTIONS','ANALYSIS'].includes(page)&&!scopeConfirmed" role="status">
   <p>尚未核实各计量点是否独立。总表可能已包含分表，共用变压器也可能重复计算。暂不汇总用电量、设备容量和财务金额，可分别查看各表资料和方案。</p>
   <button v-if="!busy&&points.length>1&&data.length===points.length&&data.every(Boolean)" type="button" :disabled="switching"
    data-confirm-meter-scope @click="emit('confirm-scope')">我已核实各表用电和设备范围独立且无重叠，查看合计</button>
  </div>
  <template v-if="page==='BASICS'">
   <WorkspacePanel title="企业用电概况" summary="核实计量范围后可查看合计。点击计量点可查看或修改该表资料。">
    <slot name="meter-bar"/>
    <dl v-if="overview" class="meter-metrics"><div><dt>企业年用电量</dt><dd data-meter-total-energy>{{withUnit(overview.energy,'kWh')}}</dd></div>
     <div><dt>{{capacityWording.size}}合计</dt><dd data-meter-total-transformer>{{withUnit(overview.transformer,capacityWording.unit)}} <small v-if="overview.estimatedTransformer">含估算</small></dd></div></dl>
    <p v-if="scopeConfirmed">仅合计同一业务年度、已确认互不重叠的计量点。</p>
    <p v-if="!busy&&scopeConfirmed&&overview?.energy===null">{{overview.periodMismatch?'各点账期不一致，暂不合计年用电量。':'部分计量点缺少年用电量，暂不合计。'}}</p>
    <div class="table-scroll" tabindex="0"><table><thead><tr><th>计量点</th><th>年用电量（kWh）</th><th>{{capacityWording.name}}</th></tr></thead>
    <tbody><tr v-for="row in assumptions" :key="row.id"><th scope="row"><button class="meter-detail-link" type="button" :disabled="switching" @click="emit('open-meter',row.id,'BASICS')">{{row.label}}</button></th><td>{{row.energy}}</td><td>{{row.transformer}}</td></tr></tbody></table></div>
    <slot name="saved-proposals"/>
   </WorkspacePanel>
  </template>
  <template v-else-if="page==='ASSUMPTIONS'">
  <WorkspacePanel title="项目配置概况" summary="这里只汇总装机配置，不设统一仿真参数。各计量点的测算年限、折现率和其他参数独立设置。">
   <slot name="meter-bar"/>
   <dl v-if="overview?.configuration.length" class="meter-metrics"><div v-for="item in overview.configuration" :key="item.label"><dt>{{item.label}}合计</dt><dd>{{withUnit(item.value,item.unit)}}</dd></div></dl>
  </WorkspacePanel>
  <WorkspacePanel title="测算参数假设" :busy="busy">

   <div class="table-scroll" tabindex="0"><table><thead><tr><th scope="col">计量点</th><th scope="col">采用模型</th><th scope="col">装机配置</th><th v-if="overview?.models.includes('PV')" scope="col">光伏倾角</th><th scope="col">变压器</th><th scope="col">测算年限</th><th scope="col">折现率</th></tr></thead><tbody>
    <tr v-for="row in assumptions" :key="row.id"><th scope="row"><button class="meter-detail-link" type="button" :disabled="switching" @click="emit('open-meter',row.id,'ASSUMPTIONS')">{{row.label}}</button></th><td>{{row.models}}</td><td>{{row.capacities}}</td><td v-if="overview?.models.includes('PV')">{{row.tilt}}</td><td>{{row.transformer}}</td><td>{{row.years}}</td><td>{{row.discount}}</td></tr>
   </tbody></table></div>
  </WorkspacePanel>
  </template>
  <CouplingAnalysis v-else-if="page==='ANALYSIS'" :models="analysisModels" :actual="null" :baselines="{}"
   :loading="analysisBusy" :aggregate="analysis" :aggregate-status="analysisStatus">
   <template #meter-bar><slot name="meter-bar"/><p v-if="analysis">各计量点独立仿真，这里把已保存的结果按同一时刻相加。</p></template>
  </CouplingAnalysis>
  <template v-else-if="page==='FINANCE'">
   <WorkspacePanel title="关键投资指标" :summary="finance?(totalMetrics==='HISTORICAL'?'按保存方案时的算法计算。':market?'市场算法按合计现金流计算，不折现。':'按合计现金流计算。不同折现率下不显示合计净现值及动态回收期。'):''">
    <template #views><button v-for="basis in [false,true]" :key="String(basis)" type="button" :aria-pressed="market===basis" @click="market=basis">{{basis?'市场算法':'资方算法'}}</button></template>
    <slot name="meter-bar"/>
    <dl v-if="finance" class="meter-metrics"><div v-for="row in financeSummary.filter(x=>!['discount','operatingYears'].includes(x.key))" :key="row.key"><dt>{{row.label}}</dt><dd>{{row.value}} <small>{{row.unit}}</small></dd></div></dl>
    <p v-else-if="readingMetrics">正在按合计现金流计算指标…</p>
    <p v-else-if="metricsFailed">计量点结果还不能合计，请分别打开各计量点重新测算并保存。</p>
    <p v-else-if="!busy&&(scopeConfirmed||sources.length!==points.length)">已保存 {{savedCount}} / {{points.length}} 个计量点的财务结果。请确认各点已保存所选算法的结果，且业务起点和运营年限一致。</p>
   </WorkspacePanel>
   <WorkspacePanel title="财务报表合计" :busy="busy">
    <template #views><button v-for="[id,label] in reportTabs" :key="id" type="button" :aria-pressed="section===id" :disabled="!finance" @click="section=id??'FIRST'">{{label}}</button></template>
    <template v-if="finance">
    <template v-if="operations"><section v-for="([kind,label],g) in reportGroups" :key="kind">
     <h3>{{label}}</h3>
     <div class="table-scroll" tabindex="0"><table><thead><tr><th scope="col">模型 / 项目</th><th scope="col">单位</th><th v-for="(col,i) in operations.columns" :key="i" scope="col">{{col.label}}</th></tr></thead><tbody>
      <tr v-for="row in operations.detail.filter(item=>item.kind===kind)" :key="row.key"><th scope="row">{{row.label}}</th><td>元</td><td v-for="(value,i) in row.cells" :key="i">{{format(value)}}</td></tr>
      <tr v-if="operations.rows[g]"><th scope="row">{{operations.rows[g]!.label}}</th><td>元</td><td v-for="(value,i) in operations.rows[g]!.cells" :key="i">{{format(value)}}</td></tr>
     </tbody></table></div>
    </section></template>
    <p v-else-if="['FIRST','LIFECYCLE'].includes(section)">部分计量点缺少对应期间的收支明细。</p>
    <div v-if="statement?.rows[0]" class="table-scroll" tabindex="0"><table><thead><tr><th scope="col">项目</th><th scope="col">单位</th><th v-for="(_,i) in statement.rows[0].cells" :key="i" scope="col">{{i?'第 '+i+' 年':'T0'}}</th></tr></thead><tbody>
     <tr v-for="row in statement.rows" :key="row.lineId"><th scope="row">{{row.label}}</th><td>{{row.unit}}</td><td v-for="(value,i) in row.cells" :key="i">{{value.status==='COMPLETE'?format(value.value):metricValue(value)}}</td></tr>
    </tbody></table></div>
    </template>
    <p v-else>暂无可汇总的财务报表。</p>
   </WorkspacePanel>
  </template>
  <template v-else-if="page==='OPTIMIZATION'">
  <WorkspacePanel title="寻优&敏感性分析">
   <slot name="meter-bar"/>
   <p>请切换到单个计量点进行寻优和敏感性分析。</p>
  </WorkspacePanel>
  <WorkspacePanel v-for="title in ['装机量与年用电量','投资单价与合作结算']" :key="title" :title="title" :summary="meterEditHint">
   <template #settings><button type="button" disabled :title="meterEditHint">开始分析</button></template>
  </WorkspacePanel>
  </template>
  <template v-else-if="page==='PROPOSAL'">
   <slot name="proposal"/>
  </template>
  </div>
 </section>
</template>
<style scoped>
.meter-totals{padding:0 1.25rem 1.25rem;color:var(--yhc-text,#17394f);min-width:0}
[role=tabpanel]{min-width:0;scroll-margin-top:1rem}
.meter-page-heading{padding:.25rem 0}
select{font:inherit;color:inherit;padding:.6rem .85rem;border:1px solid var(--yhc-line,#dce6ee);border-radius:.45rem;background:var(--yhc-surface,#fff)}
.meter-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr));gap:.75rem;margin:.5rem 0}
.meter-metrics div{background:#eef5fa;border:1px solid var(--yhc-line,#dce6ee);border-radius:.6rem;padding:.75rem .9rem}
.meter-metrics dt{color:var(--yhc-text-muted,#526d80)}
.meter-metrics dd{margin:.2rem 0 0;font-size:var(--desktop-font-title);font-weight:700}
.meter-metrics small{font-size:var(--desktop-font-caption);font-weight:400}
.table-scroll{overflow:auto;max-height:40rem;margin-block:.7rem}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums;font-size:var(--desktop-font-small,.86rem);white-space:nowrap}
th,td{padding:.55rem;border:1px solid var(--yhc-line,#dce6ee);text-align:right}
th{background:var(--yhc-surface-tint,#e8f2fa)}
tbody th{text-align:left}
.meter-detail-link{font:inherit;color:var(--yhc-primary,#1265aa);background:none;border:0;padding:.3rem .2rem;text-decoration:underline;text-underline-offset:.2em;cursor:pointer}
.meter-detail-link:disabled{cursor:wait;opacity:.65}
.meter-totals :deep(.panel-settings button:disabled){background:var(--yhc-surface-tint,#e8f2fa);border-color:var(--yhc-line,#dce6ee);color:var(--yhc-text-muted,#526d80);cursor:not-allowed}
@media(max-width:45rem){.meter-totals{padding:0 .75rem .75rem}}
</style>
