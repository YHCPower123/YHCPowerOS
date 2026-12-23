"""One inbound header, multiple configured protocol devices, one durable park reading."""
import json
from pathlib import Path
import sqlite3
import struct
import time
import unittest
import collector
import mapped
import mqtt_lab
from test_mapped import sample, REG, PUB

def stations(count=9):
    rows=[]
    for k in range(count):
        tag = dict(id="device-"+str(k),seconds=2,kind=k,parkSource=True)
        if k%2==0 or k>=9:
            d = dict(PUB,**tag,sn=f"LAB-{k+1:02}",topic=mqtt_lab.topic(k).decode(),
                     points=[dict(id=f"{k}.{i}",key=key,unit=mapped.UNITS[k][i],scale=1,offset=0)
                             for i,key in enumerate(mqtt_lab.fields(k))])
        else:
            d = dict(REG,**tag,points=[dict(REG["points"][0],id=f"{k}.{i}",address=6+4*k+2*i,
                                         unit=mapped.UNITS[k][i],offset=0) for i in range(2)])
        rows.append(d)
    return rows

class Park(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.db=sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.execute("pragma foreign_keys=on")
        for f in ('collector.sql','mapped.sql'):
            self.db.executescript((Path(__file__).parent/f).read_text())
        self.db.execute("insert into versions(config) values('{}')")
        self.db.execute("update control set desired=1,version=1")
        self.raw=sample(1200000)

    def configure(self,devs):
        with self.db:
            self.db.execute("INSERT INTO feed_plans(config) VALUES(?)",(json.dumps(devs),))

    async def test_transaction(self):
        devs=stations()
        devs[0]["points"][0]["scale"]=.1
        devs[3]["points"].reverse()
        devs[4]["points"][0]["unit"]="kWh"
        devs[6]["points"].pop(0)
        devs.append(dict(REG,parkSource=False))
        self.configure(devs)
        snap=await mapped.park_snapshot(self.db,self.raw,2)
        self.assertTrue(collector.record(self.db,self.raw,1,False,park=snap))
        row=self.db.execute("SELECT plan,body FROM park_frames").fetchone()
        self.assertEqual(row[0],1)
        out=json.loads(row[1])
        self.assertEqual(out[:2],[120,0])
        self.assertAlmostEqual(out[6],3.4)
        self.assertIsNone(out[8])
        self.assertEqual(out[12:14],[None,3.4])
        self.assertEqual(len(out),18)
        self.assertEqual(self.db.execute("select count(*) from feed_packets").fetchone(),(9,))
        self.assertEqual(self.db.execute("select count(*) from readings").fetchone(),(1,))
        self.db.execute("delete from readings")
        self.assertEqual(self.db.execute("select count(*) from park_frames").fetchone(),(0,))

    async def test_race_and_failure(self):
        devs=stations()
        self.configure(devs)
        snap=await mapped.park_snapshot(self.db,self.raw,2)
        self.configure(devs)
        self.assertFalse(collector.record(self.db,self.raw,1,False,park=snap))
        self.assertEqual(self.db.execute('select total from control').fetchone(),(0,))
        self.db.execute("CREATE TRIGGER bad BEFORE INSERT ON park_frames BEGIN SELECT RAISE(ABORT,'reject');END")
        with self.assertRaises(sqlite3.IntegrityError):
            collector.record(self.db,self.raw,1,False,park=await mapped.park_snapshot(self.db,self.raw,2))
        for table in ('readings','feed_packets','park_frames'):
            self.assertEqual(self.db.execute(f'select count(*) from {table}').fetchone(),(0,))

    async def test_missing_no_fallback(self):
        devs=stations()
        devs[0]["sn"]="other"
        devs[2]['points']=[]
        devs.append(dict(devs[1],id='conflict'))
        devs[5]['points'][1]['offset']=-100
        devs[8]['seconds']=10
        self.configure(devs)
        self.assertTrue(collector.record(self.db,self.raw,1,False,park=await mapped.park_snapshot(self.db,self.raw,2)))
        data=json.loads(self.db.execute("SELECT body FROM park_frames").fetchone()[0])
        self.assertEqual(data[:6],[None]*6)
        self.assertIsNone(data[11])
        self.assertEqual(data[16:],[None,None])
        self.assertAlmostEqual(data[10],3.4)

    async def test_utilities_mqtt(self):
        devs=stations(12)
        devs[9]['points'][0]['scale']=2
        devs[10]['points'].reverse()
        devs[11]['points'][2]['unit']='kPa'
        self.configure(devs)
        snap=await mapped.park_snapshot(self.db,self.raw,2)
        self.assertTrue(collector.record(self.db,self.raw,1,False,park=snap))
        out=json.loads(self.db.execute("SELECT body FROM park_frames").fetchone()[0])
        self.assertEqual(len(out),27)
        self.assertEqual(self.db.execute("select count(*) from feed_packets").fetchone(),(12,))
        for k in range(9,12):
            packet=mqtt_lab.lab_publish(self.raw,k)
            pub=json.loads(packet[4+len(mqtt_lab.topic(k)):])
            i=18+3*(k-9)
            for j,key in enumerate(mqtt_lab.fields(k)):
                if i+j==26:
                    self.assertIsNone(out[i+j])
                else:
                    self.assertAlmostEqual(out[i+j],pub[key]*(2 if i+j==18 else 1))
        self.assertFalse(mapped.supported(dict(devs[-1],protocol='Modbus TCP')))

    async def test_unselected_utilities_never_fall_back(self):
        devs=stations()
        for d in devs:
            d['parkSchema']=2
        self.configure(devs)
        snap=await mapped.park_snapshot(self.db,self.raw,2)
        self.assertTrue(collector.record(self.db,self.raw,1,False,park=snap))
        out=json.loads(self.db.execute("SELECT body FROM park_frames").fetchone()[0])
        self.assertEqual(out[18:],[None]*9)

    async def test_output_in_same_transaction(self):
        devs=stations(12)
        counter=dict(PUB,id='line-A',kind=13,parkSource=False,productionSource=True,
                     topic=mqtt_lab.topic(13).decode(),sn='LAB-14',seconds=2,
                     points=[dict(id='finish',key='q103',unit='件',scale=2,offset=3)])
        self.configure(devs+[counter])
        snap=await mapped.park_snapshot(self.db,self.raw,2)
        self.assertTrue(collector.record(self.db,self.raw,1,False,park=snap))
        row=json.loads(self.db.execute('select body from park_frames').fetchone()[0])
        self.assertIsInstance(row,dict)
        self.assertEqual(len(row['values']),27)
        item=row['counters'][0]
        payload=json.loads(mqtt_lab.lab_publish(self.raw,13)[4+len(mqtt_lab.topic(13)):])
        packet=self.db.execute("select at,body from feed_packets where device='line-A'").fetchone()
        self.assertEqual(packet[0],payload['ts'])
        self.assertEqual(json.loads(packet[1]),[payload['q103']*2+3])
        self.assertEqual(item,dict(id='finish',device='line-A',field='q103',kind=13,unit='件',value=payload['q103']*2+3))

    async def test_lines_together_and_missing_station(self):
        devs=stations(12)
        for k in (13,14,15):
            devs.append(dict(PUB,id='line'+str(k),kind=k,parkSource=False,productionSource=True,
                             topic=mqtt_lab.topic(k).decode(),sn=f'LAB-{k+1:02}',seconds=2,
                             points=[dict(id=key,key=key,unit='件',scale=1,offset=0)
                                     for key in mqtt_lab.fields(k)]))
        devs[-1]['sn']='wrong'
        self.configure(devs)
        snap=await mapped.park_snapshot(self.db,self.raw,2)
        self.assertTrue(collector.record(self.db,self.raw,1,False,park=snap))
        row=json.loads(self.db.execute('select body from park_frames').fetchone()[0])
        self.assertEqual(len(row['values']),27)
        values={d['field']:d['value'] for d in row['counters']}
        self.assertEqual(len(values),8)
        self.assertIsNone(values['q303'])
        self.assertGreater(values['q103'],0)
        self.assertGreater(values['q202'],0)
        self.assertEqual(self.db.execute('select count(distinct at),count(*) from feed_packets').fetchone(),(1,15))

    async def test_process_meters(self):
        for k in (16,17):
            fields=('e101','e102','e201') if k==16 else ('g103','a101','s202')
            units=('kWh','kW','kW') if k==16 else ('Nm³/h','Nm³/min','kg/h')
            meter=dict(PUB,id='meter'+str(k),kind=k,productionSource=True,parkSource=False,
                        topic=mqtt_lab.topic(k).decode(),sn=f'LAB-{k+1:02}',seconds=2,
                        points=[dict(id=key,key=key,unit=unit,scale=.001 if key=='e101' else 1,offset=0)
                                for key,unit in zip(fields,units)])
            self.configure(stations(12)+[meter])
            self.raw=sample(1200000)
            snap=await mapped.park_snapshot(self.db,self.raw,2)
            self.assertTrue(collector.record(self.db,self.raw,1,False,park=snap))
            data=json.loads(self.db.execute("select body from park_frames order by seq desc limit 1").fetchone()[0])
            readings={p['field']:p['value'] for p in data['counters']}
            self.assertEqual(set(readings),set(fields))
            packet=mqtt_lab.lab_publish(self.raw,k)
            published=json.loads(packet[4+len(mqtt_lab.topic(k)):])
            for p in meter['points']:
                self.assertAlmostEqual(readings[p['key']],published[p['key']]*p['scale'])
            self.db.execute('delete from readings')
            self.db.execute('delete from feed_packets')
            self.db.execute('update control set last=0')
            self.db.commit()
