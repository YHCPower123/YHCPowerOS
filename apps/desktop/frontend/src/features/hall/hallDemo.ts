import {computed,reactive,ref} from 'vue'
import {lineFen,mandateActive,mandateProblem,shareProblem,splitFen,toDistribute,type Entry,type Holder,type Kind,type Listing,type Mandate,type Need,type Talk} from './hallRules'
import {listings,partyOf,vppShare} from './hallSamples'
/** The demonstration: one project from its plan to the shareholders' income. Kept while the program runs, never sent anywhere. */
export type HallView='market'|'talks'|Step
export type Step='plan'|'team'|'build'|'run'|'ledger'|'income'
export const steps:readonly {id:Step;name:string;text:string}[]=[
 {id:'plan',name:'方案和发布',text:'填好方案，只公开摘要'},{id:'team',name:'找投资方和建设方',text:'双方同意才看得到详细资料'},
 {id:'build',name:'建设到并网',text:'每一步有人负责，有资料留存'},{id:'run',name:'委托运维和虚拟电厂',text:'权限自己定，可以随时收回'},
 {id:'ledger',name:'电碳台账',text:'每度电、每吨碳记到归属'},{id:'income',name:'收益分配',text:'逐项核对，股东确认后出分配单'}]
export const tasks=[
 {id:'contract',name:'签投资和建设合同',who:'业主、投资方、建设方',file:'合同扫描件'},{id:'filing',name:'项目备案',who:'项目公司',file:'备案证明'},
 {id:'grid',name:'电网接入批复',who:'项目公司',file:'接入意见函'},{id:'goods',name:'设备到场验收',who:'建设方',file:'到货清单、合格证'},
 {id:'install',name:'安装和调试',who:'建设方',file:'调试记录、现场照片'},{id:'accept',name:'并网验收',who:'电网公司、项目公司',file:'验收意见、并网协议'},
 {id:'meters',name:'登记电表',who:'建设方',file:'电表编号、倍率、起始读数'},{id:'rights',name:'登记电量归属',who:'项目公司、业主',file:'归属说明，双方确认'}] as const
export type Task=(typeof tasks)[number]['id']
export const siteOwner='示例精密制造有限公司',projectCompany='示例新能源投资有限公司'
export const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
const inAYear=()=>`${Number(today().slice(0,4))+1}${today().slice(4)}`.replace('-02-29','-02-28')
/** Sample month of the ledger's first example station, kWh. */
const base={kw:1200,kwh:1000,self:98647,sold:20723,discharge:26271,charging:36000}
const empty=()=>({
 plan:{name:'示例工厂光储',province:'浙江省',city:'宁波市',kw:1200,kwh:1000,chargerKw:240,yearUse:420,unitPv:2.9,unitStorage:1,unitCharger:.8},
 needs:{INVESTOR:true,BUILDER:true} as Record<'INVESTOR'|'BUILDER',boolean>,
 published:false,talks:{} as Record<string,Talk>,holders:[] as Holder[],founded:false,done:[] as Task[],
 mandates:{OPERATOR:null,VPP:null} as Record<'OPERATOR'|'VPP',Mandate|null>,
 call:'NONE' as 'NONE'|'JOINED'|'REFUSED',
 prices:{self:.62,sold:.39,storage:.55,charging:.35,green:4},costs:{operation:4800,rent:9000,insurance:1500,tax:9600,loan:36000,reserve:3000},
 confirmed:[] as string[]})
export const demo=reactive(empty())
export const view=ref<HallView>('market')
/** Contacts made in the hall list, by listing or company. */
export const marketTalks=reactive<Record<string,Talk>>({})
/** November of the ledger when it could be read: kWh by use. */
export const measured=ref<{month:string;self:number;sold:number;discharge:number}|null>(null)

export const kinds=computed<Kind[]>(()=>[...(demo.plan.kw?['PV' as const]:[]),...(demo.plan.kwh?['STORAGE' as const]:[]),...(demo.plan.chargerKw?['CHARGING' as const]:[])])
export const invest=computed(()=>Math.round((demo.plan.kw*1000*demo.plan.unitPv+demo.plan.kwh*1000*demo.plan.unitStorage+demo.plan.chargerKw*1000*demo.plan.unitCharger)/1e4))
export const planProblem=computed(()=>{const p=demo.plan,n=[p.kw,p.kwh,p.chargerKw]
 return !p.name.trim()?'请填写项目名称。':!p.city.trim()?'请填写城市。':n.some(v=>!Number.isFinite(v)||v<0||v>1e6)?'容量要在 0 到 1,000,000 之间。':!n.some(v=>v>0)?'光伏、储能、充电桩至少填一项。':!demo.needs.INVESTOR&&!demo.needs.BUILDER?'请选择要找投资方还是建设方。':''})
export const ownListing=computed<Listing>(()=>({id:'own',name:demo.plan.name.trim(),province:demo.plan.province,city:demo.plan.city.trim(),kinds:kinds.value,kw:demo.plan.kw,kwh:demo.plan.kwh,chargerKw:demo.plan.chargerKw,invest:invest.value,
 stage:demo.done.length===tasks.length?'RUN':demo.founded?'BUILD':'PLAN',needs:(['INVESTOR','BUILDER'] as const).filter(n=>demo.needs[n]&&!agreed(n).length),about:'白天用电稳定，屋顶产权清楚，业主愿意参股。',owner:siteOwner,
 detail:[['一年用电',`${demo.plan.yearUse} 万 kWh`],['资料','电费单 12 个月、屋面图纸、测算报告']]}))
export const market=computed<readonly Listing[]>(()=>demo.published?[ownListing.value,...listings]:listings)
export function agreed(role:Need){return Object.keys(demo.talks).filter(id=>demo.talks[id]==='AGREED'&&partyOf(id)?.role===role)}
export const builder=computed(()=>partyOf(agreed('BUILDER')[0]??''))
export const investors=computed(()=>agreed('INVESTOR').map(id=>partyOf(id)!))

export function ask(id:string){
 const party=partyOf(id);if(!party||demo.founded)return
 if(party.role==='BUILDER'&&agreed('BUILDER').length)return   // one general contractor
 demo.talks[id]='ASKED'
}
export function accept(id:string){
 if(demo.talks[id]!=='ASKED')return
 const party=partyOf(id)!
 if(party.role==='BUILDER')for(const other of Object.keys(demo.talks))if(other!==id&&partyOf(other)?.role==='BUILDER')demo.talks[other]='NONE'
 demo.talks[id]='AGREED';if(party.role==='INVESTOR')spread()
}
export function withdraw(id:string){if(!demo.founded){const investor=partyOf(id)?.role==='INVESTOR'&&demo.talks[id]==='AGREED';demo.talks[id]='NONE';if(investor)spread()}}
/** First proposal: the site owner keeps 10 %, the first investor most of the rest. */
function spread(){
 const list=investors.value,rest=90
 demo.holders=!demo.needs.INVESTOR&&!list.length?[{id:'site',name:siteOwner,share:100}]:list.length?[...list.map((p,i)=>({id:p.id,name:p.name,share:list.length===1?rest:i===0?60:Math.round((rest-60)/(list.length-1)*100)/100})),{id:'site',name:siteOwner,share:10}]:[]
}
export const holderProblem=computed(()=>shareProblem(demo.holders))
export const canFound=computed(()=>demo.published&&(!demo.needs.INVESTOR||!!investors.value.length)&&(!demo.needs.BUILDER||!!builder.value)&&!holderProblem.value)
/** Deductions follow the size of the project; the presenter can change each of them later. */
export function publish(){
 if(planProblem.value||demo.published)return
 const first=empty().costs,ratio=invest.value/467
 for(const k of Object.keys(first) as (keyof typeof first)[])demo.costs[k]=Math.round(first[k]*ratio/100)*100
 demo.published=true;spread();changed()
}
/** Back to the draft, as long as no contract stands on it. */
export function unpublish(){if(!demo.founded){demo.published=false;demo.talks={};demo.holders=[]}}
export function found(){if(canFound.value)demo.founded=true}
export const nextTask=computed(()=>tasks[demo.done.length])
export function finish(id:Task){if(demo.founded&&nextTask.value?.id===id)demo.done.push(id)}
export const running=computed(()=>demo.done.length===tasks.length)
export function delegate(role:'OPERATOR'|'VPP',m:Pick<Mandate,'party'|'from'|'to'|'scopes'>){
 // One resource follows one dispatcher only, so an open mandate has to end first.
 if(!running.value||mandateProblem(m)||demo.mandates[role]&&demo.mandates[role]!.state!=='REVOKED')return
 demo.mandates[role]={...m,scopes:[...m.scopes],state:'ASKED'}
}
export function takeOn(role:'OPERATOR'|'VPP'){const m=demo.mandates[role];if(m?.state==='ASKED')demo.mandates[role]={...m,state:'ACTIVE'}}
export function revoke(role:'OPERATOR'|'VPP'){const m=demo.mandates[role];if(m&&m.state!=='REVOKED')demo.mandates[role]={...m,state:'REVOKED'}}
export const active=(role:'OPERATOR'|'VPP')=>mandateActive(demo.mandates[role],today())
/** One evening of demand response: asked for, measured in quarters of an hour, paid by kWh. */
export const response=computed(()=>{
 const power=Math.round(demo.plan.kwh*.32+demo.plan.chargerKw*.25),quarters=[.96,1.01,.99,.97,1,.98,.95,.94].map(f=>Math.round(power*f)/4)
 const kwh=quarters.reduce((s,v)=>s+v,0),fen=lineFen(kwh,3),share=vppShare[demo.mandates.VPP?.party??'']??0
 return {power,quarters,kwh,fen,share,ours:Math.round(fen*share)}
})
export function answerCall(join:boolean){if(active('VPP')&&demo.call==='NONE'){demo.call=join&&response.value.power>0?'JOINED':'REFUSED';demo.confirmed=[]}}

// ── Income of the month ──
export const fromLedger=computed(()=>!!measured.value&&demo.plan.kw===base.kw&&demo.plan.kwh===base.kwh)
export const energy=computed(()=>{
 const m=fromLedger.value?measured.value!:null,pv=demo.plan.kw/base.kw,ess=demo.plan.kwh/base.kwh
 return {self:Math.round(m?.self??base.self*pv),sold:Math.round(m?.sold??base.sold*pv),discharge:Math.round(m?.discharge??base.discharge*ess),charging:Math.round(base.charging*demo.plan.chargerKw/240)}
})
const kwh=(v:number)=>`${v.toLocaleString('zh-CN')} kWh`
const entry=(id:string,name:string,quantity:number,price:number):Entry=>({id,name,fen:lineFen(quantity,price),note:`${kwh(quantity)} × ${price} 元`})
export const income=computed(()=>{
 const e=energy.value,p=demo.prices,c=demo.costs,green=Math.floor(e.sold/1000)
 return {incomes:[entry('self','业主自用的光伏电',e.self,p.self),entry('sold','卖给电网的光伏电',e.sold,p.sold),entry('storage','储能峰谷差价',e.discharge,p.storage),entry('charging','充电服务费',e.charging,p.charging),
   {id:'green',name:'绿证（卖给电网的部分）',fen:lineFen(green,p.green),note:`${green} 张 × ${p.green} 元`},
   ...(demo.call==='JOINED'?[{id:'vpp',name:'虚拟电厂收益',fen:response.value.ours,note:`共 ${(response.value.fen/100).toLocaleString('zh-CN')} 元，项目得 ${response.value.share*100}%`}]:[])].filter(x=>x.fen!==0),
  costs:([['operation','运维费','按运维合同'],['rent','屋顶租金','付给业主'],['insurance','保险','每年保费分到每月'],['tax','税费','按申报数填'],['loan','贷款本息','按还款计划'],['reserve','检修预留','留在项目公司']] as const).map(([id,name,note])=>({id,name,note,fen:lineFen(c[id],1)})).filter(x=>x.fen!==0)}
})
export const incomeProblem=computed(()=>[...Object.values(demo.prices),...Object.values(demo.costs)].some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0||v>1e8)?'单价和扣除项要填 0 或更大的数。':'')
export const result=computed(()=>toDistribute(income.value))
export const payouts=computed(()=>{const list=splitFen(result.value.payable,demo.holders);return demo.holders.map((h,i)=>({...h,fen:list[i]!,ok:demo.confirmed.includes(h.id)}))})
export const allConfirmed=computed(()=>demo.founded&&!!demo.holders.length&&payouts.value.every(p=>p.ok))
export function confirm(id:string){if(demo.founded&&!incomeProblem.value&&!holderProblem.value&&demo.holders.some(h=>h.id===id)&&!demo.confirmed.includes(id))demo.confirmed.push(id)}
/** A changed figure is a new figure: everybody confirms again. */
export function changed(){demo.confirmed=[]}

export const reached=(step:Step):boolean=>step==='plan'||(step==='team'?demo.published:step==='build'?demo.founded:running.value)
/** Opens a step. What comes before and is still open is filled in the way the example went. Returns whether something was. */
export function go(step:Step){
 const filled=!reached(step)
 if(filled){
  if(planProblem.value)Object.assign(demo.plan,empty().plan),Object.assign(demo.needs,empty().needs)
  publish()
  if(step!=='team'){
   if(!demo.founded){
    if(demo.needs.INVESTOR&&!investors.value.length)for(const id of ['i1','i2']){ask(id);accept(id)}
    if(demo.needs.BUILDER&&!builder.value){ask('b1');accept('b1')}
    if(holderProblem.value)spread()
    found()
   }
   if(step!=='build')while(nextTask.value)finish(nextTask.value.id)
  }
 }
 view.value=step
 return filled
}
export function restart(){Object.assign(demo,empty());for(const id of Object.keys(marketTalks))delete marketTalks[id];view.value='plan'}
