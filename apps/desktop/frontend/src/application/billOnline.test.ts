import { expect, it } from 'vitest';
import { hideCustomer, joinBillReviews, onlineBillReview, withoutDoubtfulBills, type OnlineBill } from './billOnline';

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
  expect(parts.meters[0]!.months[0]).toMatchObject({ totalKwh: '54', bandKwh: [null, '24', '20', '10', null], bandPrices: [null, '1.1', null, '0.3', null],
    maxDemandKw: '4', demandSources: [{ file: 'b.pdf' }], sources: [{ file: 'a.pdf', method: 'OCR' }, { file: 'b.pdf' }] });
  const conflict = joinBillReviews([review([read()]), review([read({ totalKwh: '28' })], 'b.pdf')]);
  expect(conflict.meters[0]!.months[0]!.checks).toEqual(['同一账期有两份账单，电量不一样']);
});

it('leaves doubtful bills to a person when nobody looks at the single numbers', () => {
  const data = joinBillReviews([review([read(), read({ month: '2026-05', start: '2026-05-01', end: '2026-05-31', pages: [2], checks: ['没有读到电量'] }), read({ month: null, pages: [2] })])]);
  expect(data.needsReview).toEqual([{ file: 'a.pdf', page: 2 }]);
  const sure = withoutDoubtfulBills(data);
  expect(sure.meters[0]!.months.map(row => row.month)).toEqual(['2026-04']);
  expect(sure.needsReview).toHaveLength(2);
  expect(withoutDoubtfulBills(sure)).toBe(sure);
});
