/** 电费结算和分配 of a project (server: power_sale/routes.py). The electricity user pays the owner directly; here it is only written down. */
export type SaleMode = 'DISCOUNT' | 'FIXED' | 'SAVING';
export type Tier = 'SHARP' | 'PEAK' | 'FLAT' | 'VALLEY' | 'DEEP_VALLEY' | 'ALL';
export type BillState = 'DRAFT' | 'ISSUED' | 'CONFIRMED' | 'DISPUTED' | 'VOID';
export type ByTier<T> = Readonly<Partial<Record<Tier, T>>>;
export interface PriceKey { userCategory: string | null; userType: string | null; voltageLevel: string | null; billingMode: string | null; priceComponent: string | null; taxIncluded: boolean | null }
export interface SaleAccount { bank: string; name: string; number: string }
export interface Agreement {
  id: number; fromDay: string; userName: string; userContact?: string; mode: SaleMode; discounts: ByTier<number>; fixedPrice: string | null; savingBps: number | null; priceKey: PriceKey | null; surplusPrice: string | null;
  billDay: number; payDays: number; account?: SaleAccount | null; /** Kept back by the server. */ accountHidden?: 'OWNER_BEFORE' | 'MEMBER';
}
export interface SaleBill { id: string; month: string; state: BillState; totalFen: number | null; receivedFen: number; openFen: number; issuedOn: string | null; dueOn: string | null; overdue: boolean; invoicedOn: string | null; invoiceNote: string; byHand: boolean }
export interface BillLine { tier: Tier; wh: number; price: string | null; priceFrom: 'AGREEMENT' | 'HAND' | 'PUBLISHED' | null; bps?: number | null; fen: number | null }
export interface BillBody {
  month: string; agreement: Agreement; byHand: boolean; pricesPublished: boolean; periodsKnown: boolean; /** More sold than made in a period. */ ledgerUnclear: boolean;
  energy: { from: 'HAND' } | { from: 'LEDGER'; records: number; lastSeq: number; missingMinutes: number; spreadWh: number } | null;
  typed: { kwh: ByTier<string> | null; surplusKwh: string | null; prices: ByTier<string> };
  lines: readonly BillLine[]; missing: readonly string[]; savedFen: number | null; surplus: { wh: number; price: string; fen: number; from: 'HAND' | 'LEDGER' } | null; energyFen?: number; totalFen: number | null;
}
export interface MoneyLine { id: string; fen: number; day: string; note: string; /** Takes another line back. */ back: boolean; takenBack: boolean }
export interface BillDetail extends SaleBill { projectName: string; projectCode: string; place: string; body: BillBody; receipts: readonly MoneyLine[]; events: readonly { state: BillState; note: string; at: string }[] }
export interface Deduction { name: string; fen?: number; bps?: number }
export interface SaleParty { id: string; name: string; linked: boolean; codeUntil: string | null; dueFen: number; paidFen: number }
export interface ProjectSale {
  canChange: boolean; retired: boolean; today: string; agreements: readonly Agreement[]; currentAgreement: number | null; accountOld: boolean; bills: readonly SaleBill[]; waiting: readonly string[];
  years: readonly { year: string; billedFen: number; receivedFen: number }[]; parties: readonly SaleParty[];
  shares: readonly { id: number; fromDay: string; parties: readonly { party: string; bps: number }[]; deductions: readonly Deduction[] }[];
  split: readonly { month: string; party: string | null; deduction: string | null; fen: number }[]; unsplitFen: number; payouts: readonly (MoneyLine & { party: string })[];
  bill?: BillDetail; invite?: { party: string; code: string };
}
export interface PriceChoice { key: PriceKey; rates: ByTier<string> }
/** What this account gets of the projects of others. */
export interface OwnShare {
  project: string; name: string; code: string; party: string; bps: number | null; dueFen: number; paidFen: number; dues: readonly { month: string; fen: number }[]; payouts: readonly { fen: number; day: string; note: string }[];
  bills: readonly { id: string; month: string; state: BillState; totalFen: number; body: BillBody }[];
}
export interface OwnShares { shares?: readonly OwnShare[]; found?: { project: string; party: string } }

export const tierNames: Readonly<Record<Tier, string>> = { SHARP: '尖峰', PEAK: '高峰', FLAT: '平段', VALLEY: '低谷', DEEP_VALLEY: '深谷', ALL: '全部时段' };
export const dayTiers = ['SHARP', 'PEAK', 'FLAT', 'VALLEY', 'DEEP_VALLEY'] as const;
export const billStates: Readonly<Record<BillState, string>> = { DRAFT: '草稿', ISSUED: '已出单', CONFIRMED: '用电方已确认', DISPUTED: '有异议', VOID: '已作废' };
export const modeNames: Readonly<Record<SaleMode, string>> = { DISCOUNT: '按电网电价打折', FIXED: '固定单价', SAVING: '按省下的电费分成' };
export const yuan = (fen: number) => `${(fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 元`;
export const kwh = (wh: number) => `${(wh / 1000).toLocaleString('zh-CN', { maximumFractionDigits: 3 })} 度`;
export const percent = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;
export const monthText = (month: string) => `${month.slice(0, 4)}年${Number(month.slice(5))}月`;
export const priceKeyText = (key: PriceKey) => [key.userCategory, key.userType, key.billingMode, key.voltageLevel, key.priceComponent, key.taxIncluded === false ? '不含税' : ''].filter(Boolean).join(' · ');
export const sameKey = (a: PriceKey | null, b: PriceKey | null) => !!a && !!b && (Object.keys(a) as (keyof PriceKey)[]).every(name => (a[name] ?? null) === (b[name] ?? null));
/** The month before the one of a day. */
export const monthBefore = (day: string) => { const [year, month] = [Number(day.slice(0, 4)), Number(day.slice(5, 7))]; return month > 1 ? `${year}-${String(month - 1).padStart(2, '0')}` : `${year - 1}-12`; };

/** A typed number with at most `digits` behind the point, as it was typed; null: not one. */
export function typed(value: string | number, digits: number, most = 1e11): string | null {
  const text = String(value).trim();
  return new RegExp(`^\\d{1,11}(\\.\\d{1,${digits}})?$`).test(text) && Number(text) <= most ? text : null;
}
export const fenOf = (value: string | number) => { const text = typed(value, 2, 1e10); return text === null ? null : Math.round(Number(text) * 100); };
export const bpsOf = (value: string | number) => { const text = typed(value, 2, 100); return text === null || !Number(text) ? null : Math.round(Number(text) * 100); };

export function modeText(terms: Agreement): string {
  if (terms.mode === 'FIXED') return `固定单价 ${terms.fixedPrice} 元/度`;
  if (terms.mode === 'SAVING') return `省下的电费分 ${percent(terms.savingBps!)}`;
  const all = terms.discounts.ALL;
  return `电网电价的 ${all ? percent(all) : dayTiers.filter(tier => terms.discounts[tier]).map(tier => `${tierNames[tier]} ${percent(terms.discounts[tier]!)}`).join('，')}`;
}
export function missingText(name: string, body: BillBody): string {
  if (name === 'KWH') return body.ledgerUnclear ? '台账里有的时段卖出的电比发出的还多（常见于有储能的项目），算不出自用电量，请手工填写。' : '电量台账里没有这个月的发电记录，请手工填写电量。';
  if (name === 'SURPLUS') return '缺上网电量，请手工填写；没有上网就填 0。';
  if (name === 'PERIODS') return '约定里各时段折扣不同，请分时段填写电量，或者修改约定。';
  return `缺${tierNames[name.slice(6) as Tier]}的电网电价，请手工填写。`;
}
/** Where the energy comes from, for the bill. */
export function energyText(body: BillBody): string {
  if (!body.energy) return '';
  if (body.energy.from === 'HAND') return '电量由业主手工填写。';
  const { records, lastSeq, missingMinutes, spreadWh } = body.energy;
  return `电量取自项目的电量台账，共 ${records} 条记录，最后一条是第 ${lastSeq} 条。`
    + (missingMinutes >= 60 ? `这个月有约 ${Math.round(missingMinutes / 60).toLocaleString('zh-CN')} 小时没有记录（包括夜里不发电的时间），没有计入。` : '')
    + (spreadWh ? `其中 ${kwh(spreadWh)}的记录跨了两个时段，按时间长短分摊。` : '')
    + (body.periodsKnown || body.agreement.mode === 'FIXED' ? '' : '当地这个月的分时时段还没有公布，按全部时段合计。');
}
/** The account in one line, or why it is not shown. */
export const accountText = (terms: Agreement) => terms.accountHidden === 'OWNER_BEFORE' ? '原业主的收款账户不显示' : terms.accountHidden ? '只有业主和团队负责人、管理员能看' : [terms.account?.name, terms.account?.number, terms.account?.bank].filter(Boolean).join('　');
export const priceFromText = (line: BillLine) => line.priceFrom === 'HAND' ? '手工填写' : line.priceFrom === 'PUBLISHED' ? '当月公布' : line.priceFrom === 'AGREEMENT' ? '约定' : '';

const faults: Readonly<Record<string, string>> = {
  BUILD_SALE_NOT_ALLOWED: '只有项目业主或团队负责人、管理员可以这样做。', BUILD_SALE_NO_AGREEMENT: '这个月还没有结算约定。请先填写约定，生效日期要早于这个月结束。', BUILD_SALE_UNKNOWN: '没有找到这一条，请刷新后再看。',
  BUILD_SALE_MONTH_OPEN: '这个月还没有结束，下个月才能出单。', BUILD_SALE_BILL_EXISTS: '这个月已经有电费单了。要重开，请先作废原来的。', BUILD_SALE_BILL_FIXED: '电费单已经出了，不能再改。要改，请作废后重开。',
  BUILD_SALE_STATE: '电费单的状态已经变了，请刷新后再看。', BUILD_SALE_NOTE: '请写明对方有什么异议。', BUILD_SALE_HAS_RECEIPTS: '这张电费单已经记了收款。请先冲销收款，再作废。', BUILD_SALE_INCOMPLETE: '电费单还缺内容，补齐后才能出单。',
  BUILD_SALE_ACCOUNT_OLD: '项目换过业主，约定里还是原业主的收款账户。请先新增一版约定，确认您的收款账户。', BUILD_SALE_DAY: '日期不能晚于今天。', BUILD_SALE_TOO_MUCH: '金额超过了还没有收（付）的部分，请核对。',
  BUILD_SALE_TOO_MANY: '记录已达到上限，不能再添加。', BUILD_SALE_LINKED: '这个出资方已经关联了账号，或者您的账号已经在这个项目里。', BUILD_SALE_CODE_UNKNOWN: '没有找到这个邀请码，可能已经用过、过期或被更换。请向业主要新的。',
  PROJECT_RETIRED: '项目已经退役，只能查看。', PROJECT_UNKNOWN: '没有找到这个项目，可能已不再共享给您。', SESSION_REQUIRED: '登录已过期，请重新登录。', SIGN_IN_REQUIRED: '登录已过期，请重新登录。',
};
export const saleFault = (reason: unknown) => Object.entries(faults).find(([key]) => String(reason).includes(key))?.[1] ?? '没有成功，请检查网络后再试。';

const plain = (text: string) => text.replace(/[&<>"']/g, sign => `&#${sign.charCodeAt(0)};`);
/** The bill as a page to print or to save as PDF. Made on this computer; nothing in it is loaded from elsewhere. */
export function billPage(bill: BillDetail): string {
  const { body } = bill, terms = body.agreement, account = terms.account, cell = (text: string, tag = 'td') => `<${tag}>${plain(text)}</${tag}>`;
  const row = (...cells: string[]) => `<tr>${cells.map(text => cell(text)).join('')}</tr>`, fact = (name: string, text: string) => text ? `<div><dt>${plain(name)}</dt><dd>${plain(text)}</dd></div>` : '';
  const discount = terms.mode === 'DISCOUNT', lines = body.lines.map(line => row(tierNames[line.tier], kwh(line.wh), `${line.price ?? '—'}${line.priceFrom === 'HAND' ? '（手工填写）' : ''}`, ...(discount ? [line.bps ? percent(line.bps) : '—'] : []), line.fen === null ? '—' : yuan(line.fen))).join('');
  const blanks = discount ? '<td></td><td></td><td></td>' : '<td></td><td></td>';
  const extra = (terms.mode === 'SAVING' && body.savedFen !== null ? `<tr><td>省下的电费合计</td>${blanks}${cell(yuan(body.savedFen))}</tr><tr><td>按 ${percent(terms.savingBps!)} 应付</td>${blanks}${cell(yuan(body.energyFen!))}</tr>` : '')
    + (body.surplus ? row('上网电量', kwh(body.surplus.wh), body.surplus.price, ...(discount ? [''] : []), yuan(body.surplus.fen)) : '');
  const title = `${bill.projectName} ${monthText(bill.month)}电费单`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${plain(title)}</title><style>
@page{size:A4;margin:16mm}*{box-sizing:border-box}body{max-width:800px;margin:0 auto;padding:24px;font:15px/1.7 "Microsoft YaHei","PingFang SC",sans-serif;color:#16263a}h1{margin:0 0 4px;font-size:24px;text-align:center}.sub{margin:0 0 18px;text-align:center;color:#5a6b7f}
dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 24px;margin:0 0 16px}dl div{display:flex;gap:10px}dt{flex:none;color:#5a6b7f}dd{margin:0;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse}th,td{padding:8px 10px;border:1px solid #c9d5e2;text-align:right}th:first-child,td:first-child{text-align:left}th{background:#f1f5f9;font-weight:600}
.total{margin:14px 0;font-size:20px;text-align:right}.total b{font-size:24px}section{margin-top:18px;padding:12px 16px;border:1px solid #c9d5e2;border-radius:8px;break-inside:avoid}h2{margin:0 0 6px;font-size:16px}section dl{margin:0}.note{color:#5a6b7f;font-size:13px}.void{color:#b42318;font-weight:600;text-align:center}
button{display:block;margin:0 auto 20px;padding:8px 24px;font:inherit;color:#fff;background:#245ba7;border:0;border-radius:8px;cursor:pointer}@media print{body{padding:0}button{display:none}}@media(max-width:600px){dl{grid-template-columns:1fr}}</style></head><body>
<button type="button" onclick="print()">打印或另存为 PDF</button><h1>电费单</h1><p class="sub">${plain(monthText(bill.month))}</p>${bill.state === 'VOID' ? '<p class="void">这张电费单已作废</p>' : bill.state === 'DRAFT' ? '<p class="void">草稿，还没有出单</p>' : ''}
<dl>${fact('用电方', terms.userName)}${fact('项目', `${bill.projectName}（${bill.projectCode}）`)}${fact('地址', bill.place)}${fact('计价方式', modeText(terms))}${fact('出单日期', bill.issuedOn ?? '')}${fact('付款期限', bill.dueOn ?? '')}</dl>
<table><thead><tr>${['项目', '电量', terms.mode === 'FIXED' ? '单价（元/度）' : '电网电价（元/度）', ...(discount ? ['折扣'] : []), terms.mode === 'SAVING' ? '省下的电费' : '金额'].map(text => cell(text, 'th')).join('')}</tr></thead><tbody>${lines}${extra}</tbody></table>
<p class="total">应付合计 <b>${bill.totalFen === null ? '—' : plain(yuan(bill.totalFen))}</b></p>
${account && (account.bank || account.name || account.number) ? `<section><h2>请付款到业主账户</h2><dl>${fact('户名', account.name)}${fact('账号', account.number)}${fact('开户行', account.bank)}</dl></section>` : terms.accountHidden ? `<p class="note">收款账户：${plain(accountText(terms))}</p>` : ''}
<p class="note">${plain(energyText(body))}${body.lines.some(line => line.priceFrom === 'HAND') ? '标为“手工填写”的电价由业主填写，不是当地公布的电价。' : ''}${body.lines.some(line => line.priceFrom === 'PUBLISHED') ? '电网电价按当地当月公布的价格。' : ''}</p></body></html>`;
}
