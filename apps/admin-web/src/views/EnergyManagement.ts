import {h} from 'vue'
import {catalogFetch} from '../lib/acceptanceSession'

type Latest={at:number;grid:number;pv:number;export:number;storage:number;soc:number}
type Entry={name:string;park:string;count:number;state:string;linked:boolean|null;cloud:boolean;last:Latest|null}
type View={busy:boolean;message:string;items:Entry[];time:number;refresh:()=>Promise<void>}
const format=(v:number)=>Number.isFinite(v)?v.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'
const clock=(t:number)=>new Date(t*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
export default {
 name:'EnergyManagement',
 data(){return {items:[] as Entry[],time:0,busy:false,message:''}},
 mounted(this:View){void this.refresh()},
 methods:{
  async refresh(this:View){
   if(this.busy)return
   this.busy=true
   try{
    const response=await catalogFetch('/api/v2/admin/system/energy-simulators?campus=true',{signal:AbortSignal.timeout(10000)})
    if(!response.ok)throw Error()
    const body=await response.json()
    if(!Array.isArray(body.items)||!Number.isFinite(body.now))throw Error()
    this.items=body.items;this.time=body.now;this.message=''
   }catch{this.message='未能更新企业信息，请检查管理权限或稍后重试。'}
   finally{this.busy=false}
  }
 },
 render(this:View){
  const layout='display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px'
  const muted='color:#507075;font-size:14px'
  const card='padding:22px;border-radius:14px;border:1px solid #d9e7e7;background:white;margin:16px 0'
  return h('section',{'data-energy-management':'',style:'max-width:1180px;color:#123b42;line-height:1.6'},[
   h('header',{style:layout},[
    h('h2',null,'示例项目'),
    h('button',{type:'button',disabled:this.busy,onClick:this.refresh,style:'padding:9px 20px;color:#fff;background:#116b66;border:0;border-radius:8px;cursor:pointer'},this.busy?'正在更新…':'刷新数据')
   ]),
   h('div',{style:muted},'企业接入与云端同步'+(this.time?'　更新于 '+clock(this.time):'')),
   ...(this.message?[h('p',{role:'alert'},this.message)]:[]),
   h('div',{style:layout+';'+card},[
    h('strong',null,'接入企业　'+this.items.length+' 家'),
    h('strong',null,'计量点　'+this.items.reduce((n,x)=>n+x.count,0)+' 个'),
    h('strong',null,'云端同步　'+this.items.filter(x=>x.cloud).length+' 家')
   ]),
   ...this.items.map((item,i)=>{
    const last=item.last
    const state=item.state!=='running'?'已暂停':item.cloud?(!last?'等待读数':this.time-last.at>15?'等待更新':'已同步'):item.linked?'已关联':'待关联'
    return h('article',{key:i,style:card},[
     h('div',{style:layout},[h('strong',null,item.name),h('span',{style:'color:#08695f'},(item.cloud?'云端同步':'仅本机')+' · '+state)]),
     h('p',{style:muted},item.park+'　'+item.count+' 个计量点'),
     ...(item.cloud&&last?[h('div',{style:layout},[
       h('span',null,'电网购电　'+format(last.grid)+' kW'),
       h('span',null,'光伏发电　'+format(last.pv)+' kW'),
       h('span',null,'余电上网　'+format(last.export)+' kW'),
       h('span',null,'储能净放电　'+format(last.storage)+' kW'),
       h('span',null,'荷电状态　'+format(last.soc)+' %')
     ]),h('small',{style:muted},'最近同步　'+clock(last.at))]:[h('p',{style:muted},item.cloud?'暂无可用读数':'此项目的用能明细只在桌面端查看。')])
    ])
   })
  ])
 }
}
