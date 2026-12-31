import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { percent, toFen, turningFen } from '../api/settlement';
import ServiceFeeView from './ServiceFeeView.vue';
import SettlementView from './SettlementView.vue';

enableAutoUnmount(afterEach);
afterEach(() => { vi.unstubAllGlobals(); window.location.hash = ''; });

const tiers = [{ name: '基础', licenceFen: 200000, rateBps: 400 }, { name: '成长', licenceFen: 1000000, rateBps: 200 }];
const rule = { revision: 1, tiers, dueDays: 15, carryFen: 10000, minimumBps: 0, stopDays: 30, waitDays: 10, changedAt: null, changedBy: '' };
const term = { from: '2026-03-01', tier: '基础', licenceFen: 200000, rateBps: 400, dueFen: 200000, paidOn: null, receipt: '', invoiceNo: '' };
const bill = { id: 'b1', month: '2026-03', orders: 3, incomeFen: 409800, feeFen: 16392, broughtFen: 0, totalFen: 16392, state: 'DUE', dueOn: '2026-04-17', overdue: true, paidOn: null, receipt: '', invoiceNo: '' };
const contract = { id: 'c1', name: '某某能源', sample: false, startsOn: '2026-03-01', endsOn: null, note: '', revision: 1, stoppedAt: null, stoppedBy: '', canStop: false, invoice: null,
  sites: [{ id: 's1', name: '一号站', hint: 'ABCD', lastReportAt: '2026-04-01T01:00:00Z', dataActive: true }, { id: 's2', name: '二号站', hint: 'EFGH', lastReportAt: null, dataActive: true }], terms: [term], running: [] };
const empty = { issuing: true, today: '2026-12-31', rule: { ...rule, tiers: [] }, contracts: [], bills: [], grants: [{ id: 'g1', name: '一号站', hint: 'ABCD' }, { id: 'g2', name: '二号站', hint: 'EFGH' }] };
const full = { ...empty, rule, contracts: [contract], grants: [],
  bills: [{ ...bill, contractId: 'c1', name: '某某能源', sample: false, sites: [{ site: '一号站', orders: 2, incomeFen: 309800, feeFen: 12392 }, { site: '二号站', orders: 1, incomeFen: 100000, feeFen: 4000 }] }] };

function server(answers: object[]) {
  const sent: [string, string, unknown][] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (init?.method) sent.push([init.method, String(input).split('/admin/')[1]!, init.body ? JSON.parse(String(init.body)) : undefined]);
    return Response.json(answers.length > 1 ? answers.shift() : answers[0]);
  });
  return sent;
}
const card = (page: ReturnType<typeof mount>, title: string) => page.findAll('button').find(button => button.text().includes(title))!;

it('reckons in whole fen and says from where the next tier pays', () => {
  expect([toFen('2000'), toFen('0.5'), toFen(''), toFen('abc'), toFen('-1')]).toEqual([200000, 50, null, null, null]);
  expect(percent(250)).toBe('2.5%');
  // (10,000 - 2,000) / (4% - 2%) = 400,000 yuan
  expect(turningFen(tiers[0]!, tiers[1]!)).toBe(40000000);
  expect(turningFen(tiers[1]!, tiers[0]!)).toBeNull();
});

it('asks for the tiers first, since no price comes with the program', async () => {
  const sent = server([empty, { ...empty, rule }]);
  const page = mount(SettlementView);
  await flushPromises();
  expect(card(page, '收费规则').text()).toContain('还没有填写');
  await card(page, '客户合同').trigger('click');
  expect(page.get('[data-new]').attributes('disabled')).toBeDefined();
  expect(page.get('[data-sample]').attributes('disabled')).toBeDefined();
  expect(sent).toEqual([]);
});

it('saves tiers typed in yuan and percent', async () => {
  const sent = server([empty, { ...empty, rule }]);
  const page = mount(SettlementView);
  await flushPromises();
  await card(page, '收费规则').trigger('click');
  await page.get('[data-edit-rule]').trigger('click');
  await page.get('[data-add-tier]').trigger('click');
  const typed = ['基础', '2000', '4', '成长', '10000', '2'], inputs = page.findAll('[data-tier] input');
  for (const [index, value] of typed.entries()) await inputs[index]!.setValue(value);
  expect(page.get('[data-rule-form]').text()).toContain('累计收入超过 ¥400,000.00 的客户，选“成长”比“基础”划算');
  await page.get('[data-minimum]').setValue('20');
  await page.get('[data-rule-form]').trigger('submit');
  await flushPromises();
  expect(sent).toEqual([['PUT', 'settlement/rule', { tiers, dueDays: 15, carryFen: 10000, minimumBps: 2000, stopDays: 30, waitDays: 10, expectedRevision: 1 }]]);
  expect(page.get('[data-rule]').text()).toContain('¥10,000.00');
});

it('makes one contract for a company with two sites and writes a payment down', async () => {
  const sent = server([{ ...empty, rule }, full, full]);
  const page = mount(SettlementView);
  await flushPromises();
  await card(page, '客户合同').trigger('click');
  await page.get('[data-new]').trigger('click');
  await page.get('[data-contract-form] input').setValue('某某能源');
  expect(page.get('[data-create]').attributes('disabled')).toBeDefined();
  for (const box of page.findAll('[data-contract-form] input[type="checkbox"]')) await box.setValue(true);
  await page.get('[data-contract-form]').trigger('submit');
  await flushPromises();
  expect(sent[0]).toEqual(['POST', 'settlement/contracts', { name: '某某能源', grantIds: ['g1', 'g2'], tier: tiers[0], startsOn: '2026-12-31', note: '' }]);
  const shown = page.get('[data-contract="c1"]');
  expect(shown.text()).toContain('基础，技术服务费 4%');
  // Only a site that never reported can be taken out.
  expect(shown.findAll('[data-site]').map(row => row.find('[data-remove-site]').exists())).toEqual([false, true]);
  await shown.get('[data-pay-term]').trigger('click');
  await page.get('[data-pay] input[maxlength="80"]').setValue('招行 0410');
  await page.get('[data-pay]').trigger('submit');
  await flushPromises();
  expect(sent[1]).toEqual(['PUT', 'settlement/contracts/c1/terms/2026-03-01/payment', { paidOn: '2026-12-31', receipt: '招行 0410', invoiceNo: '' }]);
});

it('shows what is due on the card and every line behind a bill', async () => {
  server([full, { entries: [{ site: '一号站', ref: 'A1', refund: '', at: '2026-03-05T04:00:00Z', amountFen: 9900, rateBps: 400, feeFen: 396 }] }]);
  const page = mount(SettlementView);
  await flushPromises();
  expect(card(page, '技术服务费账单').text()).toContain('1 张待收款，共 ¥163.92');
  await card(page, '技术服务费账单').trigger('click');
  expect(page.get('[data-bill="b1"]').text()).toContain('已逾期');
  await page.get('[data-show]').trigger('click');
  await flushPromises();
  expect(page.get('[data-detail]').text()).toContain('二号站：1 笔，收入 ¥1,000.00，技术服务费 ¥40.00');
  expect(page.findAll('[data-entry]')).toHaveLength(1);
});

it('tells a site without a contract that nothing is sent', async () => {
  server([{ issuing: false, hasCode: false, reportedAt: null, triedAt: null, error: null, contract: null, terms: [], bills: [] }]);
  const page = mount(ServiceFeeView);
  await flushPromises();
  expect(page.get('[data-none]').text()).toContain('不会上报任何订单');
  expect(page.find('[data-run]').exists()).toBe(false);
});

it('shows a site its bills and reports when asked', async () => {
  const mine = { issuing: false, hasCode: true, reportedAt: '2026-04-01T01:00:00Z', triedAt: '2026-04-02T01:00:00Z', error: '连不上对方服务器，恢复后会自动补报。',
    contract: { name: '某某能源', site: '一号站', startsOn: '2026-03-01', endsOn: null }, terms: [term], bills: [bill] };
  const sent = server([mine, { ...mine, error: null }]);
  const page = mount(ServiceFeeView);
  await flushPromises();
  expect(page.get('[data-contract]').text()).toContain('上一次没有报成功');
  expect(page.get('[data-bill]').text()).toContain('¥163.92');
  await page.get('[data-run]').trigger('click');
  await flushPromises();
  expect(sent).toEqual([['POST', 'service-fee/run', undefined]]);
  expect(page.get('[role="status"]').text()).toBe('已上报。');
});

it('stops the data of a customer only after the owner confirms, and shows what goes on the invoice', async () => {
  const late = { ...full, contracts: [{ ...contract, canStop: true, invoice: { kind: 'NORMAL', title: '某某能源有限公司', taxNo: '91440300MA5EXAMPLE', address: '', phone: '', bank: '', account: '', email: '' } }] };
  const sent = server([late, { ...late, contracts: [{ ...late.contracts[0], canStop: false, stoppedAt: '2026-12-31T02:00:00Z', stoppedBy: '负责人' }] }]);
  const page = mount(SettlementView);
  await flushPromises();
  await card(page, '客户合同').trigger('click');
  expect(page.get('[data-invoice]').text()).toContain('税号 91440300MA5EXAMPLE');
  await page.get('[data-stop]').trigger('click');
  expect(sent).toEqual([]);
  await page.get('[data-stop-confirm]').trigger('click');
  await flushPromises();
  expect(sent).toEqual([['POST', 'settlement/contracts/c1/stop', undefined]]);
  expect(page.get('[data-stopped]').text()).toContain('已由负责人停用');
  expect(page.find('[data-reopen]').exists()).toBe(true);
});

it('lets a site type in what goes on its invoices', async () => {
  const mine = { issuing: false, hasCode: true, reportedAt: null, triedAt: null, error: null,
    contract: { name: '某某能源', site: '一号站', startsOn: '2026-03-01', endsOn: null, stopped: true, invoice: null }, terms: [], bills: [] };
  const sent = server([mine, mine]);
  const page = mount(ServiceFeeView);
  await flushPromises();
  expect(page.get('[data-stopped]').text()).toContain('已停用本站的数据更新');
  await page.get('[data-invoice-open]').trigger('click');
  const inputs = page.findAll('[data-invoice-form] input');
  await inputs[0]!.setValue('某某能源有限公司');
  await inputs[1]!.setValue('91440300MA5EXAMPLE');
  await page.get('[data-invoice-form]').trigger('submit');
  await flushPromises();
  expect(sent).toEqual([['PUT', 'service-fee/invoice', { kind: 'NORMAL', title: '某某能源有限公司', taxNo: '91440300MA5EXAMPLE', address: '', phone: '', bank: '', account: '', email: '' }]]);
});

it('shows a code to scan for an unpaid bill and sees when the money arrived', async () => {
  vi.useFakeTimers();
  const mine = { issuing: false, hasCode: true, reportedAt: '2026-04-01T01:00:00Z', triedAt: '2026-04-02T01:00:00Z', error: null,
    contract: { name: '某某能源', site: '一号站', startsOn: '2026-03-01', endsOn: null, stopped: false, invoice: null }, terms: [term], bills: [bill] };
  const sent = server([mine, { month: '2026-03', amountFen: 16392, qrImage: 'data:image/svg+xml;base64,AAAA', expiresAt: '2026-04-05T04:00:00Z' }, mine,
    { ...mine, bills: [{ ...bill, state: 'PAID', paidOn: '2026-04-05', overdue: false }] }]);
  const page = mount(ServiceFeeView);
  await flushPromises();
  await page.get('[data-pay-open]').trigger('click');
  await flushPromises();
  expect(page.get('[data-pay]').text()).toContain('¥163.92');
  expect(page.get('[data-pay] img').attributes('src')).toBe('data:image/svg+xml;base64,AAAA');
  await page.get('[data-arrived]').trigger('click');
  await flushPromises();
  expect(page.get('[role="alert"]').text()).toContain('还没有收到付款');
  await vi.advanceTimersByTimeAsync(5000);
  await flushPromises();
  expect(sent).toEqual([['POST', 'service-fee/bills/2026-03/code', undefined], ['POST', 'service-fee/bills/2026-03/check', undefined], ['POST', 'service-fee/bills/2026-03/check', undefined]]);
  expect(page.find('[data-pay]').exists()).toBe(false);
  expect(page.get('[role="status"]').text()).toBe('2026 年 3 月的账单已付清。');
  expect(page.find('[data-pay-open]').exists()).toBe(false);
  vi.useRealTimers();
});
