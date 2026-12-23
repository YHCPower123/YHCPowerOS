// Draws the small preview picture of every library model that has none, and removes those nothing uses.
// To draw one again, delete it first.
//   PLAYWRIGHT_DIR=<folder that has playwright-core> CHROME=<browser> node thumbnails.mjs
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {extname, join, normalize} from 'node:path';

const project = fileURLToPath(new URL('../../', import.meta.url));
const library = join(project, 'apps/desktop/frontend/public/models3d');
const {chromium} = createRequire(join(process.env.PLAYWRIGHT_DIR ?? project, 'x.js'))('playwright-core');
const {models} = JSON.parse(readFileSync(join(library, 'library.json'), 'utf8'));
const page = `<!doctype html><script type="importmap">{"imports":{"three":"/apps/desktop/frontend/public/visual-v62/vendor/three.module.js"}}</script>`;
const types = {'.js': 'text/javascript', '.glbz': 'application/octet-stream'};
const server = createServer((request, response) => {
  const path = normalize(decodeURIComponent(request.url.split('?')[0]));
  if (path === '/') { response.setHeader('content-type', 'text/html'); response.end(page); return; }
  try {
    const data = readFileSync(join(project, path));
    response.setHeader('content-type', types[extname(path)] ?? 'application/octet-stream'); response.end(data);
  } catch { response.statusCode = 404; response.end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const address = `http://127.0.0.1:${server.address().port}/`;
const picture = file => join(library, 'thumbs', file + '.webp');
mkdirSync(join(library, 'thumbs'), {recursive: true});
const used = new Set(models.map(model => model.file + '.webp'));
for (const name of readdirSync(join(library, 'thumbs'))) if (!used.has(name)) rmSync(join(library, 'thumbs', name));
const waiting = [...new Set(models.map(model => model.file))].filter(file => !existsSync(picture(file)));
const total = waiting.length;
const browser = await chromium.launch({executablePath: process.env.CHROME,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
await Promise.all([1, 2, 3].map(async () => {
  const tab = await browser.newPage();
  await tab.goto(address);
  await tab.evaluate(async () => {
    const vendor = '/apps/desktop/frontend/public/visual-v62/vendor/', shared = '/packages/ui-components/src/model3d/';
    const [T, {GLTFLoader}, {MeshoptDecoder}, {readModel}, {createModelStage}] = await Promise.all([
      import('three'), import(vendor + 'loaders/GLTFLoader.js'), import(shared + 'meshoptDecoder.js'),
      import(shared + 'modelFile.js'), import(shared + 'modelStage.js')]);
    const canvas = document.createElement('canvas'), stage = createModelStage(T, canvas, {transparent: true});
    stage.resize(640, 480);
    const small = document.createElement('canvas'); small.width = 320; small.height = 240;
    const paint = small.getContext('2d'); paint.imageSmoothingQuality = 'high';
    window.picture = async file => {
      const data = await (await fetch('/apps/desktop/frontend/public/models3d/files/' + file + '.glbz')).arrayBuffer();
      stage.show(await readModel(T, GLTFLoader, MeshoptDecoder, data));
      stage.renderNow();
      paint.clearRect(0, 0, 320, 240); paint.drawImage(canvas, 0, 0, 320, 240);
      return small.toDataURL('image/webp', .82).split(',')[1];
    };
  });
  while (waiting.length) {
    const file = waiting.shift();
    writeFileSync(picture(file), Buffer.from(await tab.evaluate(name => window.picture(name), file), 'base64'));
  }
}));
await browser.close(); server.close();
console.log(`新画预览图 ${total} 张`);
