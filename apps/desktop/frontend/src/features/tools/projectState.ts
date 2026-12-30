import {readBook,type Device} from './deviceAccess'
import {activeReading,localPoints} from './enterpriseSettings'
import {factoryId,type Enterprise} from './campusDirectory'
import {attention,glance,hasLoad,ownDevices,plantOf,sampleDevices,type Glance,type OpsDevice} from './operations'
import {collecting,status,type Receiver,type Station} from './plantReceiver'
import type {EnergyLab} from './energyLab'

export type Health='on'|'warn'|'off'|'none'
export type Listing=Station&{enterprise:string;sample?:boolean}
/** Devices kept on this computer for a project or for a park itself. */
export function devicesOf(id:string):Device[]{try{return localPoints(readBook(),id)}catch{return []}}
export function equipment(org:Enterprise,site:Station,lab:EnergyLab|undefined,now:number):OpsDevice[]{
 if(org.sample)return sampleDevices(org,site)
 const own=devicesOf(org.id)
 return ownDevices(own,(d,p)=>lab?.pointFeed.value?activeReading(lab.pointFeed.value,own,d,p):undefined,now)
}
export type Summary={health:Health;state:string;issues:ReturnType<typeof attention>;devices:number;list:OpsDevice[];switchable:boolean;on:boolean;glance:Glance}
/** What the menu, the list and a park say about one project. */
export function summary(org:Enterprise,site:Station,receiver:Receiver|undefined,lab:EnergyLab|undefined,now:number,fault=false):Summary{
 const linked=site.state!=='unlinked',on=linked&&collecting(receiver,site),list=equipment(org,site,lab,now)
 const issues=attention(list),devices=org.sample?list.length:list.length+(linked?site.labels.length:0)
 const said=receiver&&linked?status(receiver,now,site):''
 const reading=said==='接收中'||!linked&&list.some(d=>d.state!=='waiting'&&d.state!=='unset')
 const state=linked?!receiver?'等待更新':!on?'已停止':fault?'连接中断':reading?'正在采集':said:!devices?'未接设备':reading?'正在采集':'等待读数'
 return {health:linked&&!on?'off':fault&&linked?'warn':issues.length?'warn':reading?'on':linked?'warn':'none',state,issues,devices,list,switchable:linked&&!!receiver,on,glance:glance(list,plantOf(org),linked&&hasLoad(org)?site:undefined)}
}
export const stoppedText=(site:Station)=>site.stoppedAt?new Date(site.stoppedAt*1000).toLocaleString('zh-CN',{month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})+' 停止':''
export const targetOf=(site:Station,receiver:Receiver|undefined)=>({key:factoryId(site),name:site.name,on:collecting(receiver,site)})
