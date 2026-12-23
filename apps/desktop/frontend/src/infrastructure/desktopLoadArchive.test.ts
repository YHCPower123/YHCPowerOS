import { expect, it } from 'vitest';
import JSZip from 'jszip';
import { isDesktopMeterLoadArchiveCandidate } from './desktopLoadArchive';
import { MAX_PROJECT_FILE_BYTES } from './projectFiles';

async function attachment(names: string[]) {
  const zip = new JSZip();
  for (const name of names) zip.file(name, 'directory inspection does not open workbook contents');
  const bytes = await zip.generateAsync({ type: 'arraybuffer' });
  const file = new File([bytes], '资料.zip');
  Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes });
  return file;
}

it('finds workbook candidates from directory entries without treating mixed bills as load-only', async () => {
  await expect(isDesktopMeterLoadArchiveCandidate(await attachment(['月表/一月.XLSX', '说明.txt']))).resolves.toBe(true);
  await expect(isDesktopMeterLoadArchiveCandidate(await attachment(['月表/一月.XLSX', '电费单.PDF']))).resolves.toBe(false);
  await expect(isDesktopMeterLoadArchiveCandidate(await attachment(['月表/一月.XLSX', '电费单.png']))).resolves.toBe(false);
  await expect(isDesktopMeterLoadArchiveCandidate(await attachment(['电费单.pdf']))).resolves.toBe(false);
});

it('allows the full local load size and does not read archives above it', async () => {
  const candidate = await attachment(['负荷.xlsx']);
  Object.defineProperty(candidate, 'size', { value: MAX_PROJECT_FILE_BYTES });
  await expect(isDesktopMeterLoadArchiveCandidate(candidate)).resolves.toBe(true);

  const file = new File([], '原始资料.zip');
  Object.defineProperty(file, 'size', { value: MAX_PROJECT_FILE_BYTES + 1 });
  Object.defineProperty(file, 'arrayBuffer', { value: () => { throw Error('oversized file read'); } });
  await expect(isDesktopMeterLoadArchiveCandidate(file)).resolves.toBe(false);
});
