"""Read-only, demand-driven desktop lab. No site connection or control messages."""
import asyncio
import math
import secrets
import struct
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from decimal import Decimal
from ocpp.routing import on
from ocpp.exceptions import OCPPError
from websockets.exceptions import ConnectionClosed
from ocpp.v16 import ChargePoint, call, call_result
from ocpp.v16.enums import Action, RegistrationStatus
from pymodbus.constants import ExcCodes
from pymodbus.datastore import ModbusServerContext
from pymodbus.datastore.context import ModbusBaseDeviceContext
from pymodbus.server import ModbusTcpServer
from websockets.asyncio.client import connect
from websockets.asyncio.server import serve

HOST, UNIT, PORT = "127.0.0.1", 61, 15502
HEADER = [0x5948, 1]
MISSING = -(2**31)

def utc():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")

class Receiver(ChargePoint):
    accepted = False
    reading = None
    count = 0

    @on(Action.boot_notification)
    async def boot(self, charge_point_vendor, charge_point_model, **_):
        self.accepted = (charge_point_vendor, charge_point_model) == ("LocalLab", "Synthetic")
        status = RegistrationStatus.accepted if self.accepted else RegistrationStatus.rejected
        return call_result.BootNotification(current_time=utc(), interval=60, status=status)

    @on(Action.meter_values)
    async def values(self, connector_id, meter_value, **_):
        if self.accepted and connector_id == 1 and len(meter_value) == 1:
            entry = meter_value[0]
            fields = {(v["measurand"],v["unit"]): Decimal(v["value"]) for v in entry["sampled_value"]}
            self.reading = (entry["timestamp"], int(fields["Power.Active.Import","W"]),
                            int(fields["Energy.Active.Import.Register","Wh"]))
            self.count += 1
        return call_result.MeterValues()

class Inputs(ModbusBaseDeviceContext):
    def __init__(self, station, receiver):
        self.station, self.receiver = station, receiver
        self.prefix = HEADER + list(struct.unpack(">HH",secrets.token_bytes(4)))
        self.lock = asyncio.Lock()
        self.last = 0
        self.frame = []
        self.totals = [5230,1234,830,0,90,920,720,371,681]

    @property
    def count(self):
        return self.receiver.count

    def setValues(self,*args,**kwargs):
        return ExcCodes.ILLEGAL_FUNCTION

    def getValues(self,*args,**kwargs):
        return ExcCodes.ILLEGAL_FUNCTION

    async def async_getValues(self, func_code, address, count=1):
        if func_code != 4:
            return ExcCodes.ILLEGAL_FUNCTION
        if address != 0 or count not in (4,42):
            return ExcCodes.ILLEGAL_ADDRESS
        if count == 4:
            return list(self.prefix)  # diagnostic read never advances the simulation
        async with self.lock:
            now = int(time.time())
            if self.last != now:
                await self.sample(now)
            return self.frame[:]

    async def sample(self, now):
        # Pause virtual counters between sessions. No extrapolation over a gap.
        dt = now - self.last if 0 < now - self.last <= 15 else 0
        phase = now / 12
        power = [196+28*math.sin(phase), 62+6*math.cos(phase), 68+19*math.cos(phase/2),
                 32*math.sin(phase/3), 17+4*math.cos(phase), 85+21*math.sin(phase*1.3),
                 4.8+math.cos(phase), 96+5*math.cos(phase), 51+8*math.sin(phase)]
        raw = []
        for i,p in enumerate(power):
            self.totals[i] += p * dt / 3600
            second = 68+8*math.cos(phase/3) if i == 3 else self.totals[i]
            raw += [round(p*1000),round(second*1000)]
        stamp = utc()
        payload = [{"timestamp":stamp,"sampled_value":[
            {"value":str(raw[8]),"measurand":"Power.Active.Import","unit":"W"},
            {"value":str(raw[9]),"measurand":"Energy.Active.Import.Register","unit":"Wh"}]}]
        raw[8:10] = [MISSING,MISSING]
        try:
            result = await asyncio.wait_for(self.station.call(call.MeterValues(
                connector_id=1, meter_value=payload)),timeout=0.8)
            event = self.receiver.reading
            if result is not None and event and event[0] == stamp:
                raw[8:10] = event[1:]
        except (TimeoutError,ConnectionError,RuntimeError,ConnectionClosed,OCPPError):
            pass
        self.frame = self.prefix + list(struct.unpack(">38H",struct.pack(">I18i",now,*raw)))
        self.last = now
        print("FC04",now,"OCPP1.6 MeterValues",self.count,"W/Wh",raw[8:10],flush=True)

@asynccontextmanager
async def run_gateway():
    # Private ephemeral OCPP link. Only the simulator may pair, once, on loopback.
    ready = asyncio.get_running_loop().create_future()
    path = "/sim-" + secrets.token_hex(16)
    async def pair(ws):
        if ready.done() or ws.request.path != path or ws.subprotocol != "ocpp1.6":
            return await ws.close()
        receiver = Receiver("LAB-EV-01",ws)
        ready.set_result(receiver)
        await receiver.start()
    async with serve(pair,HOST,0,origins=[None],subprotocols=["ocpp1.6"],max_size=8192,
                     logger=quiet_logger()) as listener:
        port = listener.sockets[0].getsockname()[1]
        async with connect(f"ws://{HOST}:{port}{path}",subprotocols=["ocpp1.6"],proxy=None) as ws:
            cp = ChargePoint("LAB-EV-01",ws,response_timeout=2)
            task = asyncio.create_task(cp.start())
            try:
                receiver = await asyncio.wait_for(ready,2)
                reply = await cp.call(call.BootNotification(charge_point_vendor="LocalLab",
                                                            charge_point_model="Synthetic"))
                if not reply or not receiver.accepted:
                    raise RuntimeError("Lab OCPP pairing failed")
                inputs = Inputs(cp,receiver)
                ctx = ModbusServerContext(devices={UNIT:inputs},single=False)
                server = ModbusTcpServer(ctx,address=(HOST,PORT))
                await server.serve_forever(background=True)
                try:
                    print("READY loopback Modbus",PORT,"OCPP1.6 BootNotification accepted",flush=True)
                    yield inputs
                finally:
                    await server.shutdown()
            finally:
                task.cancel()
                await asyncio.gather(task,return_exceptions=True)

def quiet_logger():
    import logging
    logger = logging.getLogger("lab.socket")
    logger.setLevel(logging.CRITICAL)
    return logger

async def main():
    async with run_gateway():
        await asyncio.Event().wait()

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
