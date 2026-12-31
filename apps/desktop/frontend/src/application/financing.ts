import { carbonStates, energyText, kindNames, tonneText } from '../../../../../packages/ui-components/src/ledger/format';
import { packSections, packText, canonicalText, sha256Of, type PackAnswers, type PackSections, type PackSource } from '../../../../../packages/domain/src/financingPack';
import type { LedgerRead } from '../features/tools/powerLedgerPort';
import { buildFault, bytesText, deviceKinds, stateText, type BuildFile, type BuildPort, type DeviceKind } from './buildRecords';
import { causeNames, fromNames, share, verdictText, type Cause, type Verdict } from './postReview';
import { stageTitles, type ProjectRecord, type RecordsPort } from './projectRecords';
import { billStates, monthText, percent, yuan, type BillState } from './projectSale';

/** 融资资料: made on this computer. The website works out the same content from its own records and only then gives out a code. */
export interface PackRow { id: string; from: string; to: string; sha256: string; sources: PackSections['sources']; codeEnd: string; createdAt: string; revokedAt: string | null; checks: number; different: number; checkedAt: string | null }
export interface PackList { canMake: boolean; retired: boolean; lastMonth: string; mostMonths: number; /** Whoever has the code may ask without signing in. */ open: boolean; packs: readonly PackRow[];
  /** In the answer to a new pack; the code is shown this once. */ code?: string | null; differs?: readonly string[] }
export interface Pack { from: string; to: string; text: string; sha256: string; sections: PackSections; code: string; createdAt: string }

/** 绿证 of a project: a register, nothing is bought or sold here. */
export type GreenKind = 'CERT_ISSUED' | 'CERT_SOLD' | 'CERT_KEPT' | 'CERT_USED';
export type GreenFile = Pick<BuildFile, 'id' | 'name' | 'mime' | 'bytes' | 'sha256' | 'onServer'>;
export interface GreenItem { id: string; kind: GreenKind; month: string; document: string; wh: number; day: string | null; validUntil: string | null; handledOn: string | null; void: boolean; byOwner: boolean; createdAt: string | null; files: readonly GreenFile[] }
export interface GreenMonth { month: string; pvWh: number; outWh: number; boughtWh: number; /** Of the booked carbon month; 0: not booked. */ revision: number }
export interface ProjectGreen { canChange: boolean; retired: boolean; today: string; months: readonly GreenMonth[]; items: readonly GreenItem[] }
export const greenKinds: Readonly<Record<GreenKind, string>> = { CERT_ISSUED: '核发', CERT_SOLD: '卖出或转出', CERT_KEPT: '本项目核发、自己用掉', CERT_USED: '买入并已使用' };
export const greenAbout: Readonly<Record<GreenKind, string>> = {
  CERT_ISSUED: '国家给本项目发电量核发的绿证', CERT_SOLD: '本项目的绿证给了别人，这部分不再算业主的绿电', CERT_KEPT: '本项目的绿证由本项目用电的一方用掉，没有卖出', CERT_USED: '从别处买来、用在本项目的绿证，会减少市场法的碳排放',
};
/** These count in the carbon month. */
export const greenCounts = (kind: GreenKind) => kind === 'CERT_SOLD' || kind === 'CERT_USED';

const faults: Readonly<Record<string, string>> = {
  BUILD_PACK_NOT_ALLOWED: '只有项目业主或团队负责人、管理员可以这样做。', BUILD_PACK_MONTH_OPEN: '只能选择已经结束的月份。', BUILD_PACK_TOO_MANY: '这个项目的资料已达到 500 份，不能再生成。', BUILD_PACK_WAIT: '生成得太频繁，请过一分钟再试。', BUILD_PACK_UNKNOWN: '没有找到这份资料，请刷新后再看。',
  BUILD_GREEN_NOT_ALLOWED: '只有项目业主或团队负责人、管理员可以这样做。', BUILD_GREEN_DAYS: '日期不对：办理日期不能晚于今天，有效期不能早于办理日期。', BUILD_GREEN_MONTH_OPEN: '这个月还没有结束，下个月才能登记。', BUILD_GREEN_TOO_MANY: '已达到上限，不能再添加（每条最多 5 个文件）。',
  BUILD_GREEN_TAKEN: '这个编号已经登记过。同一个编号在整个平台只能登记一次，请核对绿证编号。', BUILD_GREEN_TOO_MUCH: '数量太多：卖出不能超过这个编号核发的数量，也不能超过当月上网电量；买入使用不能超过当月从电网买的电量。',
  BUILD_GREEN_OWN: '这个编号是本项目核发的，自己用掉请选“本项目核发、自己用掉”。', BUILD_GREEN_UNKNOWN: '没有找到这一条，请刷新后再看。', BUILD_GREEN_BY_PLATFORM: '这一条由平台登记，需要更正请联系平台。', BUILD_GREEN_LEFT: '这个编号已经登记了卖出或自己用掉，请先撤销那一条。',
};
export const financingFault = (reason: unknown) => Object.entries(faults).find(([key]) => String(reason).includes(key))?.[1] ?? buildFault(reason);

/** The answers of the project's pages, read anew. The power ledger is shown to the owner of the project alone. */
export async function gather(project: ProjectRecord, records: RecordsPort, port: BuildPort, ledger: LedgerRead | null): Promise<PackAnswers> {
  const [list, build, upkeep, sale, review, green, days] = await Promise.all([records('GET'), port.record(project.id), port.upkeep(project.id), port.sale(project.id), port.review(project.id), port.green(project.id),
    project.mine && ledger ? ledger<{ months: object[] }>(`/${project.id}`) : null]);
  const own = list.projects.find(row => row.id === project.id);
  if (!own) throw Error('PROJECT_UNKNOWN');
  return { project: own, build, upkeep, sale, review, green, ledger: days } as unknown as PackAnswers;
}
export type Made = { list: PackList; pack: Pack } | { list: PackList; differs: readonly string[] };
export async function makePack(seen: PackAnswers, from: string, to: string, port: BuildPort, project: string): Promise<Made> {
  const sections = packSections(seen, from, to), text = packText(from, to, sections), sha256 = await sha256Of(text);
  const parts = Object.fromEntries(await Promise.all(Object.entries(sections).map(async ([name, part]) => [name, await sha256Of(canonicalText(part))] as const)));
  const list = await port.packs(project, 'POST', '', { first: from, last: to, sha256, sections: parts });
  return list.code ? { list, pack: { from, to, text, sha256, sections, code: list.code, createdAt: list.packs[0]!.createdAt } } : { list, differs: list.differs ?? [] };
}

export const partNames: Readonly<Record<string, string>> = { project: '项目信息', stages: '项目阶段', build: '工程记录', devices: '设备和质保', bills: '电费单', shares: '出资和分配', review: '后评估', ledger: '电量台账', green: '绿证', sources: '数据来源' };
const sourceNames: Readonly<Record<PackSource, string>> = { LEDGER: '电表（电量台账）', BILL: '电费单', HAND: '手工填写', NONE: '没有数据' };
/** How many months of generation come from where. */
export const mixText = (sources: PackSections['sources']) => (['LEDGER', 'BILL', 'HAND', 'NONE'] as const).filter(name => sources[name]).map(name => `${sourceNames[name]} ${sources[name]} 个月`).join('，');

const plain = (text: string) => text.replace(/[&<>"']/g, sign => `&#${sign.charCodeAt(0)};`);
/** The pack as a page to print. Made on this computer; nothing in it is loaded from elsewhere. `site`: the address of the check page, where known. */
export function packPage({ sections: part, ...pack }: Pack, site = ''): string {
  const when = (moment: string) => new Date(moment).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }), dash = (value: string | number | null) => value === null || value === '' ? '—' : String(value), wh = (value: number | null) => value === null ? '—' : energyText(value);
  const facts = (...rows: (readonly [string, string])[]) => `<dl>${rows.map(([name, text]) => `<div><dt>${plain(name)}</dt><dd>${plain(text)}</dd></div>`).join('')}</dl>`;
  const table = (heads: readonly string[], rows: readonly (readonly string[])[], empty: string) => rows.length ? `<table><thead><tr>${heads.map(text => `<th>${plain(text)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(text => `<td>${plain(text)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : `<p class="note">${plain(empty)}</p>`;
  const section = (title: string, from: string, ...body: string[]) => `<section><h2>${plain(title)}<small>来源：${plain(from)}</small></h2>${body.join('')}</section>`;
  const { project, bills, review, sources } = part, size = ([['光伏', project.pvW, 'kW'], ['风电', project.windW, 'kW'], ['储能', project.storageWh, 'kWh']] as const).filter(([, value]) => value).map(([name, value, unit]) => `${name} ${(value / 1000).toLocaleString('zh-CN', { maximumFractionDigits: 3 })} ${unit}`).join('，');
  const typedBills = new Set(bills.months.filter(row => row.byHand).map(row => row.month));
  const period = `${monthText(pack.from)}至${monthText(pack.to)}`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><title>${plain(project.name)} 融资资料</title><style>
@page{size:A4;margin:14mm}*{box-sizing:border-box}body{max-width:860px;margin:0 auto;padding:24px;font:14px/1.6 "Microsoft YaHei","PingFang SC",sans-serif;color:#16263a}h1{margin:24px 0 0;font-size:26px;text-align:center}.sub{margin:4px 0 20px;text-align:center;color:#5a6b7f}h2{display:flex;flex-wrap:wrap;gap:0 12px;align-items:baseline;justify-content:space-between;margin:22px 0 8px;padding-bottom:4px;font-size:17px;border-bottom:2px solid #245ba7}h2 small{font-size:12px;font-weight:400;color:#5a6b7f}h3{margin:12px 0 6px;font-size:14px}
dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 24px;margin:0 0 12px}dl div{display:flex;gap:10px}dt{flex:none;color:#5a6b7f}dd{margin:0;overflow-wrap:anywhere}table{width:100%;margin:0 0 10px;border-collapse:collapse;font-size:12.5px}th,td{padding:5px 7px;border:1px solid #c9d5e2;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#f2f6fa}tr{break-inside:avoid}.note{margin:0 0 10px;color:#5a6b7f;font-size:12px}
.code{margin:0 0 14px;padding:14px;text-align:center;border:2px solid #245ba7;border-radius:10px}.code b{display:block;font:600 22px/1.5 Consolas,monospace;letter-spacing:.06em}.hash{font:12px/1.5 Consolas,monospace;overflow-wrap:anywhere}.front{break-after:page}
button{display:block;margin:0 auto 20px;padding:8px 24px;font:inherit;color:#fff;background:#245ba7;border:0;border-radius:8px;cursor:pointer}@media print{body{padding:0}button{display:none}}</style></head><body>
<button type="button" onclick="print()">打印或另存为 PDF</button><div class="front"><h1>项目融资资料</h1><p class="sub">${plain(project.name)}（${plain(project.code)}）　${plain(period)}</p>
<div class="code">核对码<b>${plain(pack.code)}</b><span>生成时间 ${plain(when(pack.createdAt))}</span></div>
<h3>怎样核对</h3><p>打开${site ? ` <b>${plain(site)}</b> ` : '平台网站的“核对融资资料”页面（网址后面加 /workspace/check）'}，填写上面的核对码，选择和这份文件一起收到的 .json 数据文件，就能知道数据文件和平台当时的记录是否一致。再把这份文件里的数字和数据文件对一下。</p><p class="hash">数据文件校验码（SHA-256）：${plain(pack.sha256)}</p>
<h3>期间和数据来源</h3>${facts(['期间', period], ['发电量', mixText(sources)], ['电费单', sources.bills ? `${sources.bills} 张${sources.billsByHand ? `，其中 ${sources.billsByHand} 张的电量或电价有手工填写` : ''}` : '没有'], ['收款', '由业主手工登记'])}
<p class="note">“电表”指设备自动记录、进入电量台账的数据；“手工填写”指业主自己输入的数据，平台没有核实。核对码只说明内容和平台当时的记录一致，不说明手工填写的内容属实。平台不对项目作出评价，不承诺收益，也不撮合投资、不代收款项。</p></div>
${section('一、项目信息', '业主填写', facts(['项目名称', project.name], ['项目编号', project.code], ['类型', kindNames[project.kind as keyof typeof kindNames] ?? project.kind], ['所在地', dash(project.place)], ['规模', dash(size)]))}
${section('二、项目阶段', '平台记录的开通时间', table(['阶段', '开通日期', '说明'], part.stages.map(row => [stageTitles.find(one => one.key === row.stage)?.title ?? row.stage, row.day, row.late ? '事后补开' : '']), '没有开通的阶段。'))}
${section('三、工程记录', '业主和施工人员填写', table(['环节', '状态', '完成日期', '确认日期', '文件'], part.build.steps.map(row => [row.name, stateText({ state: row.state as 'TODO', confirmedAt: row.confirmed }), dash(row.done), dash(row.confirmed), String(row.files)]), '没有工程记录。'),
    ...part.build.grid.map(row => `<h3>并网验收：${plain(row.name)}（${plain(row.confirmed)} 确认）</h3>${table(['文件名', '大小', '文件校验码（SHA-256）'], row.files.map(file => [file.name, bytesText(file.bytes), file.sha256]), '没有文件。')}`), part.build.grid.length ? '<p class="note">这里只列出文件的名称和校验码，文件本身不在资料里，可以向业主索取后核对。</p>' : '<p class="note">没有已确认的并网验收。</p>')}
${section('四、设备和质保', '手工填写', table(['设备', '品牌和型号', '数量', '序列号', '交付日期', '质保到期'], part.devices.map(row => [`${row.name}（${deviceKinds[row.kind as DeviceKind] ?? row.kind}）`, dash([row.brand, row.model].filter(Boolean).join(' ')), String(row.quantity), row.serials ? `登记了 ${row.serials} 个` : '—', dash(row.delivered), dash(row.warranty)]), '没有登记设备。'))}
${section('五、电费单和收款', '电费单；收款为手工登记', facts(['应收合计', yuan(bills.billedFen)], ['已收合计', yuan(bills.receivedFen)], ['收款率', share(bills.collected)]), table(['月份', '状态', '应收', '已收', '付款期限', '数据'], bills.months.map(row => [monthText(row.month), billStates[row.state as BillState], yuan(row.billedFen), yuan(row.receivedFen), dash(row.due), row.byHand ? '有手工填写' : '按台账和约定计算']), '这段时间没有已出的电费单。'))}
${section('六、出资和分配', '手工填写', ...part.shares.map(row => `<h3>${plain(row.from)} 起</h3>${table(['名称', '比例'], row.parties.map(one => [one.name, percent(one.bps)]), '没有登记出资方。')}${row.before.length ? `<p>分配前先扣：${plain(row.before.map(one => `${one.name} ${one.fen === null ? percent(one.bps ?? 0) : `每月 ${yuan(one.fen)}`}`).join('，'))}</p>` : ''}`), part.shares.length ? '' : '<p class="note">没有登记。</p>')}
${section('七、预测和实际', '每月分别注明', facts(['投运日期', dash(review.start)], ['预测', review.forecast ? `第 ${review.forecast.version} 版，${review.forecast.source === 'HAND' ? '手工填写' : '来自测算项目'}，第 1 年 ${wh(review.forecast.yearWh)}` : '没有']),
    table(['月份', '实际发电量', '来源', '预测发电量', '实际 ÷ 预测', '说明'], review.months.map(row => [monthText(row.month), wh(row.wh), row.from ? `${fromNames[row.from]}${row.from === 'BILL' && typedBills.has(row.month) ? '（有手工填写）' : ''}` : '没有数据', wh(row.forecastWh), share(row.ratio), row.lack ? `数据不完整，${row.included ? '已确认计入' : '没有计入'}` : '']), '没有后评估数据。'),
    review.years.length ? table(['运行年', '计入的月份', '实际', '预测', '实际 ÷ 预测', '结论', '可能的原因'], review.years.map(row => [`第 ${row.year} 年（${monthText(row.from)}至${monthText(row.to)}）`, `${row.counted} 个月`, wh(row.wh), wh(row.forecastWh), share(row.ratio), row.verdict ? verdictText[row.verdict as Verdict] : '不满 12 个月', row.causes.map(name => causeNames[name as Cause] ?? name).join('、')]), '') : '')}
${section('八、电量台账', '电表自动记录', part.ledger === null ? '<p class="note">电量台账只有项目业主能看，这份资料由团队管理人员生成，所以没有列出。</p>' : table(['月份', '天数', '发电', '用电', '从电网买入', '卖给电网', '估算的记录', '碳核算'], part.ledger.map(row => [monthText(row.month), String(row.days), wh(row.pvWh), wh(row.loadWh), wh(row.boughtWh), wh(row.soldWh), row.estimated ? `${row.estimated} 条` : '没有',
    `${row.carbon.state === 'BOOKED' ? '已记账' : `没有记账${row.carbon.state === 'OPEN' ? '' : `：${carbonStates[row.carbon.state as keyof typeof carbonStates] ?? ''}`}`}${row.carbon.grams ? `，第 ${row.carbon.revision} 版：外购电排放 ${tonneText(row.carbon.grams.use!)} 吨，自用绿电减少 ${tonneText(row.carbon.grams.onSite!)} 吨` : ''}`]), '这段时间没有电表自动记录的数据。'))}
${section('九、绿证', '手工登记', table(['月份', '类别', '编号', '数量', '有效期到'], part.green.map(row => [monthText(row.month), greenKinds[row.kind as GreenKind] ?? row.kind, row.document, `${row.wh / 1e6} 兆瓦时`, dash(row.valid)]), '这段时间没有登记绿证。'))}
</body></html>`;
}
