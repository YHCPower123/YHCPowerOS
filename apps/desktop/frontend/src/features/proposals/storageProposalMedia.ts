import { readSiteDesign, readSiteRenderImages, type SiteDesign, type SiteRenderImage } from '../../infrastructure/projectVisuals';
import type { StorageProposalPresentation } from './storageOfficialProposal';

type Drawing = { caption: string; blob: Blob };

export function proposalDrawings(
  saved: SiteDesign | undefined,
  gallery?: readonly SiteRenderImage[],
): { renders: Drawing[]; diagrams: Drawing[] } {
  const outputs = saved?.outputs;
  const renders = (gallery?.length ? gallery : outputs?.images ?? [])
    .filter(item => item.image.size > 0 && !item.label.endsWith(' · 已保存视图')).slice(0, 3)
    .map((item, index) => ({ caption: '项目效果图' + (index ? ' ' + (index + 1) : ''), blob: item.image }));
  if (!renders.length && outputs?.png?.size) renders.push({ caption: '项目视图', blob: outputs.png });
  const diagrams = [
    { caption: '系统拓扑图', svg: outputs?.topology },
    { caption: '系统接线图', svg: outputs?.wiring },
  ].flatMap(drawing => drawing.svg ? [{ caption: drawing.caption, blob: new Blob([drawing.svg], { type: 'image/svg+xml' }) }] : []);
  return { renders, diagrams };
}

async function embed(drawing: Drawing) {
  const url = URL.createObjectURL(drawing.blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw Error('REPORT_IMAGE_UNAVAILABLE');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const src = drawing.blob.type === 'image/svg+xml' ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.88);
    return { caption: drawing.caption, src };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function readStorageProposalMedia(scope: string): Promise<StorageProposalPresentation> {
  const [saved, gallery] = await Promise.all([
    readSiteDesign(scope),
    readSiteRenderImages(scope).catch(() => undefined),
  ]);
  const drawings = proposalDrawings(saved, gallery);
  const [renders, diagrams] = await Promise.all([
    Promise.all(drawings.renders.map(embed)),
    Promise.all(drawings.diagrams.map(embed)),
  ]);
  return { renders, diagrams };
}
