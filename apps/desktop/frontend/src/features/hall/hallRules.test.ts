import {expect,it} from 'vitest'
import {csvCell,mandateActive,matchOf,rangeText,shareProblem,splitFen,toDistribute} from './hallRules'
import {listings,parties} from './hallSamples'
const h=(...shares:number[])=>shares.map((share,i)=>({id:String(i),name:String(i),share}))
it('gives out every 分 exactly once, largest remainder first',()=>{
 expect(splitFen(100,h(33.33,33.33,33.34))).toEqual([33,33,34])
 expect(splitFen(1,h(50,50))).toEqual([1,0])
 expect(splitFen(0,h(60,40))).toEqual([0,0])
 for(const fen of [1,7,3474471,99999999999])for(const list of [h(60,30,10),h(14.29,28.57,57.14)])expect(splitFen(fen,list).reduce((a,b)=>a+b,0)).toBe(fen)
})
it('takes shares only when they come to exactly 100',()=>{
 expect(shareProblem(h(33.33,33.33,33.34))).toBe('')
 expect(shareProblem(h(60,30))).toContain('90%')
 expect(shareProblem(h(100,0))).not.toBe('');expect(shareProblem(h(50.001,49.999))).not.toBe('');expect(shareProblem([])).not.toBe('')
})
it('pays nothing in a month of loss',()=>expect(toDistribute({incomes:[{id:'a',name:'',fen:100,note:''}],costs:[{id:'b',name:'',fen:250,note:''}]})).toEqual({earned:100,spent:250,left:-150,payable:0}))
it('gives a mandate its rights only inside its period and while accepted',()=>{
 const m={party:'o1',from:'2026-01-01',to:'2026-12-31',scopes:['a'],state:'ACTIVE'} as const
 expect(mandateActive(m,'2026-12-31')).toBe(true);expect(mandateActive(m,'2027-01-01')).toBe(false);expect(mandateActive(m,'2025-12-31')).toBe(false)
 expect(mandateActive({...m,state:'REVOKED'},'2026-06-01')).toBe(false);expect(mandateActive({...m,state:'ASKED'},'2026-06-01')).toBe(false)
})
it('shows a range instead of the size and names what does not fit',()=>{
 expect(rangeText(1200)).toBe('1000 kW 到 3000 kW');expect(rangeText(100)).toBe('500 kW 以下');expect(rangeText(400000)).toBe('30 万 kW 以上')
 const big=parties.find(p=>p.id==='i3')!,small=listings.find(l=>l.id==='p1')!
 expect(matchOf(big,small).checks.filter(c=>!c.ok).map(c=>c.text)).toEqual(['规模：50 兆瓦 到 500 兆瓦'])
})
it('marks every sample as invented',()=>{for(const x of [...parties,...listings])expect(x.name).toMatch(/^示例/u)})
it('never hands a formula to a spreadsheet',()=>{expect(csvCell('=1+1')).toBe(`"'=1+1"`);expect(csvCell('-4,800.00')).toBe('"-4,800.00"')})
