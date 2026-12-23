export const periods=[1,5,15,30,60,300,900,1800,3600]
export const duration=(v:number)=>v===3600?'1 小时':v>=60?v/60+' 分钟':v+' 秒'
export type Live={at:number;ref:number;rows:number[][];tail?:{at:number;rows:number[][]}[]}
export type Tick={t:number;values:number[][]}
export const groups=[
 {name:'电网购电',color:'#59dfc5',unit:'kW',caption:'功率'},
 {name:'光伏发电',color:'#ffc06d',unit:'kW',caption:'出力'},
 {name:'储能',color:'#75b5ff',unit:'kW',caption:'充放电'},
 {name:'荷电状态',color:'#75b5ff',unit:'%',caption:'荷电状态'},
 {name:'充电桩',color:'#b49dff',unit:'kW',caption:'充电功率'},
 {name:'生产用水',color:'#47ccff',unit:'m³/h',caption:'流量'},
 {name:'压缩空气',color:'#7cdeab',unit:'Nm³/h',caption:'流量'},
 {name:'空压机',color:'#7cdeab',unit:'kW',caption:'功率'},
 {name:'工艺用电',color:'#ecaa70',unit:'kW',caption:'功率'},
 {name:'工艺用碳',color:'#ff9a9a',unit:'kgCO₂/h',caption:'排放速率'},
] as const
export function points(data:Tick[],index:number,key:number){
 const end=data.at(-1)?.t??0,cols=data.map(r=>({t:r.t,v:r.values[index]?.[key]}))
 const values=cols.flatMap(c=>c.v!=null?[c.v]:[])
 const hi=Math.max(...values),lo=Math.min(...values)
 const bottom=lo===hi?lo-1:lo,top=lo===hi?hi+1:hi
 const x=(t:number)=>(t-end+89)*300/89
 const y=(v:number)=>31-28*(v-bottom)/(top-bottom)
 const path=cols.map((c,i)=>c.v==null?'':(i&&cols[i-1]!.v!=null&&cols[i-1]!.t===c.t-1?'L':'M')+x(c.t).toFixed(1)+' '+y(c.v).toFixed(1)).join(' ')
 return {path,lo,hi,last:cols.at(-1)?.v,cy:values.length?y(values.at(-1)!):17}
}
