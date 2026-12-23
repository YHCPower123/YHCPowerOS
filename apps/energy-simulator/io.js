import { catalogFetch } from '../admin-web/src/lib/acceptanceSession'
export const base='/api/v2/admin/system/energy-simulators'
export async function api(suffix='',body) {
  const init=body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}
  if(init.body && new Blob([init.body]).size>2500000)throw Error('本批数据超过 2.5 MB，请减少选中的计量点列，分批导入')
  let response
  try {response=await catalogFetch(base+suffix,{...init,signal:AbortSignal.timeout(15000)})}
  catch{throw Error(body===undefined?'网络不可用，已保留最后一次读数':'操作结果待核实，请先刷新机组列表')}
  const data=await response.json().catch(()=>null)
  if(!response.ok)throw Error(response.status===403?'当前账号没有仿真维护权限':response.status===401?'请使用管理员微信登录':typeof data?.detail==='string'?data.detail:'服务暂时不可用，请稍后刷新')
  return data
}
export const tierName={PEAK:'峰',SHARP:'尖峰',VALLEY:'谷',FLAT:'平',DEEP_VALLEY:'深谷'}
export const fmt=(x,d=2)=>typeof x==='number'&&Number.isFinite(x)?x.toLocaleString('zh-CN',{minimumFractionDigits:d,maximumFractionDigits:d}):typeof x==='string'?(tierName[x]||x):'—'
export const bjt=at=>at?new Date((at+28800)*1000).toISOString().slice(0,19).replace('T',' '):'—'
export function download(name,rows){
  const csv=rows.map(row=>row.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n')
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}))
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
