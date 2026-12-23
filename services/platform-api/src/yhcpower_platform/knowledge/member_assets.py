"""An explicit pinned local release; never accepts an origin or an arbitrary file path."""
import base64
from hashlib import sha256
import json
import os
from pathlib import Path, PurePosixPath
import re
import threading

MAX_ASSET = 2 * 1024 * 1024
MAX_RELEASE = 64 * 1024 * 1024
_READERS = threading.BoundedSemaphore(4)

def valid_path(path):
    return isinstance(path,str) and 0<len(path)<=200 and re.fullmatch(r'[A-Za-z0-9_./-]+',path) and all(
        part not in ('','.', '..') for part in path.split('/')) and not PurePosixPath(path).is_absolute()

def regular(path):
    for item in (path,*path.parents):
        stat=item.lstat()
        if item.is_symlink() or getattr(stat,'st_file_attributes',0)&0x400:
            raise ValueError('KNOWLEDGE_ASSET_REDIRECT_REFUSED')
    if not path.is_file() or path.stat().st_nlink != 1:
        raise ValueError('KNOWLEDGE_ASSET_INVALID')

class MemberAssets:
    def __init__(self,root,manifest,pin):
        self.root=Path(root).absolute()
        manifest=Path(manifest).absolute()
        if not re.fullmatch('[a-f0-9]{64}',pin):raise ValueError('KNOWLEDGE_RELEASE_PIN_INVALID')
        regular(manifest)
        with manifest.open('rb') as stream:data=stream.read(1024*1024+1)
        if len(data)>1024*1024 or sha256(data).hexdigest()!=pin:raise ValueError('KNOWLEDGE_RELEASE_PIN_INVALID')
        value=json.loads(data)
        if value.get('schemaVersion')!=1 or value.get('version')!='V62':raise ValueError('KNOWLEDGE_RELEASE_INVALID')
        self.files=value['files'];self.release=pin
        if not isinstance(self.files,dict) or not 1<=len(self.files)<=512:raise ValueError('KNOWLEDGE_RELEASE_INVALID')
        total=0
        for name,item in self.files.items():
            if (not valid_path(name) or set(item)!= {'sha256','byteLength','mime','tier'}
                or not re.fullmatch('[a-f0-9]{64}',item['sha256'])
                or type(item['byteLength']) is not int or not 0<item['byteLength']<=MAX_ASSET
                or item['tier'] not in ('LITE','FULL')
                or item['mime'] not in ('text/html','text/javascript','text/css','application/json','model/gltf-binary',
                    'image/webp','image/png','image/jpeg','text/plain','font/woff2','image/svg+xml')):
                raise ValueError('KNOWLEDGE_RELEASE_INVALID')
            total+=item['byteLength']
        if total>MAX_RELEASE:raise ValueError('KNOWLEDGE_RELEASE_BUDGET')

    @classmethod
    def from_environment(cls):
        values=[os.getenv(key) for key in ('YHCPOWER_KNOWLEDGE_MEMBER_ROOT','YHCPOWER_KNOWLEDGE_MEMBER_MANIFEST','YHCPOWER_KNOWLEDGE_MEMBER_MANIFEST_SHA256')]
        if not any(values):return None
        if not all(values):raise ValueError('KNOWLEDGE_MEMBER_RELEASE_INCOMPLETE')
        return cls(*values)

    def read(self,release,path,content):
        if release!=self.release or not valid_path(path) or path not in self.files:
            raise ValueError('KNOWLEDGE_ASSET_NOT_FOUND')
        item=self.files[path]
        if not content:return dict(item)
        with _READERS:
            file=self.root/path
            regular(file)
            with file.open('rb') as stream:
                before=os.fstat(stream.fileno())
                data=stream.read(item['byteLength']+1)
                after=os.fstat(stream.fileno())
            if (before.st_size!=after.st_size or before.st_mtime_ns!=after.st_mtime_ns
                or len(data)!=item['byteLength'] or sha256(data).hexdigest()!=item['sha256']):
                raise ValueError('KNOWLEDGE_ASSET_INTEGRITY')
            return {**item,'contentBase64':base64.b64encode(data).decode('ascii')}
