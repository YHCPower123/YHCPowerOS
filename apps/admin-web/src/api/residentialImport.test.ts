import { afterEach,expect,it,vi } from 'vitest';
import { previewResidentialWorkbook } from './residentialImport';

afterEach(()=>vi.unstubAllGlobals());
it.each([
 ['IMPORT_ARCHIVE_INVALID','工作簿文件结构不受支持或已损坏。请另存为.xlsx后重试。'],
 ['IMPORT_XML_INVALID','工作簿内部数据无法读取。请另存为.xlsx后重试。'],
 ['IMPORT_WORKBOOK_UNREADABLE','无法读取工作簿内容。请另存为.xlsx后重试。'],
 ['IMPORT_FORMULA_UNSUPPORTED','工作簿含公式，请将公式转换为实际值后上传。'],
 ['IMPORT_ACTIVE_CONTENT','工作簿含不支持的宏或嵌入内容，请另存为不含这些内容的.xlsx。'],
 ['IMPORT_EXTERNAL_LINK','工作簿含外部链接，请移除链接后上传。'],
 ['UNKNOWN','工作簿无法读取。请确认文件可正常打开并另存为.xlsx后重试。'],
])('shows only safe categorized workbook errors: %s',async(reason,message)=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({code:'IMPORT_FILE_INVALID',message:'private path /tmp/secret',details:[{code:reason,message:'private path /tmp/secret'}]}),{status:422})));
 await expect(previewResidentialWorkbook('CN',new File(['xlsx'],'居民.xlsx',{type:'application/octet-stream'}))).rejects.toThrow(message);
});
it('preserves the neutral fallback for the old backend without details',async()=>{
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({code:'IMPORT_FILE_INVALID'}),{status:422}));vi.stubGlobal('fetch',fetcher);
 await expect(previewResidentialWorkbook('CN',new File(['xlsx'],'居民.xlsx'))).rejects.toThrow('工作簿无法读取。请确认文件可正常打开并另存为.xlsx后重试。');
 expect(new Headers(fetcher.mock.calls[0]![1].headers).get('Content-Type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
});
