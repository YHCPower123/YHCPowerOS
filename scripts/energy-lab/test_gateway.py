import asyncio, unittest, struct
from pymodbus.client import AsyncModbusTcpClient
from gateway import run_gateway, HEADER, UNIT

class GatewayTest(unittest.IsolatedAsyncioTestCase):
    async def test_local_transport(self):
        async with run_gateway() as g:
            async with AsyncModbusTcpClient('127.0.0.1', port=15502, retries=0) as c:
                r=await c.read_input_registers(0,count=4,device_id=UNIT)
                self.assertEqual(r.registers[:2],HEADER)
                self.assertEqual(g.count,0)
                async def sample():
                    packet=await c.read_input_registers(0,count=42,device_id=UNIT)
                    self.assertEqual(packet.registers[:4],r.registers)
                    return struct.unpack('>I18i',struct.pack('>38H',*packet.registers[4:]))
                a=await sample()
                await asyncio.sleep(1.1)
                b=await sample()
                self.assertGreater(b[0],a[0])
                self.assertEqual(g.count,2)
                self.assertTrue(0<b[9]<35000 and b[10]>0)
                self.assertLess(b[3],b[1])
                self.assertGreater(b[6],a[6])
                self.assertEqual(len(set(b[13:])),6)
                print('OCPP MeterValues accepted',g.count,'timestamps and milli-units',a,b)
if __name__=='__main__':
    unittest.main()
