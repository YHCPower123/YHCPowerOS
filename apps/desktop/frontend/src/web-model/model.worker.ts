/// <reference lib="webworker" />
// Loads the calculation model that the server hands out and runs it here, in
// the user's own browser. The server never receives a calculation request.
import browserHost from './browser_host.py?raw';
import browserKernel from './browser_kernel.py?raw';
import exactFractions from './exact_fractions.py?raw';
import { openKernel } from './webKernel';

export type ModelJob = { id: number; base: string } & (
  | { kind: 'load' }
  | { kind: 'resident'; frame: string }
  | { kind: 'program'; name: ModelProgram; input: string });
export type ModelProgram = 'load' | 'formal' | 'pv' | 'wind' | 'storage';
export type ModelAnswer = { id: number; text?: string; error?: string };

interface Python {
  FS: { mkdirTree(path: string): void; writeFile(path: string, data: string | Uint8Array): void };
  runPython(code: string): unknown;
  pyimport(name: string): { resident_call(frame: string): string; program(name: string, input: string): string; use_kernel(open: () => ReturnType<typeof openKernel>): void };
}
const scope = self as unknown as DedicatedWorkerGlobalScope;
let host: Promise<ReturnType<Python['pyimport']>> | null = null;

/** The server keeps large modules compressed. */
async function unpacked(response: Response) {
  if (!response.ok || !response.body) throw Error(`${response.url} ${response.status}`);
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip')), { headers: { 'Content-Type': 'application/wasm' } });
}

async function start(base: string) {
  const [{ loadPyodide }, engine, kernel] = await Promise.all([
    import(/* @vite-ignore */ `${base}pyodide.mjs`) as Promise<{ loadPyodide(options: object): Promise<Python> }>,
    fetch(`${base}engine.json`).then(async response => {
      if (!response.ok) throw Error(`engine.json ${response.status}`);
      return await response.json() as Record<string, string>;
    }),
    fetch(`${base}web_kernel.wasm.gz`).then(unpacked).then(response => response.arrayBuffer()),
    // Pyodide asks for the plain module.
    Promise.resolve().then(() => {
      const original = scope.fetch.bind(scope);
      scope.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.endsWith('/pyodide.asm.wasm')) return original(input, init);
        return await unpacked(await original(`${url}.gz`, init));
      };
    }),
  ]);
  const python = await loadPyodide({ indexURL: base, env: { HOME: '/home/pyodide', PYTHONDONTWRITEBYTECODE: '1' } });
  const write = (root: string, files: Record<string, string>) => {
    for (const [name, source] of Object.entries(files)) {
      const path = `${root}/${name}`;
      python.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
      python.FS.writeFile(path, source);
    }
  };
  write('/home/pyodide/model/yhc_load', engine);
  write('/home/pyodide/host', { 'browser_host.py': browserHost, 'browser_kernel.py': browserKernel, 'exact_fractions.py': exactFractions });
  python.FS.writeFile('/home/pyodide/host/web_kernel.wasm', new Uint8Array(kernel));
  const module = await WebAssembly.compile(kernel);
  // Appended like the desktop does: the package has module names of its own such as calendar.
  // The load program is the package itself, so its parent folder is there too.
  python.runPython("import sys\nsys.path += ['/home/pyodide/host', '/home/pyodide/model/yhc_load', '/home/pyodide/model']");
  const host = python.pyimport('browser_host');
  host.use_kernel(() => openKernel(module));
  return host;
}

scope.onmessage = async ({ data }: MessageEvent<ModelJob>) => {
  const answer: ModelAnswer = { id: data.id };
  try {
    const model = await (host ??= start(data.base).catch(error => { console.error('model worker', error); throw Error('WEB_MODEL_UNAVAILABLE'); }));
    if (data.kind === 'resident') answer.text = model.resident_call(data.frame);
    else if (data.kind === 'program') answer.text = model.program(data.name, data.input);
  } catch (error) {
    answer.error = error instanceof Error && error.message === 'WEB_MODEL_UNAVAILABLE' ? error.message : 'WEB_MODEL_FAILED';
    if (answer.error === 'WEB_MODEL_FAILED') console.error('model worker', error);
  }
  scope.postMessage(answer);
};
