import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import type { BuildPort } from '../../application/buildRecords';
import type { ProjectRecord } from '../../application/projectRecords';
import { billPage, bpsOf, energyText, fenOf, missingText, modeText, monthBefore, saleFault, typed, type Agreement, type BillDetail, type OwnShare, type PriceKey, type ProjectSale as Sale } from '../../application/projectSale';
import OwnShares from './OwnShares.vue';
import ProjectSale from './ProjectSale.vue';

const project = { id: 'p', code: 'YP00000001', name: '一号厂房屋顶' } as ProjectRecord;
const key: PriceKey = { userCategory: '示例用电', userType: '示例类别', voltageLevel: '示例电压', billingMode: '示例制', priceComponent: null, taxIncluded: true };
// All numbers are invented.
const terms = (more: Partial<Agreement> = {}): Agreement => ({ id: 1, fromDay: '2026-10-01', userName: '示例工厂', userContact: '示例联系人', mode: 'DISCOUNT', discounts: { ALL: 8500 }, fixedPrice: null, savingBps: null, priceKey: key, surplusPrice: null, billDay: 5, payDays: 15,
  account: { bank: '示例银行', name: '示例公司', number: 'SAMPLE-1' }, ...more });
const detail = (more: Partial<BillDetail> = {}): BillDetail => ({ id: 'b', month: '2026-11', state: 'DRAFT', totalFen: 102000, receivedFen: 0, openFen: 0, issuedOn: null, dueOn: null, overdue: false, invoicedOn: null, invoiceNote: '', byHand: false, projectName: '一号厂房屋顶', projectCode: 'YP00000001', place: '某某路 1 号',
  body: { month: '2026-11', agreement: terms(), byHand: false, pricesPublished: true, periodsKnown: true, ledgerUnclear: false, energy: { from: 'LEDGER', records: 2880, lastSeq: 2900, missingMinutes: 180, spreadWh: 0 }, typed: { kwh: null, surplusKwh: null, prices: {} },
    lines: [{ tier: 'PEAK', wh: 1_000_000, price: '1.2', priceFrom: 'PUBLISHED', bps: 8500, fen: 102000 }], missing: [], savedFen: null, surplus: null, energyFen: 102000, totalFen: 102000 },
  receipts: [], events: [{ state: 'DRAFT', note: '', at: '2026-12-05T04:00:00+00:00' }], ...more });
const sale = (more: Partial<Sale> = {}): Sale => ({ canChange: true, retired: false, today: '2026-12-31', agreements: [terms()], currentAgreement: 1, accountOld: false, bills: [], waiting: [], years: [], parties: [], shares: [], split: [], unsplitFen: 0, payouts: [], ...more });
const row = (bill: BillDetail) => { const { body: _body, receipts: _receipts, events: _events, projectName: _name, projectCode: _code, place: _place, ...rest } = bill; return rest; };

async function page(first: Sale, bill = detail()) {
  const port = { sale: vi.fn<BuildPort['sale']>().mockResolvedValue(first), saleBill: vi.fn<BuildPort['saleBill']>().mockResolvedValue({ bill }), salePrices: vi.fn<BuildPort['salePrices']>().mockResolvedValue({ choices: [{ key, rates: { PEAK: '1.2', VALLEY: '0.4' } }] }) };
  const w = mount(ProjectSale, { props: { project, port: port as unknown as BuildPort } });
  await flushPromises();
  return { w, port };
}

it('reads typed amounts exactly and refuses everything else', () => {
  expect([fenOf('1020.05'), fenOf(' 3 '), fenOf('1.005'), fenOf('-1'), fenOf(''), fenOf('1,000')]).toEqual([102005, 300, null, null, null, null]);
  expect([bpsOf('33.33'), bpsOf('100'), bpsOf('0'), bpsOf('100.01'), bpsOf('八')]).toEqual([3333, 10000, null, null, null]);
  expect([typed('0.55', 8, 1000), typed('1e3', 3), typed('1001', 8, 1000)]).toEqual(['0.55', null, null]);
  expect([monthBefore('2026-12-31'), monthBefore('2027-01-05')]).toEqual(['2026-11', '2026-12']);
});
it('says how it is priced, what is missing and where the energy comes from', () => {
  expect(modeText(terms())).toBe('电网电价的 85%');
  expect(modeText(terms({ discounts: { PEAK: 9000, VALLEY: 8050 } }))).toBe('电网电价的 高峰 90%，低谷 80.5%');
  expect(modeText(terms({ mode: 'SAVING', discounts: {}, savingBps: 7000 }))).toContain('分 70%');
  expect(missingText('PRICE:VALLEY', detail().body)).toContain('低谷');
  expect(missingText('KWH', { ...detail().body, ledgerUnclear: true })).toContain('手工填写');
  expect(energyText(detail().body)).toContain('约 3 小时没有记录');
  expect(saleFault(Error('BUILD_SALE_ACCOUNT_OLD'))).toContain('换过业主');
});
it('makes a page to print that carries the account, marks what was typed and runs nothing of a name', () => {
  const now = detail({ state: 'ISSUED', issuedOn: '2026-12-05', dueOn: '2026-12-20', projectName: '<img src=x onerror=alert(1)>' });
  const html = billPage({ ...now, body: { ...now.body, lines: [{ ...now.body.lines[0]!, priceFrom: 'HAND' }] } });
  expect(html).not.toContain('<img');
  const shown = new DOMParser().parseFromString(html, 'text/html').body.textContent!;
  for (const text of ['示例工厂', '2026年11月', 'SAMPLE-1', '1.2（手工填写）', '1,020.00 元', '2026-12-20', '<img src=x']) expect(shown).toContain(text);
  expect(shown).not.toContain('示例联系人');
  expect(billPage(detail())).toContain('草稿，还没有出单');
});
it('says that the account of the owner before is not shown, on the page and on the printed bill', async () => {
  const { account: _account, ...rest } = terms(), old: Agreement = { ...rest, account: null, accountHidden: 'OWNER_BEFORE' }, bill = detail({ state: 'ISSUED', issuedOn: '2026-12-05', dueOn: '2026-12-20', body: { ...detail().body, agreement: old } });
  const { w } = await page(sale({ agreements: [old], accountOld: true, bills: [row(bill)] }), bill);
  expect(w.get('[data-section=terms]').text()).toContain('原业主的收款账户不显示');
  await w.get('[data-terms-edit]').trigger('click');
  expect((w.get('[data-terms-number]').element as HTMLInputElement).value).toBe('');
  await w.get('[data-bill-row=b] button').trigger('click');
  await flushPromises();
  expect(w.get('[data-bill]').text()).toContain('原业主的收款账户不显示');
  expect(billPage(bill)).toContain('原业主的收款账户不显示');
  expect(billPage(bill)).not.toContain('请付款到业主账户');
});
it('begins with the agreement and sends exactly what was typed', async () => {
  const { w, port } = await page(sale({ agreements: [], currentAgreement: null }));
  expect(w.find('[data-section=bills]').exists()).toBe(false);
  await w.get('[data-terms-new]').trigger('click');
  await flushPromises();
  expect(port.salePrices).toHaveBeenCalledWith('p', '2026-11');
  await w.get('[data-terms-form]').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('用电方');
  await w.get('[data-terms-user]').setValue(' 示例工厂 ');
  await w.get('[data-terms-form]').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('折扣');
  await w.get('[data-terms-all]').setValue('85');
  await w.get('[data-terms-key]').setValue(0);
  expect(w.get('[data-terms-form]').text()).toContain('高峰 1.2，低谷 0.4');
  await w.get('[data-terms-from]').setValue('2026-10-01');
  await w.get('[data-terms-number]').setValue('SAMPLE-1');
  port.sale.mockResolvedValueOnce(sale({ waiting: ['2026-11'] }));
  await w.get('[data-terms-form]').trigger('submit');
  await flushPromises();
  expect(port.sale).toHaveBeenLastCalledWith('p', 'POST', '/agreements', { fromDay: '2026-10-01', userName: '示例工厂', userContact: '', mode: 'DISCOUNT', discounts: { ALL: 8500 }, fixedPrice: null, savingBps: null, priceKey: key, surplusPrice: null, billDay: 5, payDays: 15, account: { bank: '', name: '', number: 'SAMPLE-1' } });
  expect(w.get('[data-section=terms]').text()).toContain('电网电价的 85%');
  // The other two ways send no price list or no discount.
  await w.get('[data-terms-edit]').trigger('click');
  await w.get('input[value=FIXED]').setValue(true);
  await w.get('[data-terms-price]').setValue('0.55');
  await w.get('[data-terms-form]').trigger('submit');
  await flushPromises();
  expect(port.sale.mock.lastCall![3]).toMatchObject({ mode: 'FIXED', fixedPrice: '0.55', discounts: {}, priceKey: null, fromDay: '2026-12-31' });
});
it('makes the bill of a month, fills in by hand what is missing and issues only after asking', async () => {
  const { w, port } = await page(sale({ waiting: ['2026-11'] }));
  const empty = detail({ totalFen: null, body: { ...detail().body, energy: null, lines: [], missing: ['KWH'], totalFen: null, pricesPublished: false } });
  port.sale.mockResolvedValueOnce(sale({ bills: [row(empty)], bill: empty }));
  await w.get('[data-make="2026-11"]').trigger('click');
  await flushPromises();
  expect(w.get('[data-bill-missing]').text()).toContain('没有这个月的发电记录');
  expect(w.get('[data-bill-issue]').attributes('disabled')).toBeDefined();
  expect(w.find('[data-bill-save]').exists()).toBe(false);
  await w.get('[data-bill-fill]').trigger('click');
  await w.get('[data-hand-form]').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('请填写电量');
  await w.get('[data-hand-total]').setValue('1000.5');
  await w.get('[data-hand-price=ALL]').setValue('0.8');
  const filled = detail({ byHand: true });
  port.sale.mockResolvedValueOnce(sale({ bills: [row(filled)], bill: filled }));
  await w.get('[data-hand-form]').trigger('submit');
  await flushPromises();
  expect(port.sale).toHaveBeenLastCalledWith('p', 'PUT', '/bills/b', { kwh: { ALL: '1000.5' }, surplusKwh: null, prices: { ALL: '0.8' } });
  expect(w.find('[data-bill-hand]').exists()).toBe(true);
  const calls = port.sale.mock.calls.length;
  await w.get('[data-bill-issue]').trigger('click');
  expect(port.sale.mock.calls.length).toBe(calls);
  await w.get('[data-bill-issue-sure]').trigger('click');
  await flushPromises();
  expect(port.sale).toHaveBeenLastCalledWith('p', 'POST', '/bills/b/state', { state: 'ISSUED', note: '' });
});
it('books what was received, not more than is open, and takes a wrong line back', async () => {
  const out = detail({ state: 'ISSUED', issuedOn: '2026-12-05', dueOn: '2026-12-20', openFen: 52000, receivedFen: 50000, overdue: true, receipts: [{ id: 'r', fen: 50000, day: '2026-12-10', note: '', back: false, takenBack: false }] });
  const { w, port } = await page(sale({ bills: [row(out)] }), out);
  expect(w.get('[data-bill-row=b]').text()).toContain('逾期，还差 520.00 元');
  await w.get('[data-bill-row=b] button').trigger('click');
  await flushPromises();
  expect(w.find('[data-bill-fill]').exists()).toBe(false);
  await w.get('[data-bill-receive]').trigger('click');
  await w.get('[data-money-amount]').setValue('520.01');
  await w.get('[data-money-form]').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('520.00');
  await w.get('[data-money-amount]').setValue('520');
  await w.get('[data-money-form]').trigger('submit');
  await flushPromises();
  expect(port.sale).toHaveBeenLastCalledWith('p', 'POST', '/bills/b/receipts', { amountFen: 52000, day: '2026-12-31', note: '' });
  await w.get('[data-receipt-back]').trigger('click');
  await w.get('[data-receipt-back-sure]').trigger('click');
  await flushPromises();
  expect(port.sale).toHaveBeenLastCalledWith('p', 'POST', '/bills/b/receipts/r/back', { note: '' });
});
it('divides only when the shares are exactly the whole, and shows a code once', async () => {
  const { w, port } = await page(sale());
  await w.get('[data-share-edit]').trigger('click');
  const names = w.findAll('[data-share-name]'), parts = w.findAll('[data-share-bps]');
  await names[0]!.setValue('甲方'); await names[1]!.setValue('乙方');
  await parts[0]!.setValue('60'); await parts[1]!.setValue('39.99');
  await w.get('[data-share-form]').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('99.99%');
  await parts[1]!.setValue('40');
  await w.get('[data-cut-more]').trigger('click');
  await w.get('[data-cut-name]').setValue('还贷');
  await w.get('[data-cut-amount]').setValue('100');
  const parties = [{ id: 'x', name: '甲方', linked: false, codeUntil: null, dueFen: 6000, paidFen: 0 }, { id: 'y', name: '乙方', linked: true, codeUntil: null, dueFen: 4000, paidFen: 4000 }];
  const divided = sale({ parties, shares: [{ id: 1, fromDay: '2026-10-01', parties: [{ party: 'x', bps: 6000 }, { party: 'y', bps: 4000 }], deductions: [{ name: '还贷', fen: 10000 }] }], split: [{ month: '2026-11', party: null, deduction: '还贷', fen: 10000 }, { month: '2026-11', party: 'x', deduction: null, fen: 6000 }] });
  port.sale.mockResolvedValueOnce(divided);
  await w.get('[data-share-form]').trigger('submit');
  await flushPromises();
  expect(port.sale).toHaveBeenLastCalledWith('p', 'POST', '/shares', { fromDay: '2026-10-01', parties: [{ id: null, name: '甲方', bps: 6000 }, { id: null, name: '乙方', bps: 4000 }], deductions: [{ name: '还贷', fen: 10000 }] });
  expect(w.get('[data-split="2026-11"]').text()).toContain('扣除 还贷 100.00 元，甲方 60.00 元');
  expect(w.get('[data-party=y]').find('[data-pay]').exists()).toBe(false);
  await w.get('[data-party=x] [data-pay]').trigger('click');
  await w.get('[data-pay-amount]').setValue('60.01');
  await w.get('[data-pay-form]').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('60.00');
  port.sale.mockResolvedValueOnce({ ...divided, invite: { party: 'x', code: 'ABCDE23456' } });
  await w.get('[data-invite]').trigger('click');
  await flushPromises();
  expect(w.get('[data-invite-code]').text()).toContain('ABCDE23456');
});
it('lets who may not change only read', async () => {
  const out = detail({ state: 'ISSUED', issuedOn: '2026-12-05', dueOn: '2027-01-20', openFen: 102000 });
  const { w } = await page(sale({ canChange: false, waiting: ['2026-10'], bills: [row(out)] }), out);
  for (const name of ['data-make', 'data-terms-edit', 'data-share-edit']) expect(w.find(`[${name}]`).exists()).toBe(false);
  await w.get('[data-bill-row=b] button').trigger('click');
  await flushPromises();
  expect(w.find('[data-bill-save]').exists()).toBe(true);
  for (const name of ['data-bill-receive', 'data-bill-void', 'data-bill-confirm', 'data-bill-invoice']) expect(w.find(`[${name}]`).exists()).toBe(false);
});
it('shows an invited account its part after it has seen whose project it is', async () => {
  const { userContact: _contact, account: _account, ...open } = terms(), body = { ...detail().body, agreement: open };
  const mine: OwnShare = { project: 'p', name: '一号厂房屋顶', code: 'YP00000001', party: '乙方', bps: 4000, dueFen: 4000, paidFen: 1000, dues: [{ month: '2026-11', fen: 4000 }], payouts: [], bills: [{ id: 'b', month: '2026-11', state: 'ISSUED', totalFen: 102000, body }] };
  const ownShares = vi.fn<BuildPort['ownShares']>().mockResolvedValueOnce({ shares: [] }).mockResolvedValueOnce({ found: { project: '一号厂房屋顶', party: '乙方' } }).mockResolvedValueOnce({ shares: [mine] });
  const w = mount(OwnShares, { props: { port: { ownShares } as unknown as BuildPort } });
  await flushPromises();
  await w.get('[data-own-code]').setValue(' ABCDE23456 ');
  await w.get('form').trigger('submit');
  await flushPromises();
  expect(ownShares).toHaveBeenLastCalledWith('/look', 'ABCDE23456');
  expect(w.get('[data-own-found]').text()).toContain('乙方');
  await w.get('[data-own-accept]').trigger('click');
  await flushPromises();
  expect(ownShares).toHaveBeenLastCalledWith('/accept', 'ABCDE23456');
  expect(w.get('[data-own=p]').text()).toContain('30.00 元');
});
