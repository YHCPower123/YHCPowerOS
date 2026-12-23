import {mount,flushPromises} from '@vue/test-utils'
import {afterEach,expect,it,vi} from 'vitest'
import {utils,write} from 'xlsx'
import {readSheet} from './read-sheet.js'
import {preview,labelTime,unfold} from './loads.js'
import Console from './Console.vue'
import Fleet from './Fleet.vue'
import Builder from './Builder.vue'
import * as io from './io.js'
import * as session from '../admin-web/src/lib/acceptanceSession'

afterEach(()=>{session.configureAcceptance(null);vi.restoreAllMocks();vi.unstubAllGlobals()})
const csv='时间,总表,分表\r\n2024-02-29 23:45,101.12,901\r\n2024-03-01 00:00,103.12,902\r\n2024-03-01 00:15,105.12,902'
const read=text=>readSheet(new TextEncoder().encode(text),'csv').rows
it('rollover and separate counters, no total/submeter aggregation',()=>{
 const x=preview(read(csv),0,[1,2],'counter','reading')
 expect(x.start).toBe('2024-02-29 23:45')
 expect(x.series.map(s=>s.data)).toEqual([[8,8],[4,0]])
 expect(x.series.map(s=>s.kwh)).toEqual([4,1])
 expect(preview(read(csv),0,[1],'kwh','end').start).toBe('2024-02-29 23:30')
})
it('rejects e.g. missing row, duplicate hour, invalid clock, blank and formula',()=>{
 for(const bad of [csv.replace('00:00','00:30'),csv.replace('00:00','00:15'),csv.replace('103.12',''),csv.replace('103.12','=10'),csv.replace('103.12','1'),csv.replace('00:00','00:01'),csv.replace('23:45','24:00')])expect(()=>preview(read(bad),0,[1],'counter','reading')).toThrow()
})
it('full leap year five independent streams and conservation',()=>{
 const lines=['时间,a,b,c,d,e']
 for(let i=0;i<35136;i++)lines.push(labelTime(Date.UTC(2024,0,1)+i*900000)+',100.25,200,0,1,40.5')
 const x=preview(read(lines.join('\n')),0,[1,2,3,4,5],'kw','start')
 expect(x.end).toBe('2025-01-01 00:00')
 expect(x.series.map(s=>s.kwh)).toEqual([100.25*8784,200*8784,0,8784,40.5*8784])
 expect(JSON.stringify(x.csv).length).toBeLessThan(2490000)
},15000)
it('XLSX serial dates use business clock, second sheet, explicit zeros',()=>{
 const wb=utils.book_new()
 utils.book_append_sheet(wb,utils.aoa_to_sheet([['ignore']]),'A')
 const sh=utils.aoa_to_sheet([['时间','负荷'],[45292,123],[45292+1/96,0]])
 sh.A2.z=sh.A3.z='yyyy-mm-dd hh:mm'
 utils.book_append_sheet(wb,sh,'B')
 const file=new Uint8Array(write(wb,{type:'array',bookType:'xlsx'}))
 const data=readSheet(file,'xlsx',1)
 expect(data.names).toEqual(['A','B'])
 expect(preview(data.rows,0,[1],'kw','start').start).toBe('2024-01-01 00:00')
 expect(data.rows[2][1]).toBe('0')
})
it('fails closed without test admin and never prompts for ordinary user login',async()=>{
 vi.stubGlobal('fetch',async()=>Response.json({mode:'DISABLED'}))
 const w=mount(Console)
 await flushPromises()
 expect(w.text()).toContain('仅限测试环境')
 expect(w.findAll('button').length).toBe(0)
 w.unmount()
})
it('new site reads committed values, changes groups, stops polling on unmount',async()=>{
 const def={key:'meter',title:'电表',points:[{key:'meter.kw',unit:'kW',label:'总有功功率',kind:'输入'}]}
 const calls=vi.spyOn(io,'api').mockImplementation(async path=>{
   if(path==='/points')return {version:1,modules:[def]}
   if(path==='?sites=true')return {items:[{id:'demo',state:'running',source:'导入平均功率',run:1,config:{name:'仿真 1',seconds:5},start:'2024-01-01',cursor:1,n:96}]}
   if(path==='/demo/frames?after=0')return {now:100,heartbeat:100,frames:[{seq:1,run:1,interval:'2024-01-01T00:00',points:{'meter.kw':246.125},load:246.125,total:{load:61.53125},at:100}]}
   throw Error('unexpected')
 })
 const w=mount(Fleet)
 await flushPromises()
 expect(w.text()).toContain('仿真 1')
 await w.findAll('button').find(b=>b.text()==='设备点位').trigger('click')
 expect(w.text()).toContain('246.125')
 expect(w.text()).toContain('meter.kw')
 await w.findAll('button').find(b=>b.text()==='播报记录').trigger('click')
 expect(w.text()).toContain('frames?after=1')
 w.unmount()
 expect(calls).toHaveBeenCalledTimes(3)
})
it('file preview does not upload the file, name, unrelated columns, or start a task',async()=>{
 const send=vi.spyOn(io,'api').mockResolvedValue({ids:['one']})
 const w=mount(Builder,{props:{upload:true}})
 vi.stubGlobal('Worker',class {postMessage(){this.onmessage({data:{rows:read(csv),names:['A']}})}terminate(){}})
 const input=w.get('input[type=file]')
 Object.defineProperty(input.element,'files',{value:[{name:'do-not-upload.csv',size:220,arrayBuffer:async()=>new ArrayBuffer(1)}]})
 await input.trigger('change');await flushPromises()
 await w.findAll('select')[1].setValue('counter')
 await w.findAll('input[type=checkbox]')[0].setValue(true)
 await w.get('input[placeholder]').setValue('产线A')
 expect(w.text()).toContain('校验通过')
 expect(send).not.toHaveBeenCalled()
 await w.get('form').trigger('submit')
 expect(send).toHaveBeenCalledTimes(1)
 const p=JSON.stringify(send.mock.calls[0][1])
 expect(p).not.toMatch(/do-not-upload|分表|902|总表/)
 expect(p).toContain('103.12')
 expect(w.emitted('created')).toEqual([[['one']]])
 w.unmount()
})
it('daily 96-column quarter-end export, midnight and missing data',()=>{
 const header=['日期',...Array.from({length:96},(_,i)=>labelTime(Date.UTC(2024,0,1)+(i+1)*900000).slice(-5))]
 const v=['2024-02-29',...Array(96).fill('2')]
 const rows=unfold([header,v],'end')
 const x=preview(rows,0,[1],'kwh','end')
 expect(x.start).toBe('2024-02-29 00:00')
 expect(x.end).toBe('2024-03-01 00:00')
 expect(x.series[0].kwh).toBe(192)
 expect(()=>unfold([header,v],'start')).toThrow()
 v[5]=''
 expect(()=>unfold([header,v],'end')).toThrow()
})
it('ties displayed time and progress to the same committed frame during a slow read',async()=>{
 let release
 const waiting=new Promise(resolve=>{release=resolve})
 vi.spyOn(io,'api').mockImplementation(async path=>{
   if(path==='/points')return {version:1,modules:[]}
   if(path==='?sites=true')return {items:[{id:'demo',state:'running',run:1,seq:8,config:{name:'仿真',seconds:5},start:'2024-01-01',cursor:8,n:96}]}
   return waiting
 })
 const w=mount(Fleet)
 try{
   await flushPromises()
   expect(w.text()).not.toContain('还没有已播报的读数')
   expect(w.text()).not.toContain('8 / 96')
   release({now:110,heartbeat:110,frames:[{seq:9,cycle:9,run:1,interval:'2024-01-01T02:00',points:{},load:250,total:{load:450},at:110}]})
   await flushPromises()
   expect(w.text()).toContain('9 / 96')
   expect(w.text()).toContain('2024-01-01 02:00')
   expect(w.text()).toContain('250.00')
 }finally{w.unmount()}
})
