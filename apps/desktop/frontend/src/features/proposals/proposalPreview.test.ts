import { describe, expect, it } from 'vitest'
import { buildProposalPreview } from './proposalPreview'
import { renderProposalHtml, type ProposalDocument } from './proposalRender'

const document: ProposalDocument = {
  title: '光储项目 <script>unsafe()</script>',
  versionLabel: '方案 001',
  sections: [{
    title: '经济测算',
    metrics: [{ label: '项目收益', value: '0 元' }],
    photos: [{ src: 'https://example.invalid/project.png', caption: '外部图片' }],
  }],
}

function parse(html: string) {
  return new DOMParser().parseFromString(html, 'text/html')
}

describe('proposal format preview', () => {
  it('uses the exact standalone H5 export', async () => {
    expect(await buildProposalPreview(document, 'H5')).toEqual({
      kind: 'HTML',
      html: renderProposalHtml(document),
    })
  })

  it.each([['PPT', 'PPT 版式预览'], ['WORD', 'Word 版式预览']] as const)(
    'shows %s as a layout preview of the saved document',
    async (format, label) => {
      const preview = await buildProposalPreview(document, format)
      expect(preview.kind).toBe('HTML')
      if (preview.kind !== 'HTML') throw new Error('Expected HTML')
      const page = parse(preview.html)
      expect(page.querySelector('[data-office-preview]')?.textContent).toContain(label)
      expect(page.querySelector('h1')?.textContent).toBe(document.title)
      expect(page.querySelector(format === 'PPT' ? '[data-role="metric-value"]' : 'dd')?.textContent).toMatch(/^0(?:元)?$/)
      expect(page.querySelectorAll('img')).toHaveLength(0)
      if (format === 'WORD') expect(page.querySelectorAll('script')).toHaveLength(0)
      else expect(page.querySelectorAll('script')).toHaveLength(1)
      expect(page.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content'))
        .toContain("default-src 'none'")
    },
  )

  it('preserves worksheets, blank and zero cells, and literal formula-like text', async () => {
    const sheets = [
      { name: '参数 <输入>', columns: ['名称', '设置值', '备注'], rows: [['系数', 0, null], ['项目名称', '=1+1', '<img onerror=alert(0)>']] },
      { name: '仿真分析', columns: ['项目'], rows: [['小时数据']] },
      { name: '财务分析', columns: ['年份'], rows: [] },
    ]
    const preview = await buildProposalPreview(document, 'EXCEL', sheets)
    expect(preview.kind).toBe('HTML')
    if (preview.kind !== 'HTML') throw new Error('Expected HTML')
    const page = parse(preview.html)
    expect(Array.from(page.querySelectorAll('nav a'), (tab) => tab.textContent)).toEqual(sheets.map((sheet) => sheet.name))
    expect(Array.from(page.querySelectorAll('nav a'), (tab) => tab.getAttribute('href')))
      .toEqual(['about:srcdoc#sheet-0', 'about:srcdoc#sheet-1', 'about:srcdoc#sheet-2'])
    expect(Array.from(page.querySelector('table')!.querySelectorAll('tbody tr'), (row) =>
      Array.from(row.querySelectorAll('td'), (cell) => cell.textContent),
    )).toEqual([['名称', '设置值', '备注'], ['系数', '0', ''], ['项目名称', '=1+1', '<img onerror=alert(0)>']])
    expect(page.querySelectorAll('script, img')).toHaveLength(0)
    expect(page.body.textContent).toContain('暂无已保存数据')
  })

  it('reports the total when spreadsheet rows exceed the preview limit', async () => {
    const rows = Array.from({ length: 350 }, (_, index) => [index + 1])
    const preview = await buildProposalPreview(document, 'EXCEL', [{ name: '仿真分析', columns: ['序号'], rows }])
    expect(preview.kind).toBe('HTML')
    if (preview.kind !== 'HTML') throw new Error('Expected HTML')
    const page = parse(preview.html)
    expect(page.querySelector('section p')?.textContent).toMatch(/350/)
    expect(page.querySelectorAll('tbody tr').length).toBeLessThan(rows.length + 1)
  })
})


it('uses the approved light V6 green hierarchy and 16:9 pages in the standalone document', () => {
  const css = parse(renderProposalHtml(document)).querySelector('style')!.textContent!;
  expect(css).toContain('--proposal-ink:#183b37');
  expect(css).toContain('--proposal-title:#12453c');
  expect(css).toContain('aspect-ratio:16/9');
  expect(css).toContain('@page{size:13.333333in 7.5in');
});

it('retains units, estimate notes and the grouped investment overview in editable Word preview',async()=>{
 const source:ProposalDocument={title:'合成',versionLabel:'',sections:[{title:'项目概况',metrics:[{label:'预估容量',value:'500 kVA（系统预估，待核实）'}]},{title:'关键投资指标',investmentOverview:{models:[{name:'光伏',capacity:'724.1 kWp',price:'2.1 元/Wp'}],groups:[{title:'运营收支',items:[{label:'首年收入',value:'48.68',unit:'万元'}]}]}}]};
 const preview=await buildProposalPreview(source,'WORD');if(preview.kind!=='HTML')throw Error('Expected Word layout preview');
 const page=parse(preview.html),text=page.body.textContent!;
 for(const value of ['500','kVA','系统预估，待核实','光伏','724.1 kWp','2.1 元/Wp','运营收支','首年收入','48.68','万元'])expect(text).toContain(value);
});
