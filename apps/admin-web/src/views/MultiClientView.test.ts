import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import { pagePartShell } from '../lib/pageParts';
import MultiClientView from './MultiClientView.vue';

let hold: Promise<void> | null = null;
vi.mock('../lib/uploadTransport', () => ({ uploadTransport: (progress: (sent: number) => void): typeof fetch => async (input, init) => {
  progress(1);
  if (hold) await Promise.race([hold, new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))))]);
  return fetch(input, init);
} }));

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.useFakeTimers();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const made = { id: 'a1', version: '0.1.94', name: '晴天能源', origin: 'https://sun.example', fileName: 'x.zip', sizeBytes: 240 * 1048576, sha256: 'a'.repeat(64), createdAt: '2026-12-26T08:00:00Z', by: '负责人', data: 'NONE', countries: [], language: 'zh-CN', simulator: false, projects: false, signedBy: null };
const options = { data: 'NONE', countries: [], language: 'zh-CN', simulator: false, projects: false, reader: false };
const countries = [{ code: 'CN', name: '中国', supported: true, province: true, all: true }, { code: 'LA', name: '老挝', supported: true, province: true, all: false },
  { code: 'VN', name: '越南', supported: true, province: false, all: false }];
const languages = [{ code: 'zh-CN', name: '中文', ready: true }, { code: 'en', name: '英文', ready: false }];
const contents = [{ name: '产品图片、3D 模型和 3D 场景', ready: true, sizeBytes: 17 * 1048576 }, { name: '知识库图片', ready: false, sizeBytes: 0 }];
const starter = { fileName: '晴天能源-安装程序.exe', sizeBytes: 90 * 1024, signedBy: null, createdAt: '2026-12-28T00:00:00Z', address: '/api/v2/desktop-setup', ready: true };
const limits = { enabled: true, account: 3, address: 10, gigabytes: 20, updates: 50, installs: 50, times: 4, bytes: 1100 * 1048576, updateBytes: 0, installBytes: 0 };
const none = { signing: { ready: false, publisher: null }, limits, disks: { any: true, version: '0.1.94', behind: [] }, options, countries, languages, contents, advanced: [{ code: 'SCENES', name: '高级 3D 场景', ready: false }], sampleReady: false, examplesReady: false, packages: [], keep: 5, space: { used: 0, each: 0, free: 1e10 }, storage: { state: 'NONE', percent: null, message: null }, available: { version: '0.1.94', builtAt: null, sizeBytes: 1 }, outdated: null, package: null, published: null, previous: null, job: null, automatic: 'WAITING' };
const small = { ready: true, appId: 'wx00000000000000aa', uploadKey: true, trialOnly: false, testOrigin: null, trialCodesConflict: false, version: '0.1.96', description: '0.1.96 更新：电价更清楚', changed: false, job: null, uploaded: null };
const idle = { mini: small, updater: 'READY', checking: false, checkedAt: null, desktop: none,
  site: { name: '晴天能源', origin: 'https://sun.example', current: { release: 'aaaaaaa', version: '0.1.94', builtAt: null }, available: null } };
const running = { state: 'RUNNING', step: 'DOWNLOAD', version: '0.1.94', percent: 40, received: '90 MB', message: null };

const show = (part: string) => mount(MultiClientView, { global: { provide: { [pagePartShell as symbol]: { part: ref(part), parts: shallowRef([]), open: () => {} } } } });
const bodies: unknown[] = [];
function server(answers: (object | Response)[]) {
  const sent: string[] = [];
  bodies.length = 0;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (String(input).includes('download-channels')) return Response.json({ revision: 1, version: '', sizeBytes: 0, sha256: '', serverUrl: '', channels: [] });
    if (init?.method) { sent.push(String(input).split('/clients')[1]!); bodies.push(typeof init.body === 'string' ? JSON.parse(init.body) : init.body); }
    const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
    return answer instanceof Response ? answer : Response.json(answer);
  });
  return sent;
}

it('makes the installer, follows it and publishes it after a confirmation', async () => {
  const done = { ...none, package: made, job: { ...running, state: 'DONE', step: null } };
  const sent = server([idle, { ...idle, desktop: { ...none, job: running } }, { ...idle, desktop: done }, { ...idle, desktop: { ...done, published: made, starter } }]);
  const page = show('desktop');
  await flushPromises();
  expect(page.text()).toContain('https://sun.example');
  expect(page.find('[data-publish]').exists()).toBe(false);
  await page.get('[data-generate]').trigger('click');
  await flushPromises();
  expect(page.get('[data-running]').text()).toContain('正在下载桌面程序 0.1.94，已完成 40%，已下载 90 MB');
  await vi.advanceTimersByTimeAsync(2000);
  await flushPromises();
  expect(page.get('[data-package]').text()).toContain('0.1.94，240 MB');
  await page.get('[data-publish]').trigger('click');
  expect(sent).toEqual(['/desktop/generate']);
  await page.get('[data-confirm]').trigger('click');
  await flushPromises();
  expect(sent).toEqual(['/desktop/generate', '/desktop/packages/a1/publish']);
  expect(page.get('[data-published]').text()).toContain('0.1.94');
  expect(page.find('[data-publish]').exists()).toBe(false);
  expect(page.get('[data-starter]').text()).toContain('90 KB，没有签名');
  expect(page.get('[data-starter] a').attributes('href')).toBe('/api/v2/desktop-setup');
  expect(page.get('[data-withdraw]').text()).toBe('不再提供');
});

it('says in words why nothing was made and when the name has changed', async () => {
  server([{ ...idle, desktop: { ...none, package: made, outdated: 'BRAND', job: { ...running, state: 'FAILED', step: null, message: 'DESKTOP_DISK_FULL' } } }]);
  const page = show('desktop');
  await flushPromises();
  expect(page.get('[data-result]').text()).toContain('硬盘空间不够');
  expect(page.text()).toContain('重新生成后才会用在安装包里');
});

it('names a refusal and a server without the updater', async () => {
  server([{ ...idle, updater: 'MISSING', desktop: { ...none, available: null } }, Response.json({ detail: 'UPDATE_IN_PROGRESS' }, { status: 409 })]);
  const page = show('desktop');
  await flushPromises();
  expect(page.text()).toContain('还没有安装更新助手');
  expect(page.get('[data-generate]').attributes('disabled')).toBeDefined();
});

it('says from when on new versions arrive by themselves and switches that off', async () => {
  const sent = server([idle, { ...idle, desktop: { ...none, automatic: 'OFF' } }]);
  const page = show('desktop');
  await flushPromises();
  expect(page.find('[data-automatic-waiting]').exists()).toBe(true);
  await page.get('[data-automatic]').setValue(false);
  await flushPromises();
  expect(sent).toEqual(['/desktop/automatic/off']);
  expect(page.find('[data-automatic-waiting]').exists()).toBe(false);
});

it('uploads the mini program and says what comes next at WeChat', async () => {
  const job = { state: 'RUNNING', step: 'TOOL', percent: 30, message: null };
  const uploaded = { version: '0.1.96', appId: small.appId, uploadedAt: '2026-12-26T08:00:00Z', by: '负责人' };
  const sent = server([idle, { ...idle, mini: { ...small, job } }, { ...idle, mini: { ...small, uploaded, job: { ...job, state: 'DONE', step: null } } }]);
  const page = show('mini');
  await flushPromises();
  expect(page.get('[data-mini-description]').text()).toBe('0.1.96 更新：电价更清楚');
  await page.get('[data-mini-upload]').trigger('click');
  await flushPromises();
  expect(page.get('[data-mini-running]').text()).toContain('30%');
  await vi.advanceTimersByTimeAsync(2000);
  await flushPromises();
  expect(sent).toEqual(['/mini/upload']);
  expect(page.get('[data-mini-result]').text()).toContain('把 0.1.96 设为体验版');
  expect(page.get('[data-mini-result]').text()).toContain('再提交审核');
});

it('names what is missing for the mini program and warns on a test site', async () => {
  server([{ ...idle, mini: { ...small, uploadKey: false, trialOnly: true } }]);
  let page = show('mini');
  await flushPromises();
  expect(page.get('[data-mini-upload]').attributes('disabled')).toBeDefined();
  expect(page.find('[data-mini-key]').exists()).toBe(true);
  expect(page.get('[data-mini-trial]').text()).toContain('不要提交审核');
  expect(page.get('[data-mini-steps]').attributes('open')).toBeDefined();
  expect(page.get('[data-mini-key-state]').text()).toBe('未完成');
  server([{ ...idle, mini: { ...small, appId: null } }]);
  page = show('mini');
  await flushPromises();
  expect(page.find('[data-mini-missing]').exists()).toBe(true);
  expect(page.find('[data-mini-upload]').exists()).toBe(false);
});

it('says which site the trial version works with, and warns about codes that would open the wrong one', async () => {
  server([{ ...idle, mini: small }]);
  let page = show('mini');
  await flushPromises();
  expect(page.find('[data-mini-test-origin]').exists() || page.find('[data-mini-conflict]').exists()).toBe(false);
  server([{ ...idle, mini: { ...small, testOrigin: 'https://test.example', trialCodesConflict: true } }]);
  page = show('mini');
  await flushPromises();
  expect(page.get('[data-mini-test-origin]').text()).toContain('体验版连接测试网站 https://test.example');
  expect(page.get('[data-mini-conflict]').text()).toContain('YHCPOWER_MINI_TRIAL_CODES=1');
  expect(page.get('[data-mini-steps]').text()).toContain('和 https://test.example 加入');
});

it('shows cards first, with what is left to do', async () => {
  server([{ ...idle, desktop: { ...none, package: made } }]);
  const page = show('');
  await flushPromises();
  const cards = page.get('[data-page-cards]').text();
  for (const text of ['桌面端程序', '0.1.94 等您试装和发布', '桌面端下载页', '小程序', '还没有上传', '网页端', '当前 0.1.94']) expect(cards).toContain(text);
  expect(page.find('[data-generate]').exists()).toBe(false);
});

it('offers only the data, languages and samples that this site has', async () => {
  const sent = server([idle, { ...idle, desktop: { ...none, sampleReady: true } }]);
  const page = show('desktop');
  await flushPromises();
  await page.get('[data-settings]').trigger('click');
  expect(page.get('[data-language=en]').attributes('disabled')).toBeDefined();
  expect(page.get('[data-simulator=on]').attributes('disabled')).toBeDefined();
  expect(page.find('[data-country]').exists()).toBe(false);
  await page.get('[data-level=WITH]').trigger('change');
  expect((page.get('[data-country=CN]').element as HTMLInputElement).checked).toBe(true);
  expect(page.get('[data-country=VN]').attributes('disabled')).toBeDefined();
  expect(page.get('[data-contents]').text()).toContain('3D 场景（约 17 MB）知识库图片（服务器上还没有）');
  expect(page.get('[data-advanced=SCENES]').attributes('disabled')).toBeDefined();
  await page.get('[data-level=ALL]').trigger('change');
  await page.get('[data-country=LA]').setValue(true);
  expect(page.get('[data-level=ALL]').attributes('disabled')).toBeDefined();
  expect((page.get('[data-level=PROVINCE]').element as HTMLInputElement).checked).toBe(true);
  await page.get('[data-country=LA]').setValue(false);
  await page.get('[data-level=ALL]').trigger('change');

  const samples = page.get('[data-samples]'), file = new File(['x'], 'reference.gz');
  Object.defineProperty(samples.element, 'files', { value: [file] });
  await samples.trigger('change');
  await flushPromises();
  expect(sent).toEqual(['/desktop/sample/reference.gz']);
  await page.get('[data-simulator=on]').trigger('change');
  await page.get('[data-save]').trigger('click');
  await flushPromises();
  expect(sent.at(-1)).toBe('/desktop/options');
  expect(bodies.at(-1)).toEqual({ data: 'ALL', countries: ['CN'], language: 'zh-CN', simulator: true, projects: false, reader: false });
  expect(page.find('[data-choices]').exists()).toBe(false);
  expect(page.text()).toContain('生成设置已保存');
});

it('makes the program from the saved settings and forgets what was not saved', async () => {
  const chosen = { data: 'PROVINCE', countries: ['CN'], language: 'zh-CN', simulator: true, projects: false, reader: false }, desktop = { ...none, sampleReady: true, options: chosen };
  const sent = server([{ ...idle, desktop }, Response.json({ detail: 'DESKTOP_DATA_MISSING' }, { status: 409 }), { ...idle, desktop }]);
  const page = show('desktop');
  await flushPromises();
  expect(page.get('[data-chosen]').text()).toBe('带中国省级基础数据，带仿真机');
  expect(page.find('[data-choices]').exists()).toBe(false);
  await page.get('[data-settings]').trigger('click');
  await page.get('[data-level=ALL]').trigger('change');
  await page.get('[data-save]').trigger('click');
  await flushPromises();
  expect(page.get('[data-choices] [role=alert]').text()).toContain('请到“生成设置”重新选择');
  await page.get('[data-close]').trigger('click');
  await page.get('[data-settings]').trigger('click');
  expect((page.get('[data-level=PROVINCE]').element as HTMLInputElement).checked).toBe(true);
  await page.get('[data-close]').trigger('click');
  await page.get('[data-generate]').trigger('click');
  await flushPromises();
  expect(sent).toEqual(['/desktop/options', '/desktop/generate']);
  expect(bodies.at(-1)).toEqual(chosen);
});

it('keeps former packages, publishes one of them again and changes how many stay', async () => {
  const older = { ...made, id: 'a0', version: '0.1.93' }, kept = { ...none, package: made, published: made, packages: [made, older], space: { used: 5e8, each: 270 * 1048576, free: 1e10 }, storage: { state: 'READY', percent: null, message: null } };
  const sent = server([{ ...idle, desktop: kept }]);
  const page = show('desktop');
  await flushPromises();
  expect(page.get('[data-desktop]').text()).toContain('备用下载走对象存储');
  expect(page.get('[data-kept=a1]').text()).toContain('正在提供');
  expect(page.findAll('[data-again]')).toHaveLength(1);
  expect(page.get('[data-space]').text()).toContain('留满 5 个约需 1.3 GB');
  await page.get('[data-kept=a0] [data-again]').trigger('click');
  expect(page.get('.confirm').text()).toContain('这不是最新的一个');
  await page.get('[data-confirm]').trigger('click');
  await flushPromises();
  await page.get('[data-keep]').setValue(10);
  await page.get('[data-packages] form').trigger('submit');
  await flushPromises();
  expect(sent).toEqual(['/desktop/packages/a0/publish', '/desktop/keep']);
  expect(bodies.at(-1)).toEqual({ count: 10 });
});

it('takes the example projects once and packs them only with Chinese data', async () => {
  const sent = server([idle, { ...idle, desktop: { ...none, examplesReady: true } }]);
  const page = show('desktop');
  await flushPromises();
  await page.get('[data-settings]').trigger('click');
  const examples = page.get('[data-examples]');
  Object.defineProperty(examples.element, 'files', { value: [new File(['x'], '示例项目.sqlite3')] });
  await examples.trigger('change');
  await flushPromises();
  expect(sent).toEqual(['/desktop/sample/projects.sqlite3']);
  expect(page.get('[data-projects=on]').attributes('disabled')).toBeDefined();
  await page.get('[data-level=WITH]').trigger('change');
  await page.get('[data-projects=on]').trigger('change');
  expect((page.get('[data-projects=on]').element as HTMLInputElement).checked).toBe(true);
  await page.get('[data-level=NONE]').trigger('change');
  expect((page.get('[data-projects=on]').element as HTMLInputElement).checked).toBe(false);
});

it('says when the desktop program or the mini program is behind the website', async () => {
  const site = { ...idle.site, current: { ...idle.site.current, version: '0.2.21' } }, uploaded = { version: '0.1.97', appId: small.appId, uploadedAt: '2026-12-26T04:00:00Z', by: '站长' };
  server([{ ...idle, site, desktop: { ...none, available: { ...none.available, version: '0.2.3' } } }]);
  let page = show('desktop');
  await flushPromises();
  expect(page.get('[data-behind]').text()).toContain('网站已经是 0.2.21');
  server([{ ...idle, site, desktop: { ...none, available: { ...none.available, version: '0.2.21' } } }]);
  page = show('desktop');
  await flushPromises();
  expect(page.find('[data-behind]').exists()).toBe(false);
  server([{ ...idle, site, mini: { ...small, version: '0.2.21', uploaded } }]);
  page = show('mini');
  await flushPromises();
  expect(page.get('[data-mini-behind]').text()).toContain('系统已经是 0.2.21，上传到微信的是 0.1.97');
  server([{ ...idle, site, mini: { ...small, version: '0.2.21', uploaded, changed: true } }]);
  page = show('mini');
  await flushPromises();
  expect(page.get('[data-mini-changed]').text()).toContain('请重新上传 0.2.21');
  server([{ ...idle, site, mini: { ...small, version: '0.2.21', uploaded: { ...uploaded, version: '0.2.21' } } }]);
  page = show('mini');
  await flushPromises();
  expect(page.find('[data-mini-same]').exists()).toBe(true);
});

it('limits the spare download and names the net disks that wait for the new installer', async () => {
  const waiting = { ...idle, desktop: { ...none, published: { ...made, sizeBytes: 157 * 1048576 }, disks: { any: true, version: '0.2.23', behind: [{ name: '百度网盘', version: '0.2.22' }] } } };
  const sent = server([waiting, waiting]);
  const cards = show(''); await flushPromises();
  expect(cards.text()).toContain('网盘还没有 0.2.23');
  const page = show('download'); await flushPromises();
  expect(page.get('[data-limits-today]').text()).toContain('4 次，共 1.1 GB');
  expect(page.get('[data-installs-about]').text()).toContain('约够安装 326 次');
  await page.findAll('[data-limits] input[type=number]')[2]!.setValue(50);
  await page.get('[data-limits] form').trigger('submit'); await flushPromises();
  expect(sent.at(-1)).toBe('/desktop/limits');
  expect(bodies.at(-1)).toEqual({ enabled: true, account: 3, address: 10, gigabytes: 50, updates: 50, installs: 50 });
});

it('shows how far a file is and leaves the rest of the page usable', async () => {
  const sent = server([idle, Response.json({ detail: 'DESKTOP_SAMPLE_INVALID' }, { status: 422 })]);
  const page = show('desktop');
  await flushPromises();
  await page.get('[data-settings]').trigger('click');
  const examples = page.get('[data-examples]');
  Object.defineProperty(examples.element, 'files', { value: [new File(['xx'], '示例项目.sqlite3')] });
  hold = new Promise(() => {});
  await examples.trigger('change');
  await flushPromises();
  expect(page.get('[data-upload]').text()).toContain('正在上传 50%');
  expect(page.get('[data-generate]').attributes('disabled')).toBeUndefined();
  expect(examples.attributes('disabled')).toBeDefined();
  await page.get('[data-upload-cancel]').trigger('click');
  await flushPromises();
  expect(page.get('[data-upload]').text()).toBe('已取消，没有添加。');
  expect(sent).toEqual([]);
  hold = null;
  await examples.trigger('change');
  await flushPromises();
  expect(page.get('[data-upload] [role=alert]').text()).toContain('请重新选择');
});

it('says whose signature the installer carries and when the certificate ends', async () => {
  const soon = new Date(Date.now() + 10.5 * 86_400_000).toISOString(), signed = { ...made, signedBy: '晴天能源有限公司' };
  const shown = async (desktop: object) => { server([{ ...idle, desktop: { ...none, ...desktop } }]); const page = show('desktop'); await flushPromises(); return page; };
  expect((await shown({})).get('[data-signing]').text()).toContain('安装包不签名');
  const waiting = await shown({ package: made, outdated: 'SIGNATURE', signing: { ready: true, publisher: null } });
  expect(waiting.text()).toContain('重新生成后安装包才会带签名');
  const page = await shown({ package: signed, signing: { ready: true, publisher: { name: '晴天能源有限公司', until: soon } } });
  expect(page.get('[data-signing]').text()).toContain('发布者 晴天能源有限公司');
  expect(page.get('[data-signing]').text()).toContain('还剩 10 天');
  expect(page.get('[data-package]').text()).toContain('已签名');
});

it('shows the generation that began by itself instead of a refusal, and when a broken download goes on', async () => {
  const job = { state: 'FAILED', step: null, version: null, percent: null, received: null, message: '桌面程序下载中断了，已经下载好的部分都留着', retryAt: '2026-12-28T02:30:00Z' };
  const failed = { ...idle, desktop: { ...none, package: made, published: made, automatic: 'ON', outdated: 'VERSION', job } };
  const going = { ...failed, desktop: { ...failed.desktop, job: { ...job, state: 'RUNNING', step: 'DOWNLOAD', version: '0.2.42', percent: 37, message: null } } };
  server([failed, new Response(JSON.stringify({ detail: 'DESKTOP_JOB_RUNNING' }), { status: 409 }), going]);
  const page = show('desktop'); await flushPromises();
  expect(page.get('[data-result]').text()).toContain('都留着。2026/12/28 10:30:00 会自动再试');
  expect(page.text()).not.toContain('可以重新生成');
  await page.get('[data-generate]').trigger('click'); await flushPromises();
  expect(page.get('[data-running]').text()).toContain('正在下载桌面程序 0.2.42，已完成 37%');
  expect(page.find('[role=alert]').exists()).toBe(false);
  expect(page.find('[data-result]').exists()).toBe(false);
  page.unmount();
});

it('says what is downloaded, that nothing moves, and lets the owner stop it', async () => {
  const job = { state: 'RUNNING', step: 'DOWNLOAD', version: '0.2.64', percent: null, received: null, message: null, phase: 'WHOLE', line: 'GitHub', stillMinutes: 5, stoppable: true };
  const going = { ...idle, desktop: { ...none, package: made, published: made, automatic: 'ON', job } };
  const sent = server([going, { ...going, desktop: { ...going.desktop, job: { ...job, state: 'FAILED', step: null, message: 'DESKTOP_STOPPED' } } }]);
  const page = show('desktop'); await flushPromises();
  expect(page.get('[data-running]').text()).toContain('正在从 GitHub 下载完整的桌面程序 0.2.64');
  expect(page.get('[data-still]').text()).toContain('已经 5 分钟没有新进展');
  await page.get('[data-stop]').trigger('click'); await flushPromises();
  expect(JSON.stringify(sent)).toContain('/desktop/stop');
  expect(page.get('[data-result]').text()).toContain('已停止');
  expect(page.find('[data-stop]').exists()).toBe(false);
  expect(page.get('[data-generate]').attributes('disabled')).toBeUndefined();
  page.unmount();
});
