import datetime as dt
import tempfile
import os
from pathlib import Path
REF=Path(os.environ.get('YHC_SIM_TEST_REF','reference.gz'))

import unittest

from yhcpower_platform.energy_fleet.model import Curve, Config, simulate, demo, Reference
from yhcpower_platform.energy_fleet.store import Fleet
T=dt.datetime(2024,2,29,0,0)

class Cases(unittest.TestCase):
 def test_samples(self):
    c=Curve.csv("时间,用量(kWh)\n2024-02-29 23:45,25\n2024-03-01 00:00,0")
    self.assertEqual(c.kw,[100,0])
    self.assertEqual(Curve.csv("时间,负荷(kW)\n2024-01-01 00:00,0\n2024-01-01 00:15,12").kw,[0,12])
    for a,b in [('00:01','0'),('00:00','0'),('00:30','0'),('00:15','-1'),('00:15','NaN'),('00:15',''),('00:15','inf')]:
        with self.assertRaises(ValueError):
            Curve.csv('时间,负荷(kW)\n2024-01-01 00:00,100\n2024-01-01 '+a+','+b)
 @unittest.skipUnless(REF.is_file(),'requires the verified regional catalog')
 def test_annual(self):
    ref=Reference(REF)
    c=demo()
    self.assertEqual(len(c.kw),35136)
    e=150
    cfg=Config('测试')
    totals=[0.,0.,0.]
    for i,x in enumerate(c.kw):
        t=c.at(i)
        a=ref.at(t)
        v=simulate(cfg,x,e,*a)
        self.assertAlmostEqual(v['grid']+v['pv']+v['wind']+v['discharge'],x+v['export']+v['charge'])
        self.assertFalse(v['charge']*v['discharge'])
        self.assertFalse(v['export']*v['discharge'])
        self.assertAlmostEqual(v['energy']-e,(v['charge']*cfg.eff-v['discharge']/cfg.eff)/4)
        self.assertTrue(cfg.kwh*.1-1e-7<=v['energy']<=cfg.kwh*.9+1e-7)
        if a[0]==0:self.assertEqual(v['pv'],0)
        for j,k in enumerate(('charge','discharge','pv')):totals[j]+=v[k]
        e=v['energy']
    self.assertTrue(all(t>0 for t in totals))
 def test_dispatch(self):
    cfg=Config('储能',pv=400,wind=0,kw=100,kwh=200,limit=220)
    def frame(load=180,sun=0,e=80,tier='VALLEY',price=.2):
        return simulate(cfg,load,e,sun,25,0,tier,price,1.)
    self.assertEqual(frame()['charge'],40)
    self.assertEqual(frame(price=.99)['charge'],0)
    self.assertEqual(frame(tier='PEAK')['discharge'],100)
    self.assertEqual(frame(tier='PEAK',load=5)['discharge'],5)
    self.assertEqual(frame(tier='PEAK',sun=900,load=30)['charge'],100)
    self.assertAlmostEqual(frame(tier='SHARP',e=20)['discharge'],0)
    self.assertAlmostEqual(frame(e=180)['charge'],0)
    self.assertGreater(frame(load=200)['gas'],frame(load=10)['gas'])
    self.assertGreater(frame(load=200)['water'],frame(load=10)['water'])
    self.assertEqual(frame(load=0,sun=0)['pv'],0)
 @unittest.skipUnless(REF.is_file(),'requires the verified regional catalog')
 def test_store(self):
    with tempfile.TemporaryDirectory() as root:
        f=Fleet(Path(root),REF)
        f.setup(seed=False)
        v=f.add('a',Config('测试',seconds=5),Curve(T,[111,112]))
        uid=v['id']
        self.assertFalse(f.list('b'))
        with self.assertRaises(LookupError):f.action('b',uid,'start',10)
        f.action('a',uid,'start',10)
        f.tick(10); f.tick(10); f.tick(12)
        a=f.history('a',uid)
        self.assertEqual(len(a),1)
        self.assertEqual(a[0]['load'],111)
        f.action('a',uid,'pause',13)
        f.tick(990)
        g=Fleet(Path(root),REF);g.setup(seed=False)
        self.assertEqual(g.history('a',uid),a)
        g.action('a',uid,'start',990);g.tick(990)
        b=g.history('a',uid)
        self.assertEqual([x['load'] for x in b],[111,112])
        self.assertAlmostEqual(b[1]['total']['load'],55.75)
        self.assertEqual(g.list('a')[0]['state'],'ended')
        self.assertEqual(b[0]['energy'],b[1]['before'])
        with self.assertRaises(ValueError):g.action('a',uid,'start',1000)
        g.action('a',uid,'replay',1030);g.tick(1030)
        self.assertEqual(g.history('a',uid)[-1]['seq'],3)
        self.assertEqual(g.history('a',uid)[-1]['total']['load'],27.75)

 def test_full_csv(self):
    data='时间,负荷(kW)\n'+'\n'.join(f'{T+i*dt.timedelta(minutes=15):%Y-%m-%d %H:%M},{i%300}' for i in range(35136))
    self.assertEqual(len(Curve.csv(data).kw),35136)
    with self.assertRaises(ValueError):Curve.csv(data+'\n2025-03-01 00:00,11')
    for bad in (dict(kw=-1),dict(kwh=None),dict(soc=99),dict(kw=0,kwh=10),dict(pr=float('nan')),dict(eff=1.1),dict(seconds=0)):
        with self.assertRaises(ValueError):Config('负测',**bad)

 @unittest.skipUnless(REF.is_file(),'requires the verified regional catalog')
 def test_authenticated(self):
    from fastapi import FastAPI,HTTPException
    from fastapi.testclient import TestClient
    from yhcpower_platform.energy_fleet.routes import attach,BASE
    import time
    class TestGate:
        async def require(self,request,feature,op,country):
            assert op=='MAINTAIN' and country=='CN'
            if not request.headers.get('x-case'):
                raise HTTPException(401)
        async def require_platform_administrator(self,request):
            val=request.headers['x-case']
            if val not in ('a','b'):raise HTTPException(403)
            return {'subject':{'user':{'userId':val}}}
    with tempfile.TemporaryDirectory() as tmp:
        app=FastAPI()
        attach(app,TestGate(),Path(tmp),REF)
        with TestClient(app) as api:
            self.assertEqual(api.get(BASE).status_code,401)
            self.assertEqual(api.post(BASE,headers={'x-case':'ordinary'}).status_code,403)
            api.headers['x-case']='a'
            self.assertEqual(len(api.get(BASE).json()['items']),1)
            p={'config':dict(name='仿真 A',seconds=1),'csv':'时间,用量(kWh)\n2024-02-29 23:45,25\n2024-03-01 00:00,34'}
            self.assertEqual(api.post(BASE,json={**p,'owner':'b'}).status_code,422)
            self.assertEqual(api.post(BASE,json={**p,'csv':'a'}).status_code,422)
            uid=api.post(BASE,json=p).json()['id']
            uri=BASE+'/'+uid
            self.assertEqual(api.post(BASE,json=p).status_code,422)
            self.assertEqual(api.post(uri+'/start').status_code,200)
            time.sleep(2.1)
            frames=api.get(uri+'/frames').json()['frames']
            self.assertEqual([x['load'] for x in frames],[100,136])
            self.assertEqual(len(api.get(uri+'/frames?after=1').json()['frames']),1)
            self.assertEqual(api.post(uri+'/replay').status_code,200)
            self.assertEqual(api.post(uri+'/pause').status_code,200)
            api.headers['x-case']='b'
            self.assertEqual(api.get(uri+'/frames').status_code,404)
            self.assertEqual(api.post(uri+'/start').status_code,404)
            self.assertEqual(len(api.get(BASE).json()['items']),1)
