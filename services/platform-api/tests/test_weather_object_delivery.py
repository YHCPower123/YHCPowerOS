"""Pinned public object bytes; authentication remains on the existing catalog API."""
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading
import pytest
from yhcpower_platform.weather_resource.artifacts import WeatherArtifactStore
from yhcpower_platform.weather_resource.object_delivery import WeatherObjectSource

@pytest.fixture
def object_server():
    state = {"body": b"approved public weather", "requests": [], "status": 200}
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            state["requests"].append((self.path, dict(self.headers)))
            if state.get("delay"):
                import time
                time.sleep(state["delay"])
            self.send_response(state["status"])
            if state["status"] == 302: self.send_header("Location", "/redirect")
            self.send_header("Content-Length", str(len(state["body"])))
            self.end_headers(); self.wfile.write(state["body"])
        def log_message(self, *args): pass
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
    yield state, f"http://127.0.0.1:{server.server_port}"
    server.shutdown(); server.server_close(); thread.join()

def source(tmp_path, state, origin, **changes):
    digest = hashlib.sha256(b"approved public weather").hexdigest()
    manifest = {"schemaVersion": 1, "countryCode": "CN", "year": 2024, "revision": 23,
        "sourceManifestSha256": "a"*64, "objects": [{"artifactSha256": digest,
        "byteLength": len(b"approved public weather"), "key": f"weather/CN/2024/{digest}.json.gz"}]}
    manifest.update(changes)
    path = tmp_path / "objects.json"; path.write_bytes(json.dumps(manifest).encode())
    return digest, WeatherObjectSource(path, hashlib.sha256(path.read_bytes()).hexdigest(), origin,
                                      allow_loopback_http=True)

def test_cold_hot_offline_reopen_and_no_authorization_forward(tmp_path, object_server):
    state, origin = object_server; digest, remote = source(tmp_path, state, origin)
    store = WeatherArtifactStore(tmp_path / "cache", object_source=remote)
    assert store.byte_length(digest) == len(state["body"])
    assert state["requests"] == []  # index/metadata must not download annuals
    assert store.read_bytes(digest) == state["body"]
    assert len(state["requests"]) == 1
    assert not any(k.lower() in ("authorization", "cookie") for k in state["requests"][0][1])
    state["status"] = 503
    assert WeatherArtifactStore(tmp_path / "cache", object_source=remote).read_bytes(digest) == state["body"]
    assert len(state["requests"]) == 1
    assert not list((tmp_path / "cache").glob("*.part"))

def test_concurrent_cold_fetch_is_coalesced(tmp_path, object_server):
    state, origin = object_server; digest, remote = source(tmp_path, state, origin)
    store = WeatherArtifactStore(tmp_path / "cache", object_source=remote)
    with ThreadPoolExecutor(max_workers=8) as pool:
        assert list(pool.map(store.read_bytes, [digest]*12)) == [state["body"]]*12
    assert len(state["requests"]) == 1

@pytest.mark.parametrize("failure", ["status", "bytes", "oversize", "redirect"])
def test_failed_download_never_commits_or_replaces_known_good(tmp_path, object_server, failure):
    state, origin = object_server; digest, remote = source(tmp_path, state, origin)
    if failure == "status": state["status"] = 503
    if failure == "bytes": state["body"] = b"x"*len(state["body"])
    if failure == "oversize": state["body"] *= 100
    if failure == "redirect": state["status"] = 302
    store = WeatherArtifactStore(tmp_path / "cache", object_source=remote)
    with pytest.raises((ValueError, OSError)): store.read_bytes(digest)
    assert not (tmp_path / "cache" / (digest+".json.gz")).exists()
    assert not list((tmp_path / "cache").glob("*.part"))
    assert len(state["requests"]) == 1

def test_corrupt_cache_is_repaired_only_from_exact_pinned_object(tmp_path, object_server):
    state, origin = object_server; digest, remote = source(tmp_path, state, origin)
    root=tmp_path/"cache"; root.mkdir(); target=root/(digest+".json.gz"); target.write_bytes(b"corrupt")
    store=WeatherArtifactStore(root, object_source=remote)
    assert store.read_bytes(digest)==state["body"]
    assert target.read_bytes()==state["body"]
    assert any(p.read_bytes()==b"corrupt" for p in root.glob("*.corrupt-*"))
    with pytest.raises((ValueError, FileNotFoundError)): store.read_bytes("b"*64)
    assert len(state["requests"])==1

@pytest.mark.parametrize("origin", ["http://example.com", "https://user:pass@example.com", "https://example.com/q?x=1", "https://example.com/#x", "http://127.0.0.1.evil.test"])
def test_unsafe_origin_rejected(tmp_path, origin):
    with pytest.raises(ValueError): source(tmp_path, {}, origin)

def test_manifest_pin_and_path_are_mandatory(tmp_path, object_server):
    state, origin=object_server; digest, remote=source(tmp_path,state,origin)
    path=tmp_path/"objects.json"
    with pytest.raises(ValueError): WeatherObjectSource(path,"0"*64,origin,allow_loopback_http=True)
    manifest=json.loads(path.read_bytes()); manifest["objects"][0]["key"]="../elsewhere"
    path.write_text(json.dumps(manifest))
    with pytest.raises(ValueError): WeatherObjectSource(path,hashlib.sha256(path.read_bytes()).hexdigest(),origin,allow_loopback_http=True)
    with pytest.raises(ValueError): WeatherObjectSource(path,hashlib.sha256(path.read_bytes()).hexdigest(),origin)

def test_existing_cache_link_is_never_read_or_overwritten(tmp_path, object_server):
    import os
    state, origin=object_server; digest, remote=source(tmp_path,state,origin)
    root=tmp_path/"cache"; root.mkdir(); outside=tmp_path/"outside"; outside.write_bytes(state["body"])
    os.link(outside, root/(digest+".json.gz"))
    with pytest.raises(ValueError): WeatherArtifactStore(root,object_source=remote).read_bytes(digest)
    assert outside.read_bytes()==state["body"] and len(state["requests"])==0

@pytest.mark.parametrize("environment", ["staging", "production"])
def test_object_configuration_never_allows_external_http(environment, tmp_path):
    from yhcpower_platform.settings import Settings
    with pytest.raises(ValueError): Settings(environment=environment,version_manifest_path=tmp_path/"v.json",
        catalog_artifact_dir=tmp_path,weather_object_manifest_path=tmp_path/"objects.json",
        weather_object_manifest_sha256="a"*64,weather_object_origin="http://127.0.0.1:12345")

def test_object_configuration_requires_complete_explicit_pin(tmp_path):
    from yhcpower_platform.settings import Settings
    with pytest.raises(ValueError): Settings(environment="dev",version_manifest_path=tmp_path/"v.json",
        weather_object_origin="https://approved.example.com")
    settings=Settings(environment="dev",version_manifest_path=tmp_path/"v.json",catalog_artifact_dir=tmp_path,
        weather_object_manifest_path=tmp_path/"objects.json",weather_object_manifest_sha256="a"*64,
        weather_object_origin="http://127.0.0.1:12345")
    assert settings.weather_object_origin=="http://127.0.0.1:12345"


def test_two_independent_stores_share_a_process_safe_cache_lock(tmp_path, object_server):
    state,origin=object_server;digest,remote=source(tmp_path,state,origin)
    stores=[WeatherArtifactStore(tmp_path/"cache",object_source=remote) for _ in range(2)]
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert list(pool.map(lambda store:store.read_bytes(digest),stores))==[state["body"]]*2
    assert len(state["requests"])==1
    assert (tmp_path/"cache"/(digest+".json.gz")).stat().st_nlink==1

def test_failed_atomic_commit_retains_corrupt_original_and_cleans_stage(tmp_path, object_server, monkeypatch):
    from yhcpower_platform.weather_resource import artifacts
    state,origin=object_server;digest,remote=source(tmp_path,state,origin)
    root=tmp_path/"cache";root.mkdir();target=root/(digest+".json.gz");target.write_bytes(b"corrupt original")
    original=artifacts._rename_no_replace
    def failing_commit(source,target):
        if source.suffix==".part":raise OSError("synthetic commit failure")
        return original(source,target)
    monkeypatch.setattr(artifacts,"_rename_no_replace",failing_commit)
    with pytest.raises(OSError):WeatherArtifactStore(root,object_source=remote).read_bytes(digest)
    assert target.read_bytes()==b"corrupt original" and not list(root.glob("*.part"))


def test_hot_cache_does_not_accept_manifest_length_contradiction(tmp_path,object_server):
    state,origin=object_server;digest,remote=source(tmp_path,state,origin)
    root=tmp_path/"cache";root.mkdir();target=root/(digest+".json.gz");target.write_bytes(state["body"])
    path=tmp_path/"objects.json";manifest=json.loads(path.read_bytes());manifest["objects"][0]["byteLength"]+=1
    path.write_text(json.dumps(manifest));remote=WeatherObjectSource(path,hashlib.sha256(path.read_bytes()).hexdigest(),origin,allow_loopback_http=True)
    with pytest.raises(ValueError):WeatherArtifactStore(root,object_source=remote).read_bytes(digest)
    assert state["requests"]==[] and target.read_bytes()==state["body"]


def test_empty_lock_file_is_locked_without_racing_initialization_write(tmp_path,object_server,monkeypatch):
    from yhcpower_platform.weather_resource import artifacts
    state,origin=object_server;digest,remote=source(tmp_path,state,origin)
    root=tmp_path/"cache";locks=root/".locks";locks.mkdir(parents=True);lock=locks/(digest+".lock");lock.touch()
    def no_write(*args):raise AssertionError("do not write into another worker's possibly locked zero-byte region")
    monkeypatch.setattr(artifacts.os,"write",no_write)
    assert WeatherArtifactStore(root,object_source=remote).read_bytes(digest)==state["body"]
    assert lock.stat().st_size==0


def test_two_operating_system_processes_share_one_cold_download(tmp_path,object_server):
    import subprocess,sys,os
    state,origin=object_server;state["delay"]=0.3;digest,remote=source(tmp_path,state,origin)
    path=tmp_path/"objects.json";pin=hashlib.sha256(path.read_bytes()).hexdigest()
    code="from pathlib import Path;import sys,hashlib;from yhcpower_platform.weather_resource.object_delivery import WeatherObjectSource;from yhcpower_platform.weather_resource.artifacts import WeatherArtifactStore;s=WeatherObjectSource(Path(sys.argv[1]),sys.argv[2],sys.argv[3],allow_loopback_http=True);print(hashlib.sha256(WeatherArtifactStore(Path(sys.argv[4]),object_source=s).read_bytes(sys.argv[5])).hexdigest())"
    children=[]
    try:
        for _ in range(2):children.append(subprocess.Popen([sys.executable,"-c",code,str(path),pin,origin,str(tmp_path/"cache"),digest],stdout=subprocess.PIPE,stderr=subprocess.PIPE,creationflags=subprocess.CREATE_NO_WINDOW if os.name=="nt" else 0))
        for child in children:
            out,error=child.communicate(timeout=20)
            assert child.returncode==0,error.decode(errors="replace")
            assert out.decode().strip()==digest
    finally:
        for child in children:
            if child.poll() is None:child.kill();child.communicate()
    assert len(state["requests"])==1
    assert (tmp_path/"cache"/(digest+".json.gz")).stat().st_nlink==1


def test_exact_local_annual_outside_this_remote_country_release_is_preserved(tmp_path,object_server):
    state,origin=object_server;_,remote=source(tmp_path,state,origin)
    old=b"approved existing other year or country annual";digest=hashlib.sha256(old).hexdigest()
    root=tmp_path/"cache";root.mkdir();(root/(digest+".json.gz")).write_bytes(old)
    store=WeatherArtifactStore(root,object_source=remote)
    assert store.byte_length(digest)==len(old)
    assert store.read_bytes(digest)==old
    assert state["requests"]==[]

def test_corrupt_unindexed_local_annual_never_fetches_a_different_object(tmp_path,object_server):
    state,origin=object_server;_,remote=source(tmp_path,state,origin)
    root=tmp_path/"cache";root.mkdir();target=root/("c"*64+".json.gz");target.write_bytes(b"corrupt historical local")
    with pytest.raises(ValueError):WeatherArtifactStore(root,object_source=remote).read_bytes("c"*64)
    assert target.read_bytes()==b"corrupt historical local" and state["requests"]==[]
