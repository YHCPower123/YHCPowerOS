// Owned PG/HTTP integration driver; invoked only by catalog_ui_read_probe.py.
// Actual Vue components and catalog APIs; jsdom has no browser layout/paint.
const fs = require('fs'), Module = require('module'), cp = require('child_process'), crypto = require('crypto');
const { JSDOM } = require('jsdom');
const origin = process.argv[2], variant = process.argv[3];
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !['f826', 'candidate'].includes(variant)) throw Error('Owned loopback probe only');
const dom = new JSDOM('<html><body></body></html>', { url: origin });
for (const key of ['window','document','navigator','Element','HTMLElement','SVGElement','Node','localStorage','sessionStorage']) Object.defineProperty(globalThis,key,{value:dom.window[key],configurable:true});
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0);
const { mount, flushPromises } = require('@vue/test-utils');
const { parse, compileScript } = require('vue/compiler-sfc'), ts = require('typescript');
const nativeFetch = globalThis.fetch, calls = [];
let pending = 0;
globalThis.fetch = async (input, init) => {
  const start = performance.now(), url = new URL(String(input), origin);
  const entry = { path: url.pathname, query: Object.fromEntries(url.searchParams), method: init?.method ?? 'GET', start_ms: start };
  calls.push(entry); pending++;
  try {
    const response = await nativeFetch(url, init);
    entry.headers_ms = performance.now() - start;
    const text = await response.text(); entry.http_ms = performance.now() - start;
    entry.bytes = Buffer.byteLength(text); entry.status = response.status;
    entry.server = JSON.parse(response.headers.get('x-owned-probe') ?? '{}');
    const parsed = new Response(text, { status: response.status, headers: response.headers });
    parsed.json = async () => { const at = performance.now(); const value = JSON.parse(text); entry.parse_ms = performance.now() - at; return value; };
    return parsed;
  } catch (error) { entry.aborted = Boolean(init?.signal?.aborted); entry.http_ms = performance.now() - start; if (!entry.aborted) entry.error = String(error); throw error; } finally { pending--; }
};
// Legacy candidate input is deliberately unavailable; all formal catalog
// requests, access checks, selection and PG reads go through the actual app.
class Closed extends Error { constructor() { super('SYNTHETIC legacy unavailable'); this.status = 503; } }
const importApi = { CatalogImportApiError: Closed, listCatalogImportCandidates: async () => { throw new Closed(); }, getCatalogUiSnapshot: async () => { throw new Closed(); } };
const originalLoad = Module._load;
Module._load = function(id) {
  if (id.endsWith('/api/catalogImport')) return importApi;
  if (id.endsWith('/lib/localAuditActor')) return { getOrCreateLocalAuditActor: () => '00000000-0000-4000-8000-000000000901' };
  return originalLoad.apply(this, arguments);
};
Module._extensions['.ts'] = (m,f) => m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
Module._extensions['.vue'] = (m,f) => {
  let source = fs.readFileSync(f,'utf8');
  if (variant === 'f826' && f.endsWith('/views/NationalCatalogReviewView.vue')) source = cp.execFileSync('git',['show','f8261cb581a9b3ef8185ddfa7c5359ee8774ca3e:apps/admin-web/src/views/NationalCatalogReviewView.vue'],{encoding:'utf8'});
  const { descriptor } = parse(source, { filename: f });
  m._compile(ts.transpileModule(compileScript(descriptor,{id:'probe',inlineTemplate:true}).content,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
};
async function settle() {
  const deadline = performance.now() + 20000;
  let idle = 0;
  while (idle < 3) { await new Promise(r => setTimeout(r, 5)); await flushPromises(); idle = pending ? 0 : idle + 1; if (performance.now() > deadline) throw Error('Probe timeout'); }
}
(async () => {
  const View = require('../src/views/NationalCatalogReviewView.vue').default, results = [];
  for (const type of ['tou-plans','proxy-tariffs']) {
    const w = mount(View,{props:{initialCatalogType:type}}); await settle();
    const changeMonth = async value => { const row = w.findAll('.filter-row').find(r => r.find('strong').text() === '查询月份'); await row.findAll('button').find(b => b.text() === (value ? Number(value) + '月' : '全部')).trigger('click'); };
    await changeMonth('07'); await settle();
    await w.get('[data-region-cascade] select').setValue('CN_P_33'); await settle();
    const run = async (action, value) => {
      calls.length = 0; const start = performance.now();
      await changeMonth(value); await settle();
      const elapsed = performance.now() - start;
      if (calls.some(c => c.status !== 200 && !c.aborted)) throw Error(JSON.stringify(calls));
      const businessText = JSON.stringify(type === 'tou-plans'
        ? { versions: w.get('.effective-month-versions').text(), periods: w.findComponent({ name: 'TouReviewMatrix' }).props('periods') }
        : w.findComponent({ name: 'TariffMonthlyMatrix' }).props('rows'));
      results.push({ variant, type, action, businessSha256: crypto.createHash('sha256').update(businessText).digest('hex'), elapsed_ms: elapsed, request_count: calls.length,
        completed_requests: calls.filter(c => c.status === 200).length, bytes: calls.reduce((n,c)=>n+(c.bytes ?? 0),0), calls: structuredClone(calls),
        visible: type === 'tou-plans' ? w.find('.effective-month-versions').text() : w.get('.content-head-actions').text() });
    };
    for(let i=0;i<5;i++) { await run('month', i%2 ? '07' : '08'); await run('all-year',''); await changeMonth(i%2?'07':'08'); await settle(); }
    w.unmount(); await settle();
  }
  console.log(JSON.stringify({kind:'OWNED_PG_HTTP_VUE_JSDOM_NOT_BROWSER',results}));
})().catch(error => { console.error(error); process.exitCode=1; });
