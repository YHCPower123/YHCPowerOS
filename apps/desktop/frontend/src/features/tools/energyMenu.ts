import type {DeviceTypeId} from '../../application/deviceTemplates'
/** The columns of the energy pages. Each level has its own; what a project does not have is left out. */
export type Level='all'|'park'|'company'
export type Kind='pv'|'bat'|'ev'
export type Board='mix'|Kind
export type Page='screen'|`screen-${Kind}`|'overview'|'sites'|'load'|'inverter'|'string'|'cabinet'|'cluster'|'charger'|`more-${DeviceTypeId}`|'meter'
 |'alarm'|'income'|'price'|'usage'|'carbon'|'footprint'|'process'|'water'|'air'|'accounting'|'history'|'devices'|'twin'|'setup'|'new'|'ledger'|'forecast'|'analysis'|'review'|'care'|'orders'|'upkeep'|'export'
export type Facts={level:Level;sample:boolean;load:boolean;kinds:Kind[];more:DeviceTypeId[];strings:boolean;clusters:boolean;stream:boolean;twins?:boolean;/** Solar that is planned or built, also without connected devices. */solar?:boolean}
export type Section={id:string;icon:string;name:string;pages:[Page,string][]}
export const kindNames:Record<Kind,string>={pv:'光伏',bat:'储能',ev:'充电'}
const moreNames:Partial<Record<DeviceTypeId,string>>={WIND:'风电',WATER:'水表',GAS:'燃气表',HEAT:'冷热量表'}
/** One kind alone has one big screen; several, or a factory, have a combined one and one for each kind. */
export function boardsOf(f:Pick<Facts,'load'|'kinds'>):[Page,string][]{
 return f.load||f.kinds.length!==1?[['screen',f.kinds.length?'综合':'总览'],...f.kinds.map((k):[Page,string]=>[`screen-${k}`,kindNames[k]])]:[]
}
export const boardOf=(page:Page,f:Pick<Facts,'load'|'kinds'>):Board=>page==='screen'?boardsOf(f).length?'mix':f.kinds[0]!:page.slice(7) as Kind
export function menuOf(f:Facts):Section[]{
 const one=f.level==='company',list:(Section|false)[]=[
  {id:'live',icon:'live',name:'实时监测',pages:[['overview',{all:'汇总总览',park:'园区总览',company:'企业总览'}[f.level]],...(one?[...(f.load?[['load','工厂用电'] as [Page,string]]:[]),['meter','电表监测'] as [Page,string]]:[['sites',f.level==='all'?'企业与电站':'园区企业'] as [Page,string]])]},
  (f.solar||f.kinds.includes('pv'))&&{id:'pv',icon:'pv',name:'光伏系统',pages:[...(one&&f.kinds.includes('pv')?[['inverter','逆变器'],...(f.strings?[['string','组串监测']]:[])] as [Page,string][]:[]),['forecast','发电量预测'],['analysis','运行分析对比'],...(one&&!f.sample?[['review','后评估'] as [Page,string]]:[])]},
  one&&f.kinds.includes('bat')&&{id:'bat',icon:'bat',name:'储能系统',pages:[['cabinet','储能柜'],...(f.clusters?[['cluster','电池簇'] as [Page,string]]:[])]},
  one&&f.kinds.includes('ev')&&{id:'ev',icon:'ev',name:'充电系统',pages:[['charger','充电桩']]},
  one&&!!f.more.length&&{id:'more',icon:'live',name:'其他设备',pages:f.more.map(t=>[`more-${t}`,moreNames[t]??t] as [Page,string])},
  {id:'alarm',icon:'alarm',name:'告警管理',pages:[['alarm',one&&!f.sample?'告警和设置':'实时告警']]},
  {id:'care',icon:'care',name:'运维管理',pages:one?[['orders','运维工单'],['upkeep','设备和到期']]:[['care','运维总览']]},
  {id:'income',icon:'income',name:'收益管理',pages:[['income','收益统计'],...(one?[['price','装机和电价'] as [Page,string]]:[])]},
  f.load&&{id:'carbon',icon:'carbon',name:'能碳管理',pages:[['usage','用能统计'],['carbon','碳排放统计'],
   ...(f.level==='all'?[]:[...(f.stream?[['footprint','碳核算和报告'],['process','工艺用碳'],['water','用水'],['air','压缩空气']] as [Page,string][]:[]),...(one?[['accounting','核算设置'] as [Page,string]]:[])])]},
  {id:'report',icon:'report',name:'统计报表',pages:[...(one?[['history','历史查询'],...(f.load?[]:[['usage','电量统计']])] as [Page,string][]:[]),['export','数据导出']]},
  f.level==='all'&&{id:'ledger',icon:'report',name:'电碳台账',pages:[['ledger','电量和权属']]},
  f.level!=='all'&&(one||!f.sample)&&{id:'setup',icon:'setup',name:one?'项目设置':'园区设置',pages:[['devices','设备与接口'],...(f.twins?[['twin','孪生图'] as [Page,string]]:[]),['setup','基本信息']]}]
 return list.filter((s):s is Section=>!!s)
}
export const isScreen=(p:Page)=>p.startsWith('screen')
export function pageName(p:Page,f:Facts){
 const board=boardsOf(f).slice(1).find(([id])=>id===p)
 return p==='new'?'新建项目或园区':board?board[1]+'大屏':isScreen(p)?'数据大屏':menuOf(f).flatMap(s=>s.pages).find(([id])=>id===p)?.[1]??''
}
/** Going to another project keeps the page, unless that project has no such page. */
export const keepPage=(p:Page,f:Facts):Page=>[...boardsOf(f),...menuOf(f).flatMap(s=>s.pages)].some(([id])=>id===p)?p:'screen'
/** The page that lists the devices of a kind. */
export const pageOfType=(t:DeviceTypeId):Page=>({PV:'inverter',STORAGE:'cabinet',CHARGER:'charger',METER:'meter'} as Partial<Record<DeviceTypeId,Page>>)[t]??`more-${t}`
