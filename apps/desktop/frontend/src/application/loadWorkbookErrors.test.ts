import { expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {readLoadWorkbook} from './loadWorkbook.worker';
import {mapLoadWorksheet} from './loadWorkbookImport';

const workbook = () => {
 const book=XLSX.utils.book_new();
 const description=XLSX.utils.aoa_to_sheet([['辅助公式']]);
 description.A2={t:'e',v:7,f:'1/0'};description['!ref']='A1:A2';
 XLSX.utils.book_append_sheet(book,description,'封面');
 for(let i=1;i<=5;i++){
  const sheet=XLSX.utils.aoa_to_sheet([['时间戳','负荷','内部公式'],['2026-11-01 00:00',i,null],['2026-11-01 01:00',0,null]]);
  sheet.C2={t:'e',v:7,f:'1/0'};
  XLSX.utils.book_append_sheet(book,sheet,'计量点'+i);
 }
 return new Uint8Array(XLSX.write(book,{type:'array',bookType:'xlsx'}));
};
it('opens all independently mapped meter sheets when unrelated formula cells have errors',()=>{
 const wb=readLoadWorkbook('sample.xlsx',workbook());
 expect(wb.sheets.map(s=>s.name)).toEqual(['封面','计量点1','计量点2','计量点3','计量点4','计量点5']);
 const values=wb.sheets.slice(1).map(s=>mapLoadWorksheet(s,{format:'LONG',headerRow:0,roles:['DATETIME','DATA','IGNORE']}));
 expect(values.map(v=>v.map(row=>row.value))).toEqual([['1','0'],['2','0'],['3','0'],['4','0'],['5','0']]);
});
it('fails with exact source coordinates if a mapped input contains the error',()=>{
 const sheet=readLoadWorkbook('sample.xlsx',workbook()).sheets[1]!;
 expect(()=>mapLoadWorksheet(sheet,{format:'LONG',headerRow:0,roles:['DATETIME','IGNORE','DATA']}))
  .toThrow('第2行 · 第3列 · 所选输入单元格包含Excel计算错误。');
 expect(()=>mapLoadWorksheet(sheet,{format:'LONG',headerRow:0,roles:['DATETIME','IGNORE','DATA']})).toThrow(expect.objectContaining({
  issues:[expect.objectContaining({row:2,column:3,message:expect.stringContaining('计算错误')})]
 }));
});
