/** Like fetch for sending one file, but it tells how much has left this computer. Gives up when nothing moves for a while. */
export const STALLED_MS = 90_000;

export function uploadTransport(progress: (sent: number) => void): typeof fetch {
  return (input, init) => new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    let waiting: ReturnType<typeof setTimeout>;
    const moved = () => { clearTimeout(waiting); waiting = setTimeout(() => request.abort(), STALLED_MS); };
    const stop = () => request.abort();
    request.open(init?.method ?? 'PUT', String(input));
    new Headers(init?.headers).forEach((value, name) => request.setRequestHeader(name, value));
    request.upload.onprogress = event => { moved(); progress(event.loaded); };
    request.onload = () => resolve(new Response(request.responseText, { status: request.status }));
    request.onerror = () => reject(new TypeError('network'));
    request.onabort = () => reject(init?.signal?.aborted ? new DOMException('', 'AbortError') : new TypeError('stalled'));
    request.onloadend = () => { clearTimeout(waiting); init?.signal?.removeEventListener('abort', stop); };
    init?.signal?.addEventListener('abort', stop);
    moved();
    request.send(init?.body as XMLHttpRequestBodyInit);
  });
}
