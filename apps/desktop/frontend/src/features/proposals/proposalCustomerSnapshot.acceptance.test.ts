import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
import { expect,test } from 'vitest';
import { makeStorageSnapshotV1,storageProposalDocument } from './storageOfficialProposal';
import { projectProposalData } from './proposalDocument';
import { paginateProposal,proposalPageText } from '../../../../../../packages/ui-components/src/proposal-preview/proposalPagination';
import { renderProposalHtml } from './proposalRender';
import type { OpenProposal } from './proposalModels';
import { SYNTHETIC_WIDE_LOGO } from './__fixtures__/proposalExportFixtures';

const evidence=process.env.YHC_CUSTOMER_PROPOSAL_EVIDENCE;
test.runIf(!!evidence)('checks the approved frozen desktop sample before building, without recomputation',()=>{
  const opened=JSON.parse(readFileSync(evidence+'/frozen-approved-opened.json','utf8')) as OpenProposal;
  expect(opened.archive.projectId).toBe('65db204a-1b55-412b-8a21-2576401e0332');
  const before=JSON.stringify(opened),result=projectProposalData(opened);
  const document=storageProposalDocument(makeStorageSnapshotV1(opened,result,{
    project:{owner:'合成用电企业（样张验收）',industry:'制造业（合成）',introduction:'本样张采用合成企业资料，用于验证光储方案的客户阅读体验。企业用能资料、装机配置和财务结果来自同一份已冻结的本地合成验收项目。\n资料来源：本机合成验收记录。'},
    investor:{name:'合成验收专用超长中文企业品牌名称与新能源综合服务能力展示有限责任公司（仅供版式测试）',logo:SYNTHETIC_WIDE_LOGO,introduction:'围绕工商业能源项目提供评估与实施服务，建设企业 AI 数字底座。',cases:[{name:'合成园区光储案例',description:'仅用于版式验收，不代表真实工程交付。'}]},
  }),'REVIEW');
  const pages=paginateProposal(document);
  const cashflow=document.sections.find(s=>s.title==='投资现金流')!.charts?.find(c=>c.title==='项目净现金流');
  const view=result.finance.views.find(v=>v.scopeCode==='COMBINED')!;
  const savedCashflow=view.tables.flatMap(t=>t.rows).find(r=>r.lineId==='project_cf.net_cashflow')!;
  expect(cashflow?.series[0]!.values).toEqual(savedCashflow.cells.map(c=>c.status==='COMPLETE'&&c.value!==null?Number(c.value):null));
  expect(cashflow?.series[0]!.values[0]).toBeLessThan(0);
  expect(pages.filter(p=>p.title==='关键投资指标')).toHaveLength(1);
  const overview=document.sections.find(s=>s.title==='关键投资指标')!.investmentOverview!;
  expect(overview.groups.map(group=>group.title)).toEqual(['投资与融资','运营收支','投资回报']);
  expect(overview.groups.flatMap(group=>group.items)).toHaveLength(18);
  expect(overview.models.map(model=>model.name)).toEqual(['光伏','储能']);
  expect(pages.filter(p=>p.title==='运营期汇总')).toHaveLength(1);
  expect(proposalPageText(pages[0]!)).toContain('724.10 kWp');
  expect(proposalPageText(pages[0]!)).toContain('北京市');
  expect(document.sections.findIndex(s=>s.title==='用电与电价')).toBeLessThan(document.sections.findIndex(s=>s.title==='设备选型与装机配置'));
  expect(pages[1]!.title).toBe('决策摘要');expect(pages[2]!.kind).toBe('contents');
  expect(pages.filter(page=>page.title==='设备选型与装机配置')).toHaveLength(1);
  expect(pages.filter(page=>page.title==='首年运行')).toHaveLength(1);
  expect(pages.filter(page=>page.title==='用电与电价')).toHaveLength(1);
  const typical=document.sections.find(section=>section.title==='用电与电价')!.table!;
  expect(typical.columns[2]).toBe('用电量\nkWh');
  expect(typical.rows[2]![1]).toContain('\n22:00–23:00');
  expect(proposalPageText(pages[1]!)).not.toContain('基本信息与效果图');
  for(const page of pages.filter(page=>page.kind==='content'))for(const e of page.elements)if(e.kind==='text'&&e.role!=='footer')expect(e.y+e.height,`${page.title}: ${e.text}`).toBeLessThanOrEqual(646);
  const text=pages.map(proposalPageText).join('\n');
  expect(text).toContain('700 kW');expect(text).toContain('1,114 块');
  expect(text).not.toMatch(/SHA-256|资源版本|区域 UUID|来源年：|原始月度期间|本机图库|不随平台目录|WorkBuddy/);
  expect(JSON.stringify(opened)).toBe(before);
  const out=evidence+'/layout-preflight';mkdirSync(out,{recursive:true});
  writeFileSync(out+'/document.json',JSON.stringify(document,null,2));writeFileSync(out+'/pages.json',JSON.stringify(pages,null,2));writeFileSync(out+'/preflight.html',renderProposalHtml(document));
  writeFileSync(out+'/result.json',JSON.stringify({kind:'AUTOMATED_FROZEN_SOURCE_LAYOUT_PREFLIGHT_NOT_DESKTOP_EXPORT',pages:pages.map(p=>p.title),sourceProject:opened.archive.projectId,sourceVersion:opened.archive.projectVersionId,recalculated:false},null,2));
});
