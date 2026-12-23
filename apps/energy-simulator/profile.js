export const roles={unverified:'用电 · 关系待核',main:'全厂总表',sub:'已含于总表',independent:'独立用电',mixedPV:'用电与光伏叠加',solar:'独立光伏'}
export const origin={S:'原值',M:'补月估算',I:'短缺口插补',R:'同星期参考补值'}
export function readProfile(text) {
 const obj=JSON.parse(text)
 if(obj?.format!=='yhc.park-meters.v1'||!Array.isArray(obj.meters)||!obj.meters.length||obj.meters.length>16||!/^\d{4}-\d\d-\d\dT\d\d:(00|15|30|45)$/.test(obj.start))throw Error('请选择有效的园区负荷文件')
 const n=obj.meters[0]?.kw?.length
 const meters=obj.meters.map(({label,role,kw,quality})=>{
  if(!Array.isArray(kw)||kw.length!==n||n<2||n>35136||kw.some(v=>!Number.isFinite(v)||v<0||v>1e6)||typeof quality!=='string'||quality.length!==n||!/^[SIRM]+$/.test(quality)||typeof label!=='string'||!label.trim()||!Object.hasOwn(roles,role))throw Error('请核对各计量点、功率及补值标记')
  return {label,role,kw,quality}
 })
 if(new Set(meters.map(m=>m.label)).size!==meters.length)throw Error('计量点名称重复')
 return {format:obj.format,start:obj.start,meters}
}
export function asSite(park,name,clock,seconds,loop,profile) {
 const mapped=clock==='calendar'
 return {site:{park:park.trim(),factory:name.trim(),clock,seconds:mapped?900:seconds,loop:mapped||loop,profile}}
}
