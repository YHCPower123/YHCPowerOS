"""Start the service on several processor cores: python -m yhcpower_platform.serve --port 8000

One process answers one request at a time on one core. With YHCPOWER_PROCESSES=4 four of them share the port.
The first one is the main process: it runs the timed jobs and answers everything. The others answer only the
frequent read requests listed in LOCAL_READS, which depend on nothing but the database, and hand every other
request to the main process, so sign-in steps and changes always meet in one place.
With YHCPOWER_PROCESSES unset or 1 there is only the main process.

The settings made in the admin (site_config.py) are handed over when a process starts. After a change of them the
processes are started again one by one; requests wait meanwhile, because the port stays open.
"""
from __future__ import annotations

import argparse
import json
import os
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time

APP = "yhcpower_platform.main:create_app"
# Read-only, answered from the database (or from files that every process sees), no memory of earlier requests.
LOCAL_READS = ("/api/v1/catalog/", "/api/v1/catalog-data/", "/api/v2/catalog/", "/api/v2/sync/", "/api/v2/models-3d/files/",
               "/api/v2/system/desktop-home-info", "/api/v2/system/map-source", "/api/v2/system/login-announcement", "/api/v2/system/update-notice",
               "/health/live", "/version")
HOP = {b"connection", b"keep-alive", b"transfer-encoding", b"te", b"trailer", b"upgrade", b"proxy-authorization", b"proxy-authenticate"}
CLIENT_HEADER = b"x-yhcpower-client-address"
SECRET_HEADER = b"x-yhcpower-handover"


def handled_here(method: str, path: str) -> bool:
    return method in ("GET", "HEAD") and path.startswith(LOCAL_READS)


class HandOver:
    """In a reading process: keep the listed reads, pass the rest to the main process unchanged."""

    def __init__(self, app, main_socket: str, client=None, secret: str | None = None):
        import httpx
        self.app = app
        self.secret = (os.environ.get("YHCPOWER_HANDOVER_SECRET", "") if secret is None else secret).encode()
        self.client = client or httpx.AsyncClient(
            transport=httpx.AsyncHTTPTransport(uds=main_socket, retries=1),
            timeout=httpx.Timeout(None, connect=5.0), follow_redirects=False)

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or handled_here(scope["method"], scope["path"]):
            return await self.app(scope, receive, send)
        import httpx
        address = (scope.get("client") or ("unknown", 0))[0]
        headers = [(name, value) for name, value in scope["headers"] if name not in HOP and name not in (CLIENT_HEADER, SECRET_HEADER)]
        headers += [(CLIENT_HEADER, address.encode("latin-1")), (SECRET_HEADER, self.secret)]
        has_body = any(name in (b"content-length", b"transfer-encoding") for name, _ in scope["headers"])

        async def body():
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    raise httpx.ReadError("client left")
                if message.get("body"):
                    yield message["body"]
                if not message.get("more_body"):
                    return

        target = scope["raw_path"].decode("latin-1") + (("?" + scope["query_string"].decode("latin-1")) if scope["query_string"] else "")
        started = False
        try:
            request = self.client.build_request(scope["method"], "http://main" + target, headers=headers,
                                                content=body() if has_body else None)
            response = await self.client.send(request, stream=True)
            try:
                await send({"type": "http.response.start", "status": response.status_code,
                            "headers": [(name.lower(), value) for name, value in response.headers.raw if name.lower() not in HOP]})
                started = True
                async for chunk in response.aiter_raw():
                    await send({"type": "http.response.body", "body": chunk, "more_body": True})
                await send({"type": "http.response.body", "body": b""})
            finally:
                await response.aclose()
        except httpx.HTTPError:
            if started:
                raise
            answer = b'{"detail":"SERVICE_RESTARTING"}'
            await send({"type": "http.response.start", "status": 503, "headers": [
                (b"content-type", b"application/json"), (b"content-length", str(len(answer)).encode()), (b"retry-after", b"3")]})
            await send({"type": "http.response.body", "body": answer})


def reader_app():
    """Factory for a reading process."""
    from uvicorn.importer import import_from_string
    return HandOver(import_from_string(os.environ["YHCPOWER_SERVE_APP"])(), os.environ["YHCPOWER_MAIN_SOCKET"])


def child(role: str, descriptor: int, main_socket: str, app: str) -> None:
    import uvicorn
    public = socket.socket(fileno=descriptor)
    sockets = [public]
    if role == "main":
        if os.path.exists(main_socket):
            os.unlink(main_socket)
        private = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        private.bind(main_socket)
        os.chmod(main_socket, 0o600)
        sockets.append(private)
        target = app
    else:
        os.environ["YHCPOWER_BACKGROUND_TASKS"] = "0"
        os.environ["YHCPOWER_MAIN_SOCKET"] = main_socket
        os.environ["YHCPOWER_SERVE_APP"] = app
        target = "yhcpower_platform.serve:reader_app"
    config = uvicorn.Config(target, factory=True, proxy_headers=False, server_header=False,
                            timeout_graceful_shutdown=20)
    uvicorn.Server(config).run(sockets=sockets)


def site_config_state(folder: str | None):
    """Changes with every saved setting."""
    try:
        info = os.stat(os.path.join(folder or "", "store.json"))
        return info.st_ino, info.st_mtime_ns, info.st_size
    except OSError:
        return None


def site_config() -> tuple[str | None, dict[str, str]]:
    """(folder with the credential files in memory, variables that name them); nothing when it cannot be read."""
    if not os.environ.get("YHCPOWER_SITE_CONFIG_DIR"):
        return None, {}
    folder = tempfile.mkdtemp(prefix="yhcpower-config-", dir="/dev/shm" if os.path.isdir("/dev/shm") else None)
    done = subprocess.run([sys.executable, "-m", "yhcpower_platform.site_config", folder], stdout=subprocess.PIPE, text=True)
    if done.returncode == 0:
        return folder, json.loads(done.stdout)
    shutil.rmtree(folder, ignore_errors=True)
    return None, {}


def supervise(host: str, port: int, processes: int, app: str) -> int:
    public = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    public.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    public.bind((host, port))
    public.listen(2048)
    public.set_inheritable(True)
    folder = tempfile.mkdtemp(prefix="yhcpower-serve-")
    main_socket = os.path.join(folder, "main.sock")
    # Known only to these processes, so nobody on the public port can pose as one of them.
    os.environ["YHCPOWER_HANDOVER_SECRET"] = secrets.token_urlsafe(32)
    roles = ["main"] + ["reader"] * (processes - 1)
    running: dict[int, subprocess.Popen] = {}
    stopping = False
    watched = os.environ.get("YHCPOWER_SITE_CONFIG_DIR")
    seen = site_config_state(watched)
    config_folder, config = site_config()

    def start(index):
        running[index] = subprocess.Popen(
            [sys.executable, "-m", "yhcpower_platform.serve", "--child", roles[index],
             "--descriptor", str(public.fileno()), "--main-socket", main_socket, "--app", app],
            pass_fds=[public.fileno()], env={**os.environ, **config})

    def stop(*_):
        nonlocal stopping
        stopping = True
        for process in running.values():
            if process.poll() is None:
                process.terminate()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    for index in range(processes):
        start(index)
    while not stopping:
        time.sleep(1)
        for index, process in list(running.items()):
            if process.poll() is not None and not stopping:
                print(f"yhcpower.serve: {roles[index]} process ended with {process.returncode}, starting it again", flush=True)
                start(index)
        state = site_config_state(watched) if watched and not stopping else seen
        if state != seen:
            seen = state
            folder, changed = site_config()
            if folder is None:
                print("yhcpower.serve: the site settings cannot be read, everything stays as it is", flush=True)
                continue
            old, config_folder, config = config_folder, folder, changed
            print("yhcpower.serve: the site settings have changed, starting again", flush=True)
            for index, process in list(running.items()):
                process.terminate()
                try:
                    process.wait(timeout=30)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
                if not stopping:
                    start(index)
            if old:
                shutil.rmtree(old, ignore_errors=True)
    for process in running.values():
        try:
            process.wait(timeout=30)
        except subprocess.TimeoutExpired:
            process.kill()
    if config_folder:
        shutil.rmtree(config_folder, ignore_errors=True)
    return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--processes", type=int, default=int(os.environ.get("YHCPOWER_PROCESSES", "1")))
    parser.add_argument("--app", default=APP, help="application factory, module:function")
    parser.add_argument("--child", choices=("main", "reader"))
    parser.add_argument("--descriptor", type=int)
    parser.add_argument("--main-socket")
    options = parser.parse_args(argv)
    if options.child:
        child(options.child, options.descriptor, options.main_socket, options.app)
        return 0
    if options.processes <= 1 and not os.environ.get("YHCPOWER_SITE_CONFIG_DIR"):
        os.execvp(sys.executable, [sys.executable, "-m", "uvicorn", options.app, "--factory", "--host", options.host, "--port", str(options.port)])
    return supervise(options.host, options.port, max(1, min(options.processes, 16)), options.app)


if __name__ == "__main__":
    raise SystemExit(main())
