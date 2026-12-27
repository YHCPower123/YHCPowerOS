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
  const state=(item:Entry)=>item.state!=='running'?'已暂停':item.cloud?(!item.last?'等待读数':this.time-item.last.at>15?'等待更新':'已同步'):item.linked?'已关联':'待关联'
  return h('section',{class:'rule-panel','data-energy-management':''},[
   ...(this.message?[h('p',{class:'notice error',role:'alert'},this.message)]:[]),
   h('section',{class:'card'},[
    h('div',{class:'toolbar-line'},[
     h('h3',null,'企业接入与云端同步'),
     h('button',{type:'button',class:'quiet',disabled:this.busy,onClick:this.refresh},this.busy?'正在更新…':'刷新数据')
    ]),
    h('p',{class:'status-line'},[
     h('span',null,'接入企业 '+this.items.length+' 家'),
     h('span',null,'计量点 '+this.items.reduce((n,x)=>n+x.count,0)+' 个'),
     h('span',null,'云端同步 '+this.items.filter(x=>x.cloud).length+' 家'),
     ...(this.time?[h('span',null,'更新于 '+clock(this.time))]:[])
    ]),
    h('div',{class:'table-scroll',tabindex:0},[h('table',null,[
     h('thead',null,[h('tr',null,['企业','园区','计量点','状态','电网购电（kW）','光伏发电（kW）','余电上网（kW）','储能净放电（kW）','荷电状态（%）'].map(name=>h('th',null,name)))]),
     h('tbody',null,this.items.map(item=>h('tr',{key:item.name+item.park},[
      h('td',null,item.name),h('td',null,item.park),h('td',null,String(item.count)),
      h('td',null,[(item.cloud?'云端同步':'仅本机')+' · '+state(item),...(item.cloud&&item.last?[h('small',null,'最近同步 '+clock(item.last.at))]:[])]),
      ...(item.cloud&&item.last?[item.last.grid,item.last.pv,item.last.export,item.last.storage,item.last.soc].map(value=>h('td',null,format(value)))
       :[h('td',{class:'muted',colspan:5},item.cloud?'暂无可用读数':'用能明细只在桌面端查看。')])
     ])))
    ])]),
    ...(this.items.length||this.busy?[]:[h('p',{class:'empty'},'还没有接入的企业。')])
   ])
  ])
 }
}
