import {AlignmentType,BorderStyle,Document,Footer,HeadingLevel,ImageRun,Packer,PageNumber,Paragraph,Table,TableCell,TableLayoutType,TableRow,TextRun,WidthType} from 'docx';
import {productName} from '../../application/desktopBrand';
import {type FootprintReport,numberText as n} from './footprintReport';
import {footprintPdf,contributionGraph,subhead,summaryRows,reportHeadings,stageTitle,methodology,quantityText,emissionUnit} from './footprintPages';

const navy='12374D',teal='007966',muted='456074';
const font={ascii:'Arial',hAnsi:'Arial',eastAsia:'Microsoft YaHei',cs:'Arial'};
function line(text:string,size=21,color=navy,bold=false,after=95,start=false){
 return new Paragraph({pageBreakBefore:start,keepNext:bold,spacing:{before:0,after,line:315},
  ...(size>=34?{heading:HeadingLevel.HEADING_1}:size>=25?{heading:HeadingLevel.HEADING_2}:{}),
  children:[new TextRun({font,text,size,color,bold})]});
}
function table(labels:string[],rows:string[][]){
 const columns=labels.length===5?[2310,1910,1880,2140,1880]:[2740,2410,2510,2460];
 const edge={style:BorderStyle.NONE,size:0,color:'FFFFFF'};
 const divider={style:BorderStyle.SINGLE,size:4,color:'DAE7E9'};
 return new Table({columnWidths:columns,width:{size:10120,type:WidthType.DXA},layout:TableLayoutType.FIXED,
  margins:{top:86,bottom:86,left:85,right:85},borders:{top:edge,bottom:divider,left:edge,right:edge,insideVertical:edge,insideHorizontal:divider},
  rows:[labels,...rows].map((cells,i)=>new TableRow({tableHeader:i===0,cantSplit:true,
   children:cells.map((text,k)=>new TableCell({width:{size:columns[k]!,type:WidthType.DXA},shading:{fill:!i?'163E55':i%2?'F0F6F7':'FFFFFF'},
    children:[new Paragraph({alignment:k?AlignmentType.RIGHT:AlignmentType.LEFT,spacing:{before:0,after:0,line:274},
      children:[new TextRun({font,text,color:!i?'FFFFFF':k===cells.length-1?teal:navy,bold:i===0||k===cells.length-1,size:19})]})]}))}))});
}
async function editable(r:FootprintReport){
 const content:(Paragraph|Table)[]=[];
 const header=(title:string,first=false)=>{
  content.push(line(productName()+'     /     能碳管理                                        生产分析     ·     本机样本',19,teal,true,140,!first),
    line(title,36,navy,true,120),line(r.company+'   /   '+r.product,24,navy,true,45),
    line(subhead(r),19,muted,false,170));
 };
 header('产品全生命周期碳足迹分析报告',true);
 content.push(line(n(r.intensity)+' '+emissionUnit(r)+'/'+r.unit+'     ·     本批 '+n(r.total,5)+' '+emissionUnit(r),30,teal,true,95),
  line(quantityText(r),21,navy,false,130),
  new Paragraph({spacing:{after:110,before:0},children:[new ImageRun({type:'png',data:await contributionGraph(r),transformation:{width:650,height:88},
    altText:{title:'五环节排放占比',description:'图下方按环节列出了排放量和占比',name:'排放贡献'}})]}),
  table(reportHeadings(r),summaryRows(r)),line(' ',8,navy,false,50),line('排放分析',26,teal,true,55),
  line(r.finding),line(r.scope+'。'+methodology(r),19,muted),line(r.note,19,muted));
 for(const [i,s] of r.sections.entries()){
  if(i===0||i===3)header(i===0?'原材料、运输与生产工艺':'使用情景与报废回收');
  content.push(line(stageTitle(r,i),25,teal,true,65),line(s.method,20,muted,false,100),table(s.columns,s.rows),line(' ',6,navy,false,30));
 }
 content.push(line('核算边界与数据质量',25,teal,true),line(r.scope+'。'+methodology(r)),line(r.note),line(r.quality||'五个环节均按所选时段末道合格产量归属。未跨过断采点或工艺配置切换点。',20,muted));
 const doc=new Document({title:'产品全生命周期碳足迹分析报告',creator:productName(),styles:{default:{document:{run:{font,size:21,color:navy}}}},
  sections:[{properties:{page:{size:{width:11906,height:16838},margin:{left:893,right:893,top:940,bottom:990,footer:490,header:490}}},
    footers:{default:new Footer({children:[new Paragraph({alignment:AlignmentType.RIGHT,children:[
     new TextRun({font,color:muted,size:17,children:['产品碳足迹     /     估算分析     ·     未经核证                         ',PageNumber.CURRENT,'  /  ',PageNumber.TOTAL_PAGES]})]})]})},
    children:content}]});
 return Packer.toBlob(doc);
}
export async function footprintFile(r:FootprintReport,kind:'pdf'|'docx'){
 const file=await (kind==='pdf'?footprintPdf(r):editable(r));
 if(!file.size||file.size>64*1024*1024)throw Error('文件长度异常');
 return file;
}
