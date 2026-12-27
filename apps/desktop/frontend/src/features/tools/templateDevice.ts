import {deviceTemplates,type DeviceTemplate,type DeviceTypeId} from '../../application/deviceTemplates'
import {newPoint,type Device} from './deviceAccess'
import {kindOfType} from './operations'

/** Brands and models to choose from, grouped by device type; `allowed` keeps the types that fit the page. */
export function templateChoices(allowed:(kind:number)=>boolean=()=>true){
 return deviceTemplates.value.types.filter(t=>allowed(kindOfType[t.id])).map(t=>({id:t.id,name:t.name,
  templates:deviceTemplates.value.templates.filter(x=>x.type===t.id).map(x=>({id:x.id,name:x.brand+' '+x.model}))})).filter(t=>t.templates.length)
}
// Readings whose address is not known yet stay off and wait here, clear of each other.
const waitingFrom=100
/** Sets type, brand and readings of a device. Its name and connection stay as they are. */
export function applyTemplate(device:Device,id:string):DeviceTemplate|undefined{
 const template=deviceTemplates.value.templates.find(t=>t.id===id),type=deviceTemplates.value.types.find(t=>t.id===template?.type)
 if(!template||!type)return undefined
 const general=!template.points.length
 device.kind=kindOfType[type.id as DeviceTypeId]
 device.manufacturer=general?'':template.brand;device.model=general?'':template.model
 device.points=type.readings.flatMap((reading,i)=>{
  const at=template.points.find(p=>p.code===reading.code)
  if(!at&&!general)return []
  const point={...newPoint(at?.address??waitingFrom+2*i),...(at??{}),code:reading.code,name:reading.name,unit:reading.unit,reading:reading.mode,enabled:!!at}
  return [device.protocol==='MQTT'?{...point,key:reading.code}:point]
 })
 return template
}
