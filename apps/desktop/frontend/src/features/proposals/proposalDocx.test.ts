import { expect, it, vi } from "vitest";
import { CFB } from "xlsx";
import { renderProposalDocx } from "./proposalDocx";
import type { ProposalDocument } from "./proposalRender";
import { SYNTHETIC_WIDE_LOGO } from './__fixtures__/proposalExportFixtures';

it('keeps appendix tables distinct, months calendar-ordered and display decimals bounded without mutating source',async()=>{
  const source:ProposalDocument={title:'客户方案',versionLabel:'',sections:[{title:'运行表现',charts:[{title:'月度分档运行',unit:'kWh',labels:[],series:[],monthlyAnalysis:{bands:[{key:'VALLEY',label:'谷',color:'#000000'}],months:['2026-12','2027-01','2027-02'].map((month,i)=>({month,measures:[{key:'charge',label:'充电量',total:i===0?'0':'13528.293129464404444444444444444444444444',bands:[i===2?null:'100.123456789012345678901234567890'],sources:[{key:'PV',label:'充光伏电量',color:'#000000',value:'20.12345678901234567890123456789'}]}],metric:{kind:'CYCLES',value:'1.2345678901234567890123456789'}}))}}]}]};
  const before=JSON.stringify(source),file=await renderProposalDocx(source);
  const buffer=await new Promise<ArrayBuffer>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result as ArrayBuffer);reader.onerror=reject;reader.readAsArrayBuffer(file)});
  const archive=CFB.read(new Uint8Array(buffer),{type:'array'});
  const markup=new TextDecoder().decode(CFB.find(archive,'/word/document.xml').content);
  const xml=new DOMParser().parseFromString(markup,'application/xml');
  const tables=Array.from(xml.getElementsByTagName('w:tbl')).filter(table=>table.getElementsByTagName('w:t')[0]?.textContent==='月份');
  expect(tables).toHaveLength(3);
  for(const table of tables)expect(table.nextElementSibling?.tagName).not.toBe('w:tbl');
  const rows=Array.from(tables[0]!.getElementsByTagName('w:tr')).slice(1).map(row=>Array.from(row.getElementsByTagName('w:t')).map(cell=>cell.textContent));
  expect(rows.map(row=>row[0])).toEqual(['1月','2月','12月']);
  expect(markup).not.toMatch(/2026-12|2027-01|\d\.\d{6}/);
  expect(markup).toContain('13,528');expect(markup).toContain('1.23');expect(markup).toContain('>0<');expect(markup).toContain('—');
  expect(JSON.stringify(source)).toBe(before);
});

it('keeps monthly customer tables editable with month-only labels and exact saved values',async()=>{
  const periodMonths=Array.from({length:12},(_,i)=>i===0?'2026-12':`2027-${String(i).padStart(2,'0')}`);
  const file=await renderProposalDocx({title:'客户方案',versionLabel:'',sections:[{title:'月度用电量',table:{columns:['月份','高峰 kWh'],periodMonths,rows:periodMonths.filter(month=>month!=='2027-02').map((month,i)=>[month,i===0?'0.00':'-123,456.7890'])}}]});
  const buffer=await new Promise<ArrayBuffer>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result as ArrayBuffer);r.onerror=reject;r.readAsArrayBuffer(file)});
  const archive=CFB.read(new Uint8Array(buffer),{type:'array'});
  const markup=new TextDecoder().decode(CFB.find(archive,'/word/document.xml').content);
  expect(markup).toContain('12月');expect(markup).toContain('1月');
  expect(markup).toContain('-123,457');expect(markup).toContain('>0<');
  expect(markup).not.toMatch(/2026-12|2027-01/);expect(markup).toContain('<w:tbl>');
  const xml=new DOMParser().parseFromString(markup,'application/xml');
  const rows=Array.from(xml.getElementsByTagName('w:tbl')[0]!.getElementsByTagName('w:tr')).slice(1).map(row=>Array.from(row.getElementsByTagName('w:t')).map(cell=>cell.textContent));
  expect(rows.map(row=>row[0])).toEqual(Array.from({length:12},(_,i)=>`${i+1}月`));
  expect(rows[1]).toEqual(['2月','—']);
});

it("writes editable Word text, tables and embedded chart data from the archived proposal", async () => {
  const source: ProposalDocument = {
    title: "广东项目样本 · 项目详细方案", versionLabel: "方案 1 · 资方算法 · 20 年",
    sections: [
      { title: "项目概况", metrics: [{ label: "全投资 IRR", value: "9.54 %" }] },
      { title: "装机规模及投资单价", table: { columns: ["设备", "装机规模"], rows: [["光伏", "1,207.70 kW"]] } },
      { title: "首年月度运营", charts: [{ title: "首年月度电量", unit: "kWh", labels: ["2026-11", "2026-12", "2027-01"],
        series: [{ name: "光伏发电", values: [123326.21, null, 0] }] }] },
      { title: "公司介绍", paragraphs: ["源和储 · 企业简介"] },
      { title: "项目案例", paragraphs: ["案例 A · 已发布说明"] },
    ],
  };
  const file = await renderProposalDocx(source);
  expect(file.type).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
  const archive: { FullPaths: string[] } = CFB.read(new Uint8Array(buffer), { type: "array" });
  const read = (name: string) => new TextDecoder().decode(CFB.find(archive, "/" + name).content);
  const markup = read("word/document.xml");
  for (const value of ["源和储", "方案 1 · 资方算法 · 20 年", "项目概况", "9.54", "1,207.7", "首年月度电量", "企业简介", "案例 A"]) {
    expect(markup).toContain(value);
  }
  expect(markup).toContain("<w:tbl>");
  expect(markup).toContain("<w:t");
  expect(markup).not.toContain("w:altChunk");
  expect(read("word/settings.xml")).not.toContain("w:documentProtection");
  const chart = read("word/charts/chart1.xml");
  expect(chart).toContain('<c:dispBlanksAs val="gap"');
  expect(chart).toContain('<c:pt idx="0"><c:v>123326.21</c:v></c:pt>');
  expect(chart).not.toMatch(/<c:pt idx="1"><c:v>0<\/c:v>/);
  expect(chart).toContain('<c:pt idx="2"><c:v>0</c:v></c:pt>');
  expect(archive.FullPaths.filter(path => /\/word\/embeddings\/.*\.xlsx$/.test(path))).toHaveLength(1);
});

it.each([
  undefined,
  "data:image/png;base64,invalid",
  "data:image/png;base64,iVBORw0KGgo=",
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=",
])("uses the selected enterprise brand without borrowing the platform logo when its logo is %s", async (logo) => {
  const file = await renderProposalDocx({
    title: "企业专属方案测试", versionLabel: "归档方案 1",
    branding: { name: "测试企业甲", ...(logo === undefined ? {} : { logo }) },
    sections: [{ title: "项目概况", paragraphs: ["可编辑内容"] }],
  });
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
  const archive: { FullPaths: string[] } = CFB.read(new Uint8Array(buffer), { type: "array" });
  const read = (name: string) => new TextDecoder().decode(CFB.find(archive, "/" + name).content);
  expect(read("word/document.xml")).toContain("测试企业甲");
  expect(read("word/document.xml")).not.toContain("橙光提案");
  expect(read("docProps/core.xml")).toContain("测试企业甲");
  expect(read("word/footer1.xml")).toContain("测试企业甲");
  expect(read("word/footer1.xml")).not.toContain("橙光提案");
  expect(archive.FullPaths.some(path => /\/word\/media\/[^/]+$/.test(path))).toBe(false);
});

it("embeds the selected enterprise logo bytes and keeps the proposal input unchanged", async () => {
  const logo = SYNTHETIC_WIDE_LOGO;
  const source: ProposalDocument = {
    title: "企业品牌验收", versionLabel: "归档方案 2",
    branding: { name: "测试企业乙", logo },
    sections: [{ title: "项目概况", paragraphs: ["可编辑内容"], metrics: [{ label: "光伏装机", value: "120.00 kW" }] }],
  };
  const before = JSON.stringify(source);
  // jsdom has no image decoder. Real PNG decoding is additionally checked in Chromium.
  vi.stubGlobal("Image", class {
    src = "";
    naturalWidth = 360;
    naturalHeight = 60;
    async decode() {}
  });
  let file: Blob;
  try {
    file = await renderProposalDocx(source);
  } finally {
    vi.unstubAllGlobals();
  }
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
  const archive: { FullPaths: string[] } = CFB.read(new Uint8Array(buffer), { type: "array" });
  const read = (name: string) => new TextDecoder().decode(CFB.find(archive, "/" + name).content);
  for (const name of ["word/document.xml", "docProps/core.xml", "word/footer1.xml"]) {
    expect(read(name)).toContain("测试企业乙");
    expect(read(name)).not.toContain("橙光提案");
  }
  expect(read("word/document.xml")).toContain("120");
  expect(read("word/document.xml")).toContain('<wp:extent cx="1257300" cy="209550"/>');
  const media = archive.FullPaths.filter(path => /\/word\/media\/[^/]+$/.test(path));
  expect(media).toHaveLength(1);
  expect(Array.from(CFB.find(archive, media[0]).content)).toEqual(Array.from(Uint8Array.from(atob(logo.slice(logo.indexOf(",") + 1)), character => character.charCodeAt(0))));
  expect(JSON.stringify(source)).toBe(before);
});

it('keeps shared investment overview money decimals in Word rather than integer-rounding a second time',async()=>{
 const source:ProposalDocument={title:'合成',versionLabel:'',sections:[{title:'关键投资指标',investmentOverview:{models:[],groups:[{title:'运营收支',items:[{label:'首年收入',value:'48.68',unit:'万元'},{label:'比率',value:'0.005',unit:'%'},{label:'真实零',value:'0',unit:'元'},{label:'缺值',value:'—'}]}]}}]};
 const before=JSON.stringify(source),file=await renderProposalDocx(source);
 const buffer=await new Promise<ArrayBuffer>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result as ArrayBuffer);r.onerror=reject;r.readAsArrayBuffer(file)});
 const archive=CFB.read(new Uint8Array(buffer),{type:'array'}),markup=new TextDecoder().decode(CFB.find(archive,'/word/document.xml').content);
 expect(markup).toContain('48.68 万元');expect(markup).not.toContain('49 万元');expect(markup).toContain('0.005 %');expect(markup).toContain('0 元');expect(markup).toContain('—');expect(JSON.stringify(source)).toBe(before);
});

it('uses one heading for a standalone operating chart section',async()=>{
 const title='光伏首年月度电量',file=await renderProposalDocx({title:'合成',versionLabel:'',sections:[{title,charts:[{title,unit:'kWh',labels:[],series:[]}]}]});
 const buffer=await new Promise<ArrayBuffer>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result as ArrayBuffer);r.onerror=reject;r.readAsArrayBuffer(file)});
 const archive=CFB.read(new Uint8Array(buffer),{type:'array'}),xml=new DOMParser().parseFromString(new TextDecoder().decode(CFB.find(archive,'/word/document.xml').content),'application/xml');
 expect(Array.from(xml.getElementsByTagName('w:t')).filter(node=>node.textContent===title)).toHaveLength(1);
});
