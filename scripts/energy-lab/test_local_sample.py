"""python test_local_sample.py: the reader's two sources and its rest while no page is open."""
import gzip,json,os,tempfile,time
from pathlib import Path
from unittest.mock import patch
import factory_receiver as agent

with tempfile.TemporaryDirectory() as d:
    root=Path(d);now=int(time.time())
    assert agent.unwatched(root,now)
    seen=root/'plant-viewer';seen.write_text('1')
    os.utime(seen,(now,now))
    assert not agent.unwatched(root,now+agent.IDLE)
    assert agent.unwatched(root,now+agent.IDLE+1)
    assert agent.unwatched(root,now-agent.IDLE-1)  # The PC clock was set back.

class Answer:
    def __init__(self,status,body,encoding=None):self.status,self.body,self.encoding=status,body,encoding
    def read(self,limit):return self.body[:limit]
    def getheader(self,name):return self.encoding
class Line:
    asked=[];answers=[]
    def __init__(self,host,timeout):pass
    def request(self,method,path,headers):self.asked.append(headers)
    def getresponse(self):return self.answers.pop(0)
    def close(self):pass
doc={'now':1}
raw=json.dumps(doc).encode()
with patch.object(agent.http.client,'HTTPSConnection',Line):
    s=agent.Remote('a'*64)
    Line.answers=[Answer(200,gzip.compress(raw),'gzip'),Answer(200,raw),Answer(422,b''),Answer(403,b''),Answer(200,gzip.compress(raw)[:-9],'gzip')]
    assert s.live('x=1')==doc and s.page('x',1,2)==doc and s.page('x',1,2) is None
    assert Line.asked[0]['Accept-Encoding']=='gzip' and Line.asked[0]['X-YHC-Progress']=='x=1'
    assert Line.asked[1]['X-YHC-History']=='x=1-2' and 'X-YHC-Progress' not in Line.asked[1]
    try:s.live('')
    except PermissionError:pass
    else:raise AssertionError('refusal ignored')
    try:s.live('')
    except ValueError:pass
    else:raise AssertionError('cut answer accepted')
print('PASS')
