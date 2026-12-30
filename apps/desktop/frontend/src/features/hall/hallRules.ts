/** Rules of the project hall. Nothing here moves money: the platform informs, records and calculates. */
export type Kind='PV'|'STORAGE'|'CHARGING'|'WIND'
export const kindNames:Readonly<Record<Kind,string>>={PV:'光伏',STORAGE:'储能',CHARGING:'充电桩',WIND:'风电'}
export type Need='INVESTOR'|'BUILDER'|'OPERATOR'|'VPP'
export const needNames:Readonly<Record<Need,string>>={INVESTOR:'投资方',BUILDER:'建设方',OPERATOR:'运维公司',VPP:'虚拟电厂'}
export type Party=Readonly<{id:string;name:string;role:Need;provinces:readonly string[];kinds:readonly Kind[];min:number;max:number;about:string;done:string;terms:string}>
export type Listing=Readonly<{id:string;name:string;province:string;city:string;kinds:readonly Kind[];kw:number;kwh:number;chargerKw:number;invest:number;needs:readonly Need[];stage:'PLAN'|'BUILD'|'RUN';about:string;owner:string;detail:readonly (readonly [string,string])[]}>
/** One contact between two sides. Details open only when both sides said yes. */
export type Talk='NONE'|'ASKED'|'AGREED'
export const talkNames:Readonly<Record<Talk,string>>={NONE:'未联系',ASKED:'等待对方同意',AGREED:'双方已同意'}

/** What fits and what does not, in words. Order: region, kind, size. */
export function matchOf(party:Party,project:Pick<Listing,'province'|'kinds'|'kw'|'kwh'>){
 const size=project.kw||project.kwh/2
 const checks=[
  {ok:!party.provinces.length||party.provinces.includes(project.province),text:party.provinces.length?`地区：${party.provinces.join('、')}`:'地区：全国'},
  {ok:project.kinds.some(k=>party.kinds.includes(k)),text:`类型：${party.kinds.map(k=>kindNames[k]).join('、')}`},
  {ok:size>=party.min&&size<=party.max,text:`规模：${powerText(party.min)} 到 ${powerText(party.max)}`}]
 return {checks,fits:checks.every(c=>c.ok)}
}
export const powerText=(kw:number)=>kw>=10000?`${+(kw/1000).toFixed(1)} 兆瓦`:`${kw.toLocaleString('zh-CN')} kW`
const sizes=[500,1000,3000,6000,10000,50000,100000,300000]
/** Strangers see a range, never the exact capacity. */
export function rangeText(kw:number){
 const i=sizes.findIndex(s=>kw<s),big=(v:number)=>v>=10000?`${v/10000} 万 kW`:`${v} kW`
 return i===0?`${big(sizes[0]!)} 以下`:i<0?`${big(sizes.at(-1)!)} 以上`:`${big(sizes[i-1]!)} 到 ${big(sizes[i]!)}`
}

// ── Shares ──
export type Holder={id:string;name:string;share:number}
/** Shares are percentages with at most two decimals and come to exactly 100. */
export function shareProblem(holders:readonly Holder[]){
 if(!holders.length)return '还没有股东。'
 if(holders.some(h=>!(h.share>0)||Math.abs(h.share*100-Math.round(h.share*100))>1e-6))return '每个股东的比例要大于 0，最多两位小数。'
 const sum=holders.reduce((s,h)=>s+Math.round(h.share*100),0)
 return sum===10000?'':`比例合计 ${sum/100}%，要正好 100%。`
}

// ── Delegation ──
export type Mandate=Readonly<{party:string;from:string;to:string;scopes:readonly string[];state:'ASKED'|'ACTIVE'|'REVOKED'}>
export const operatorScopes=['查看运行数据','接收和处理报警','派工单和填写检修记录'] as const
export const vppScopes=['查看用电和储能余量','发调度邀约','读取参与时段的电量记录'] as const
/** A mandate gives its rights only while it is accepted and inside its period (dates as YYYY-MM-DD, both days included). */
export const mandateActive=(m:Mandate|null|undefined,today:string)=>!!m&&m.state==='ACTIVE'&&m.from<=today&&today<=m.to
export function mandateProblem(m:Pick<Mandate,'party'|'from'|'to'|'scopes'>){
 if(!m.party)return '请选择公司。'
 if(!m.scopes.length)return '至少选择一项权限。'
 if(!m.from||!m.to||m.to<m.from)return '结束日期不能早于开始日期。'
 return ''
}

// ── Income: whole 分 everywhere, rounded once per line ──
export type Entry=Readonly<{id:string;name:string;fen:number;note:string}>
export const lineFen=(quantity:number,yuan:number)=>Math.round(quantity*yuan*100)
export type Income=Readonly<{incomes:readonly Entry[];costs:readonly Entry[]}>
export function toDistribute(income:Income){
 const sum=(list:readonly Entry[])=>list.reduce((s,e)=>s+e.fen,0),earned=sum(income.incomes),spent=sum(income.costs)
 return {earned,spent,left:earned-spent,payable:Math.max(0,earned-spent)}
}
/** Splits an amount by shares: every 分 is given out once, the largest remainders first, then in the order of the list. */
export function splitFen(fen:number,holders:readonly Holder[]):number[]{
 const parts=holders.map(h=>BigInt(fen)*BigInt(Math.round(h.share*100))),whole=parts.map(p=>Number(p/10000n))
 let rest=fen-whole.reduce((s,v)=>s+v,0)
 const order=parts.map((p,i)=>[p%10000n,i] as const).sort((a,b)=>a[0]===b[0]?a[1]-b[1]:a[0]<b[0]?1:-1)
 for(const [,i] of order){if(rest<=0)break;whole[i]!++;rest--}
 return whole
}
export const yuan=(fen:number)=>(fen/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})
/** Text that a spreadsheet takes as it is, never as a formula. */
export const csvCell=(value:string)=>`"${(/^[=+\-@\t\r]/u.test(value)&&!/^-?[\d,.]+$/u.test(value)?`'${value}`:value).replaceAll('"','""')}"`
