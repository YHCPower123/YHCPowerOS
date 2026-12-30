"""The admin page "多端生成管理": the mini program of this site.

Every version brings the source of the mini program. This module puts in the address, app id and name of this site.
The owner takes the result as a project for WeChat's developer tools, or uploads it from here with WeChat's own
upload tool. WeChat reviews and releases it; nothing here can do that.
"""
from __future__ import annotations

import asyncio
from base64 import b64decode
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
from io import BytesIO
import json
import logging
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import subprocess
import tarfile
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import HTTPException
import httpx

from . import site_identity
from .site_brand import BRAND, SHIPPED
from .site_config import ConfigError, Store

TOOL = Path(__file__).parent / "mini_upload"
REGISTRIES = ("https://registry.npmmirror.com/", "https://registry.npmjs.org/")  # The checksums decide, not the place.
UPLOAD_SECONDS, TOOL_BYTES = 5 * 60, 1024 ** 3
VERSION = re.compile(r"[0-9]+(?:\.[0-9]+){1,3}")
CHANGES, DESCRIPTION_LENGTH = "changes.txt", 200  # WeChat does not publish its limit
GUIDE = """小程序项目使用说明

这个项目已经放入本站的网址、AppID 和名称。

1. 解压到一个固定的文件夹。
2. 打开微信开发者工具，选择“导入项目”，选中解压后的文件夹。登录的微信号要是这个小程序的开发成员。
3. 点“上传”，填写版本号。
4. 打开微信公众平台的“版本管理”，把刚上传的版本设为体验版，用手机试用，没有问题再提交审核。

微信公众平台的“开发管理”里，下面的网址都要同时加入“request 合法域名”和“业务域名”：
{origins}
"""


class Refused(Exception):
    """A reason for the owner: a code, or a sentence."""


def source() -> Path | None:
    """The mini program beside this program on a server, or in the repository."""
    here = Path(__file__).resolve()
    places = (here.parents[1] / "mini_program", *(parent / "apps/mini-program" for parent in here.parents[4:5]))
    return next((place for place in places if (place / "src/site.js").is_file()), None)


def app_ids() -> tuple[str, str]:
    """(mini program, official account), empty when this site has none of its own yet."""
    return (site_identity._app_id("YHCPOWER_MINI_APP_ID", "mini-program.json", ""),
            site_identity._app_id("YHCPOWER_OFFICIAL_APP_ID", "official-account.json", ""))


def upload_settings() -> dict[str, str]:
    store = Store.from_environment()
    try:
        return store.read()[1].get("miniUpload", {}) if store else {}
    except ConfigError:
        return {}


def trial_site(environment: str) -> str:
    """The test site of a public site. WeChat keeps one trial version, so the one uploaded here has to serve it."""
    return upload_settings().get("testOrigin", "") if environment == "production" else ""


def site_project(folder: Path, environment: str) -> dict[str, bytes]:
    """All files of this site's mini program."""
    mini, official = app_ids()
    name = re.sub(r"[{}]", "", BRAND.name or SHIPPED).strip() or SHIPPED  # Braces have a meaning in the pages.
    # A mini program from a test site must never reach the public: only its trial version finds a site.
    production = environment == "production"
    site = {"appId": mini, "officialAppId": official, "origin": site_identity.ORIGIN if production else "",
            "testOrigin": trial_site(environment) if production else site_identity.ORIGIN}
    files = {}
    for path in sorted((folder / "src").rglob("*")):
        if path.is_file():
            data = path.read_bytes()
            if path.suffix in (".js", ".json", ".wxml"):
                data = data.decode("utf-8").replace(SHIPPED, name).encode("utf-8")
            files["src/" + path.relative_to(folder / "src").as_posix()] = data
    files["src/site.js"] = f"module.exports={json.dumps(site, ensure_ascii=False, indent=2)};\n".encode()
    config = json.loads((folder / "project.config.json").read_text(encoding="utf-8"))
    files["project.config.json"] = json.dumps({**config, "appid": mini, "projectname": name}, ensure_ascii=False, indent=2).encode()
    return files


def changes(folder: Path) -> list[tuple[str, list[str]]]:
    """What each version changed for the users of the mini program, the newest first."""
    result: list[tuple[str, list[str]]] = []
    for line in (folder / CHANGES).read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            result.append((line[3:].strip(), []))
        elif line.strip() and result:
            result[-1][1].append(line.strip())
    return result


def description(folder: Path, version: str, before: str | None) -> str:
    """The note WeChat shows with the uploaded version: everything that changed since the last upload."""
    def number(text: str) -> tuple[int, ...]:
        return tuple(map(int, re.findall(r"[0-9]+", text)))
    listed = [row for row in changes(folder) if number(row[0]) <= number(version)]
    if not listed:
        return f"{version}"
    new = [row for row in listed if not before or number(row[0]) > number(before)]
    start = f"{version} 更新：" if new else f"{version}，小程序内容与 {listed[0][0]} 相同："
    lines = [BRAND.text(line) for _, rows in new or listed[:1] for line in rows]
    text = start + "；".join(f"{index}. {line}" for index, line in enumerate(lines, 1)) if len(lines) > 1 else start + "".join(lines)
    return text if len(text) <= DESCRIPTION_LENGTH else text[:DESCRIPTION_LENGTH - 1] + "…"


def _mark(files: dict[str, bytes]) -> str:
    return hashlib.sha256(b"\0".join(name.encode() + b"\0" + files[name] for name in sorted(files))).hexdigest()


def _packages() -> list[tuple[str, str, bytes]]:
    rows = (line.split("\t") for line in (TOOL / "packages.txt").read_text(encoding="ascii").splitlines())
    return [(path, address, b64decode(sha)) for path, address, sha in rows]


def _get(client: httpx.Client, address: str, sha: bytes) -> bytes:
    for registry in REGISTRIES * 2:
        try:
            answer = client.get(registry + address)
        except httpx.HTTPError:
            continue
        if answer.status_code == 200 and hashlib.sha512(answer.content).digest() == sha:
            return answer.content
    raise Refused("MINI_TOOL_NOT_FETCHED")


def _unpack(data: bytes, folder: Path) -> None:
    """A package without its first folder. Notes and type descriptions are not needed to run it."""
    with tarfile.open(fileobj=BytesIO(data), mode="r:gz") as archive:
        for member in archive:
            name = PurePosixPath(*PurePosixPath(member.name).parts[1:])
            if not member.isfile() or not name.parts or ".." in name.parts or name.is_absolute() or name.suffix in (".map", ".md", ".ts", ".h"):
                continue
            target = folder / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(archive.extractfile(member).read())


class MiniProgram:
    """One job at a time, and what was uploaded last."""

    def __init__(self, folder: str | os.PathLike | None, environment: str):
        self.base, self.environment = Path(folder) if folder else None, environment
        self.source = source()
        self.job: dict | None = None
        self.task: asyncio.Task | None = None

    def version(self) -> str | None:
        """The mini program has the version of the website it came with."""
        try:
            return json.loads(Path(os.environ["YHCPOWER_VERSION_MANIFEST"]).read_text(encoding="utf-8"))["applicationVersion"]
        except (OSError, ValueError, KeyError):
            return None

    def uploaded(self) -> dict | None:
        try:
            return json.loads((self.base / "uploaded.json").read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            return None

    def view(self) -> dict:
        ready, (app_id, _), row = self.source is not None and self.base is not None, app_ids(), self.uploaded()
        changed = bool(ready and app_id and row and row["mark"] != _mark(site_project(self.source, self.environment)))
        return {"ready": ready, "appId": app_id or None, "uploadKey": bool(upload_settings().get("privateKey")), "trialOnly": self.environment != "production",
                "testOrigin": (other := trial_site(self.environment)) or None,
                # The sign-in codes of this site would open the trial version, which now belongs to the test site.
                "trialCodesConflict": bool(other) and os.environ.get("YHCPOWER_MINI_TRIAL_CODES") == "1",
                "version": self.version(), "description": self.description() if ready and self.version() else None, "changed": changed, "job": self.job,
                "uploaded": row and {key: row[key] for key in ("version", "appId", "uploadedAt", "by")}}

    def description(self) -> str:
        return description(self.source, self.version(), (self.uploaded() or {}).get("version"))

    def _project(self) -> dict[str, bytes]:
        if self.source is None or self.base is None:
            raise HTTPException(503, "MINI_NOT_AVAILABLE_HERE")
        if not app_ids()[0]:
            raise HTTPException(409, "MINI_APP_ID_MISSING")
        return site_project(self.source, self.environment)

    def package(self) -> bytes:
        """The project for WeChat's developer tools."""
        output, files = BytesIO(), self._project()
        origins = "\n".join(filter(None, (site_identity.ORIGIN, trial_site(self.environment))))
        with ZipFile(output, "w", ZIP_DEFLATED) as archive:
            for name, data in {**files, "使用说明.txt": GUIDE.format(origins=origins).encode("utf-8-sig")}.items():
                archive.writestr(name, data)
        return output.getvalue()

    def start(self, person) -> None:
        if self.task and not self.task.done():
            raise HTTPException(409, "MINI_JOB_RUNNING")
        files, key, version = self._project(), upload_settings().get("privateKey"), self.version()
        if not key:
            raise HTTPException(409, "MINI_UPLOAD_KEY_MISSING")
        if not VERSION.fullmatch(version or ""):
            raise HTTPException(503, "MINI_NOT_AVAILABLE_HERE")
        self.job = {"state": "RUNNING", "step": "TOOL", "percent": None, "message": None}
        self.task = asyncio.create_task(self._run(files, key, version, self.description(), person.name))

    async def _run(self, files: dict[str, bytes], key: str, version: str, note: str, by: str) -> None:
        reason = None
        try:
            await asyncio.to_thread(self._tool)
            self.job.update(step="UPLOAD", percent=None)
            await asyncio.to_thread(self._upload, files, key, version, note)
            row = {"version": version, "appId": app_ids()[0], "mark": _mark(files), "by": by,
                   "uploadedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
            temporary = self.base / "uploaded.json.new"
            temporary.write_text(json.dumps(row, ensure_ascii=False), encoding="utf-8")
            os.replace(temporary, self.base / "uploaded.json")
        except Refused as problem:
            reason = str(problem)
        except Exception:
            logging.getLogger(__name__).exception("The mini program could not be uploaded")
            reason = "MINI_UPLOAD_FAILED"
        self.job = {"state": "FAILED" if reason else "DONE", "step": None, "percent": None, "message": reason}

    def _tool(self) -> None:
        """WeChat's upload tool and its Node.js, fetched once and again after a change of the list."""
        tool, listed = self.base / "tool", hashlib.sha256((TOOL / "packages.txt").read_bytes()).hexdigest()
        if (tool / listed).is_file():
            return
        if platform.system() != "Linux" or platform.machine() != "x86_64":
            raise Refused("MINI_TOOL_OTHER_SERVER")
        if shutil.disk_usage(self.base).free < TOOL_BYTES:
            raise Refused("MINI_DISK_FULL")
        new, packages, done = self.base / "tool.new", _packages(), 0
        shutil.rmtree(new, ignore_errors=True)
        try:
            with httpx.Client(timeout=httpx.Timeout(60, connect=10), follow_redirects=True) as client, ThreadPoolExecutor(8) as pool:
                def bring(row):
                    path, address, sha = row
                    _unpack(_get(client, address, sha), new / path)
                try:
                    for _ in pool.map(bring, packages):
                        done += 1
                        self.job.update(percent=done * 100 // len(packages))
                except BaseException:
                    pool.shutdown(cancel_futures=True)
                    raise
            (new / "node_modules/node-linux-x64/bin/node").chmod(0o755)
            (new / listed).touch()
            shutil.rmtree(tool, ignore_errors=True)
            os.replace(new, tool)
        finally:
            shutil.rmtree(new, ignore_errors=True)

    def _upload(self, files: dict[str, bytes], key: str, version: str, note: str) -> None:
        with tempfile.TemporaryDirectory(prefix="mini-") as name:
            work, tool = Path(name), self.base / "tool"
            for file, data in files.items():
                target = work / "project" / file
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
            (work / "home").mkdir()
            job = {"tool": str(tool), "project": str(work / "project"), "appId": app_ids()[0], "privateKey": key,
                   "version": version, "description": note}
            # The tool is other people's code: it gets none of this program's settings.
            environment = {"PATH": "/usr/bin:/bin", "HOME": str(work / "home"), "TMPDIR": str(work / "home"),
                           **{name: os.environ[name] for name in ("https_proxy", "HTTPS_PROXY", "no_proxy", "NO_PROXY", "NODE_EXTRA_CA_CERTS") if name in os.environ}}
            try:
                # A session of its own, so that the helpers of the tool end with it.
                process = subprocess.Popen([tool / "node_modules/node-linux-x64/bin/node", TOOL / "upload.cjs", work / "result.json"], cwd=work,
                                           stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=environment, start_new_session=True)
                try:
                    process.communicate(json.dumps(job).encode(), timeout=UPLOAD_SECONDS)
                finally:
                    try:
                        os.killpg(process.pid, 9)
                    except ProcessLookupError:
                        pass
                    process.wait()
                result = json.loads((work / "result.json").read_text(encoding="utf-8"))
            except subprocess.TimeoutExpired:
                raise Refused("MINI_UPLOAD_TIMEOUT") from None
            except (OSError, ValueError):
                raise Refused("MINI_UPLOAD_FAILED") from None
        if not result["uploaded"]:
            raise Refused(explain(result["message"]))


def explain(message: str) -> str:
    """The answer of WeChat in words the owner can act on."""
    if address := re.search(r"invalid ip[^0-9a-f]*([0-9]{1,3}(?:\.[0-9]{1,3}){3}|[0-9a-f:]{4,})", message, re.I):
        return f"微信还不允许这台服务器上传。请在微信公众平台“开发管理”的“小程序代码上传”里，把 {address[1]} 加入 IP 白名单，再试一次。"
    if re.search(r"ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|socket|network", message, re.I):
        return "MINI_WECHAT_NOT_REACHED"
    said = re.search(r"errMsg\"?:\s*\"?([^\"}\n]+)", message, re.I)
    return "微信没有接受这次上传。" + (f"微信的说明：{said[1].strip()[:200]}" if said else "请核对上传密钥是不是这个小程序的。")
