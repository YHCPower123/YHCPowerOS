"""Resident-only TEST entry. Never imports the historical ZIP or a real database."""
import importlib.util
from pathlib import Path
import pytest
ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('resident_entry',ROOT/'scripts/local/residential_acceptance.py')
entry=importlib.util.module_from_spec(spec)
spec.loader.exec_module(entry)

def test_no_external_database_or_output_arguments(monkeypatch):
    monkeypatch.setenv('DATABASE_URL','postgresql://real/production')
    with pytest.raises(ValueError,match='EXTERNAL_DATABASE_REFUSED'):entry.reject_external_database()

def test_exact_scope_and_routes_only():
    for country in ['CN','VN']:
        assert entry.parse_request('/api/v1/catalog-data/status?countryCode='+country+'&scopeType=GLOBAL&featureCodes=GEO_GRID,RETAIL_TOU_TARIFF')==('status',country,None)
    for path in ['/api/v1/admin/catalog','/api/v1/catalog-data/status?countryCode=CN&scopeType=GLOBAL&featureCodes=GEO_GRID,RETAIL_TOU_TARIFF&ownerOemId=','/api/v1/catalog-data/status?countryCode=CN&scopeType=GLOBAL&featureCodes=GEO_GRID','/api/v1/catalog-data/status?countryCode=US&scopeType=GLOBAL&featureCodes=GEO_GRID,RETAIL_TOU_TARIFF','/api/v1/catalog-data/status?countryCode=CN&countryCode=VN&scopeType=GLOBAL&featureCodes=GEO_GRID,RETAIL_TOU_TARIFF']:
        with pytest.raises(ValueError):entry.parse_request(path)

def test_no_path_alias_or_foreign_directory(tmp_path):
    import os,subprocess
    target=tmp_path/'foreign';target.mkdir()
    with pytest.raises(ValueError):entry.check_output(target)
    marker=target/'RESIDENTIAL-TEST.marker';marker.write_text(entry.MARKER)
    entry.check_output(target)
    alias=tmp_path/'alias'
    if os.name=='nt':
        subprocess.run(['cmd','/D','/C','mklink','/J',str(alias),str(target)],check=True,capture_output=True)
    else:
        alias.symlink_to(target,target_is_directory=True)
    try:
        with pytest.raises(ValueError,match='^PATH_ALIAS_REFUSED$'):entry.check_output(alias)
    finally:
        # Remove only our alias, never recurse through the junction target.
        if os.name=='nt':alias.rmdir()
        else:alias.unlink()
    assert target.is_dir() and marker.read_text()==entry.MARKER

def test_generated_real_builder_bytes_are_pinned_and_exact():
    pin,bodies=entry.verify()
    assert [p['formalRevision'] for p in pin['packages']]==[25,25]
    assert [p['chunks'][0]['recordCount'] for p in pin['packages']]==[8,8]
    assert [p['chunks'][3]['recordCount'] for p in pin['packages']]==[1,5]
    assert b'sourceNotes' not in bodies['CN','retail-tou-tariffs.json']
    assert b'0.5380' in bodies['CN','retail-tou-tariffs.json']

def test_hash_scope_and_sample_tampering_fail_closed(tmp_path):
    import shutil,json
    for name,change in [('bytes',lambda m:m),('scope',lambda m:m['contentScope'].update(countryCode='VN'))]:
        root=tmp_path/name;shutil.copytree(entry.OUTPUT,root)
        file=root/'CN/manifest.json';m=json.loads(file.read_bytes())
        if name=='bytes':
            with (root/'CN/retail-tou-tariffs.json').open('ab') as f:f.write(b' ')
        else:change(m);file.write_bytes(entry.encoded(m))
        with pytest.raises(ValueError):entry.verify(root)

def test_service_routes_serve_only_frozen_bytes_and_busy_port_fails():
    import subprocess,sys,time,urllib.request,socket
    probe=socket.socket();entry.configure_listener(probe)
    try:probe.bind(('127.0.0.1',18009))
    except OSError:pytest.skip('port owned by another local process; do not stop it')
    finally:probe.close()
    command=[sys.executable,str(entry.REPO/'scripts/local/residential_acceptance.py'),'serve']
    process=subprocess.Popen(command,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    try:
        for _ in range(50):
            try:
                with urllib.request.urlopen('http://127.0.0.1:18009/api/v1/catalog-data/status?countryCode=CN&scopeType=GLOBAL&featureCodes=GEO_GRID,RETAIL_TOU_TARIFF',timeout=.2) as r:assert r.status==200
                break
            except OSError:time.sleep(.1)
        else:pytest.fail('owned service did not start')
        pin,_=entry.verify()
        for package in pin['packages']:
            country=package['countryCode'];query='?countryCode='+country+'&scopeType=GLOBAL&featureCodes=GEO_GRID,RETAIL_TOU_TARIFF'
            for chunk in package['chunks']:
                url='http://127.0.0.1:18009/api/v1/catalog-data/packages/'+package['packageId']+'/chunks/'+chunk['chunkId']+query
                with urllib.request.urlopen(url,timeout=1) as response:
                    body=response.read();assert entry.sha(body)==chunk['sha256'];assert response.headers['ETag']=='"'+chunk['sha256']+'"';assert response.headers['X-Content-SHA256']==chunk['sha256']
        busy=subprocess.run(command,capture_output=True,timeout=10)
        assert busy.returncode!=0 and process.poll() is None
        with pytest.raises(urllib.error.HTTPError) as error:urllib.request.urlopen('http://127.0.0.1:18009/api/v1/admin/catalog',timeout=1)
        assert error.value.code==403
    finally:process.terminate();process.wait(timeout=5)

def test_remote_docker_context_is_rejected_before_container_creation(monkeypatch):
    monkeypatch.setenv('DOCKER_HOST','tcp://remote.example:2375')
    with pytest.raises(ValueError,match='DOCKER_OVERRIDE_REFUSED'):entry.check_local_docker()
    monkeypatch.delenv('DOCKER_HOST')
    monkeypatch.setattr(entry,'docker',lambda *args,**kwargs:'tcp://remote.example:2375')
    with pytest.raises(ValueError,match='REMOTE_DOCKER_REFUSED'):entry.check_local_docker()
    monkeypatch.setattr(entry,'docker',lambda *args,**kwargs:'unix:///var/run/docker.sock')
    entry.check_local_docker()
    assert entry.docker_command('run')==['docker','--host','unix:///var/run/docker.sock','run']

def test_windows_reparse_metadata_is_rejected_without_path_is_junction(tmp_path,monkeypatch):
    from types import SimpleNamespace
    import stat
    original=Path.lstat
    monkeypatch.setattr(Path,'lstat',lambda path:SimpleNamespace(st_mode=stat.S_IFDIR,st_file_attributes=0x400) if path==tmp_path else original(path))
    with pytest.raises(ValueError,match='PATH_ALIAS_REFUSED'):entry.ordinary(tmp_path/'not-created')

def test_windows_listener_is_exclusive_not_reusable(monkeypatch):
    from unittest.mock import Mock
    import socket
    monkeypatch.setattr(socket,'SO_EXCLUSIVEADDRUSE',0x1234,raising=False)
    listener=Mock();entry.configure_listener(listener,windows=True)
    listener.setsockopt.assert_called_once_with(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
    assert entry.ResidentialServer.allow_reuse_address is False
    assert entry.ResidentialServer.allow_reuse_port is False
