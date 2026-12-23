"""Checks the actual release, not source spelling: one exact basic-media image and old updater size bounds."""
import sys
if sys.flags.optimize:raise SystemExit('Refuses optimized Python')
import argparse,hashlib,mmap,json
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('--exe',type=Path,required=True);p.add_argument('--media',type=Path,required=True);p.add_argument('--sha256',required=True);args=p.parse_args()
with args.media.open('rb') as f:
 assert hashlib.file_digest(f,'sha256').hexdigest()==args.sha256,'Original media changed'
 f.seek(0);prefix=f.read(65536)
length=args.media.stat().st_size;hits=[]
with args.exe.open('rb') as stream,mmap.mmap(stream.fileno(),0,access=mmap.ACCESS_READ) as binary:
 start=0
 while (pos:=binary.find(prefix,start))>=0:
  if hashlib.sha256(binary[pos:pos+length]).hexdigest()==args.sha256:hits.append(pos)
  start=pos+1
 size=len(binary)
result={'exe':str(args.exe),'sizeBytes':size,'approvedMediaSha256':args.sha256,'fullIdenticalCopies':len(hits),'offsets':hits,'singleExactCopy':len(hits)==1,'old0166SizeGate':512<=size<=268435456}
print(json.dumps(result,indent=2),flush=True)
if not result['singleExactCopy'] or not result['old0166SizeGate']:raise SystemExit(1)
