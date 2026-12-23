import type {WorkbookData} from './loadWorkbookImport';

/** Original tagged-bill text normalization, shared by worker intake and the bill editor. */
export function excelBillDocumentPages(workbook:WorkbookData){
  const dateKeys = /^(用电开始时间|用电结束时间)\s*[：:]?\s*(.*)$/u;
  const pages = workbook.sheets.map(sheet => sheet.rows.map(row => {
    const line = row.flatMap(cell => cell.value == null ? [] : [String(cell.value).normalize('NFKC').trim()]).filter(Boolean).join(' ');
    const date = line.match(dateKeys);
    if (date) {
      const value = date[2]!.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})(?:日|\b)/u);
      if (value) return date[1] + '：' + value[1] + value[2]!.padStart(2, '0') + value[3]!.padStart(2, '0');
      if (/^\d{5}$/.test(date[2]!) && Number(date[2]) >= 25569) {
        const offset = sheet.date1904 ? 24107 : 25569;
        return date[1] + '：' + new Date((Number(date[2]) - offset) * 86400000).toISOString().slice(0, 10).replaceAll('-', '');
      }
      return date[1] + '：' + date[2];
    }
    return line.replace(/^(计量点编号|结算户名|用电地址)\s*[：:]?\s*/u, '$1：');
  }).join('\n')).filter(page => page.trim());
  if (pages.reduce((size, page) => size + new TextEncoder().encode(page).byteLength, 0) > 512 * 1024) throw Error('BILL_ZIP_LIMIT');
 return pages;
}
export function isTaggedExcelBill(pages:readonly string[]){
 const text=pages.join('\n');return /计量点编号[：:]/u.test(text)&&/用电开始时间[：:]/u.test(text)&&/用电结束时间[：:]/u.test(text);
}
