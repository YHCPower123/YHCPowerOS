import {expect,it} from 'vitest'
import {boardOf,boardsOf,keepPage,menuOf,pageName,type Facts} from './energyMenu'
import {balanceOf,companyOf,dayOf,totalsOf} from './energyScope'
import {emptyBook,sampleKeys,samplesOf} from './campusDirectory'
import {dayStart,learnSamples,sampleDevices,type Day} from './operations'
import type {Listing,Summary} from './projectState'
const facts=(f:Partial<Facts>):Facts=>({level:'company',sample:false,load:true,kinds:['pv','bat','ev'],more:[],strings:true,clusters:true,stream:true,...f})
const pages=(f:Facts)=>menuOf(f).flatMap(s=>s.pages.map(([id])=>id))
// Made-up equipment: the real one comes with the curves and is not in the repository.
const none={pv:[],storage:[],piles:[],guns:0,gunKw:0,inverters:[],prices:{},plant:{}}
//           grid pv storage(+out) soc charger wind water cool heat gas
const station=(n:number,row:number[]):Listing=>({siteKey:sampleKeys[n]!,name:'示例',park:'示范',plan:-n-1,streamPlan:-n-11,state:'running',cloudProject:true,period:1,frames:[],labels:['一'],live:{at:1000,ref:1,rows:[row]}} as unknown as Listing)
learnSamples([{...station(3,[]),spec:{...none,pv:[1000],kwp:[1,1],inverters:[1,1],plant:{pvKw:1000}}}])
const company=(n:number,row:number[])=>{const s=station(n,row),org=samplesOf(emptyBook(),[s]).companies[0]!,list=sampleDevices(org,s);return companyOf(org,s,{list,issues:[]} as unknown as Summary)}
const tick=(at:number,pv:number|null)=>({at,grid:10,pv,battery:0,ev:0})
const day=(curve:Day['curve'],pv=5):Day=>({start:dayStart(1000),covered:0,meters:[],curves:[],curve,total:{grid:10,pv,charge:0,discharge:0,ev:0}} as unknown as Day)

it('gives every level its own columns and leaves out what is not there',()=>{
 expect(pages(facts({level:'all'}))).toEqual(['overview','sites','forecast','analysis','alarm','care','income','usage','carbon','export','ledger'])
 expect(pages(facts({}))).toEqual(expect.arrayContaining(['load','meter','inverter','string','cabinet','cluster','charger','price','footprint','accounting','history','devices','setup']))
 const plant=pages(facts({load:false,kinds:['pv'],strings:false}))
 expect(plant).toEqual(expect.arrayContaining(['inverter','usage']))
 for(const id of ['load','carbon','string','cabinet','charger','footprint'])expect(plant).not.toContain(id)
 // Solar that is planned but not connected has a forecast, and no inverters to look at.
 const planned=pages(facts({kinds:[],solar:true,strings:false}))
 expect(planned).toEqual(expect.arrayContaining(['forecast','analysis','review','orders','upkeep','export']))
 expect(planned).not.toContain('inverter')
 expect(pages(facts({kinds:['bat']}))).not.toContain('forecast')
 expect(pages(facts({sample:true}))).not.toContain('review')
 // The example park cannot be changed, so there is nothing to set.
 expect(pages(facts({level:'park',sample:true}))).not.toContain('setup')
 for(const f of [facts({}),facts({level:'all'}),facts({load:false,kinds:['bat']})])for(const id of pages(f))expect(pageName(id,f)).not.toBe('')
})
it('has one big screen for each kind and one for all, but a single one for a station of one kind',()=>{
 expect(boardsOf(facts({})).map(([id])=>id)).toEqual(['screen','screen-pv','screen-bat','screen-ev'])
 const one=facts({load:false,kinds:['bat']})
 expect([boardsOf(one),boardOf('screen',one)]).toEqual([[],'bat'])
 expect(keepPage('screen-pv',facts({}))).toBe('screen-pv')
 expect([keepPage('screen-pv',one),keepPage('load',one),keepPage('cabinet',one)]).toEqual(['screen','screen','cabinet'])
})
it('lets power flow out of a station without a factory, and never sets one project off against another',()=>{
 const factory=company(0,[120,200,-60,62,14,3,40,0,0,8]),solar=company(3,[0,300,0,0,0,0,0,0,0,0])
 expect([solar.hasLoad,solar.load,solar.row.grid]).toEqual([false,null,-300])
 const t=totalsOf([factory,solar])
 expect([t.load,t.buy,t.sell]).toEqual([246,120,300])
 const {from,to}=balanceOf(t),sum=(l:[string,string,number][])=>l.reduce((s,x)=>s+x[2],0)
 expect(sum(from)).toBeCloseTo(sum(to))
})
it('leaves a hole in the sum where one project has none of its readings',()=>{
 const a=company(0,[1,1,0,50,0,0,0,0,0,0]),start=dayStart(1000)
 const sum=dayOf([{company:a,day:day([tick(start,1),tick(start+900,2),tick(start+1800,3)])},{company:{...a,plan:-9},day:day([tick(start,1),tick(start+1800,3)])}])!
 expect(sum.curve.map(t=>t.pv)).toEqual([2,null,6])
 expect([sum.total.pv,sum.partial]).toEqual([10,false])
 expect(dayOf([{company:a,day:null}])).toBeNull()
 expect(dayOf([{company:a,day:null},{company:a,day:day([tick(start,1)])}])!.partial).toBe(true)
})
