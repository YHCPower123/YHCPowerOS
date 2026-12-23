// A wall clock, not the browser's timezone. 96 slots/day, no invented gaps.
function timeOf(x,row) {
  const s=String(x??'').trim()
  const m=/^(\d{4})[-/](\d\d?)[-/](\d\d?)[ T](\d\d?):(\d\d)(?::00)?$/.exec(s)
  if(!m) throw Error('第 '+row+' 行时间无效，请用 2024-07-01 08:15')
  const [y,mo,d,h,mi]=m.slice(1).map(Number)
  const t=Date.UTC(y,mo-1,d,h,mi)
  const a=new Date(t)
  if(mi%15||mi>=60||h>=24||y<1990||y>2100||a.getUTCDate()!==d||a.getUTCMonth()!==mo-1)
    throw Error('第 '+row+' 行不是有效的 15 分钟整刻')
  return t
}
export const labelTime=t=>new Date(t).toISOString().slice(0,16).replace('T',' ')
const scale=10n**12n
function decimal(raw,r,c){
  const s=String(raw??'').trim()
  if(!/^\d{1,16}(?:\.\d{1,12})?$/.test(s))throw Error('第 '+r+' 行第 '+(c+1)+' 列缺读数或格式有误')
  const [a,b='']=s.split('.')
  return BigInt(a)*scale+BigInt(b.padEnd(12,'0'))
}

// Daily files must state all 96 labels explicitly. Never assume a missing midnight.
export function unfold(rows,stamp){
 if(rows[0]?.length!==97)throw Error('横表需首列日期，后接 96 个按时间顺序排列的整刻')
 const end=stamp==='end'
 const header=rows[0].slice(1).map((h,i)=>{
   let s=String(h).trim()
   if(/^1899-12-3[01] /.test(s))s=s.slice(-5)
   const min=(i+Number(end))*15
   const expected=String(Math.floor(min/60)).padStart(2,'0')+':'+String(min%60).padStart(2,'0')
   if(s.length===4)s='0'+s
   if(s!==expected&&!(end&&i===95&&s==='00:00'))throw Error('第 '+(i+2)+' 列应为 '+expected+'，请核对起点或终点')
   return min
 })
 const flat=[['时间','负荷']]
 rows.slice(1).forEach((row,i)=>{
   const day=String(row[0]).replace(/[ T]00:00(?::00)?$/,'')
   const t=timeOf(day+' 00:00',i+2)
   for(const [j,min] of header.entries()){
     if(!String(row[j+1]??'').trim())throw Error('原表第 '+(i+2)+' 行第 '+(j+2)+' 列缺测')
     flat.push([labelTime(t+60000*min),row[j+1]])
   }
 })
 return flat
}

export function preview(rows,time,cols,kind,stamp){
  if(!cols.length||cols.length>16||new Set([time,...cols]).size!==cols.length+1)throw Error('请选择 1 至 16 列互不重复的负荷')
  if(!(kind==='counter'?stamp==='reading':['kw','kwh'].includes(kind)&&['start','end'].includes(stamp)))throw Error('请选择读数类型和时间口径')
  const series=cols.map(()=>({data:[],peak:0,min:Infinity,kwh:0}))
  let last,prev,start
  const lines=[]
  for(let n=1;n<rows.length;n++){
    const row=rows[n],t=timeOf(row[time],n+1)
    if(last!==undefined&&last+900000!==t)throw Error('第 '+(n+1)+' 行有缺测、重复或乱序，应为 '+labelTime(last+900000))
    last=t
    const vals=cols.map(c=>decimal(row[c],n+1,c))
    lines.push([labelTime(t),...cols.map(c=>String(row[c]).trim())].join(','))
    if(kind==='counter'&&!prev){prev=vals;continue}
    const begin=t-(stamp==='start'?0:900000)
    if(begin<Date.UTC(1990,0,1)||begin>=Date.UTC(2100,0,1)||series[0].data.length>=35136)throw Error('每个计量点最多 366 天，年份限 1990 至 2099')
    if(start===undefined)start=begin
    vals.forEach((v,j)=>{
      const value=(kind==='counter'?v-prev[j]:v)*(kind==='kw'?1n:4n)
      if(value<0||value>1000000n*scale)throw Error('第 '+(n+1)+' 行第 '+(cols[j]+1)+' 列表底回退或越界')
      const kw=Number(value)/1e12
      const s=series[j];s.data.push(kw);s.peak=Math.max(s.peak,kw);s.min=Math.min(s.min,kw);s.kwh+=kw/4
    })
    prev=vals
  }
  const count=series[0].data.length
  if(count<2)throw Error('至少需要两个完整的 15 分钟区间')
  return {series,count,start:labelTime(start),end:labelTime(start+count*900000),csv:lines.join('\n')}
}
