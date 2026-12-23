import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { knowledgeWord } from './knowledgeExport';

describe('knowledge Word uses the frozen readable source', () => {
  it('keeps headings, table values, sources and the accepted brand editable', async () => {
    const article = { id:'TEST-READ',version:4,title:'合成教学文章',categoryId:'TEST',sourceVersion:'fixture',kind:'KNOWLEDGE' as const,
      summary:'合成摘要',layers:[{id:'ARTICLE' as const,text:'## 适用范围\n合成正文\n\n| 项目 | 读数 |\n| --- | --- |\n| 缺测 | — |\n| 真零 | 0 |'}],
      sources:[{id:'S1',title:'已批准依据',locator:'第 1 节',url:null}],externalSource:null };
    const before = JSON.stringify(article);
    const bytes = await knowledgeWord(article, '合成企业');
    const zip = await JSZip.loadAsync(bytes);
    const document = await zip.file('word/document.xml')!.async('string');
    for (const text of ['合成教学文章','适用范围','合成正文','缺测','—','真零','已批准依据']) expect(document).toContain(text);
    expect(document).toContain('<w:tbl>');
    expect(JSON.stringify(article)).toBe(before);
  });
});
