import { expect, it } from 'vitest';
import { adoptBillZipRows } from './billZipIntake';
import { billFundNote } from './couplingBill';
import { emptyBill, mergeEnergyBills } from './couplingProjection';
import { billCustomer, hideCustomer, joinBillReviews, onlineBillReview, withDoubtsNamed, reviewText, billRequests, type OnlineBill } from './billOnline';

const read = (change: Partial<OnlineBill> = {}): OnlineBill => ({ meterNumber: '11238023', assetNumber: null, month: '2026-04',
  start: '2026-04-01', end: '2026-04-30', totalKwh: '27', bandKwh: [null, '12', '10', '5', null], bandPrices: [null, '1.1', '0.7', '0.3', null],
  maxDemandKw: '3', basicChargeMethod: 'DEMAND', billingCapacityKva: null, pages: [1], checks: [], ...change });
const review = (bills: OnlineBill[], file = 'a.pdf') => onlineBillReview({ file, sha256: file, pages: [{ image: 'x' }, { text: 'y' }] }, bills);

it('hides who the customer is and where, and keeps every number of the bill', () => {
  const text = hideCustomer(['结算户名：东莞市示例五金制品有限公司  户号：0312345678', '用电地址 广东省东莞市长安镇示例路 8 号',
    '东莞市示例五金制品有限公司 收', '广东电网有限责任公司东莞供电局', '计量点编号：11238023', '仪表 正有功峰 1,200', '联系电话：13800000000'].join('\n'));
  for (const secret of ['示例', '长安镇', '13800000000']) expect(text).not.toContain(secret);
  for (const kept of ['户号：0312345678', '广东电网有限责任公司', '计量点编号：11238023', '正有功峰 1,200']) expect(text).toContain(kept);
});

it('counts the same bill once and adds two parts of a month', () => {
  const same = joinBillReviews([review([read()]), review([read()], 'b.pdf')]);
  expect(same).toMatchObject({ pdfFiles: 2, duplicates: 1, meters: [{ number: '11238023', suffix: '8023', months: [{ month: '2026-04', totalKwh: '27' }] }] });
  const parts = joinBillReviews([review([read({ end: '2026-04-15' })]), review([read({ start: '2026-04-16', maxDemandKw: '4', bandPrices: [null, '1.10', '0.8', '0.3', null] })], 'b.pdf')]);
  expect(parts.meters[0]!.months[0]).toMatchObject({ totalKwh: '54', bandKwh: ['0', '24', '20', '10', '0'], bandPrices: [null, '1.1', '0.75', '0.3', null], notes: ['分几次结算，单价按电量平均'],
    maxDemandKw: '4', demandSources: [{ file: 'b.pdf' }], sources: [{ file: 'a.pdf', method: 'OCR' }, { file: 'b.pdf' }] });
  const conflict = joinBillReviews([review([read()]), review([read({ totalKwh: '28' })], 'b.pdf')]);
  expect(conflict.meters[0]!.months[0]!.checks).toEqual(['同一账期有两份账单，电量不一样']);
});

it('keeps the fund that was added to the prices from the bill to the project and says so', () => {
  const [first, second] = [read({ end: '2026-04-15', includedFundCnyPerKwh: '0.025' }), read({ start: '2026-04-16', includedFundCnyPerKwh: '0.025' })];
  const meter = joinBillReviews([review([first]), review([second], 'b.pdf')]).meters[0]!;
  const adopted = adoptBillZipRows(emptyBill('2027-01'), meter)!;
  const merged = mergeEnergyBills(emptyBill('2027-01'), adopted.bill);
  expect(merged.months.find(row => row.month === '2026-04')).toMatchObject({ includedFundCnyPerKwh: '0.025', bandPrices: [null, '1.1', '0.7', '0.3', null] });
  expect(billFundNote(merged.months)).toBe('电价是每度电的到户价，已加上账单单列的基金附加：4月 0.025 元。');
  expect(billFundNote(emptyBill('2027-01').months)).toBe('');
  const corrected = joinBillReviews([review([read()])]).meters[0]!;
  expect(adoptBillZipRows(merged, corrected)!.bill.months.find(row => row.month === '2026-04')).not.toHaveProperty('includedFundCnyPerKwh');
});

it('goes on with a doubtful bill and says what to compare', () => {
  const data = joinBillReviews([review([read(), read({ month: '2026-05', start: '2026-05-01', end: '2026-05-31', pages: [2], checks: ['峰段的电量、电价和电费对不上'] }),
    read({ month: null, pages: [2], checks: ['没有读到账期'] }), read({ meterNumber: null, checks: ['没有读到计量点编号'] })])]);
  const named = withDoubtsNamed(data);
  expect(named.meters.map(meter => meter.months.map(row => row.month))).toEqual([['2026-04', '2026-05']]);
  expect(named.needsReview!.map(reviewText)).toEqual(['a.pdf 第 2 页：没有读到账期。没有计入，请核对原件。',
    'a.pdf 第 2 页：峰段的电量、电价和电费对不上。请对照原件核对后再确认。', 'a.pdf 第 1 页：没有读到计量点编号。没有计入，请核对原件。']);
  const sure = joinBillReviews([review([read()])]);
  expect(withDoubtsNamed(sure)).toBe(sure);
});

it('keeps the district of the place of use, which prices need, and no street', () => {
  const kept = (address: string) => hideCustomer(`用电地址：${address}`);
  expect(kept('广东省广州市番禺区示例街示例路 8 号')).toBe('用电地址：广东省广州市番禺区（已隐去）');
  expect(kept('广东省东莞市示例镇金示例工业区示例路')).toBe('用电地址：广东省东莞市（已隐去）');
  expect(kept('示例路 8 号')).toBe('用电地址：（已隐去）');
  expect(review([read({ region: '广东省东莞市' })]).meters[0]!.locationText).toBe('广东省东莞市');
});

it('adds settlements that share a day, and a band that only one of them has', () => {
  const parts = joinBillReviews([review([read({ start: '2026-04-20', end: '2026-05-01', totalKwh: '30', bandKwh: [null, '12', '10', '5', '3'], bandPrices: [null, '1.1', '0.7', null, '0.2'] }),
    read({ start: '2026-04-01', end: '2026-04-20', pages: [2] })])]);
  expect(parts).toMatchObject({ duplicates: 0, meters: [{ months: [{ totalKwh: '57', bandKwh: ['0', '24', '20', '10', '3'], bandPrices: [null, '1.1', '0.7', null, '0.2'] }] }] });
  expect(parts.meters[0]!.months[0]!.checks).toBeUndefined();
});

it('cuts a long document before a page with energy on it', () => {
  const energy = { text: '正向有功(总)' }, more = { text: '说明' };
  expect(billRequests([energy, more, energy, energy, more, energy, more]).map(pages => pages.length)).toEqual([5, 2]);
  expect(billRequests(Array(13).fill({ image: 'x' })).map(pages => pages.length)).toEqual([6, 6, 1]);
  expect(billRequests(Array(7).fill(more)).map(pages => pages.length)).toEqual([6, 1]);
});

it('hides the names a statement mentions beside the customer data', () => {
  const text = hideCustomer('尊敬的 苏州示例化工有限公司：\n导出人员：张示例  导出时间：2026-05-02\n有功总  1200');
  for (const name of ['苏州示例化工', '张示例']) expect(text).not.toContain(name);
  expect(text).toContain('有功总  1200');
});

it('names the customer of a bill, also where only another page of it does', () => {
  expect(billCustomer('结算户名：东莞市示例五金制品有限公司  户号：0312345678\n用电地址：示例')).toBe('东莞市示例五金制品有限公司');
  expect(billCustomer('户名 示例化工 (苏州) 有限公司 户号：3200')).toBe('示例化工 (苏州) 有限公司');
  for (const text of ['户名：东莞**公司', '户名：广东电网有限责任公司', '有功总  1200']) expect(billCustomer(text)).toBeNull();
  const texts = { file: 'a.pdf', sha256: 'a', pages: [{ text: 'x' }, { text: 'y' }], customers: ['示例五金', null] };
  expect(onlineBillReview(texts, [read(), read({ meterNumber: '2', pages: [2] })]).meters.map(meter => meter.customerName)).toEqual(['示例五金', '示例五金']);
  const picture = (customerName: string | null) => review([read({ customerName, month: customerName ? '2026-04' : '2026-05' })]);
  expect(joinBillReviews([picture('示例五金'), picture(null)]).meters[0]!.customerName).toBe('示例五金');
  expect(joinBillReviews([picture('示例五金'), review([read({ customerName: '另一家', month: '2026-05' })])]).meters[0]!.customerName).toBeNull();
});
