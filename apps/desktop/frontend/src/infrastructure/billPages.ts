import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import PdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker';
import { hideCustomer, readableBillText, type BillPage } from '../application/billOnline';

/** Longest side of a page sent as a picture: small print stays readable, and the file small. */
const MAX_SIDE = 2400;
const MAX_PAGES = 24;
const MAX_PIXELS = 24_000_000;
const resources: Record<string, () => Promise<string>> = {
  ...import.meta.glob<string>(['../../node_modules/pdfjs-dist/cmaps/{GB,UniGB,Adobe-GB1}*.bcmap'], { query: '?url', import: 'default' }),
  ...import.meta.glob<string>(['../../node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm'], { query: '?url', import: 'default' }),
};

/** Chinese character tables and picture decoders come from the program itself, never from the network. */
class ProgramFiles {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const load = Object.entries(resources).find(([path]) => path.endsWith('/' + filename))?.[1];
    if (!load) throw Error('PDF resource missing: ' + filename);
    const response = await fetch(await load());
    if (!response.ok) throw Error('PDF resource missing: ' + filename);
    return new Uint8Array(await response.arrayBuffer());
  }
}

/** The lines as they stand on the page; a PDF keeps its words in any order. */
export function textLines(items: readonly Pick<TextItem, 'str' | 'transform' | 'width' | 'height'>[]): string {
  // Watermarks run across the page; between the figures they would be taken for part of them.
  const words = items.filter(item => item.str.trim() && Math.abs(item.transform[1] as number) <= Math.abs(item.transform[0] as number) * 0.02).map(item => ({ text: item.str, x: item.transform[4] as number,
    y: item.transform[5] as number, end: (item.transform[4] as number) + item.width, height: item.height || Math.abs(item.transform[3] as number) || 8 }));
  words.sort((a, b) => b.y - a.y);
  const lines: (typeof words)[] = [];
  for (const word of words) {
    const line = lines.at(-1);
    if (line && line[0]!.y - word.y <= Math.max(2, word.height * 0.4)) line.push(word);
    else lines.push([word]);
  }
  return lines.map(line => line.sort((a, b) => a.x - b.x).reduce((text, word, i) => {
    const gap = i ? word.x - line[i - 1]!.end : 0;
    return text + (gap > word.height * 1.5 ? '  ' : gap > word.height * 0.2 ? ' ' : '') + word.text;
  }, '')).join('\n');
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

/** Nothing on the page but a pale watermark. */
function blank(canvas: HTMLCanvasElement): boolean {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < data.length; i += 4) if (data[i]! + data[i + 1]! + data[i + 2]! < 450) return false;
  return true;
}

/** `texts` holds the page texts when the whole PDF consists of readable text. */
async function pdfPages(data: Uint8Array): Promise<{ pages: BillPage[]; texts?: string[] }> {
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const port = new PdfWorker();
  const worker = pdf.PDFWorker.create({ port });
  try {
    const document = await pdf.getDocument({ data, worker, BinaryDataFactory: ProgramFiles, cMapUrl: 'program/', cMapPacked: true,
      wasmUrl: 'program/', useWorkerFetch: false, useSystemFonts: true }).promise;
    if (document.numPages > MAX_PAGES) throw Error('BILL_ZIP_LIMIT');
    const pages: BillPage[] = [], texts: string[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      const text = textLines(content.items.filter((item): item is TextItem => 'str' in item)).normalize('NFKC');
      if (readableBillText(text)) {
        texts.push(text);
        pages.push({ text: hideCustomer(text) });
        continue;
      }
      const watermarked = !text.trim() && content.items.length > 0;
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: MAX_SIDE / Math.max(size.width, size.height) });
      const { canvas } = canvasOf(viewport.width, viewport.height);
      await page.render({ canvas, viewport }).promise;
      if (watermarked && blank(canvas)) continue;
      pages.push({ image: canvas.toDataURL('image/jpeg', 0.85) });
    }
    return { pages, ...(texts.length === pages.length ? { texts } : {}) };
  } finally {
    worker.destroy();
    port.terminate();
  }
}

async function imagePage(file: Blob): Promise<BillPage> {
  // Photos are turned the way the camera noted.
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    if (image.width * image.height > MAX_PIXELS * 3) throw Error('BILL_ZIP_LIMIT');
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    const { canvas, context } = canvasOf(image.width * scale, image.height * scale);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { image: canvas.toDataURL('image/jpeg', 0.85) };
  } finally { image.close(); }
}

export async function billPages(name: string, data: Uint8Array<ArrayBuffer>): Promise<{ pages: BillPage[]; texts?: string[] }> {
  try {
    return /\.pdf$/iu.test(name) ? await pdfPages(data.slice()) : { pages: [await imagePage(new Blob([data]))] };
  } catch (reason) {
    throw String(reason).includes('BILL_ZIP_LIMIT') ? reason : Error('BILL_ZIP_INVALID');
  }
}

export interface MaskArea { x: number; y: number; width: number; height: number }

/** Paints over the chosen areas for good: what is below is not in the picture that is sent. */
export async function maskPicture(image: string, areas: readonly MaskArea[]): Promise<string> {
  if (!areas.length) return image;
  const picture = await createImageBitmap(await (await fetch(image)).blob());
  const { canvas, context } = canvasOf(picture.width, picture.height);
  context.drawImage(picture, 0, 0);
  picture.close();
  context.fillStyle = '#000';
  for (const area of areas) context.fillRect(area.x * canvas.width, area.y * canvas.height, area.width * canvas.width, area.height * canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}
