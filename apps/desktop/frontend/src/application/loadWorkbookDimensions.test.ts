import { expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { readLoadWorkbook } from './loadWorkbook.worker';

async function declaredAsOneCell(rows: unknown[][]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), '原始负荷');
  const zip = await JSZip.loadAsync(XLSX.write(book, { type: 'array', bookType: 'xlsx' }));
  const sheet = zip.file('xl/worksheets/sheet1.xml')!;
  zip.file(sheet.name, (await sheet.async('string')).replace(/<dimension ref="[^"]*"\/>/, '<dimension ref="A1"/>'));
  return zip.generateAsync({ type: 'uint8array' });
}

it('reads every stored load cell when a workbook incorrectly declares only A1', async () => {
  const bytes = await declaredAsOneCell([
    ['日期时间', '功率'], ['2026-01-01 00:00', 12.5], ['2026-01-01 01:00', 0],
  ]);
  const sheet = readLoadWorkbook('原件.xlsx', bytes).sheets[0]!;
  expect(sheet.rows.map(row => row.map(cell => cell.value))).toEqual([
    ['日期时间', '功率'], ['2026-01-01 00:00', 12.5], ['2026-01-01 01:00', 0],
  ]);
});

it('still rejects actual cells beyond the load column limit despite an understated dimension', async () => {
  const row = Array.from({ length: 129 }, (_, i) => i);
  const bytes = await declaredAsOneCell([row]);
  expect(() => readLoadWorkbook('超限.xlsx', bytes)).toThrow('128列');
});
