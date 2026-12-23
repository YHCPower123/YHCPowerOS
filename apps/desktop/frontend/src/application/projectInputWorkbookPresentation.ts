import * as XLSX from 'xlsx';

const themes={
 title:{fill:'164A63',font:1,format:0},heading:{fill:'DCECF3',font:2,format:0},label:{fill:'EDF4F8',font:2,format:0},
 number:{format:4},heat:{format:3},rate:{format:164},simulated:{fill:'EDF1F5',format:4},simulatedRate:{fill:'EDF1F5',format:164},
 platform:{fill:'E1F0FA',format:4},platformRate:{fill:'E1F0FA',format:164},date:{format:165},time:{format:166},
 sharp:{fill:'FBE8DD',format:0},peak:{fill:'FFF2BF',format:0},flat:{fill:'E8F4E4',format:0},
 valley:{fill:'DDEFF9',format:0},deep:{fill:'E3E2F7',format:0},
} as const;
export type CellStyles=Record<string,keyof typeof themes>;
export interface ChartMonth {
 start:number;heatEnd:number;daySeries:{date:string;values:(number|null)[]}[];max:number;reference:{value:number;label:string}|null; min:number; colorScale:boolean;
}
const declaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const relationNs='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageNs='http://schemas.openxmlformats.org/package/2006/relationships';
const chartNs='http://schemas.openxmlformats.org/drawingml/2006/chart';
const drawingNs='http://schemas.openxmlformats.org/drawingml/2006/main';
const escape=(value:string)=>value.replace(/[&<>"']/gu,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
const relations=(targets:readonly [string,string][])=>declaration+
 `<Relationships xmlns="${packageNs}">${targets.map(([type,target],i)=>`<Relationship Id="rId${i+1}" Type="${relationNs}/${type}" Target="${target}"/>`).join('')}</Relationships>`;

function chart(sheet:string,month:ChartMonth,hours:string[]){
 const ref=(row:number)=>escape(`'${sheet}'!$P$${row}:$AM$${row}`);
 const categories=hours.map((time,i)=>`<c:pt idx="${i}"><c:v>${time}</c:v></c:pt>`).join('');
 const lines=month.daySeries.map(day=>({name:day.date,values:day.values}));
 const reference=month.reference;
 if(reference)lines.push({name:reference.label,values:hours.map(()=>reference.value)});
 const colors=['227597','5A9172','795D9C','BA7950','5B85BF','718328','BB5E6D','498C9E','9B7851','6774AA'];
 const series=lines.map(({name,values},i)=>{
  const isReference=i>=month.daySeries.length;
  const points=values.map((value,h)=>value===null?'':`<c:pt idx="${h}"><c:v>${value}</c:v></c:pt>`).join('');
  const color=isReference?'B9663B':colors[i%colors.length]!;
  const line=`<a:ln w="${isReference?19050:12700}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>${isReference?'<a:prstDash val="dash"/>':''}</a:ln>`;
  return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${escape(name)}</c:v></c:tx><c:spPr>${line}</c:spPr><c:marker><c:symbol val="none"/></c:marker><c:cat><c:strRef><c:f>${ref(month.start+2)}</c:f><c:strCache><c:ptCount val="24"/>${categories}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${ref(month.start+3+i)}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="24"/>${points}</c:numCache></c:numRef></c:val></c:ser>`;
 }).join('');
 return declaration+`<c:chartSpace xmlns:c="${chartNs}" xmlns:a="${drawingNs}"><c:chart><c:plotArea><c:layout/><c:lineChart><c:grouping val="standard"/>${series}<c:marker val="0"/><c:axId val="10"/><c:axId val="20"/></c:lineChart><c:catAx><c:axId val="10"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="20"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:tickLblSkip val="3"/></c:catAx><c:valAx><c:axId val="20"/><c:scaling><c:orientation val="minMax"/>${month.min<0?"":'<c:min val="0"/>'}</c:scaling><c:axPos val="l"/><c:majorGridlines/><c:crossAx val="10"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}
function drawing(months:readonly ChartMonth[]){
 const anchor=(col:number,row:number)=>`<xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff>`;
 const frames=months.map(({start,heatEnd},i)=>`<xdr:twoCellAnchor><xdr:from>${anchor(0,start+1)}</xdr:from><xdr:to>${anchor(13,heatEnd)}</xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i+1}" name="月度曲线 ${i+1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${chartNs}"><c:chart xmlns:c="${chartNs}" xmlns:r="${relationNs}" r:id="rId${i+1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`);
 return declaration+`<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="${drawingNs}">${frames.join('')}</xdr:wsDr>`;
}
function extendStyles(source:string){
 const append=(name:string,entries:string[])=>{
  const re=new RegExp('<'+name+' count="(\\d+)">([\\s\\S]*?)</'+name+'>');
  const base=Number(source.match(re)?.[1]);
  if(!Number.isFinite(base))throw Error('工作簿样式结构不完整。');
  source=source.replace(re,(_,count,content)=>`<${name} count="${Number(count)+entries.length}">${content}${entries.join('')}</${name}>`);
  return base;
 };
 const formats=[['164','0.0000'],['165','yyyy-mm-dd'],['166','hh:mm']];
 const custom=formats.map(([id,format])=>`<numFmt numFmtId="${id}" formatCode="${format}"/>`);
 if(source.includes('<numFmts count='))append('numFmts',custom);
 else source=source.replace('<fonts',`<numFmts count="${custom.length}">${custom.join('')}</numFmts><fonts`);
 const fontBase=append('fonts',[
  '<font><b/><sz val="12"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font>',
  '<font><b/><sz val="11"/><color rgb="FF17394F"/><name val="Microsoft YaHei"/></font>',
 ]);
 const records=Object.entries(themes);
 const fills=[...new Set(records.flatMap(([,theme])=>'fill' in theme?[theme.fill]:[]))];
 const fillBase=append('fills',fills.map(color=>`<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`));
 const styleBase=append('cellXfs',records.map(([,theme])=>{
  const fill='fill' in theme?fillBase+fills.indexOf(theme.fill):0,font='font' in theme?fontBase+theme.font-1:0;
  return `<xf numFmtId="${theme.format}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>`;
 }));
 return {source,ids:new Map(records.map(([name],i)=>[name,styleBase+i]))};
}
export function addWorkbookPresentation(raw:Uint8Array,sheets:readonly CellStyles[],plots:readonly {sheet:number;name:string;months:readonly ChartMonth[]}[],hours:string[],hourlySheet:number){
 const zip=XLSX.CFB.read(raw,{type:'array'}),encoder=new TextEncoder(),decoder=new TextDecoder();
 const put=(path:string,source:string)=>XLSX.CFB.utils.cfb_add(zip,path,encoder.encode(source));
 const get=(path:string)=>decoder.decode(XLSX.CFB.find(zip,path).content);
 const formatted=extendStyles(get('/xl/styles.xml'));
 put('/xl/styles.xml',formatted.source);
 sheets.forEach((styles,i)=>{
  const path=`/xl/worksheets/sheet${i+1}.xml`;
  let contents=get(path).replace(/<c r="([A-Z]+\d+)"([^>]*?)(\/?)>/gu,(cell,key:string,attrs:string,slash:string)=>{
   const style=styles[key];
   return style?`<c r="${key}"${attrs.replace(/ s="\d+"/u,'')} s="${formatted.ids.get(style)}"${slash}>`:cell;
  });
  if(i===hourlySheet)contents=contents.replace(/<sheetView([^>]*?)\/>/u,'<sheetView$1><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView>');
  if(i===0||i===1)contents=contents.replace('<sheetView ','<sheetView zoomScale="90" ');
  const plot=plots.find(item=>item.sheet===i);
  if(plot){
   const scales=plot.months.filter(month=>month.colorScale).map((month,j)=>`<conditionalFormatting sqref="P${month.start+3}:AM${month.heatEnd}"><cfRule type="colorScale" priority="${j+1}"><colorScale><cfvo type="num" val="0"/><cfvo type="num" val="${month.max/2}"/><cfvo type="num" val="${month.max}"/><color rgb="FF2F9E44"/><color rgb="FFF2CF4A"/><color rgb="FFE4443A"/></colorScale></cfRule></conditionalFormatting>`).join('');
   contents=contents.replace('<sheetView ','<sheetView zoomScale="80" ').replace('</mergeCells>','</mergeCells>'+scales)
    .replace('</worksheet>',`<drawing xmlns:r="${relationNs}" r:id="rId1"/></worksheet>`);
  }
  put(path,contents);
 });
 const specs:string[]=[];
 let chartNumber=0;
 plots.forEach(({sheet,name,months},i)=>{
  const stem='drawing'+(i+1), drawingPath='/xl/drawings/'+stem+'.xml';
  put(`/xl/worksheets/_rels/sheet${sheet+1}.xml.rels`,relations([['drawing',`../drawings/${stem}.xml`]]));
  put(drawingPath,drawing(months));
  specs.push(`<Override PartName="${drawingPath}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
  const targets: [string,string][]=[];
  for(const month of months){
   const filename='chart'+(++chartNumber)+'.xml',path='/xl/charts/'+filename;
   put(path,chart(name,month,hours));
   targets.push(['chart','../charts/'+filename]);
   specs.push(`<Override PartName="${path}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
  }
  put('/xl/drawings/_rels/'+stem+'.xml.rels',relations(targets));
 });
 put('/[Content_Types].xml',get('/[Content_Types].xml').replace('</Types>',specs.join('')+'</Types>'));
 return new Uint8Array(XLSX.CFB.write(zip,{fileType:'zip',type:'array',compression:true}));
}
