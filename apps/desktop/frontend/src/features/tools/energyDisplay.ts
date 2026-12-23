import type {WorkSheet} from 'xlsx'

// Presentation only. Values in charts, integrals, archives and workbooks
// keep their original precision. Counts, durations and multipliers are separate.
const options={minimumFractionDigits:2,maximumFractionDigits:2}
const grouped=new Intl.NumberFormat('zh-CN',options)
const plain=new Intl.NumberFormat('zh-CN',{...options,useGrouping:false})
const integer=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:0})
type Reading=number|null|undefined
export function readingText(value:Reading,missing='—',group=true):string{
 if(value==null||!Number.isFinite(value))return missing
 return (group?grouped:plain).format(Math.abs(value)<0.005?0:value)
}
export const countText=(value:Reading)=>value==null?'—':integer.format(value)
export function readingColumns(sheet:WorkSheet,encode:(index:{r:number;c:number})=>string,
 start:number,end:number,columns:number[],format='#,##0.00'){
 for(let r=start;r<end;r++)for(const c of columns){
  const cell=sheet[encode({r,c})]
  if(cell?.t==='n')cell.z=format
 }
}
