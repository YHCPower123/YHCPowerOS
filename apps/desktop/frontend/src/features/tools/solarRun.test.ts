import {expect,it} from 'vitest'
import * as XLSX from 'xlsx'
import {checks,guess,missOf,pastOf,planOf,plannedDay,seasonOf,today,type Past} from './pvForecast'
import {compareInverters,judge,spanOf,sumSpan} from './runCompare'
import {exportFile,fileName,notesOf,sheetsOf} from './runExport'
import {sampleCare} from './sampleCare'
import {dayStart,type Day,type OpsDevice} from './operations'
import type {Company} from './energyScope'
const at=(m:number,d:number)=>new Date(2026,m-1,d).getTime()/1000
/** A day of sun between 6 and 18 o'clock that makes `kwh`. */
const day=(start:number,kwh:number,until=96):Day=>{
 const sun=Array.from({length:96},(_,i)=>Math.max(0,Math.sin(Math.PI*((i+.5)/4-6)/12))),sum=sun.reduce((a,b)=>a+b,0)/4,pv=sun.map(v=>v*kwh/sum),made=pv.slice(0,until).reduce((a,b)=>a+b,0)/4
 const curve=pv.slice(0,until).map((v,i)=>({at:start+i*900,pv:v,grid:10,battery:0,ev:0})),total={grid:until*2.5,pv:made,charge:0,discharge:0,ev:0}
 return {start,total,meters:[total],curve,curves:[curve],covered:until*900}
}
const past=(list:number[],month=6):Past[]=>list.map((kwh,i)=>pastOf(day(at(month,i+1),kwh))!)
const inverter=(id:string,share:number,capacity=100,state='run')=>({id,type:'PV',name:id+' 号',state,meter:0,share,capacity,power:1,values:[]} as OpsDevice)
const company=(f:object={})=>({id:'c',plan:-1,name:'示例电站',org:{id:'c',name:'示例电站',source:'',sample:true},site:{streamPlan:-11,labels:['一']},state:{issues:[{id:'a',device:'01 号',type:'PV',state:'warn',text:'发电偏低',advice:''}]},devices:[inverter('01',.5),inverter('02',.5)],kinds:['pv'],hasLoad:true,plant:{pvKw:200},prices:{buy:.5},row:{},load:null,...f} as unknown as Company)

it('forecasts from the last days, lower for dull and higher for clear weather',()=>{
 const g=guess(past([100,100,100,40,160,100]),at(6,10),32)!
 expect(g.kwh).toBeCloseTo(100,0);expect(g.low).toBeCloseTo(70,0);expect(g.high).toBeCloseTo(130,0)
 expect(g.slots.reduce((a,b)=>a+b,0)/4).toBeCloseTo(g.kwh,6)
 expect(guess(past([100,100,100,40,160,100]),at(6,10),32,'dull')!.kwh).toBe(g.low)
 expect(guess(past([100,100]),at(6,10),32)).toBeNull()
 // Only days before the day in question count.
 expect(guess(past([100,100,100,900]),at(6,4),32)!.kwh).toBeCloseTo(100,0)
 expect(seasonOf(at(6,21),32)).toBeGreaterThan(seasonOf(at(12,21),32)*1.2)
})
it('leaves out days with gaps in the daylight, and days that are not there',()=>{
 expect(pastOf(null)).toBeNull();expect(pastOf(day(at(6,1),100,50))).toBeNull();expect(pastOf(day(at(6,1),100))!.kwh).toBeCloseTo(100)
})
it('follows today as it goes: made already, and the rest in the light of it',()=>{
 const before=past([100,100,100,100]),noon=at(6,5)+12*3600
 const same=today(before,day(at(6,5),100,48),noon,32)!,weak=today(before,day(at(6,5),50,48),noon,32)!
 expect(same.made).toBeCloseTo(50);expect(same.kwh).toBeCloseTo(100,0)
 expect(weak.kwh).toBeGreaterThan(50);expect(weak.kwh).toBeLessThan(75)
 expect(today(before,day(at(6,5),100),at(6,6)-1,32)!.kwh).toBeCloseTo(100,0)
 // The record of a stopped station from another day is not today's.
 expect(today(before,day(at(6,4),100),noon,32)!.made).toBe(0)
})
it('says how far off it was, each day judged only by the days before it',()=>{
 const list=checks(past([100,100,100,100,200,100]),32)
 expect(list.map(c=>new Date(c.start*1000).getDate())).toEqual([6,5,4])
 expect(list[1]!.guess).toBeCloseTo(100,0);expect(missOf(list)).toBeGreaterThan(.25);expect(missOf(list.slice(0,2))).toBeNull()
})
it('takes the months of the calculation, or spreads the year',()=>{
 const spread=planOf({pvYearKwh:1200},32)!
 expect(spread.months.reduce((a,b)=>a+b,0)).toBeCloseTo(1200);expect(spread.months[5]!).toBeGreaterThan(spread.months[11]!)
 const own=planOf({pvYearKwh:1},32,Array.from({length:12},(_,i)=>({month:12-i,pvWh:(12-i)*31000})))!
 expect(own.exact).toBe(true);expect(plannedDay(own,at(1,5))).toBe(1);expect(planOf({},32)).toBeNull()
})
it('compares inverters by size and names the weak and the silent one',()=>{
 const rows=compareInverters([inverter('01',.4),inverter('02',.4),inverter('03',.2),inverter('04',0,100,'offline')],[day(at(6,1),100),null])
 expect(rows.map(r=>r.device.id)).toEqual(['01','02','03','04'])
 const weak=rows[2]!;expect(weak.off).toBeCloseTo(-.5);expect(weak.lost).toBeCloseTo(20);expect(judge(weak.off)).toBe('明显偏低')
 expect(rows[3]!.kwh).toBeNull();expect(compareInverters([inverter('01',1)],[])[0]!.kwh).toBeNull()
})
it('sets two stretches of time side by side, and the month before may be shorter',()=>{
 const [a,b]=spanOf('last',at(3,31))!
 expect([a.starts.length,b.starts.length]).toEqual([28,28]);expect(b.starts[0]).toBe(at(2,1));expect(spanOf('last',at(3,1))).toBeNull()
 expect(spanOf('two',at(3,1),[at(1,1),at(1,1)])).toBeNull()
 const [w]=spanOf('day',at(6,3))!,sum=sumSpan(w,[{start:at(6,2),days:new Map([[-1,day(at(6,2),100)]])}],[company()])
 expect([sum.days,Math.round(sum.pv),Math.round(sum.money!)]).toEqual([1,100,50])
})
it('exports one line a day, sums, inverters and plain words, and never a zero for a day without records',async()=>{
 const c=company(),rows=[{start:at(6,2),days:new Map([[-1,null]])},{start:at(6,1),days:new Map([[-1,day(at(6,1),100)]])}],want=new Set(['energy','inverter','power','income'] as const)
 const sheets=sheetsOf([c],rows,want,'day',at(6,3)),of=(name:string)=>sheets.find(s=>s.name===name)!
 expect(sheets.map(s=>s.name)).toEqual(['汇总','电量','逆变器','功率曲线','收益估算'])
 expect(of('电量').rows[0]!.slice(0,2)).toEqual(['2026-06-01',expect.closeTo(100)]);expect(of('电量').rows[1]!.slice(0,3)).toEqual(['2026-06-02',null,null])
 expect(of('逆变器').rows.map(r=>r[1])).toEqual([expect.closeTo(50),null,expect.closeTo(50),100,expect.closeTo(.5)]);expect(of('功率曲线').rows).toHaveLength(96)
 const hours=sheetsOf([c,company({plan:-2,name:'二号'})],rows,new Set(['energy'] as const),'hour',at(6,3)).find(s=>s.name==='电量')!
 expect(hours.head.slice(0,2)).toEqual(['时间','项目']);expect(hours.rows).toHaveLength(96);expect(hours.rows.reduce((s,r)=>s+(r[2] as number??0),0)).toBeCloseTo(100)
 expect(sheetsOf([c],rows,new Set(['energy'] as const),'month',at(6,3))[1]!.rows).toHaveLength(1)
 const book=XLSX.read(await (await exportFile(sheets,notesOf([c],rows,want,at(6,3)))).arrayBuffer(),{type:'array'})
 expect(book.SheetNames.at(-1)).toBe('说明');expect(book.Sheets['电量']!['B2']!.w).toBe('100.00');expect(book.Sheets['电量']!['B3']).toBeUndefined()
 expect(fileName('一/二',rows)).toBe('一二-运行数据-20260601至20260602.xlsx')
})
it('lets the examples try work orders and dates without an account',async()=>{
 const {project,port}=sampleCare(company()),before=(await port.orders(project.id)).orders
 expect(before.map(o=>[o.kind,o.state])).toEqual([['REPAIR','DOING'],['CLEAN','TODO'],['INSPECT','CONFIRMED']])
 const made=(await port.orders(project.id,'POST',undefined,{kind:'CLEAN',title:'清洗',plannedOn:null,assignedTo:'a',templateId:'t1'})).orders[0]!
 let record=await port.record(project.id,made.id)
 for(const s of record.steps)record=await port.change(project.id,'PUT','/steps/'+s.id,{answers:{},note:'',state:'DONE'})
 expect(record.order!.state).toBe('DONE')
 const u=await port.upkeep(project.id,'POST','/dates',{kind:'FILING',title:'备案',dueOn:'2030-01-01',daysBefore:30}),own=u.dates.find(d=>d.title==='备案')!
 expect((await port.upkeep(project.id,'PUT',`/dates/${own.id}/handled`,{handled:true})).dates.find(d=>d.id===own.id)!.handledOn).not.toBeNull()
 expect((await port.upkeep(project.id,'DELETE',`/dates/${own.id}`)).dates.some(d=>d.id===own.id)).toBe(false)
})
