import { expect, it, vi } from 'vitest';
import { paginateProposal, proposalPageText } from '../../../../../../packages/ui-components/src/proposal-preview/proposalPagination';
import { proposalMonthlyTable } from '../../../../../../packages/ui-components/src/proposal-preview/proposalEditorial';
import { renderProposalHtml, renderProposalPdfPreviewPages, proposalChartImage, type ProposalDocument } from './proposalRender';

it('compares the PV module, inverter and storage on one customer page without internal filler', () => {
  const document:ProposalDocument={title:'客户光储方案',versionLabel:'资方口径',sections:[{title:'设备选型与装机配置',equipment:[
    {name:'光伏组件',brand:'品牌',model:'P650',specification:'额定功率 650 Wp',quantity:'—',totalPower:'724.1 kWp',totalCapacity:'',investmentPrice:'2.1 元/Wp'},
    {name:'光伏逆变器',brand:'品牌',model:'I100',specification:'额定功率 100 kW',quantity:'7 台',totalPower:'700 kW',totalCapacity:'',investmentPrice:''},
    {name:'储能柜',brand:'品牌',model:'S233',specification:'额定能量 233 kWh · 额定功率 105 kW',quantity:'—',totalPower:'105 kW',totalCapacity:'233 kWh',investmentPrice:'0.9 元/Wh'},
  ]}]};
  const pages=paginateProposal(document).filter(page=>page.title==='设备选型与装机配置');
  expect(pages).toHaveLength(1);
  expect(proposalPageText(pages[0]!)).toMatch(/P650[\s\S]*I100[\s\S]*S233/);
  expect(proposalPageText(pages[0]!)).not.toMatch(/本机图库|归档版本|不适用|待补|已核验/);
});

it('maps cross-year cells to month-only columns and centers complete wide signed values without wrapping', () => {
  const table={columns:['月份','储能平均充电价格（元/kWh）','储能放电收益（元）'],rows:Array.from({length:12},(_,i)=>[
    i<1?'2026-12':`2027-${String(i).padStart(2,'0')}`, i===0?'0.0000':'-0.123456', i===0?'-1,234,567.89':`${i},234.5678`,
  ])};
  const before=JSON.stringify(table),matrix=proposalMonthlyTable(table)!;
  expect(matrix.columns.slice(1)).toEqual(Array.from({length:12},(_,i)=>`${i+1}月`));
  expect(matrix.rows[1]![12]).toBe('-1,234,567.89');
  const pages=paginateProposal({title:'客户方案',versionLabel:'',sections:[{title:'首年运行',table}]});
  const operation=pages.filter(page=>page.title==='首年运行');
  expect(operation).toHaveLength(1);
  const numbers=operation[0]!.elements.filter(e=>e.kind==='text'&&e.role==='table-cell'&&/^[-+\d]/.test(e.text));
  expect(numbers).toHaveLength(24);
  for(const element of numbers)if(element.kind==='text') {
    expect(element.lines).toEqual([element.text]);
    expect(element).toMatchObject({align:'center'});
    expect(element.size).toBeGreaterThanOrEqual(11);
  }
  expect(proposalPageText(operation[0]!)).not.toMatch(/2026|2027|原始月份|原始月度期间/);
  expect(JSON.stringify(table)).toBe(before);
  const html=renderProposalHtml({title:'客户方案',versionLabel:'',sections:[{title:'首年运行',table}]});
  expect(html).toContain('text-anchor="middle"');
  expect(html).toContain('tabular-nums');
});

it('places a complete decision summary after the cover and keeps the directory on one following page', () => {
  const pages=paginateProposal({title:'客户方案',versionLabel:'资方口径',sections:[{title:'决策摘要',metrics:[
    {label:'总投资',value:'336.89 万元'},{label:'全投资 IRR',value:'18.71 %'},{label:'首年收入及节省电费',value:'56.34 万元'},{label:'用电方首年收益',value:'—'},
  ],paragraphs:['项目概况：采用光储组合。','方案要点：按已保存配置及结果评估。','实施建议：核现场与合同边界。']},{title:'基本信息与效果图',metrics:[{label:'地点',value:'东莞'}]}]});
  expect(pages[0]!.kind).toBe('cover');expect(pages[1]!.title).toBe('决策摘要');expect(pages[2]!.kind).toBe('contents');
  expect(pages.filter(page=>page.title==='决策摘要')).toHaveLength(1);
});

it('uses the same centered numeric anchor in the actual PDF canvas painter',async()=>{
  const document:ProposalDocument={title:'客户方案',versionLabel:'',sections:[{title:'首年运行',table:{columns:['月份','电量 kWh'],rows:Array.from({length:12},(_,i)=>[`${i+1}月`,i===0?'0.00':'-123,456.78'])}}]};
  const calls:{text:string;x:number;align:string}[]=[];
  const context={scale(){},fillRect(){},strokeRect(){},textAlign:'left',fillText(text:string,x:number){calls.push({text,x,align:this.textAlign})}};
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype,'toBlob').mockImplementation((callback)=>callback(new Blob(['png'],{type:'image/png'})));
  vi.stubGlobal('Image',class{src='';async decode(){throw Error('No photo in this fixture')}});
  try{
    await renderProposalPdfPreviewPages(document);
    const cell=paginateProposal(document).flatMap(page=>page.elements).find(e=>e.kind==='text'&&e.text==='0')!;
    expect(calls.find(call=>call.text==='0')).toEqual({text:'0',x:cell.x+cell.width/2,align:'center'});
  }finally{vi.restoreAllMocks();vi.unstubAllGlobals()}
});

it('keeps every allowed long equipment field visible rather than drawing beyond the page footer',()=>{
  const equipment=Array.from({length:3},(_,i)=>({name:'设备'+i,brand:'品牌',model:'长型号'.repeat(90),specification:'额定充放电参数 '.repeat(80),quantity:'7 台',totalPower:'700 kW',totalCapacity:'233 kWh',investmentPrice:'0.9 元/Wh'}));
  const pages=paginateProposal({title:'客户方案',versionLabel:'',sections:[{title:'设备选型与装机配置',equipment}]});
  for(const page of pages)for(const element of page.elements)if(element.kind==='text'&&element.role!=='footer')expect(element.y+element.height).toBeLessThanOrEqual(646);
  const text=pages.map(proposalPageText).join('');for(const item of equipment)expect(text).toContain(item.model);
});

it('avoids an orphan cover character and keeps a long physical unit together',()=>{
  const pages=paginateProposal({title:'〔合成〕三端基线对账-20261129 · 项目方案',versionLabel:'资方口径',sections:[{title:'首年运行',table:{columns:['月份','储能 · 平均充电价格（元/kWh）'],rows:Array.from({length:12},(_,i)=>[`${i+1}月`,'0.1234'])}}]});
  const heading=pages[0]!.elements.find(e=>e.kind==='text'&&e.role==='heading')!;
  if(heading.kind==='text'&&heading.lines.length>1)expect(heading.lines.at(-1)!.length).toBeGreaterThanOrEqual(4);
  const label=pages.flatMap(p=>p.elements).find(e=>e.kind==='text'&&e.text==='储能 · 平均充电价格（元/kWh）')!;
  if(label.kind==='text')expect(label.lines.some(line=>line.includes('元/kWh'))).toBe(true);
});

it('keeps a compact monthly chart axis readable rather than overlapping five ticks',()=>{
  const graphic=proposalChartImage({title:'月度五档电量',unit:'kWh',kind:'bar',labels:Array.from({length:12},(_,i)=>`${i+1}月`),series:Array.from({length:5},(_,i)=>({name:'档位'+i,values:Array(12).fill(12345.67)}))},{width:1168,height:144});
  const svg=new TextDecoder().decode(Uint8Array.from(atob(graphic.data.split(',')[1]!),c=>c.charCodeAt(0)));
  const document=new DOMParser().parseFromString(svg,'image/svg+xml');
  const y=Array.from(document.querySelectorAll('text[text-anchor="end"]')).map(n=>Number(n.getAttribute('y'))).sort((a,b)=>a-b);
  expect(y.length).toBeGreaterThanOrEqual(2);
  for(let i=1;i<y.length;i++)expect(y[i]!-y[i-1]!).toBeGreaterThanOrEqual(18);
});

it('reserves enough axis gutter for a large negative saved cashflow',()=>{
  const graphic=proposalChartImage({title:'现金流',unit:'元',kind:'line',labels:['建设期','第1年'],series:[{name:'净现金流',values:[-1894945.92,486800]}]},{width:1168,height:128});
  const svg=new TextDecoder().decode(Uint8Array.from(atob(graphic.data.split(',')[1]!),c=>c.charCodeAt(0)));
  const document=new DOMParser().parseFromString(svg,'image/svg+xml');
  for(const tick of Array.from(document.querySelectorAll('text[text-anchor="end"]')))expect(Number(tick.getAttribute('x'))).toBeGreaterThanOrEqual((tick.textContent??'').length*8);
});
