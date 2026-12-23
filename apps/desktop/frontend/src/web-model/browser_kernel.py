"""Gives the packaged model the compiled kernel where the desktop loads its DLL.

`resident_kernel.py` opens the library with ctypes, which a browser does not
have. This is the small part of ctypes that it uses. The kernel itself runs in
webKernel.ts; a reply is handed over as bytes instead of an address.
"""
import ctypes
import hashlib
from pathlib import Path

PATH = Path('/home/pyodide/host/web_kernel.wasm')


class Function:
    """Accepts the argument and result types that the caller declares."""

    def __init__(self, call):
        self.call = call

    def __call__(self, *values):
        return self.call(*values)


class Library:
    def __init__(self, kernel):
        from pyodide.ffi import to_js
        self.kernel = kernel
        self.resident_kernel_version = Function(kernel.version)
        self.resident_kernel_create = Function(lambda body, size: kernel.create(to_js(body)))
        self.resident_kernel_run = Function(lambda handle, body, size: self._run(handle, to_js(body)))
        self.resident_kernel_cancel = Function(kernel.cancel)
        self.resident_kernel_close = Function(self._close)
        self.exact_kernel_free = Function(lambda reply: None)

    def _run(self, handle, body):
        reply = self.kernel.run(handle, body)
        return None if reply is None else reply.to_bytes()

    def _close(self, handle):
        # A failed library took its handles with it.
        return True if self.kernel.failed() else self.kernel.close(handle)


class Ctypes:
    """`ctypes` with the browser's library loader."""

    def __init__(self, open_kernel):
        self._open, self._library = open_kernel, None

    def __getattr__(self, name):
        return getattr(ctypes, name)

    def CDLL(self, path):
        # Like the desktop, one process loads the library once.
        if self._library is None or self._library.kernel.failed():
            self._library = Library(self._open())
        return self._library

    @staticmethod
    def string_at(reply):
        return reply


def install(bridge, open_kernel):
    """Returns what `execute_operation` asks for: the library's path and hash."""
    bridge.ctypes = Ctypes(open_kernel)
    found = str(PATH), hashlib.sha256(PATH.read_bytes()).hexdigest()
    return lambda: found
