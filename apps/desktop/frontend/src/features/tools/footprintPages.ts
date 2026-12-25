import {productName} from '../../application/desktopBrand';
import {type FootprintReport as Report,numberText as n} from './footprintReport';
export const headings=['核算环节','本批 kg CO₂','单位 kg CO₂','排放占比'];
export const summaryRows=(r:Report)=>r.parts.map(x=>[x.name,n(x.kg,5),n(x.each),n(x.percent,1)+'%']);
export const emissionUnit=(r:Report)=>r.enterpriseDemo?'kg CO₂e':'kg CO₂';
export const reportHeadings=(r:Report)=>headings.map(h=>h.replace('kg CO₂',emissionUnit(r)));
export const quantityText=(r:Report)=>r.enterpriseDemo?'演示估算产量 '+n(r.quantity)+' '+r.unit+'（未接入成品计数）':'合格产量 '+n(r.quantity)+' '+r.unit+'，末道计量点 '+r.meter+'。'+r.comparison;
export const subhead=(r:Report)=>(r.selection||r.period)+'（本机时间）   /   '+r.count+' 帧   /   '+r.covered+' 秒';
export const methodNote='本批排放为五环节排放之和，除以末道合格产量得到单位足迹。分项按显示精度舍入。';
export const methodology=(r:Report)=>r.enterpriseDemo?methodNote.replace('末道合格产量','演示估算产量'):methodNote;
export const stageTitle=(r:Report,i:number)=>r.sections[i]!.title+'     ·     '+n(r.parts[i]!.kg,5)+' '+emissionUnit(r);
const navy='#12374D',teal='#007966',muted='#456074',white='#ffffff';
function surface(w:number,h:number){
 const c=document.createElement('canvas');c.width=w*2;c.height=h*2;
 const g=c.getContext('2d');if(!g)throw Error('无法创建画布');
 g.scale(2,2);g.fillStyle=white;g.fillRect(0,0,w,h);g.textBaseline='top';
 return g;
}
function encode(g:CanvasRenderingContext2D,format:string){
 return new Promise<Blob>((res,rej)=>g.canvas.toBlob(blob=>blob&&blob.type===format?res(blob):rej(Error('无法生成页面')),format,.95));
}
function style(g:CanvasRenderingContext2D,size:number,bold=false){
 g.font=(bold?'bold ':'')+size+'px Arial, "Microsoft YaHei", sans-serif';
}
function graph(g:CanvasRenderingContext2D,r:Report,x:number,y:number,w:number){
 let pos=x;
 for(const [j,s] of r.parts.entries()){
  const len=w*s.percent/100;g.fillStyle=s.color;g.fillRect(pos,y,len,20);pos+=len;
  const left=x+j*w/5;
  g.fillRect(left,y+37,9,9);style(g,14,true);g.fillStyle=navy;g.fillText(s.name,left+14,y+34);
  style(g,16);g.fillStyle=muted;g.fillText(n(s.percent,1)+'%',left+14,y+58);
 }
}
export async function contributionGraph(r:Report){
 const g=surface(650,88);graph(g,r,0,2,650);
 return new Uint8Array(await (await encode(g,'image/png')).arrayBuffer());
}
// A4, two physical pixels per drawing unit. Same offline JPEG page convention as proposal exports.
async function pdfPages(r:Report,write:(page:Blob)=>void){
 const w=794,h=1123,x=60,width=w-2*x,limit=1030;
 let page=0,g=surface(w,h),y=0,title='';
 const box=(x:number,y:number,w:number,h:number,color:string)=>{g.fillStyle=color;g.fillRect(x,y,w,h)};
 function text(s:string,x:number,y:number,size=15,ink=navy,bold=false){
  style(g,size,bold);g.fillStyle=ink;g.fillText(s,x,y);
 }
 function wrap(s:string,max:number,size:number,bold=false){
  style(g,size,bold);let line='';const lines:string[]=[];
  for(const ch of Array.from(s)){
   if(line&&g.measureText(line+ch).width>max){lines.push(line);line=''}
   line+=ch;
  }
  lines.push(line);return lines;
 }
 function paragraph(s:string,size=15,color=muted,bold=false,after=12){
  for(const entry of wrap(s,width,size,bold)){
   text(entry,x,y,size,color,bold);y+=Math.ceil(size*1.55);
  }
  y+=after;
 }
 function head(label:string){
  title=label;page++;
  box(x,43,width,3,teal);text(productName()+'     /     能碳管理',x,62,16,teal,true);
  text('生产分析    ·    本机样本',w-235,62,15,muted);
  y=109;paragraph(label,30,navy,true,3);paragraph(r.company+'   /   '+r.product,18,navy,true,4);
  paragraph(subhead(r),14,muted,false,12);
 }
 async function finish(){
  box(x,1053,width,1,'#bdd5dd');text('产品碳足迹     /     估算分析     ·     未经核证',x,1069,13,muted);
  text('第 '+page+' 页',w-126,1069,13,muted);
  write(await encode(g,'image/jpeg'));g.canvas.width=0;g.canvas.height=0;
 }
 async function next(label:string){await finish();g=surface(w,h);head(label)}
 async function guard(need:number){if(y+need>limit)await next(title)}
 async function table(columns:string[],rows:string[][],label:string){
  const widths=columns.length===5?[147,136,124,151,116]:[172,169,174,159];
  function layout(cells:string[],header=false){
   const lines=cells.map((s,i)=>wrap(s,widths[i]!-18,14,header||i===cells.length-1));
   const height=Math.max(...lines.map(l=>l.length))*21+12;
   return {height,paint:(bg:string)=>{
    box(x,y,width,height,bg);let left=x;
    lines.forEach((row,i)=>{
     const bold=header||i===cells.length-1;style(g,14,bold);
     row.forEach((line,j)=>text(line,i?left+widths[i]!-10-g.measureText(line).width:left+9,y+7+21*j,14,header?white:bold?teal:navy,bold));
     left+=widths[i]!;
    });
    y+=height;box(x,y-1,width,1,'#d6e5e9');
   }};
  }
  const header=layout(columns,true);header.paint(navy);
  for(const [i,row] of rows.entries()){
   const unit=layout(row);
   if(y+unit.height>limit){await next(title);paragraph(label+'（续）',18,teal,true);header.paint(navy)}
   unit.paint(i%2?white:'#eff6f7');
  }
  y+=19;
 }
 head('产品全生命周期碳足迹分析报告');
 box(x,y,width,89,'#e7f6f2');
 text('单位碳足迹',x+18,y+14,14,teal,true);
 text(n(r.intensity)+' '+emissionUnit(r)+'/'+r.unit,x+18,y+41,22,teal,true);
 text('本批合计',x+388,y+14,14,navy,true);
 text(n(r.total,5)+' '+emissionUnit(r),x+388,y+41,22,navy,true);
 y+=107;paragraph(quantityText(r),15,navy);
 graph(g,r,x,y+7,width);y+=110;
 await table(reportHeadings(r),summaryRows(r),'排放构成');
 await guard(160);paragraph('排放分析',20,teal,true,6);paragraph(r.finding,16,navy);
 await guard(145);paragraph(r.scope+'。'+methodology(r));paragraph(r.note);
 for(const [i,s] of r.sections.entries()){
  if(i===0||i===3)await next(i===0?'原材料、运输与生产工艺':'使用情景与报废回收');
  await guard(222);
  paragraph(stageTitle(r,i),19,teal,true,7);paragraph(s.method,14,muted,false,10);
  await table(s.columns,s.rows,s.title);
 }
 await guard(240);
 paragraph('核算边界与数据质量',20,teal,true,8);paragraph(r.scope+'。'+methodology(r));paragraph(r.note);
 paragraph(r.quality||'五个环节均按所选时段末道合格产量归属。未跨过断采点或工艺配置切换点。');
 await finish();
}
export async function footprintPdf(r:Report){
 const pages:Blob[]=[];
 await pdfPages(r,p=>pages.push(p));
 const parts:BlobPart[]=[],offsets=[0];let pos=0;
 const append=(s:string|Blob)=>{parts.push(s);pos+=typeof s==='string'?s.length:s.size};
 const obj=(k:number,s:string,b?:Blob)=>{
  offsets[k]=pos;append(k+' 0 obj\n'+s+'\n');
  if(b){append('stream\n');append(b);append('\nendstream\n')}
  append('endobj\n');
 };
 append('%PDF-1.4\n');obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
 obj(2,'<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>');
 const stream=new Blob(['q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n']);
 pages.forEach((b,i)=>{
  const id=3+i*3;
  obj(id,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R >>');
  obj(id+1,'<< /Type /XObject /Subtype /Image /Width 1588 /Height 2246 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+b.size+' >>',b);
  obj(id+2,'<< /Length '+stream.size+' >>',stream);
 });
 const xref=pos;
 append('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
 for(const off of offsets.slice(1))append(String(off).padStart(10,'0')+' 00000 n \n');
 append('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
 return new Blob(parts,{type:'application/pdf'});
}
