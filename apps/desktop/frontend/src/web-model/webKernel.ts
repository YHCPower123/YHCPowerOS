// The compiled calculation kernel in this worker. It is built from the same Rust
// source as the desktop's coupled_kernel.dll and exports the same functions.
interface Exports extends Record<string, unknown> {
  memory: WebAssembly.Memory;
  web_kernel_alloc(length: number): number;
  web_kernel_release(address: number, length: number): void;
  resident_kernel_version(): number;
  resident_kernel_create(address: number, length: number): bigint;
  resident_kernel_run(handle: bigint, address: number, length: number): number;
  resident_kernel_cancel(handle: bigint): number;
  resident_kernel_close(handle: bigint): number;
  exact_kernel_free(address: number): void;
}

/** What the kernel asks of its surroundings: a clock, random hash seeds and a place for messages. */
function surroundings(memory: () => WebAssembly.Memory) {
  const view = () => new DataView(memory().buffer);
  return {
    random_get(address: number, length: number) { crypto.getRandomValues(new Uint8Array(memory().buffer, address, length)); return 0; },
    clock_time_get(_clock: number, _precision: bigint, address: number) { view().setBigUint64(address, BigInt(Math.round(performance.now() * 1e6)), true); return 0; },
    environ_sizes_get(count: number, size: number) { view().setUint32(count, 0, true); view().setUint32(size, 0, true); return 0; },
    environ_get() { return 0; },
    fd_write(_file: number, parts: number, count: number, written: number) {
      let text = '', total = 0;
      for (let i = 0; i < count; i++) {
        const address = view().getUint32(parts + i * 8, true), length = view().getUint32(parts + i * 8 + 4, true);
        text += new TextDecoder().decode(new Uint8Array(memory().buffer, address, length));
        total += length;
      }
      console.error('kernel', text);
      view().setUint32(written, total, true);
      return 0;
    },
    sched_yield() { return 0; },
    proc_exit(status: number) { throw Error(`kernel exit ${status}`); },
  };
}

/** One loaded library. After a fault its memory cannot be trusted, so it refuses further calls. */
export function openKernel(module: WebAssembly.Module) {
  let failed = false;
  const kernel: Exports = new WebAssembly.Instance(module, { wasi_snapshot_preview1: surroundings(() => kernel.memory) }).exports as Exports;
  function guarded<T>(call: () => T): T {
    if (failed) throw Error('COUPLED_KERNEL_CLOSED');
    try { return call(); }
    catch (error) { failed = true; console.error('kernel', error); throw Error('ABI_PANIC'); }
  }
  function sent<T>(body: Uint8Array, call: (address: number) => T): T {
    const address = kernel.web_kernel_alloc(body.length);
    new Uint8Array(kernel.memory.buffer, address, body.length).set(body);
    const result = call(address);
    kernel.web_kernel_release(address, body.length);
    return result;
  }
  return {
    failed: () => failed,
    version: () => guarded(() => kernel.resident_kernel_version()),
    create: (body: Uint8Array) => guarded(() => Number(sent(body, address => kernel.resident_kernel_create(address, body.length)))),
    /** The reply as bytes, or null when the kernel gave none. */
    run: (handle: number, body: Uint8Array) => guarded(() => {
      const reply = sent(body, address => kernel.resident_kernel_run(BigInt(handle), address, body.length));
      if (!reply) return null;
      const memory = new Uint8Array(kernel.memory.buffer);
      const bytes = memory.slice(reply, memory.indexOf(0, reply));
      kernel.exact_kernel_free(reply);
      return bytes;
    }),
    cancel: (handle: number) => guarded(() => Boolean(kernel.resident_kernel_cancel(BigInt(handle)))),
    close: (handle: number) => guarded(() => Boolean(kernel.resident_kernel_close(BigInt(handle)))),
  };
}
