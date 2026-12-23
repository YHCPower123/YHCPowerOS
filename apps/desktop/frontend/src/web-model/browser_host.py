"""Runs the packaged calculation model inside the user's own browser.

The model is the desktop application's `yhc_load` package, unchanged. This file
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

# `python -m <module>` entries that the desktop starts for one request each.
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
    """What `python -m <entry>` answers to this input."""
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
