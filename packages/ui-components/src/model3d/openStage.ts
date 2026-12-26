/** Loaded only when a model is shown: Three.js is large. */
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from './meshoptDecoder.js';
import { blades, readModel } from './modelFile.js';
import { createModelStage } from './modelStage.js';

export type { ModelStage } from './modelStage.js';
export { T as three, blades };
export const readLibraryModel = (data: ArrayBuffer | Uint8Array) => readModel(T, GLTFLoader, MeshoptDecoder, data);
export const openStage = (canvas: HTMLCanvasElement) =>
  createModelStage(T, canvas, { OrbitControls, pixelRatio: Math.min(window.devicePixelRatio, 2) });

/** The small picture of a model, on a transparent ground. */
export async function drawThumbnail(data: Uint8Array): Promise<Uint8Array> {
  const canvas = document.createElement('canvas'), stage = createModelStage(T, canvas, { transparent: true });
  try {
    stage.resize(640, 480);
    stage.show(await readLibraryModel(data));
    stage.renderNow();
    const small = document.createElement('canvas');
    small.width = 320; small.height = 240;
    const paint = small.getContext('2d')!;
    paint.imageSmoothingQuality = 'high';
    paint.drawImage(canvas, 0, 0, 320, 240);
    const picture = await new Promise<Blob | null>(done => small.toBlob(done, 'image/webp', .82));
    if (picture?.type !== 'image/webp') throw new Error('这个浏览器不能生成预览图，请换用新版 Chrome 或 Edge。');
    return new Uint8Array(await picture.arrayBuffer());
  } finally { stage.dispose(); }
}
