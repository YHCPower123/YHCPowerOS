import {it,expect} from 'vitest'
import {plantFrames} from './plantPark'
import type {Station} from './plantReceiver'
import {overview} from './parkAnalysis'
import {meterWindow} from './meterAnalysis'

const rows=[
 [100,20,10,80,12,10,50,5,113,43],
 [200,0,-15,40,5,11,40,4,176,88],
 [300,10,0,60,7,9,30,3,300,148],
 [400,15,5,20,0,12,60,6,414,188]
]
const site:Station={plan:-1,streamPlan:-2,name:'厂',park:'园区',state:'running',frames:[],labels:['1','2','3','4'],period:30,
 live:{rows,at:90,ref:1,tail:Array.from({length:90},(_,i)=>({at:i+1,rows}))}}
it('aggregates concurrent channels, separates charging from discharge and capacity-weights state',()=>{
 const window=plantFrames(site,-1,90)
 const last=window.at(-1)!.metering!
 expect(last.rates).toEqual([1000,45,0,(240*80+320*40+360*60+280*20)/1200,24,42,180,18,1003,467,15,15,500])
 for(const [k,v] of last.rates.entries())expect(last.amounts[k]).toBeCloseTo(k===3?v:v/40,8)
 const s=overview(window)
 expect(s.window).toMatchObject({grid:25,charge:.375,discharge:.375,residual:.45,pv:1.125,wind:null,consumed:26.125,ev:.6})
 expect(s.co2.kg).toBe(12.5)
 expect(s.co2.gridPath.at(-1)).toBe(12.5)
 expect(s.co2.basePath.at(-1)).toBe(13.0625)
 expect(s.flow).toEqual({load:1045,charge:15,discharge:15,rest:18})
 expect(meterWindow(window,6,false).delta).toBeCloseTo(1.05,8)
 expect(meterWindow(window,6,false).elapsed).toBe(90)
})
it('keeps a zero, never bridges a gap, and never counts a delivered second twice',()=>{
 const short=plantFrames({...site,live:{...site.live!,tail:[{at:87,rows},{at:89,rows},{at:89,rows},{at:90,rows}]}},1,90)
 expect(short).toHaveLength(2)
 expect(short[1]!.metering!.amounts[0]).toBeCloseTo(400/3600,8)
 expect(overview(short).window.pv).toBe(0)
 expect(plantFrames({...site,live:{...site.live!,rows:rows.slice(1)}},-1,90)).toHaveLength(0)
 expect(plantFrames({...site,live:null},-1,90)).toHaveLength(0)
 expect(plantFrames(site,4,90)).toHaveLength(0)
 expect(plantFrames(site,-1,30)).toHaveLength(30)
})
it('never pairs a disconnected point with a prior power or averages a partial total',()=>{
 const first=plantFrames({...site,live:{...site.live!,tail:[{at:88,rows},{at:89,rows:rows.slice(0,3)}]}},-1,30)
 expect(first).toHaveLength(1)
 expect(overview(first).window.grid).toBeCloseTo(1000/3600,6)
 expect(plantFrames({...site,streamPlan:null},-1,90)).toHaveLength(0)
 expect(plantFrames({...site,live:{...site.live!,rows:rows.map(r=>r.map((x,j)=>j===4?NaN:x))}},-1,30)).toHaveLength(0)
})

import {afterPreview,joinPreview} from './plantPark'
import {envelope,unpack,withTotals} from './historyEnvelope'
import {historySnapshot,type HistoryPoint} from './pointHistory'
it('resumes incrementally without joining different generations or hiding a gap',()=>{
 const doc={revision:1,enabled:true,status:'connected',healthy:100,pulse:100,receiver:'',expires:200,sites:[site]}
 expect(afterPreview(doc).after).toEqual({'-2':90})
 const update=(at:number,revision=1)=>({...doc,revision,sites:[{...site,live:{...site.live!,at,tail:[]}}]})
 const series=(n:number,g=1)=>plantFrames(joinPreview(doc,update(n,g)).sites[0]!,-1,90)
 expect(series(91)).toHaveLength(90)
 expect(series(92)).toHaveLength(1)
 expect(series(91,2)).toHaveLength(1)
 expect(series(90)).toHaveLength(90)
})
it('rolls up only compatible factory meters and treats incomplete history as missing',()=>{
 const p:HistoryPoint={id:'dev1.grid',name:'购电',code:'grid',sampleSeconds:1,archiveSeconds:15,scale:1,offset:0,mode:'rate',unit:'kW'}
 const a={id:'dev1',name:'1',protocol:'工厂用能',points:[p]}
 const b={...a,id:'dev2',points:[{...p,id:'dev2.grid',archiveSeconds:60}]}
 const group=withTotals({id:-2,created:1,devices:[a,b]})
 expect(group.map(g=>g.id)).toEqual(['@rollup','dev1','dev2'])
 expect(withTotals({id:4,created:1,devices:[a,b]})).toHaveLength(2)
 const summary=group[0]!,point=summary.points[0]!
 expect(point.archiveSeconds).toBe(60)
 const result=historySnapshot({plan:-2,name:summary.name,protocol:a.protocol,device:summary.id,point,start:0,end:180},
  unpack({raw:[],packed:[
   [0,1,60,60,300,null,null,60,60,18000,0,'estimated'],
   [60,1,60,120,null,null,null,0,0,0,1,'estimated'],
   [120,1,60,180,0,null,null,60,60,0,0,'estimated']
  ]}))
 expect(result.total).toBe(5);expect(result.covered).toBe(120)
 expect(result.rows[1]!.amount).toBeNull()
 expect(result.rows[2]!.amount).toBe(0)
 expect(result.min).toBe(0);expect(result.max).toBe(300)
})
it('bounds a 50,000-bin plot without losing spikes, gaps, endpoints or raw records',()=>{
 const data=Array.from({length:50000},(_,at)=>({at,y:at===201?null:at===10?-88:at===39?137:Math.sin(at),split:at===312}))
 const plot=envelope(data)
 expect(data).toHaveLength(50000)
 expect(plot.length).toBeLessThan(4010)
 for(const i of [0,10,39,201,312,49999])expect(plot).toContain(data[i])
 expect(plot.every((x,i)=>!i||plot[i-1]!.at<x.at)).toBe(true)
})
