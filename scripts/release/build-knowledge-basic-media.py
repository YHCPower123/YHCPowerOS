"""Separate public projection from login media. No upload, no source modification."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import zipfile

def pinned(file,pin):
    data=Path(file).read_bytes()
    if len(data)>8*1024*1024 or sha256(data).hexdigest()!=pin:raise ValueError('Source pin changed')
    return json.loads(data)

def build(root,basic_file,basic_pin,public_file,public_pin,out):
    root=Path(root).absolute();out=Path(out).absolute()
    basic=pinned(basic_file,basic_pin);public=pinned(public_file,public_pin)
    if out.exists():raise FileExistsError(out)
    public_paths=set();private_paths=set();bindings={}
    for card in public['cards']:
        reader=card.get('reader') or {}
        if reader.get('thumbnail'):public_paths.add(reader['thumbnail'].removeprefix('/knowledge-v2/'))
        if card.get('visibility','LOGIN')=='GUEST' and card.get('canRead') is not False:
            if reader.get('image'):public_paths.add(reader['image'].removeprefix('/knowledge-v2/'))
            if reader.get('demo'):
                public_paths.add(reader['demo']['path'].removeprefix('/knowledge-v2/'));public_paths.update(('runtime/runtime.js','runtime/runtime.css'))
        elif card.get('layers') or reader.get('image') or reader.get('demo'):raise ValueError('Private content in public projection')
    identities=set()
    for card in basic['cards']:
        if card['id'] in identities:raise ValueError('Duplicate article')
        identities.add(card['id'])
        visibility=card.get('visibility','LOGIN')
        if visibility not in ('GUEST','LOGIN','MEMBER','OEM'):raise ValueError('Unknown policy')
        if visibility not in ('GUEST','LOGIN') or card.get('canRead') is False:continue
        reader=card.get('reader') or {};binding={'version':card['version']}
        for key in ('image','demo'):
            path=(reader.get('demo') or {}).get('path') if key=='demo' else reader.get('image')
            if path:
                relative=path.removeprefix('/knowledge-v2/')
                binding[key]=relative
                if relative not in public_paths:private_paths.add(relative)
        if len(binding)>1:bindings[card['id']]=binding
    if any('demo' in row for row in bindings.values()):private_paths.update(('runtime/runtime.js','runtime/runtime.css'))
    data={};files={};total=0
    for name in sorted(private_paths):
        if not re.fullmatch(r'assets/covers/[a-z0-9-]+-landscape\.jpg|demos/[0-9]{2}-[a-z0-9-]+\.html|runtime/runtime\.(js|css)',name):raise ValueError('Unexpected media path')
        file=root/name
        for part in (file,*file.parents):
            if part.is_symlink() or getattr(part.lstat(),'st_file_attributes',0)&0x400:raise ValueError('Redirected media')
        body=file.read_bytes();limit=3*1024*1024 if name=='runtime/runtime.js' else 1024*1024
        if not 0<len(body)<=limit:raise ValueError('Media size limit')
        total+=len(body)
        if total>80*1024*1024:raise ValueError('Media total limit')
        mime={'.jpg':'image/jpeg','.html':'text/html','.js':'text/javascript','.css':'text/css'}[file.suffix]
        data[name]=body;files[name]={'sha256':sha256(body).hexdigest(),'byteLength':len(body),'mime':mime}
    manifest={'schemaVersion':1,'basicSha256':basic_pin,'publicSha256':public_pin,'files':files,'bindings':bindings}
    out.mkdir(parents=False)
    archive=out/'knowledge-basic-media.zip'
    with zipfile.ZipFile(archive,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as package:
        for name,body in [('manifest.json',(json.dumps(manifest,sort_keys=True,separators=(',',':'))+'\n').encode()),*[(f'media/{name}',data[name]) for name in sorted(data)]]:
            info=zipfile.ZipInfo(name,(1980,1,1,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED;info.external_attr=0o100600<<16;package.writestr(info,body)
    with zipfile.ZipFile(archive) as package:
        if len(package.namelist())!=len(files)+1:raise ValueError('Unexpected archive entry')
        for name,item in files.items():
            if sha256(package.read('media/'+name)).hexdigest()!=item['sha256']:raise ValueError('Copied bytes changed')
    receipt={'basicSha256':basic_pin,'publicSha256':public_pin,'privateFiles':len(files),'privateBytes':total,'publicPaths':sorted(public_paths),
        'archiveSha256':sha256(archive.read_bytes()).hexdigest(),'archiveBytes':archive.stat().st_size,'uploaded':False}
    (out/'receipt.json').write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8');return receipt

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    for name in ('root','basic','basic-sha256','public','public-sha256','out'):parser.add_argument('--'+name,required=True)
    args=parser.parse_args();result=build(args.root,args.basic,args.basic_sha256,args.public,args.public_sha256,args.out)
    print(json.dumps({key:value for key,value in result.items() if key!='publicPaths'}))
