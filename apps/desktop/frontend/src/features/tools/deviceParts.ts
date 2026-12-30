import {newPoint,width,type Device} from './deviceAccess'
import type {Reading} from './readingTypes'

/** The basic units inside a device: the strings of an inverter, the battery clusters of a storage cabinet. */
export type PartKind='string'|'cluster'
type PartReading={code:string;name:string;unit:string;mode:Reading}
export type Part={no:number;kind:PartKind;name:string;note?:string;values:Record<string,number|null>}
export const partNames:Record<PartKind,string>={string:'组串',cluster:'电池簇'}
export const partReadings:Record<PartKind,PartReading[]>={
 string:[{code:'current',name:'电流',unit:'A',mode:'gauge'},{code:'voltage',name:'电压',unit:'V',mode:'gauge'}],
 cluster:[{code:'soc',name:'剩余电量',unit:'%',mode:'gauge'},{code:'power',name:'放电功率',unit:'kW',mode:'rate'},{code:'voltage',name:'电压',unit:'V',mode:'gauge'},{code:'current',name:'电流',unit:'A',mode:'gauge'},
  {code:'cell_max',name:'最高单体电压',unit:'mV',mode:'gauge'},{code:'cell_min',name:'最低单体电压',unit:'mV',mode:'gauge'},
  {code:'temp_max',name:'最高温度',unit:'℃',mode:'gauge'},{code:'temp_min',name:'最低温度',unit:'℃',mode:'gauge'},{code:'soh',name:'健康度',unit:'%',mode:'gauge'}]}
/** Which devices consist of such units, by their kind in the device book. */
export const partOfKind=(kind:number):PartKind|undefined=>kind===2?'string':kind===3?'cluster':undefined
export const partLimit=48
const pattern=/^(string|cluster)_(\d{1,2})_([a-z_]+)$/
/** A reading belongs to a unit through its code, such as cluster_2_soc. The device book needs no further field. */
export function partOf(code:string|undefined){
 const m=pattern.exec(code??'')
 if(!m)return undefined
 const kind=m[1] as PartKind,no=Number(m[2])
 return no&&partReadings[kind].some(r=>r.code===m[3])?{kind,no,code:m[3]!}:undefined
}
export const newPart=(kind:PartKind,no:number,values:Record<string,number|null>):Part=>({kind,no,name:`${no} 号${partNames[kind]}`,values})
/** How many units a device has readings for. */
export const partCount=(d:Device)=>Math.max(0,...d.points.map(p=>partOf(p.code)?.no??0))
/** Lists the readings of further units. They stay off until their addresses are filled in. */
export function addParts(d:Device,count:number){
 const kind=partOfKind(d.kind)
 if(!kind||!Number.isInteger(count)||count<1||count>partLimit)return 0
 const known=new Set(d.points.map(p=>p.code))
 let address=Math.max(200,...d.points.map(p=>p.address+width(p))),added=0
 for(let no=1;no<=count;no++)for(const r of partReadings[kind]){
  const code=`${kind}_${no}_${r.code}`
  if(known.has(code))continue
  d.points.push({...newPoint(address),code,name:`${no} 号${partNames[kind]}${r.name}`,unit:r.unit,reading:r.mode,enabled:false,...(d.protocol==='MQTT'?{key:code}:{})})
  address+=2;added++
 }
 return added
}

const middle=(list:number[])=>{const s=[...list].sort((a,b)=>a-b),k=s.length>>1;return s.length%2?s[k]!:(s[k-1]!+s[k]!)/2}
/** Units are judged against the others of the same device only: weather and operation are the same for all of them. */
export function judgeParts(parts:Part[]):Part[]{
 return parts.map(p=>{
  const others=(code:string)=>parts.flatMap(o=>o!==p&&o.values[code]!=null?[o.values[code]!]:[])
  let note:string|undefined
  if(p.kind==='string'){
   const own=p.values.current,rest=others('current')
   if(own!=null&&rest.length>1&&middle(rest)>2&&own<middle(rest)*.7)note='电流比同台其他组串低'
  }else{
   const hot=p.values.temp_max,heat=others('temp_max'),soc=p.values.soc,charge=others('soc')
   if(hot!=null&&heat.length&&hot>middle(heat)+5)note='温度偏高'
   else if(soc!=null&&charge.length>1&&Math.abs(soc-middle(charge))>8)note='剩余电量和其他簇相差较大'
  }
  const {note:_old,...rest}=p
  return note?{...rest,note}:rest
 })
}
/** One line for the device itself, naming the units to look at. */
export function partsNote(parts:Part[]){
 const odd=parts.filter(p=>p.note),first=odd[0]
 return first?odd.length===1?`${first.name}${first.note}`:`${odd.map(p=>p.no).join('、')} 号${partNames[first.kind]}${first.note}`:undefined
}
