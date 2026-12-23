/**
 * The scene pages run in a frame and only name a device whose inside they want to show.
 * The application answers, because it knows the account; without a membership it answers with nothing.
 * `yhc-membership`, sent to the page afterwards, makes it ask again.
 */
export function answerInsides(frame: () => HTMLIFrameElement | null | undefined, load: (product: string) => Promise<ArrayBuffer | null>): () => void {
  const hear = async ({ source, origin, data }: MessageEvent) => {
    const page = frame()?.contentWindow;
    if (!page || source !== page || origin !== location.origin || data?.type !== 'yhc-model-inside' || typeof data.product !== 'string') return;
    const model = await load(data.product).catch(() => null);
    if (frame()?.contentWindow === page) page.postMessage({ type: 'yhc-model-inside', ticket: data.ticket, model }, origin);
  };
  addEventListener('message', hear);
  return () => removeEventListener('message', hear);
}
