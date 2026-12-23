import type {HistoryPlan,HistoryPage,HistoryBin, HistoryDevice} from './pointHistory'

// Bound SVG geometry, not the samples for queries, export or pointer lookup.
// Never collapse across a break. Preserve both extrema in chronological order.
export function envelope<T extends {at:number;y:number|null;split:boolean}>(data:T[],pixels=1000):T[]{
 if(data.length<=pixels*4)return data
 const start=data[0]!.at,scale=pixels/Math.max(1,data.at(-1)!.at-start)
 const output:T[]=[]
 let first=-1,last=-1,low=0,high=0,bin=-1
 function flush(){
  if(first<0)return
  output.push(data[first]!)
  const a=Math.min(low,high),b=Math.max(low,high)
  if(a>first&&a<last)output.push(data[a]!)
  if(b>a&&b<last)output.push(data[b]!)
  if(last>first)output.push(data[last]!)
  first=-1
 }
 for(let i=0;i<data.length;i++){
  const r=data[i]!,bucket=Math.floor((r.at-start)*scale)
  if(r.y==null||r.split||bucket!==bin)flush()
  if(r.y==null){if(output.at(-1)?.y!=null)output.push(r);continue}
  if(first<0){first=low=high=i;bin=bucket}
  else if(r.y<data[low]!.y!)low=i
  else if(r.y>data[high]!.y!)high=i
  last=i
 }
 flush()
 return output
}

type BinTuple=[number,number,number,number,number|null,number|null,number|null,number,number,number,number,string]
export type PackedPage=Omit<HistoryPage,'bins'>&{packed:BinTuple[]}
export function unpack(page:HistoryPage|PackedPage):HistoryPage{
 if(!('packed' in page))return page
 const bins=page.packed.map(([slot,step,width,at,value,lo,hi,n,covered,area,gaps,code]):HistoryBin=>
  ({slot,step,width,at,value,lo,hi,n,covered,area,gaps,code}))
 return {raw:page.raw,bins,...(page.first!=null?{first:page.first}:{}),...(page.last!=null?{last:page.last}:{})}
}
// No aggregate is offered for unknown meter relationships in other projects.
// The attached factory stream alone defines a parallel group of channels.
export function withTotals(plan?:HistoryPlan):HistoryDevice[]{
 const list=plan?.devices??[]
 if(!plan||plan.id>=0||list.length<2||!list.every(d=>d.protocol==='工厂用能'))return list
 const points=list[0]!.points.flatMap(p=>{
  const peers=list.map(d=>d.points.find(x=>x.code===p.code&&x.unit===p.unit&&x.mode===p.mode&&x.sampleSeconds===1))
  if(peers.some(x=>!x))return []
  const archiveSeconds=Math.max(...peers.map(x=>x!.archiveSeconds))
  if(!peers.every(x=>archiveSeconds%x!.archiveSeconds===0))return []
  return [{...p,id:p.code,archiveSeconds}]
 })
 return points.length?[{id:'@rollup',name:'计量点合计',points,protocol:'工厂用能'},...list]:list
}
