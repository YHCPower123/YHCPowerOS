<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { clientPrograms, reason, type ClientPrograms, type DesktopJob, type DesktopOptions as Options, type DesktopPackage, type DownloadLimits } from '../api/clientPrograms';
import { size } from '../api/dataSupply';
import { beijing } from '../api/messages';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { usePageParts } from '../lib/pageParts';
import DesktopOptions, { type UploadState } from './DesktopOptions.vue';
import DownloadPageSettings from './DownloadPageSettings.vue';

const saved = shallowRef<ClientPrograms | null>(null), busy = ref(false), error = ref(''), followed = ref(false);
const asking = ref<'publish' | 'withdraw' | null>(null), target = shallowRef<DesktopPackage | null>(null), count = ref<number | null>(null), settings = ref(0), notice = ref('');
const desktop = computed(() => saved.value?.desktop), job = computed(() => desktop.value?.job ?? null);
const mini = computed(() => saved.value?.mini), miniRunning = computed(() => mini.value?.job?.state === 'RUNNING');
const running = computed(() => job.value?.state === 'RUNNING');
const fresh = computed(() => !!desktop.value?.package && desktop.value.package.id !== desktop.value.published?.id);
/** The settings while their drawer is open; they count once they are saved. */
const choice = ref<Options | null>(null), drawer = ref<HTMLDialogElement | null>(null), refused = ref('');
const contents = (row: Options) => [row.data === 'NONE' ? '不带基础数据' : `带${row.countries.map(code => desktop.value?.countries.find(item => item.code === code)?.name ?? code).join('、')}${row.data === 'ALL' ? '全部' : '省级'}基础数据`,
  ...(row.simulator ? ['带仿真机'] : []), ...(row.projects ? ['带示例项目'] : [])].join('，');
const describe = (row: DesktopPackage) => `${row.version}，${size(row.sizeBytes)}，${contents(row)}，${row.signedBy ? '已签名，' : ''}${beijing(row.createdAt)} 生成`;
const downloading = (now: DesktopJob | null) => {
  const version = now?.version ? ` ${now.version}` : '', from = now?.line ? `从 ${now.line} ` : '';
  return (now?.phase === 'LOOK' ? '正在查看最新的桌面程序'
    : now?.phase === 'CHECK' ? `桌面程序${version} 已下载完，正在合成和核对文件`
    : now?.phase === 'DIFFERENCE' ? `正在${from}下载桌面程序${version}，只下载和旧版本的差异`
    : now?.phase === 'WHOLE' ? `正在${from}下载完整的桌面程序${version}，比平时慢`
    : `正在下载桌面程序${version}`) + (now?.percent == null ? '' : `，已完成 ${now.percent}%`) + (now?.received ? `，已下载 ${now.received}` : '');
};
const progress = computed(() => job.value?.step === 'PACK' ? '正在放入本站的网址、名称和 LOGO，大约一分钟'
  : job.value?.step === 'SIGN' ? '正在用您的证书签名，大约一分钟'
  : job.value?.step === 'DATA' ? `正在整理基础数据${job.value.percent == null ? '' : ` ${job.value.percent}%`}`
  : downloading(job.value));

const signature = computed(() => {
  const { ready, publisher } = desktop.value!.signing;
  if (!ready) return '没有填写证书，安装包不签名';
  if (!publisher) return '已填写证书，下次生成时自动签名';
  const left = Math.floor((Date.parse(publisher.until) - Date.now()) / 86_400_000);
  return `自动签名，发布者 ${publisher.name}，证书到 ${beijing(publisher.until).split(' ')[0]}${left < 0 ? '，已经过期，请续期' : left <= 30 ? `，还剩 ${left} 天，请尽快续期` : ''}`;
});

/** The website and its desktop program carry the same number; the program is ready about half an hour later. */
const behind = computed(() => {
  const parts = (text: string) => text.split('.').map(Number), site = saved.value?.site.current?.version, made = desktop.value?.available?.version;
  if (!site || !made) return false;
  const [left, right] = [parts(made), parts(site)], index = left.findIndex((part, position) => part !== right[position]);
  return index >= 0 && left[index]! < right[index]!;
});

const miniProgress = computed(() => mini.value?.job?.step === 'UPLOAD' ? '正在上传到微信，大约一分钟'
  : `第一次上传，正在准备微信的上传工具${mini.value?.job?.percent == null ? '' : ` ${mini.value.job.percent}%`}`);

const cloud = computed(() => {
  const storage = desktop.value!.storage;
  return storage.state === 'READY' ? '备用下载走对象存储，不占用服务器带宽。' : storage.state === 'RUNNING' ? `正在把安装包放到对象存储${storage.percent == null ? '' : ` ${storage.percent}%`}，完成前备用下载先走服务器。`
    : storage.state === 'FAILED' ? `安装包没有放到对象存储，备用下载仍走服务器。${reason(storage.message ?? '')}` : '备用下载现在走服务器，会占用服务器带宽。到系统配置填写“对象存储”后，自动改走对象存储。';
});

const { part, parts, openPart } = usePageParts(() => {
  const made = desktop.value, site = saved.value?.site, small = mini.value;
  return [
    { key: 'desktop', title: '桌面端程序', icon: 'product', text: '选择带哪些数据，生成主程序，试装后发布。用户用小安装程序下载和安装。',
      ...(running.value ? { state: '正在生成', todo: true } : fresh.value ? { state: `${made!.package!.version} 等您试装和发布`, todo: true }
        : made?.published ? { state: made.outdated ? '可以重新生成' : `下载页提供 ${made.published.version}`, todo: !!made.outdated } : made ? { state: '还没有发布', todo: true } : {}) },
    { key: 'download', title: '桌面端下载页', icon: 'release', text: '用户下载桌面端的页面：网盘链接、版本号，和备用下载的限制。',
      ...(made?.disks.behind.length ? { state: `网盘还没有 ${made.disks.version}`, todo: true } : {}) },
    { key: 'mini', title: '小程序', icon: 'notice', text: '用本站的名称和网址生成微信小程序，上传到微信。',
      ...(miniRunning.value ? { state: '正在上传', todo: true } : !small ? {} : !small.appId ? { state: '还没有填写 AppID', todo: true }
        : small.uploaded ? { state: small.changed ? '有变化，可以重新上传' : small.uploaded.version === small.version ? `已上传 ${small.uploaded.version}` : `微信上是 ${small.uploaded.version}，系统是 ${small.version}`, todo: small.changed } : { state: '还没有上传', todo: true }) },
    { key: 'web', title: '网页端', icon: 'home', text: '查看网址和版本。网页端随网站程序一起更新。',
      ...(site?.available ? { state: `可以更新到 ${site.available.version}`, todo: true } : site?.current ? { state: `当前 ${site.current.version}` } : {}) },
  ];
});

let timer: ReturnType<typeof setTimeout> | undefined, open = true;
function take(value: ClientPrograms) {
  saved.value = value; clearTimeout(timer);
  count.value ??= value.desktop.keep;
  if (!limits.value) { const { enabled, account, address, gigabytes, updates, installs } = value.desktop.limits; limits.value = { enabled, account, address, gigabytes, updates, installs }; }
  if (running.value) followed.value = true;
  if (open && (running.value || miniRunning.value || value.checking || value.desktop.storage.state === 'RUNNING')) timer = setTimeout(follow, 2000);
  // A newer version is made without anybody at this page.
  else if (open && value.desktop.automatic === 'ON' && value.desktop.outdated) timer = setTimeout(follow, 15_000);
}
async function follow() {
  try { take(await clientPrograms.load()); }
  catch { if (open) timer = setTimeout(follow, 5000); }
}
async function run(work: () => Promise<ClientPrograms>, done = '') {
  if (busy.value) return;
  busy.value = true; error.value = notice.value = '';
  try { take(await work()); notice.value = done; if (done) settings.value++; }
  catch (failure) {
    error.value = failure instanceof Error ? failure.message : '操作没有完成，请稍后重试。';
    // It began by itself meanwhile: its progress says more than a refusal.
    if (error.value === reason('DESKTOP_JOB_RUNNING')) { await follow(); if (running.value) error.value = ''; }
  }
  finally { busy.value = false; asking.value = null; }
}
const confirm = () => asking.value === 'publish' ? run(() => clientPrograms.publish(target.value!.id), '已发布到下载页。')
  : run(clientPrograms.withdraw, '已退回，下载页恢复为原来的内容。');
async function choose() {
  choice.value = desktop.value!.options; refused.value = '';
  await nextTick(); drawer.value?.showModal();
}
async function saveChoice() {
  if (busy.value) return;
  busy.value = true; error.value = notice.value = refused.value = '';
  try { take(await clientPrograms.options(choice.value!)); notice.value = '生成设置已保存，下次生成时使用。'; drawer.value?.close(); }
  catch (failure) { refused.value = failure instanceof Error ? failure.message : '没有保存，请稍后重试。'; }
  finally { busy.value = false; }
}
function offer(row: DesktopPackage) { target.value = row; asking.value = 'publish'; }
const limits = ref<{ -readonly [key in keyof DownloadLimits]: DownloadLimits[key] } | null>(null);
const countable = computed(() => Number.isInteger(count.value) && count.value! >= 2 && count.value! <= 100);
async function download(row: DesktopPackage) {
  busy.value = true; error.value = '';
  try { location.assign(await clientPrograms.link(row.id)); }
  catch (failure) { error.value = failure instanceof Error ? failure.message : '没有下载成功，请稍后重试。'; }
  finally { busy.value = false; }
}
/** Beside the rest of the page, which stays usable: a file can take minutes on a slow line. */
const upload = ref<UploadState | null>(null);
let sending: AbortController | undefined;
async function addSamples(kind: UploadState['kind'], files: File[]) {
  if (upload.value?.running) return;
  const total = files.reduce((sum, file) => sum + file.size, 0), own = sending = new AbortController();
  let done = 0;
  upload.value = { kind, running: true, sent: 0, total, message: '' };
  try {
    for (const file of files) {
      const value = await clientPrograms.addSample(file, sent => { upload.value = { kind, running: true, sent: Math.min(done + sent, total), total, message: '' }; }, own.signal);
      done += file.size;
      take(value);
    }
    upload.value = { kind, running: false, sent: total, total, message: '已添加，现在可以选择。' };
  } catch (failure) {
    upload.value = { kind, running: false, sent: 0, total, failed: true, message: own.signal.aborted ? '已取消，没有添加。' : failure instanceof Error ? failure.message : '没有传成功，请再选一次文件。' };
  }
}
async function project() {
  busy.value = true; error.value = '';
  try {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await clientPrograms.miniProject());
    link.download = `小程序项目-${mini.value?.version ?? ''}.zip`; link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  } catch (failure) { error.value = failure instanceof Error ? failure.message : '没有下载成功，请稍后重试。'; }
  finally { busy.value = false; }
}
onMounted(() => run(clientPrograms.load));
onBeforeUnmount(() => { open = false; sending?.abort(); clearTimeout(timer); });
</script>

<template>
  <div class="rule-panel" data-multi-client>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!saved" type="button" class="quiet" @click="run(clientPrograms.load)">重新读取</button></p>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <template v-if="saved && desktop">
      <PagePart :active="part === 'desktop'">
      <section class="card" data-desktop>
        <p data-way>发给用户的是小安装程序：双击后自动下载“正在提供”的主程序，再开始安装。主程序带哪些内容，按“生成设置”。</p>
        <p>软件使用本站的名称“{{ saved.site.name }}”和 LOGO，装好后连接 {{ saved.site.origin }}。</p>
        <p v-if="saved.updater !== 'READY'" class="notice error" role="alert">{{ saved.updater === 'MISSING' ? '服务器还没有安装更新助手，不能下载新的桌面程序。' : reason('UPDATER_NOT_RUNNING') }}</p>
        <dl>
          <dt>小安装程序</dt><dd data-starter>{{ !desktop.starter ? '随下一次生成一起做好' : desktop.starter.ready ? `${size(desktop.starter.sizeBytes)}，${desktop.starter.signedBy ? '已签名' : '没有签名'}，可以直接发给用户，以后有新版本也不用换` : '已做好，发布主程序后就能使用' }}
            <template v-if="desktop.starter?.ready">。<a :href="desktop.starter.address" download>下载小安装程序</a></template></dd>
          <dt>最新版本</dt><dd>{{ desktop.available ? desktop.available.version : '还没有查到' }}</dd>
          <dt>最近生成的主程序</dt><dd data-package>{{ desktop.package ? describe(desktop.package) : '还没有生成' }}</dd>
          <dt>正在提供的主程序</dt><dd data-published>{{ desktop.published ? describe(desktop.published) : '还没有发布' }}</dd>
          <dt>生成设置</dt><dd data-chosen>{{ contents(desktop.options) }}</dd>
          <dt>代码签名</dt><dd data-signing>{{ signature }}。<a href="#/site-config">{{ desktop.signing.ready ? '修改' : '到系统配置填写' }}</a></dd>
        </dl>
        <p v-if="behind" class="muted" data-behind>网站已经是 {{ saved.site.current!.version }}。同一版本的桌面程序通常晚半小时左右做好，可以稍后点“检查新版本”。</p>
        <p v-if="running && (job!.stillMinutes ?? 0) >= 3" class="notice" data-still>已经 {{ job!.stillMinutes }} 分钟没有新进展，多半是线路不稳，服务器会自动重试。也可以先停止，过一会儿再点“生成桌面端”，会接着下载。</p>
        <p v-if="running" role="status" data-running>{{ progress }}。可以离开这个页面，不影响生成。</p>
        <progress v-if="running" :value="job!.percent ?? undefined" max="100" aria-label="生成进度"></progress>
        <p v-else-if="job && (followed || job.state === 'FAILED')" class="notice" :class="{ error: job.state === 'FAILED' }" role="status" data-result>
          {{ job.state === 'FAILED' ? `${reason(job.message ?? '')}${job.retryAt ? `${/[。！？]$/.test(reason(job.message ?? '')) ? '' : '。'}${beijing(job.retryAt)} 会自动再试，不用操作，也可以现在点“生成桌面端”。` : ''}` : '主程序已生成。请先下载完整安装包，在电脑上装一次，没有问题再发布。发布后，小安装程序下载的就是这一份。' }}</p>
        <p v-if="notice" class="notice" role="status">{{ notice }}</p>
        <p v-if="desktop.outdated && !running && !job?.retryAt">{{ desktop.outdated === 'VERSION' ? '桌面程序有新版本，可以重新生成。' : desktop.outdated === 'SIGNATURE' ? '已填写代码签名的证书，重新生成后安装包才会带签名。' : '本站的名称、LOGO 或网址已经改过，重新生成后才会用在安装包里。' }}</p>

        <div v-if="asking" class="confirm" role="group" :aria-label="asking === 'publish' ? '确认发布' : '确认退回'">
          <p v-if="asking === 'publish'">发布后，小安装程序和备用下载都换成 {{ target!.version }}，更新包同时发布：已经安装的用户会收到更新公告，在软件里点一下就能升级，项目、数据和登录都会保留。0.1.98 及更早的软件还不能在软件里升级，要重新下载安装一次。网盘里的完整安装包不会自动更换，需要您另外上传。<template v-if="target!.id !== desktop.package?.id">这不是最新的一个：已经装了更新版本的用户不受影响，以后有新版本也先由您发布一次，才会再自动更新。</template></p>
          <p v-else>{{ desktop.previous ? `下载页换回 ${describe(desktop.previous)}。` : '下载页不再提供本站生成的安装包，版本号恢复为原来填写的。' }}已经装好的软件不受影响。</p>
          <div class="actions"><button type="button" :disabled="busy" data-confirm @click="confirm">{{ asking === 'publish' ? '发布' : '退回' }}</button>
            <button type="button" class="quiet" :disabled="busy" @click="asking = null">取消</button></div>
        </div>
        <div v-else class="actions">
          <button v-if="running && job!.stoppable" type="button" class="quiet" :disabled="busy" data-stop @click="run(clientPrograms.stop)">停止下载</button>
          <button type="button" :class="{ quiet: fresh && !desktop.outdated }" :disabled="busy || running || !desktop.available" data-generate @click="run(() => clientPrograms.generate(desktop!.options))">生成桌面端</button>
          <button type="button" class="quiet" :disabled="busy" data-settings @click="choose">生成设置</button>
          <button v-if="desktop.package" type="button" class="quiet" :disabled="busy || running" data-download @click="download(desktop.package)">下载完整安装包试装</button>
          <button v-if="fresh" type="button" :disabled="busy || running" data-publish @click="offer(desktop.package!)">发布到下载页</button>
          <button v-if="desktop.published" type="button" class="quiet" :disabled="busy || running" data-withdraw @click="asking = 'withdraw'">{{ desktop.previous ? '退回上一版' : '不再提供' }}</button>
          <button type="button" class="quiet" :disabled="busy || running || saved.checking || saved.updater !== 'READY'" data-check @click="run(clientPrograms.check)">{{ saved.checking ? '正在检查…' : '检查新版本' }}</button>
        </div>
        <label class="automatic"><input type="checkbox" :checked="desktop.automatic !== 'OFF'" :disabled="busy" data-automatic @change="run(() => clientPrograms.automatic(($event.target as HTMLInputElement).checked))">有新版本时，按生成设置自动生成，并更新下载页</label>
        <p v-if="desktop.automatic === 'WAITING'" class="muted" data-automatic-waiting>先由您试装并发布一次，之后的新版本才会自动更新。</p>
        <p v-if="desktop.published" class="muted">完整安装包用于网盘，和不能上网的电脑。传到网盘后，到<button type="button" class="link" @click="openPart('download')">桌面端下载页</button>更新版本号。{{ cloud }}</p>
      </section>
      <section v-if="desktop.packages.length" class="card" data-packages>
        <h3>保留的完整安装包</h3>
        <ul class="packages"><li v-for="row in desktop.packages" :key="row.id" :data-kept="row.id"><span>{{ describe(row) }}<b v-if="row.id === desktop.published?.id">（正在提供）</b></span>
          <span class="actions"><button type="button" class="quiet" :disabled="busy" @click="download(row)">下载</button>
            <button v-if="row.id !== desktop.published?.id && row.id !== desktop.package?.id" type="button" class="quiet" :disabled="busy || running || !!asking" data-again @click="offer(row)">发布这一个</button></span></li></ul>
        <form class="automatic" @submit.prevent="run(() => clientPrograms.keep(count!), '已保存。')">
          <label>保留几个安装包 <input v-model.number="count" type="number" min="2" max="100" required :disabled="busy" data-keep /></label>
          <button type="submit" class="quiet" :disabled="busy || running || !countable || count === desktop.keep" data-keep-save>保存</button>
        </form>
        <p class="muted">满了这个数量，才删除最早的一个，最多 100 个。最新的和下载页正在提供的不会删除。<template v-if="countable && count! < desktop.packages.length">改小以后，多出来的安装包会马上删除。</template></p>
        <p class="muted" data-space>最大的一个 {{ size(desktop.space.each) }}，留满 {{ countable ? count : desktop.keep }} 个约需 {{ size(desktop.space.each * (countable ? count! : desktop.keep)) }}。现在共占 {{ size(desktop.space.used) }}，服务器还剩 {{ size(desktop.space.free) }}。空间不够时会停止生成并提示，不会提前删除。</p>
      </section>
      <dialog v-if="choice" ref="drawer" class="drawer" aria-labelledby="desktop-settings-title" data-choices @close="choice = null" @cancel="busy && $event.preventDefault()">
        <h3 id="desktop-settings-title">桌面端生成设置</h3>
        <p class="muted">保存后，手动生成和自动生成都按这里的设置。已经生成的安装包不变。</p>
        <DesktopOptions v-model="choice" :desktop="desktop" :disabled="busy" :upload="upload" @samples="addSamples" @cancel="sending?.abort()" />
        <p v-if="refused" class="notice error" role="alert">{{ refused }}</p>
        <div class="actions"><button type="button" :disabled="busy || choice.data !== 'NONE' && !choice.countries.length" data-save @click="saveChoice">保存</button>
          <button type="button" class="quiet" :disabled="busy" data-close @click="drawer?.close()">取消</button></div>
      </dialog>
      </PagePart>
      <PagePart :active="part === 'download'"><section class="catalog-view settings-view"><DownloadPageSettings :key="settings" @saved="run(clientPrograms.load)" /></section>
      <section v-if="limits" class="card limits" data-limits>
        <h3>每天的下载上限</h3>
        <p>小安装程序和软件内升级不用登录。备用下载提供完整安装包：网盘打不开时，用户用微信扫码验证，再从本站下载。下载链接两分钟内有效，次数和流量每天零点重新计算。</p>
        <p data-limits-today>今天已下载 {{ desktop.limits.times }} 次，共 {{ size(desktop.limits.bytes) }}。小安装程序用了 {{ size(desktop.limits.installBytes) }}，软件内升级用了 {{ size(desktop.limits.updateBytes) }}。</p>
        <form @submit.prevent="run(() => clientPrograms.limits(limits!), '限制已保存。')">
          <label class="automatic"><input v-model="limits.enabled" type="checkbox" :disabled="busy" /> 提供备用下载</label>
          <label class="automatic">每人每天最多 <input v-model.number="limits.account" type="number" min="1" max="100" required :disabled="busy || !limits.enabled" /> 次</label>
          <label class="automatic">同一网络每天最多 <input v-model.number="limits.address" type="number" min="1" max="1000" required :disabled="busy || !limits.enabled" /> 次</label>
          <label class="automatic">备用下载每天最多 <input v-model.number="limits.gigabytes" type="number" min="1" max="10000" required :disabled="busy || !limits.enabled" /> GB</label>
          <label class="automatic">小安装程序每天最多 <input v-model.number="limits.installs" type="number" min="1" max="10000" required :disabled="busy" data-installs /> GB<span v-if="desktop.published && limits.installs" data-installs-about>，约够安装 {{ Math.floor(limits.installs * 2 ** 30 / desktop.published.sizeBytes) }} 次</span></label>
          <label class="automatic">软件内升级每天最多 <input v-model.number="limits.updates" type="number" min="1" max="10000" required :disabled="busy" data-updates /> GB</label>
          <div class="actions"><button type="submit" :disabled="busy" data-limits-save>保存限制</button></div>
        </form>
        <p v-if="notice" class="notice" role="status">{{ notice }}</p>
        <p class="muted">三种上限分开计算，防止有人反复下载。到了上限，这一种当天自动停用，并通知管理员的企业微信群。网盘下载不受影响。</p>
      </section></PagePart>

      <PagePart :active="part === 'web'"><section class="card" data-web>
        <dl><dt>网址</dt><dd><a :href="saved.site.origin" target="_blank" rel="noopener">{{ saved.site.origin }}</a></dd>
          <dt>当前版本</dt><dd>{{ saved.site.current?.version ?? '没有读取到' }}</dd></dl>
        <p>{{ saved.site.available ? `可以更新到 ${saved.site.available.version}。` : '' }}网页端随网站程序一起更新，不用单独生成。</p>
        <div class="actions"><a href="#/system-update">打开系统更新</a></div>
      </section></PagePart>

      <PagePart :active="part === 'mini'"><section class="card" data-mini>
        <p v-if="!mini!.appId" data-mini-missing>先到<a href="#/site-config">系统配置</a>填写“微信小程序”的 AppID 和密钥，再回到这里生成。</p>
        <template v-else>
          <p>小程序使用本站的名称“{{ saved.site.name }}”和网址，AppID 是 {{ mini!.appId }}。</p>
          <p v-if="mini!.trialOnly" class="notice" data-mini-trial>这里是测试网站，上传后只能设为体验版试用，请不要提交审核。给用户用的正式版，要在正式网站的总后台上传。</p>
          <p v-if="mini!.testOrigin" data-mini-test-origin>正式版连接本站，体验版连接测试网站 {{ mini!.testOrigin }}。从这里上传一次就够了，不用再到测试网站上传。</p>
          <p v-if="mini!.trialCodesConflict" class="notice error" role="alert" data-mini-conflict>服务器上还开着审核期间用的体验版登录（YHCPOWER_MINI_TRIAL_CODES=1）。现在体验版连接的是测试网站，本站的登录码会扫不开。小程序发布以后，请在服务器上去掉这一项；还没有发布时，先到系统配置清空“测试网站的网址”，再重新上传。</p>
          <dl><dt>当前版本</dt><dd>{{ mini!.version ?? '没有读取到' }}</dd>
            <template v-if="mini!.description"><dt>上传时的描述</dt><dd data-mini-description>{{ mini!.description }}</dd></template>
            <dt>上次上传</dt><dd data-mini-uploaded>{{ mini!.uploaded ? `${mini!.uploaded.version}，${beijing(mini!.uploaded.uploadedAt)}，${mini!.uploaded.by}` : '还没有从这里上传' }}</dd></dl>
          <p v-if="miniRunning" role="status" data-mini-running>{{ miniProgress }}。可以离开这个页面，不影响上传。</p>
          <progress v-if="miniRunning" :value="mini!.job!.percent ?? undefined" max="100" aria-label="上传进度"></progress>
          <p v-else-if="mini!.job?.state === 'FAILED'" class="notice error" role="alert" data-mini-result>{{ reason(mini!.job.message ?? '') }}</p>
          <p v-else-if="mini!.job" class="notice" role="status" data-mini-result>已上传到微信。请打开<a href="https://mp.weixin.qq.com/" target="_blank" rel="noopener">微信公众平台</a>的“版本管理”，把 {{ mini!.uploaded?.version }} 设为体验版，用手机试用{{ mini!.trialOnly ? '' : mini!.testOrigin ? '（体验版连接测试网站），没有问题再提交审核' : '，没有问题再提交审核' }}。</p>
          <template v-if="mini!.uploaded && mini!.version && !miniRunning">
            <p v-if="mini!.changed" data-mini-changed>上次上传后，小程序、名称或网址有变化，请重新上传 {{ mini!.version }}。</p>
            <p v-else-if="mini!.uploaded.version !== mini!.version" data-mini-behind>系统已经是 {{ mini!.version }}，上传到微信的是 {{ mini!.uploaded.version }}。小程序的内容没有变化，可以继续用。想让版本号一致，点“上传到微信”。</p>
            <p v-else class="muted" data-mini-same>上传到微信的版本和系统一致。</p>
          </template>
          <p v-if="!mini!.uploadKey" data-mini-key>要从这里直接上传，先到<a href="#/site-config">系统配置</a>填写“小程序上传密钥”。也可以下载小程序项目，用微信开发者工具上传。</p>
          <div class="actions">
            <button type="button" :disabled="busy || miniRunning || !mini!.ready || !mini!.uploadKey" data-mini-upload @click="run(clientPrograms.miniUpload)">上传到微信</button>
            <button type="button" class="quiet" :disabled="busy || !mini!.ready" data-mini-project @click="project">下载小程序项目</button>
          </div>
          <details :open="!mini!.uploaded" data-mini-steps><summary>上传步骤</summary>
            <h4>第一次上传前，做一次</h4>
            <ol>
              <li>用小程序管理员的微信登录<a href="https://mp.weixin.qq.com/" target="_blank" rel="noopener">微信公众平台</a>，打开“开发管理”，找到“小程序代码上传”。</li>
              <li>生成“上传密钥”并下载密钥文件。密钥只在生成时能下载，丢了就重置一次。</li>
              <li>用记事本打开密钥文件，复制全部内容，填到本站<a href="#/site-config">系统配置</a>的“小程序上传密钥”。<b data-mini-key-state>{{ mini!.uploadKey ? '已完成' : '未完成' }}</b></li>
              <li>回到“小程序代码上传”，在“IP 白名单”里加入这台服务器的公网 IP。不知道 IP 时，先点一次“上传到微信”，提示里会写出来。</li>
              <li>在“开发管理”的服务器域名里，把 {{ saved.site.origin }}{{ mini!.testOrigin ? ` 和 ${mini!.testOrigin}` : '' }} 加入“request 合法域名”，再加入“业务域名”。业务域名的校验文件填到<a href="#/site-config">系统配置</a>。</li>
            </ol>
            <h4>每次上传</h4>
            <ol>
              <li>点上面的“上传到微信”，等提示“已上传到微信”。第一次要先准备上传工具，会多等几分钟。</li>
              <li>到微信公众平台的“版本管理”，在“开发版本”里找到刚上传的版本，选为“体验版”。</li>
              <li>在“成员管理”里加入试用的人，再用手机微信扫体验版的二维码试用。</li>
              <li>{{ mini!.trialOnly ? '测试网站到这里结束，不要提交审核。正式版在正式网站的总后台按同样步骤上传。' : '试用没有问题，点“提交审核”。审核通过后，在同一页点“发布”，用户才会用到新版本。' }}</li>
            </ol>
            <p class="muted">小程序要用企业等组织身份注册并认证，个人小程序不能打开网页内容。没有上传密钥时，也可以下载小程序项目，用微信开发者工具上传。</p>
          </details>
        </template>
      </section></PagePart>
    </template>
  </div>
</template>

<style scoped>
.actions, .confirm, .automatic, .actions + .muted { margin-top: 1rem; }
.automatic { display: flex; align-items: center; gap: .5rem; }
.card button.link { text-decoration: underline; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; }
form.automatic { flex-wrap: wrap; align-items: flex-end; }
dialog .actions { position: sticky; bottom: calc(-1 * var(--yhc-card-padding)); margin-bottom: calc(-1 * var(--yhc-card-padding)); padding-block: .75rem; background: var(--yhc-surface); }
.automatic input[type='number'] { width: 5rem; }
.limits label { white-space: nowrap; }
.limits form + p { margin-top: 1rem; }
.packages { display: grid; gap: .5rem; margin: 0; padding: 0; list-style: none; }
.packages li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem 1rem; }
.packages .actions { margin: 0; }
progress { width: 100%; max-width: 34rem; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: .35rem 1rem; margin: 0 0 .75rem; }
dt { color: var(--yhc-text-muted); }
dd { margin: 0; overflow-wrap: anywhere; }
.settings-view :deep(.settings-panel) { margin: 0; }
.notice + dl { margin-top: .75rem; }
details { margin-top: 1rem; }
ol + .muted { margin-top: .75rem; }
h4 { margin: 1rem 0 0; }
ol { margin: .5rem 0 0; padding-left: 1.3rem; line-height: 1.8; }
</style>
