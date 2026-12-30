"""Authenticated staging simulator. Startup owns the clock, never a browser tab."""
import asyncio
import contextlib
import csv
import json
import logging
import sqlite3
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from ..catalog_access import PRODUCT_FEATURE_CODE
from .model import Config, Curve, demo
from .store import Fleet
from .telemetry import Equipment,MODULES,split_table

BASE='/api/v2/admin/system/energy-simulators'
LOG=logging.getLogger(__name__)


def attach(app,gate,root=None,reference=None):
    router=APIRouter(prefix=BASE)
    task=None
    boot=None
    db=None
    last=0

    async def pump():
        nonlocal last
        while True:
            try:
                await asyncio.to_thread(db.tick)
                last=int(time.time())
            except Exception as exc:
                LOG.warning('Simulation writer paused: %s',type(exc).__name__)
                await asyncio.sleep(5)
            await asyncio.sleep(.25)

    async def initialize():
        nonlocal task,db
        try:
            store=Fleet(root or Path.home()/'.yhc-simulators-v1',reference)
            await asyncio.to_thread(store.setup)
            db=store
            task=asyncio.create_task(pump())
        except Exception as exc:
            LOG.error('Simulator unavailable: %s',type(exc).__name__)

    # The staging uvicorn factory runs inside the server loop with lifespan off.
    # Multiple lifespan/startup notifications must share the same boot task.
    def launch(loop):
        nonlocal boot
        if boot is None:
            boot=loop.create_task(initialize())

    async def start():
        launch(asyncio.get_running_loop())
        await boot

    async def stop():
        if task:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task

    async def authorized(request):
        await gate.require(request,PRODUCT_FEATURE_CODE,'MAINTAIN','CN')
        ctx=await gate.require_platform_administrator(request)
        if db is None:
            raise HTTPException(503,'仿真参考资料或存储未就绪')
        return ctx['subject']['user']['userId']

    async def run(fn,*args):
        try:
            value=await asyncio.to_thread(fn,*args)
            return JSONResponse(value,headers={'Cache-Control':'no-store'})
        except LookupError:
            raise HTTPException(404,'仿真机不可用') from None
        except (OSError,sqlite3.Error):
            raise HTTPException(503,'存储暂不可用，请稍后刷新') from None
        except (ValueError,TypeError,csv.Error,OverflowError,RecursionError) as exc:
            detail=str(exc) if type(exc) is ValueError and str(exc)[:1] in ('参','单','仿','第','请','至','测','该','缺') else '请检查仿真机参数及文件格式'
            raise HTTPException(422,detail) from None

    from . import receiver
    receiver.mount(app,router,authorized,lambda:db,run)

    @router.get('')
    async def list_machines(request:Request,sites:bool=False,campus:bool=False):
        owner=await authorized(request)
        if campus:return await run(receiver.directory,db,owner)
        return await run(lambda:dict(items=db.list(owner,sites),heartbeat=last,now=int(time.time())))

    @router.get('/points')
    async def point_definitions(request:Request):
        await authorized(request)
        return await run(lambda:dict(version=1,modules=MODULES))

    @router.get('/{mid}/frames')
    async def frames(request:Request,mid:str,after:int=0):
        owner=await authorized(request)
        if not 0<=after<2**63:
            raise HTTPException(422,'序号无效')
        return await run(lambda:dict(frames=db.history(owner,mid,after),heartbeat=last,now=int(time.time())))

    @router.post('')
    async def create(request:Request):
        owner=await authorized(request)
        if request.headers.get('content-type','').split(';')[0]!='application/json':
            raise HTTPException(415,'只接受仿真参数和 CSV')
        b=bytearray()
        async for data in request.stream():
            if len(b)+len(data)>2500000:
                raise HTTPException(413,'文件过大')
            b.extend(data)
        def parse():
            packet=json.loads(b)
            if type(packet)==dict and set(packet)=={'site'}:
                return db.create_site(owner,packet['site'])
            if type(packet)!=dict or set(packet) not in ({'config','csv'},{'config','csv','equipment'},{'config','table','equipment'}) or not isinstance(packet['config'],dict):
                raise ValueError
            config=Config(**packet['config'])
            if 'equipment' in packet:
                eq=Equipment(**packet['equipment'])
                if 'table' in packet:
                    entries=split_table(config,packet['table'])
                elif packet['csv'] is None:
                    entries=[(config,demo())]
                else:
                    raise ValueError
                return db.batch(owner,entries,eq)
            curve=demo() if packet['csv'] is None else Curve.csv(packet['csv'])
            return db.add(owner,config,curve)
        return await run(parse)

    @router.post('/{mid}/{cmd}')
    async def control(request:Request,mid:str,cmd:str):
        owner=await authorized(request)
        if cmd not in ('start','pause','replay'):
            raise HTTPException(404)
        return await run(db.action,owner,mid,cmd)

    app.router.add_event_handler('startup',start)
    app.router.add_event_handler('shutdown',stop)
    app.include_router(router)
    try:
        loop=asyncio.get_running_loop()
    except RuntimeError:
        return
    launch(loop)
