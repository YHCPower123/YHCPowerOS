import { recognitionFileDigest, type RecognitionLoadRules } from '../application/dataRecognitionPlugin';
import { loadError } from '../application/loadIntervalConversion';
import { LoadWorkbookClient, type LoadArchiveBatch, type LoadPeriod, type LoadArchiveEntry } from '../application/loadWorkbookImport';
import type { BillZipReviewData } from '../application/billZipIntake';
import type { ExcelContentReview } from '../application/excelWorkbookContent';
import { invokeDesktopCommand } from './desktopBridge';
import { MAX_PROJECT_FILE_BYTES, MAX_PROJECT_FILE_MIB } from './projectFiles';

export interface DesktopMeterLoadBatch extends LoadArchiveBatch { digest: string }

async function loadArchiveCandidateBytes(file: File) {
  if (/\.xlsx?$/i.test(file.name)) {
    if (!file.size || file.size > 33554432) return loadError('Excel 不能为空或超过 32 MiB。');
    return file.arrayBuffer();
  }
  if (!/\.zip$/i.test(file.name) || !file.size || file.size > MAX_PROJECT_FILE_BYTES) return undefined;
  const bytes = await file.arrayBuffer();
  const { default: JSZip } = await import('jszip');
  const archive = await JSZip.loadAsync(bytes).catch(() => undefined);
  if (!archive) return undefined;
  const members = Object.values(archive.files).filter(member => !member.dir);
  // Keep packages with both bills and workbooks on the existing combined intake path.
  if (members.some(member => /\.(pdf|png|jpe?g|webp)$/i.test(member.name))) return undefined;
  return members.some(member => /\.xlsx?$/i.test(member.name)) ? bytes : undefined;
}

export async function isDesktopMeterLoadArchiveCandidate(file: File): Promise<boolean> {
  return !!await loadArchiveCandidateBytes(file);
}

export async function inspectDesktopMeterLoadBatch(file: File, rules: RecognitionLoadRules, period?: LoadPeriod): Promise<DesktopMeterLoadBatch | undefined> {
  if (file.size > MAX_PROJECT_FILE_BYTES) return loadError(`负荷 ZIP 不能超过 ${MAX_PROJECT_FILE_MIB} MiB。`);
  const bytes = await loadArchiveCandidateBytes(file);
  if (!bytes) return undefined;
  const entries = /\.xlsx?$/i.test(file.name) ? [{name:file.name,bytes}] : await unpackLoadArchive(bytes);
  const reader = new LoadWorkbookClient(() => new Worker(new URL('../application/loadWorkbook.worker.ts', import.meta.url), { type: 'module' }), rules);
  try {
    const batch = await reader.archiveBatch(entries, period);
    return batch ? { digest: await recognitionFileDigest(bytes), ...batch } : undefined;
  } finally {
    reader.dispose();
  }
}

/** Same bounded workbook reader for individual files and unchanged ZIP members. No provider calls. */
export async function inspectDesktopExcelContent(files:readonly File[]):Promise<ExcelContentReview|undefined>{
  const entries:LoadArchiveEntry[]=[];
  const workbookOnlyAttachments:number[]=[];
  let total=0;
  for(const [attachmentIndex,file] of files.entries()){
    if(!/\.(xlsx?|zip)$/i.test(file.name))continue;
    if(!file.size||file.size>MAX_PROJECT_FILE_BYTES)throw Error(`「${file.name}」为空或超过读取上限。`);
    const bytes=await file.arrayBuffer();
    if(/\.zip$/i.test(file.name)){
      const {default:JSZip}=await import('jszip');
      const zip=await JSZip.loadAsync(bytes);
      if(!Object.values(zip.files).some(e=>!e.dir&&/\.xlsx?$/i.test(e.name)))continue;
      if(Object.values(zip.files).filter(e=>!e.dir).every(e=>/\.xlsx?$/i.test(e.name)))workbookOnlyAttachments.push(attachmentIndex);
      entries.push(...(await unpackLoadArchive(bytes)).map(e=>({...e,containerFileName:file.name,attachmentIndex})));
    }else entries.push({name:file.name,bytes,attachmentIndex});
    total=entries.reduce((n,e)=>n+e.bytes.byteLength,0);
    if(entries.length>128||total>67108864)throw Error('这批 Excel 太大，请分批核对。');
  }
  if(!entries.length)return;
  for(const entry of entries)entry.fileSha256=await recognitionFileDigest(entry.bytes);
  const reader=new LoadWorkbookClient(()=>new Worker(new URL('../application/loadWorkbook.worker.ts',import.meta.url),{type:'module'}));
  try{return {...await reader.classifyContent(entries),workbookOnlyAttachments};}finally{reader.dispose();}
}

export async function inspectDesktopLoadArchive(file: File, meterNumber: string, period: LoadPeriod, reader: LoadWorkbookClient) {
  if (!meterNumber.trim()) return loadError('请先为当前计量点填写与原表一致的表计资产编号。');
  if (!file.size || file.size > MAX_PROJECT_FILE_BYTES) return loadError(`负荷 ZIP 不能为空或超过 ${MAX_PROJECT_FILE_MIB} MiB。`);
  const bytes = await file.arrayBuffer();
  const digest = await recognitionFileDigest(bytes);
  const entries = await unpackLoadArchive(bytes);
  return { digest, result: await reader.archive(entries, meterNumber, period) };
}

async function unpackLoadArchive(bytes: ArrayBuffer) {
  let members: {name: string; base64: string}[];
  try {
    members = await invokeDesktopCommand('unpack_desktop_load_archive', bytes);
  } catch (cause) {
    return loadError(typeof cause === 'string' ? cause : '解压失败，请核对 ZIP 后重试。');
  }
  return members.map(({name,base64}) => {
    const decoded = atob(base64);
    const bytes = new Uint8Array(decoded.length);
    for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
    return { name, bytes: bytes.buffer };
  });
}

export async function inspectDesktopBillArchiveLoad(files: readonly File[], data: BillZipReviewData) {
  const indexes = data.attachmentMembers?.workbookArchives ?? [];
  if (!indexes.length) return undefined;
  const archives = await Promise.all(indexes.map(async index => {
    const file = files[index];
    if (!file) return loadError('无法定位 ZIP 中的逐时电量表。');
    return unpackLoadArchive(await file.arrayBuffer());
  }));
  const { reviewBillArchiveLoad } = await import('../application/billArchiveLoad');
  const entries=await Promise.all(archives.flat().map(async entry=>({...entry,fileSha256:await recognitionFileDigest(entry.bytes)})));
  return reviewBillArchiveLoad(entries, data);
}
