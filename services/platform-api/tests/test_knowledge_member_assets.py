import hashlib
import json
from pathlib import Path
import pytest
from yhcpower_platform.knowledge.member_assets import MemberAssets

def release(tmp_path, content=b'glTF-synthetic'):
    root=tmp_path/'private';root.mkdir();(root/'scene.glb').write_bytes(content)
    payload={'schemaVersion':1,'version':'V62','files':{'scene.glb':{'sha256':hashlib.sha256(content).hexdigest(),'byteLength':len(content),'mime':'model/gltf-binary','tier':'FULL'}}}
    manifest=tmp_path/'manifest.json';manifest.write_text(json.dumps(payload),encoding='utf-8')
    return root,manifest,hashlib.sha256(manifest.read_bytes()).hexdigest()

def test_exact_private_release_refuses_unknown_release_path_and_corruption(tmp_path):
    root,manifest,pin=release(tmp_path)
    assets=MemberAssets(root,manifest,pin)
    assert assets.read(pin,'scene.glb',False)['byteLength']==14
    assert assets.read(pin,'scene.glb',True)['contentBase64']=='Z2xURi1zeW50aGV0aWM='
    for release_id,path in [('0'*64,'scene.glb'),(pin,'../scene.glb'),(pin,'unknown.glb')]:
        with pytest.raises(ValueError):assets.read(release_id,path,False)
    (root/'scene.glb').write_bytes(b'glTF-corrupted')
    with pytest.raises(ValueError):assets.read(pin,'scene.glb',True)

def test_manifest_pin_and_resource_budget_are_fail_closed(tmp_path):
    root,manifest,pin=release(tmp_path)
    with pytest.raises(ValueError):MemberAssets(root,manifest,'0'*64)
    payload=json.loads(manifest.read_text());payload['files']['scene.glb']['byteLength']=2*1024*1024+1
    manifest.write_text(json.dumps(payload));pin=hashlib.sha256(manifest.read_bytes()).hexdigest()
    with pytest.raises(ValueError):MemberAssets(root,manifest,pin)
