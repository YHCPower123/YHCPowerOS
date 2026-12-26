function e(e){let t=()=>new DataView(e().buffer);return{random_get(t,n){return crypto.getRandomValues(new Uint8Array(e().buffer,t,n)),0},clock_time_get(e,n,r){return t().setBigUint64(r,BigInt(Math.round(performance.now()*1e6)),!0),0},environ_sizes_get(e,n){return t().setUint32(e,0,!0),t().setUint32(n,0,!0),0},environ_get(){return 0},fd_write(n,r,i,a){let o=``,s=0;for(let n=0;n<i;n++){let i=t().getUint32(r+n*8,!0),a=t().getUint32(r+n*8+4,!0);o+=new TextDecoder().decode(new Uint8Array(e().buffer,i,a)),s+=a}return console.error(`kernel`,o),t().setUint32(a,s,!0),0},sched_yield(){return 0},proc_exit(e){throw Error(`kernel exit ${e}`)}}}function t(t){let n=!1,r=new WebAssembly.Instance(t,{wasi_snapshot_preview1:e(()=>r.memory)}).exports;function i(e){if(n)throw Error(`COUPLED_KERNEL_CLOSED`);try{return e()}catch(e){throw n=!0,console.error(`kernel`,e),Error(`ABI_PANIC`)}}function a(e,t){let n=r.web_kernel_alloc(e.length);new Uint8Array(r.memory.buffer,n,e.length).set(e);let i=t(n);return r.web_kernel_release(n,e.length),i}return{failed:()=>n,version:()=>i(()=>r.resident_kernel_version()),create:e=>i(()=>Number(a(e,t=>r.resident_kernel_create(t,e.length)))),run:(e,t)=>i(()=>{let n=a(t,n=>r.resident_kernel_run(BigInt(e),n,t.length));if(!n)return null;let i=new Uint8Array(r.memory.buffer),o=i.slice(n,i.indexOf(0,n));return r.exact_kernel_free(n),o}),cancel:e=>i(()=>!!r.resident_kernel_cancel(BigInt(e))),close:e=>i(()=>!!r.resident_kernel_close(BigInt(e)))}}const n=self;let r=null;async function i(e){if(!e.ok||!e.body)throw Error(`${e.url} ${e.status}`);return new Response(e.body.pipeThrough(new DecompressionStream(`gzip`)),{headers:{"Content-Type":`application/wasm`}})}async function a(e){let[{loadPyodide:r},a,o]=await Promise.all([import(
/* @vite-ignore */
`${e}pyodide.mjs`),fetch(`${e}engine.json`).then(async e=>{if(!e.ok)throw Error(`engine.json ${e.status}`);return await e.json()}),fetch(`${e}web_kernel.wasm.gz`).then(i).then(e=>e.arrayBuffer()),Promise.resolve().then(()=>{let e=n.fetch.bind(n);n.fetch=async(t,n)=>{let r=t instanceof Request?t.url:String(t);return r.endsWith(`/pyodide.asm.wasm`)?await i(await e(`${r}.gz`,n)):e(t,n)}})]),s=await r({indexURL:e,env:{HOME:`/home/pyodide`,PYTHONDONTWRITEBYTECODE:`1`}}),c=(e,t)=>{for(let[n,r]of Object.entries(t)){let t=`${e}/${n}`;s.FS.mkdirTree(t.slice(0,t.lastIndexOf(`/`))),s.FS.writeFile(t,r)}};c(`/home/pyodide/model/yhc_load`,a),c(`/home/pyodide/host`,{"browser_host.py":`"""Runs the packaged calculation model inside the user's own browser.

The model is the desktop application's \`yhc_load\` package, unchanged. This file
only replaces the desktop's child processes: frames go in and come out as JSON
text. Nothing here calculates.
"""
import gc
import io
import json
import runpy
import sys
from pathlib import Path
from threading import Event

import exact_fractions

exact_fractions.install()
# The desktop hosts use the same threshold: requests are large trees without cycles.
gc.set_threshold(200000, 20, 20)

from yhc_coupled_formal import resident_host as resident
from yhc_coupled_formal import resident_kernel as bridge

# \`python -m <module>\` entries that the desktop starts for one request each.
PROGRAMS = {'load': 'yhc_load', 'pv': 'yhc_pv', 'wind': 'yhc_wind', 'storage': 'yhc_storage', 'formal': 'yhc_pv_formal'}

reuse = bridge.EpochReuse()
kernel = lambda: (None, None)
flag = Event()
epochs = {}


def use_kernel(open_kernel):
    """Calculate with the compiled kernel, as the desktop does."""
    global kernel
    import browser_kernel
    kernel = browser_kernel.install(bridge, open_kernel)


def dumps(value):
    return json.dumps(value, default=bridge.encode, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def failure(error):
    code = getattr(error, 'code', None) or str(error)
    return dumps({'error': code if isinstance(code, str) and len(code) <= 300 else 'COUPLED_RESIDENT_PROTOCOL_INVALID'})


def close(role):
    state = epochs.pop(role, None)
    if state is None or role != 'physical':
        return
    for owner in (*state['baselines'].values(), *state['reusable'].values(), state['owner']):
        if owner is not None:
            owner.close()
    gc.collect()


def resident_call(frame):
    """One operation of the desktop's resident host, without its process and queue."""
    try:
        call = resident.strict_json(frame)
        role, operation, generation = call['role'], call['operation'], call['generation']
        if operation == 'dispose':
            close(role)
            return dumps({'result': {'closed': True}})
        if operation == 'prepare':
            close(role)
            epochs[role] = dict(owner=None, peer=None, last_finance={}, baselines={}, reusable={})
        if role not in epochs:
            raise ValueError('COUPLED_RESIDENT_NOT_PREPARED')
        try:
            return dumps({'result': resident.execute_operation(
                role, operation, call['payload'], generation, epochs[role], flag, kernel,
                reuse if role == 'physical' else None)})
        except BaseException:
            if operation == 'prepare':
                close(role)
            raise
    except Exception as error:
        return failure(error)


class Stream(io.TextIOWrapper):
    def __init__(self, text=''):
        super().__init__(io.BytesIO(text.encode('utf-8')), encoding='utf-8', write_through=True)

    def text(self):
        return self.buffer.getvalue().decode('utf-8')


def program(name, text):
    """What \`python -m <entry>\` answers to this input."""
    saved = sys.argv, sys.stdin, sys.stdout, sys.stderr
    out, err = Stream(), Stream()
    status = 0
    try:
        sys.argv, sys.stdin, sys.stdout, sys.stderr = [name], Stream(text), out, err
        try:
            runpy.run_module(PROGRAMS[name], run_name='__main__', alter_sys=False)
        except SystemExit as stop:
            status = stop.code or 0
    except Exception as error:
        return failure(error)
    finally:
        sys.argv, sys.stdin, sys.stdout, sys.stderr = saved
    if out.text():
        return '{"result":' + out.text().strip() + '}'
    return dumps({'error': err.text().strip() or f'MODEL_EXIT_{status}'})
`,"browser_kernel.py":`"""Gives the packaged model the compiled kernel where the desktop loads its DLL.

\`resident_kernel.py\` opens the library with ctypes, which a browser does not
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
    """\`ctypes\` with the browser's library loader."""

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
    """Returns what \`execute_operation\` asks for: the library's path and hash."""
    bridge.ctypes = Ctypes(open_kernel)
    found = str(PATH), hashlib.sha256(PATH.read_bytes()).hexdigest()
    return lambda: found
`,"exact_fractions.py":`"""Exact shortcuts for Fraction arithmetic in the browser.

The desktop runs its hourly loops in a compiled library that a browser cannot
load. These methods give the same exact Fractions as the standard library for
Fraction and int operands, with less interpreter work. Everything else goes to
the standard library methods.
"""
from fractions import Fraction
from math import gcd

_new = object.__new__


def _make(numerator, denominator):
    value = _new(Fraction)
    value._numerator = numerator
    value._denominator = denominator
    return value


def _reduced(numerator, denominator):
    common = gcd(numerator, denominator)
    return _make(numerator, denominator) if common == 1 else _make(numerator // common, denominator // common)


def _operands(name, fraction, integer):
    """Fraction and int operands get a shortcut, every other type the original method."""
    original = getattr(Fraction, name)

    def method(a, b):
        kind = type(b)
        if kind is Fraction:
            return fraction(a, b)
        if kind is int:
            return integer(a, b)
        return original(a, b)
    method.__name__ = name
    method.__qualname__ = 'Fraction.' + name
    return method


def _add(a, b):
    na = a._numerator
    nb = b._numerator
    if not nb:
        return a
    if not na:
        return b
    da = a._denominator
    db = b._denominator
    if da == db:
        return _reduced(na + nb, da)
    common = gcd(da, db)
    if common == 1:
        return _make(na * db + da * nb, da * db)
    scale = da // common
    total = na * (db // common) + nb * scale
    shared = gcd(total, common)
    return _make(total, scale * db) if shared == 1 else _make(total // shared, scale * (db // shared))


def _sub(a, b):
    nb = b._numerator
    return _add(a, _make(-nb, b._denominator)) if nb else a


def _mul(a, b):
    na = a._numerator
    da = a._denominator
    nb = b._numerator
    db = b._denominator
    common = gcd(na, db)
    if common > 1:
        na //= common
        db //= common
    common = gcd(nb, da)
    if common > 1:
        nb //= common
        da //= common
    return _make(na * nb, da * db)


def _div(a, b):
    nb = b._numerator
    if not nb:
        raise ZeroDivisionError(f'Fraction({a._numerator * b._denominator}, 0)')
    db = b._denominator
    return _mul(a, _make(db, nb) if nb > 0 else _make(-db, -nb))


def install():
    if getattr(Fraction, '_direct', False):
        return
    original_new = Fraction.__new__
    original_hash = Fraction.__hash__

    def __new__(cls, numerator=0, denominator=None, **options):
        if cls is Fraction and not options:
            kind = type(numerator)
            if denominator is None:
                if kind is int:
                    return _make(numerator, 1)
                if kind is Fraction:
                    return numerator
            elif kind is int and type(denominator) is int and denominator > 0:
                return _reduced(numerator, denominator)
        return original_new(cls, numerator, denominator, **options)

    methods = {
        '__add__': (_add, lambda a, b: _make(a._numerator + b * a._denominator, a._denominator) if b else a),
        '__sub__': (_sub, lambda a, b: _make(a._numerator - b * a._denominator, a._denominator) if b else a),
        '__mul__': (_mul, lambda a, b: _mul(a, _make(b, 1))),
        '__truediv__': (_div, lambda a, b: _div(a, _make(b, 1))),
        '__lt__': (lambda a, b: a._numerator * b._denominator < b._numerator * a._denominator,
                   lambda a, b: a._numerator < b * a._denominator),
        '__le__': (lambda a, b: a._numerator * b._denominator <= b._numerator * a._denominator,
                   lambda a, b: a._numerator <= b * a._denominator),
        '__gt__': (lambda a, b: a._numerator * b._denominator > b._numerator * a._denominator,
                   lambda a, b: a._numerator > b * a._denominator),
        '__ge__': (lambda a, b: a._numerator * b._denominator >= b._numerator * a._denominator,
                   lambda a, b: a._numerator >= b * a._denominator),
        '__eq__': (lambda a, b: a._numerator == b._numerator and a._denominator == b._denominator,
                   lambda a, b: a._numerator == b and a._denominator == 1),
    }
    for name, (fraction, integer) in methods.items():
        setattr(Fraction, name, _operands(name, fraction, integer))
    Fraction.__new__ = staticmethod(__new__)
    Fraction.__hash__ = original_hash
    Fraction._direct = True
`}),s.FS.writeFile(`/home/pyodide/host/web_kernel.wasm`,new Uint8Array(o));let l=await WebAssembly.compile(o);s.runPython(`import sys
sys.path += ['/home/pyodide/host', '/home/pyodide/model/yhc_load', '/home/pyodide/model']`);let u=s.pyimport(`browser_host`);return u.use_kernel(()=>t(l)),u}n.onmessage=async({data:e})=>{let t={id:e.id};try{let n=await(r??=a(e.base).catch(e=>{throw console.error(`model worker`,e),Error(`WEB_MODEL_UNAVAILABLE`)}));e.kind===`resident`?t.text=n.resident_call(e.frame):e.kind===`program`&&(t.text=n.program(e.name,e.input))}catch(e){t.error=e instanceof Error&&e.message===`WEB_MODEL_UNAVAILABLE`?e.message:`WEB_MODEL_FAILED`,t.error===`WEB_MODEL_FAILED`&&console.error(`model worker`,e)}n.postMessage(t)};