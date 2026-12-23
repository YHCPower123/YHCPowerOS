<script setup lang="ts">
import {utilityMeters} from "./utilityMeters";
import {station,roleFor} from "./parkSources";
import ConfiguredFeeds from "./ConfiguredFeeds.vue";
import { computed, inject, ref } from "vue";
import { devices, energyKey, feed, formatPoint, pointValue, protocol, source, stamp, traceSegments } from "./energyLab";
const emit=defineEmits<{demo:[];configure:[]}>();
const {routed,pointFeed,sourceFor,boardConfig:config,boardFrames:frames,active,latest,current,issue,warning}=inject(energyKey)!;
const index=ref(0), metric=ref(0), count=ref(30);
const root=ref<HTMLElement>(), full=ref(false);
const categories=computed(()=>[...devices.map(d=>d[0]),...(routed.value?utilityMeters.map(m=>m.label):[])]);
const dev=computed(()=>station(index.value));
const mapped=(i:number,j:number)=>sourceFor(i)?.points.find(p=>roleFor(sourceFor(i)!,p)===j);
function latestBin(j:number){
 const p=mapped(index.value,j);
 return p&&pointFeed.value.windows?.[p.id]?.[0];
}
const pointName=(j:number)=>mapped(index.value,j)?.name??config.value.channels?.[index.value*2+j]?.name??dev.value.tags[j]?.[0];
const available=(j:number)=>index.value<9?config.value.channels?.[index.value*2+j]?.enabled!==false:!!mapped(index.value,j);
const asset=computed(()=>config.value.assets[index.value]??{name:sourceFor(index.value)?.name??dev.value.name,id:sourceFor(index.value)?.id.slice(0,8)??'—',enabled:!!sourceFor(index.value)});
const range=computed(()=>frames.value.slice(-count.value));
const recent=computed(()=>range.value.slice(-6).reverse());
const base=computed(()=>current.value ?? latest.value);
const status=computed(()=>warning.value||issue.value||(current.value?"采集中":active.value?"等待新数据":latest.value?"已停止 · 历史读数":"未采集"));
const grid=computed(()=>feed(config.value.assets[0]?.enabled ? base.value : undefined));
const point=(i:number,j:number,f=base.value)=>pointValue(f,i,j,config.value.assets[i]?.alternate??false);
const reading=(i:number,j:number,f=base.value)=>{const [v,u]=point(i,j,f);return formatPoint(v)+(v===null?'':' '+u);};
const state=(i:number)=>{
  if(i>=9){
    if(!sourceFor(i))return "停用";
    if(station(i).tags.some((_,j)=>point(i,j)[0]==null))return "缺测";
    return current.value?"已接收":"历史";
  }
  if(!config.value.assets[i]!.enabled)return "停用";
  if(base.value?.v[2*i]==null||base.value?.v[2*i+1]==null)return "缺测";
  return current.value ? "已接收" : "历史";
};
const paths=computed(()=>{
  const series=traceSegments(range.value,index.value,metric.value,config.value.seconds);
  const all=series.flat();
  if(all.length<2||!series.some(group=>group.length>=2))return null;
  const values=all.map(p=>p.value), low=Math.min(...values),high=Math.max(...values);
  const first=range.value[0]!.at,span=range.value.at(-1)!.at-first;
  return series.map(group=>group.map(p=>({
    x:8+624*(p.at-first)/span, y:high===low?77:138-122*(p.value-low)/(high-low)
  })));
});
function pick(i:number){index.value=i;metric.value=0;}
function configure(){full.value=false;emit("configure");}
</script>
<template>
  <section data-monitor-board data-energy-overview class="monitor" :class="{full}" ref="root" tabindex="-1" aria-label="能碳管理设备监测" @keydown.esc="full=false">
    <header>
      <div><h1>能碳管理 <small>设备监测</small></h1><p>园区 01 · 本地监测</p></div>
      <div class="actions">
        <button type="button" data-demo @click="emit('demo')">园区总览</button>
        <button type="button" @click="full=!full;root?.focus()">{{full?'退出全屏':'全屏展示'}}</button>
        <button type="button" data-configure-devices @click="configure">配置设备</button>
      </div>
    </header>
    <ConfiguredFeeds v-if="!routed" :kind="-1" @configure="emit('configure')" />
    <div class="strip">
      <div class="total"><span>总进线 · 购电功率{{current?'':'（非实时）'}}</span><strong>{{formatPoint(grid[0])}} <small>kW</small></strong></div>
      <div class="total"><span>总表累计购电{{current?'':'（非实时）'}}</span><strong>{{formatPoint(grid[1])}} <small>kWh</small></strong></div>
      <div class="signal"><b :class="{live:!!current}">{{status}}</b>
        <p>最近采样　{{latest?stamp(latest.at):'暂无记录'}}</p>
        <p>进线已含分表，其他设备不重复计入。</p>
      </div>
    </div>
    <section class="body">
      <article>
        <h2>设备一览 <small>按设备查看</small></h2>
        <div class="list">
          <button v-for="(d,i) in categories" :key="d" type="button" :data-asset="i" :aria-pressed="index===i" @click="pick(i)">
            <span><b>{{d}}</b> <small :class="{live:state(i)==='已接收'}">{{state(i)}}</small></span>
            <strong>{{state(i)==='停用'?'—':reading(i,0)}}</strong>
          </button>
        </div>
      </article>
      <article class="detail">
        <h2><span>{{asset.name}}</span>
          <select aria-label="趋势范围" v-model.number="count">
            <option v-for="n in [30,90,180]" :key="n" :value="n">最近 {{n}} 次</option>
          </select>
        </h2>
        <p v-if="routed">{{sourceFor(index)?.protocol??'未接入'}} · 本地采集 · {{state(index)}}</p>
        <p v-else>{{protocol(index)}} · {{source}} · {{state(index)}}</p>
        <div class="points">
          <button type="button" v-for="(_,j) in dev.tags" :key="j" :aria-pressed="metric===j" :data-point="j" @click="metric=j">
            {{pointName(j)}}<strong>{{asset.enabled&&available(j)?reading(index,j):'停用'}}</strong>
            <small v-if="latestBin(j)">
             上次记录 {{formatPoint(latestBin(j)?.value??null)}} {{mapped(index,j)?.unit}} · {{stamp(latestBin(j)!.at)}}</small>
          </button>
        </div>
        <h3>采样趋势 <small>{{point(index,metric)[1]}} · {{range.length}} 次读数</small></h3>
        <div v-if="paths" class="plot">
          <svg viewBox="0 0 640 154" preserveAspectRatio="none" role="img" :aria-label="dev.label+' · '+pointName(metric)+'采样趋势'">
            <path v-for="y in [16,77,138]" :key="y" :d="'M0 '+y+'H640'" stroke="#27465f" stroke-dasharray="5 4"/>
            <g v-for="(group,j) in paths" :key="j">
              <polyline :points="group.map(p=>p.x+','+p.y).join(' ')" stroke="currentColor" fill="none" stroke-width="2.6" vector-effect="non-scaling-stroke"/>
              <circle v-for="p in group" :key="p.x" :cx="p.x" :cy="p.y" r="3" fill="currentColor"/>
            </g>
          </svg>
          <p><span>{{stamp(range[0]!.at)}}</span> <span>{{stamp(range.at(-1)!.at)}}</span></p>
        </div>
        <p class="empty" v-else>等待更多读数</p>
        <details><summary>最近采样明细</summary>
          <table><thead><tr><th>时间</th><th v-for="(_,j) in dev.tags" :key="j">{{pointName(j)}}</th></tr></thead>
            <tbody><tr v-for="f in recent" :key="f.at"><td>{{stamp(f.at)}}</td><td v-for="(_,j) in dev.tags" :key="j">{{reading(index,j,f)}}</td></tr></tbody>
          </table>
        </details>
      </article>
    </section>

  </section>
</template>
<style scoped>
.monitor{container-type:inline-size;min-height:100%;padding:clamp(14px,1.6vw,26px);border-radius:16px;outline:none;background:radial-gradient(ellipse at top left,#163e5e,transparent 55%),#09192a;color:#f1f8ff;font-variant-numeric:tabular-nums;line-height:1.45}
.full{position:fixed;inset:0;z-index:2000;overflow:auto;border-radius:0}
header,h2,.actions,.plot p,.list button,.list span{display:flex;align-items:center;justify-content:space-between;gap:9px;flex-wrap:wrap}
h1,h2,h3,strong{margin:0;color:#f0f7fc;line-height:1.3;overflow-wrap:anywhere}
h1{font-size:1.45rem}h2{font-size:1.05rem;margin-bottom:12px}h3{font-size:.92rem;margin-top:18px}
small,p,.strip span,summary{color:#a9c4d9;font-size:.84rem;font-weight:400}
p{margin:5px 0 0}h1 small{font-size:1rem;margin-left:.5em;color:#71dcfa}button,select{color:#d5e6f3;font:inherit;font-size:.89rem;background:#132d44;border:1px solid #35516a;padding:8px 11px;border-radius:8px;cursor:pointer;min-width:0}
button:hover,button[aria-pressed=true]{background:#194568;border-color:#5dcdf4;color:#f6fcff}
button[data-configure-devices]{background:#92def9;border-color:#92def9;color:#0a3352;font-weight:650}
.strip,.body,.points{display:grid;gap:14px;margin-top:16px}
.strip{grid-template-columns:1fr 1fr 1.4fr}
.body{grid-template-columns:minmax(230px,33%) minmax(0,1fr)}
.strip>div,article{padding:16px;background:#0e263b;border-radius:12px;border:1px solid #284861;min-width:0}
.strip>div{display:flex;flex-direction:column;justify-content:center}
.total strong{margin-top:5px;font-size:clamp(1.25rem,2.8cqw,2.12rem);color:#9be7ff}.total:nth-child(2) strong,.live{color:#60dfba}
.signal b{font-size:.9rem;color:#fbce79}.signal b.live{color:#60dfba}
.list{display:grid;gap:6px}.list button{text-align:left;min-height:40px;padding:9px}.list span small{font-size:.74rem}
.list strong{font-size:.88rem}.points{grid-template-columns:1fr 1fr;gap:9px}.points button{text-align:left}.points strong{display:block;font-size:1.12rem;margin-top:6px}
.plot,.empty{background:#0a2032;border-radius:8px;padding:10px;margin:10px 0 15px;color:#65d7ff}
.plot svg{width:100%;height:clamp(122px,15cqw,190px);display:block}.plot p{font-size:.75rem}
.empty{height:165px;display:grid;place-items:center;color:#9db9ce}details{overflow-x:auto}summary{cursor:pointer;color:#82d7fb}
table{font-size:.83rem;width:100%;text-align:left;border-collapse:collapse;margin-top:10px;color:#d1e6f6}td,th{padding:8px 4px;border-top:1px solid #284861}.note{margin-top:12px}
@container(max-width:825px){.body{grid-template-columns:1fr}.list{grid-template-columns:repeat(3,minmax(0,1fr))}.list button{align-content:center}.strip{grid-template-columns:1fr 1fr}.signal{grid-column:1/-1}}
@container(max-width:535px){.list{grid-template-columns:1fr 1fr}.strip,.body{gap:8px}.strip>div,article{padding:10px}.points,.strip{grid-template-columns:1fr}.actions{justify-content:flex-start}.list button{padding:6px;flex-direction:column;align-items:start}}
</style>
