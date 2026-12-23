"""Build private member input and public LITE input locally. No network or overwrite."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import shutil
import mimetypes

def build(source,policy_path,destination):
    source=Path(source).absolute();destination=Path(destination).absolute()
    policy=json.loads(Path(policy_path).read_text(encoding='utf-8'))
    full=set(policy['full'])
    custody=json.loads((source/'source-custody.json').read_text(encoding='utf-8'))
    if policy.get('version')!='V62' or custody['archiveSha256']!='dc9daac7ca45f4658134ba4fb5c5fa8000d872704c492002cedafa2cb96250e8':
        raise ValueError('Unexpected approved source')
    if destination.exists():raise FileExistsError(destination)
    files={};total=0
    paths=sorted(p for p in source.rglob('*') if p.is_file())
    if {p.relative_to(source).as_posix() for p in paths}!=set(policy['files']):raise ValueError('Unknown or missing release input')
    for path in paths:
        for component in (path,*path.parents):
            if component.is_symlink() or getattr(component.lstat(),'st_file_attributes',0)&0x400:raise ValueError('Redirect refused')
        relative=path.relative_to(source).as_posix()
        data=path.read_bytes();digest=sha256(data).hexdigest()
        expected=policy['files'][relative]
        if expected!={'sha256':digest,'byteLength':len(data),'tier':'FULL' if relative in full else 'LITE'}:raise ValueError('Reviewed release input changed')
        if not 0<len(data)<=2*1024*1024:raise ValueError('Asset size budget')
        if path.suffix=='.glb' and custody['installedFromSource'].get(relative)!=digest:raise ValueError('GLB source changed')
        mime={'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.glb':'model/gltf-binary',
            '.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2'}.get(path.suffix,'text/plain')
        files[relative]={'sha256':digest,'byteLength':len(data),'mime':mime,'tier':'FULL' if relative in full else 'LITE'}
        total+=len(data)
    if total>64*1024*1024 or not full.issubset(files):raise ValueError('Release budget or missing full asset')
    # The new root is owned by this operation. Failure leaves its partial files for inspection.
    destination.mkdir(parents=False)
    for path in paths:
        relative=path.relative_to(source)
        targets=[destination/'private'/'visual-v62'/relative]
        if relative.as_posix() not in full:targets.append(destination/'public'/'visual-v62'/relative)
        for target in targets:
            target.parent.mkdir(parents=True,exist_ok=True)
            with target.open('xb') as output:output.write(path.read_bytes())
            if sha256(target.read_bytes()).hexdigest()!=files[relative.as_posix()]['sha256']:raise ValueError('Copy changed')
    manifest={'schemaVersion':1,'version':'V62','files':files}
    data=(json.dumps(manifest,ensure_ascii=True,sort_keys=True,separators=(',',':'))+'\n').encode()
    (destination/'member-assets.json').write_bytes(data)
    receipt={'sourceArchiveSha256':custody['archiveSha256'],'manifestSha256':sha256(data).hexdigest(),
        'fullFiles':len(full),'liteFiles':len(files)-len(full),'bytes':total,'uploaded':False}
    (destination/'receipt.json').write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8')
    return receipt

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--source',required=True);parser.add_argument('--policy',required=True);parser.add_argument('--out',required=True)
    args=parser.parse_args();print(json.dumps(build(args.source,args.policy,args.out)))
