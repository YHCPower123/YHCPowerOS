from .database import connect as pooled_connect
import gzip
import hashlib
import json
import os
import re
import shutil
import stat
from dataclasses import dataclass
import tempfile
import zipfile
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from starlette.concurrency import run_in_threadpool

from .identity_oem.account_service import AccountError


MAX_PACKAGE_BYTES = 512 * 1024 * 1024
MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
MAX_VISUAL_BYTES = 48 * 1024 * 1024
SHA256 = re.compile(r"[0-9a-f]{64}")

def visual_stamp(path):
    for parent in path.parents:
        try:info=parent.lstat()
        except FileNotFoundError:continue
        if stat.S_ISLNK(info.st_mode) or getattr(info,'st_file_attributes',0)&0x400:raise OSError('CLOUD_PROJECT_VISUAL_REDIRECT')
    try:info=path.lstat()
    except FileNotFoundError:return None
    if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 or getattr(info,'st_file_attributes',0)&0x400 or not 0<info.st_size<=MAX_VISUAL_BYTES:raise OSError('CLOUD_PROJECT_VISUAL_INVALID')
    return (info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns)

@dataclass(frozen=True)
class VisualReceiptSnapshot:
    path:Path
    stamp:tuple|None
    revision:str|None
    def verify(self,revision):
        if self.revision!=revision or visual_stamp(self.path)!=self.stamp:raise ValueError('TEMPORARY_VISUAL_REOPEN_VERIFICATION_REQUIRED')


def _known_visual_scene(scene):
    """Guard against model loss before replacing a stored visual revision."""
    if not isinstance(scene, dict):
        return False
    if scene.get("schema") == "yhc.site.v1":
        return "visualIndex" not in scene
    if scene.get("schema") != "yhc.site.v2":
        return False
    settings, devices, index = scene.get("settings"), scene.get("devices"), scene.get("visualIndex")
    if (not isinstance(settings, dict) or not isinstance(devices, list) or len(devices) > 500
            or not isinstance(index, list) or not 1 <= len(index) <= 501):
        return False
    refs = []

    def add(slot, model, kind, sku):
        if not isinstance(model, dict) or not isinstance(slot, str):
            return False
        part, approx = model.get("part", ""), model.get("approximateDepth", False)
        dimensions, faces = model.get("sizeMm"), model.get("quads")
        version, basis = model.get("version"), model.get("basis")
        rotor, hub = model.get("rotorMm"), model.get("hubMm")
        extra = []
        if type(version) is not int:
            return False
        if version == 1:
            if kind not in ("pv", "inverter", "storage", "diesel", "auxiliary") or "basis" in model:
                return False
        elif version == 2:
            if (kind not in ("storage", "inverter", "diesel", "charging", "terminal", "wind")
                    or "approximateDepth" in model):
                return False
            extra.append(basis)
            if kind == "wind":
                if (basis != "rotor" or type(rotor) not in (float, int) or type(hub) not in (float, int)
                        or not 0 < rotor <= 250000 or not rotor / 2 < hub <= 250000):
                    return False
                extra.extend([rotor, hub])
            elif basis not in ("typical", "lwh"):
                return False
        else:
            return False
        if (model.get("kind") != kind or model.get("productId") != sku
                or not all(isinstance(s, str) and re.fullmatch(r"[a-zA-Z0-9_.:-]{1,160}", s)
                           for s in (sku, model.get("configurationVersion")))
                or (kind != "wind" and ("rotorMm" in model or "hubMm" in model))
                or ("approximateDepth" in model and (kind != "inverter" or approx is not True))
                or (part != kind if kind in ("auxiliary", "terminal") else
                    "part" in model and (kind != ("inverter" if version == 1 else "charging") or part != "main"))
                or not isinstance(dimensions, list) or len(dimensions) != 3
                or not all(type(v) in (int, float) and 0 < v <= (250000 if kind == "wind" and k < 2 else 20000)
                           for k, v in enumerate(dimensions))
                or (kind == "wind" and (dimensions[1] != hub + rotor/2 or abs(dimensions[0] - 3**.5*rotor/2) > .0001))
                or not isinstance(faces, list) or not 6 <= len(faces) <= 48
                or not all(isinstance(q, list) and len(q) == 13 and type(q[0]) is int
                           and 0 <= q[0] <= 0xffffff
                           and all(type(v) in (int, float) and 0 <= v <= 1 for v in q[1:]) for q in faces)):
            return False
        refs.append([slot, sku, model["configurationVersion"], version, kind, part, approx, *dimensions, *extra])
        return True

    if "moduleVisual" in settings:
        pv = settings["moduleVisual"]
        if not isinstance(pv, dict) or not add("", pv, "pv", pv.get("productId")):
            return False
        if pv["sizeMm"][0] / 1000 != settings.get("moduleW") or pv["sizeMm"][2] / 1000 != settings.get("moduleD"):
            return False
    for device in devices:
        if not isinstance(device, dict):
            return False
        kind = device.get("kind")
        if "visual" in device or kind in ("diesel", "auxiliary", "wind", "charging", "terminal"):
            if (not device.get("id") or kind == "pv"
                    or not add(device["id"], device.get("visual"), kind, device.get("productId"))):
                return False
    return refs == index


def parse_visual_design(payload: bytes):
    try:
        design = json.loads(payload)
        if (not isinstance(design, dict) or set(design) - {"version", "draft", "capacity", "outputs", "media"}
                or design["version"] != 1 or design["draft"]["schema"] != "yhc.site.canvas.v1"
                or not _known_visual_scene(design["draft"]["scene"])
                or not isinstance(design["capacity"], dict)
                or not isinstance(design.get("outputs", {}), dict)
                or not isinstance(design.get("media", {}), dict)):
            raise ValueError
    except (ValueError, TypeError, KeyError, RecursionError):
        raise HTTPException(422, "CLOUD_PROJECT_VISUAL_INVALID") from None
    return design


def visual_design_response(payload, view, expected, accept_encoding, cached_revision):
    headers = {"Cache-Control": "private, no-store", "Vary": "X-YHCPower-Visual-View, Accept-Encoding"}
    revision = hashlib.sha256(payload).hexdigest() if payload is not None else None
    if view == "assets" and expected != revision:
        raise HTTPException(409, "CLOUD_PROJECT_VISUAL_CHANGED")
    if view == "assets":
        etag = f'"{revision}"'
        headers.update({"Cache-Control": "private, no-cache", "ETag": etag,
                        "Vary": "Cookie, Authorization, X-YHCPower-Visual-View, "
                                "X-YHCPower-Visual-Revision, If-Match, Accept-Encoding"})
        if cached_revision == etag:
            return Response(status_code=304, headers=headers)
    design = parse_visual_design(payload) if payload is not None else None
    response = {"revision": revision, "design": design}
    if view == "draft":
        media = design.get("media", {}) if design else {}
        response["hasAssets"] = bool(design and (design.get("outputs") or media.get("gallery")))
        if design:
            response["design"] = {key: design[key] for key in ("version", "draft", "capacity")}
            if "references" in media:
                response["design"]["media"] = {"references": media["references"]}
    elif view == "assets" and design:
        files, indexes = [], {}

        def pack(value):
            if isinstance(value, list):
                return [pack(item) for item in value]
            if isinstance(value, dict):
                if "$blob" in value:
                    data = value["$blob"]
                    if not isinstance(data, str):
                        raise HTTPException(422, "CLOUD_PROJECT_VISUAL_INVALID")
                    if data not in indexes:
                        indexes[data] = len(files)
                        files.append(data)
                    return {**value, "$blob": indexes[data]}
                return {key: pack(item) for key, item in value.items()}
            return value

        gallery = design.get("media", {}).get("gallery")
        response["design"] = pack({"outputs": design.get("outputs", {}), "media": {"gallery": gallery}})
        response["files"] = files
    result = JSONResponse(response, headers=headers)
    if view != "full":
        headers["X-YHCPower-Visual-Bytes"] = str(len(result.body))
        result.headers["X-YHCPower-Visual-Bytes"] = headers["X-YHCPower-Visual-Bytes"]
    for coding in accept_encoding.lower().split(","):
        encoding, *params = (part.strip() for part in coding.split(";"))
        if encoding == "gzip" and not any(re.fullmatch(r"q\s*=\s*0(?:\.0*)?", item) for item in params):
            if view != "full" and len(result.body) >= 1024:
                return Response(gzip.compress(result.body, compresslevel=4, mtime=0), media_type="application/json",
                                headers={**headers, "Content-Encoding": "gzip"})
            break
    return result


class CloudProjectRepository:
    def __init__(self, url: str, root: Path, temporary=None):
        self.url = url
        self.root = Path(root).absolute()
        self.temporary = temporary

    async def state(self, owner: UUID):
        connection = await pooled_connect(self.url, timeout=5)
        try:
            response = await connection.fetchval("SELECT public.cloud_project_upload_state($1)", owner, timeout=15)
        finally:
            await connection.close()
        # Only after giving the connection back: readers that each hold one and wait for a second would block each other.
        result=json.loads(response)
        if self.temporary is not None:result.update(await self.temporary.state(owner))
        return result

    async def save(self, owner: UUID, project: UUID, digest: str, size: int, temporary: Path,
                   source: str = "DESKTOP", base: str | None = None, *, temporary_transfer=False):
        if temporary_transfer and (self.temporary is None or source!='H5'):
            raise HTTPException(503,'TEMPORARY_RELAY_UNAVAILABLE')
        # The owner's terms in the database decide whether a project is kept for a limited time, not the client.
        limited=self.temporary is not None and source=='H5'
        visual=await run_in_threadpool(self.prepare_visual_receipt,owner,project) if limited else None
        prepared=await run_in_threadpool(self._prepare_object,owner,digest,temporary)
        connection = None
        try:
            connection = await pooled_connect(self.url, timeout=5)
            async with connection.transaction():
                if limited:
                    await connection.execute('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)',f'project-visual:{owner}:{project}',timeout=15)
                    try:visual.verify(visual.revision)
                    except ValueError:raise HTTPException(409,'CLOUD_PROJECT_VISUAL_CHANGED') from None
                    result=await connection.fetchval('SELECT public.cloud_project_save($1,$2,$3,$4,$5,$6)',owner,project,digest,size,source,base,timeout=25)
                    await self.temporary.visual_revision(owner,project,visual.revision,db=connection)
                else:result = await connection.fetchval(
                    f"SELECT public.{'cloud_project_register_upload' if self.temporary is None else 'cloud_project_save'}($1,$2,$3,$4,$5,$6)",
                    owner, project, digest, size, source, base, timeout=25,
                )
                await run_in_threadpool(self._publish_object,prepared)
                return json.loads(result)
        finally:
            if connection is not None:await connection.close()
            if prepared[5] is not None:
                try:
                    linked=prepared[1].exists() and prepared[3].exists() and os.path.samefile(prepared[1],prepared[3])
                    if not linked:prepared[5].unlink(missing_ok=True)
                except OSError:pass  # Preserve an unremovable record; never touch unknown files.

    async def package(self, owner: UUID, project: UUID):
        connection = await pooled_connect(self.url, timeout=5)
        try:
            value = await connection.fetchval("SELECT public.cloud_project_upload_package($1,$2)", owner, project, timeout=15)
            if value is None:
                return None
            entry = json.loads(value)
            return self.root / str(owner) / f"{entry['sha256']}.zip", entry["sha256"]
        finally:
            await connection.close()

    async def remove(self, owner: UUID, project: UUID) -> bool:
        connection = await pooled_connect(self.url, timeout=5)
        try:
            return await connection.fetchval("SELECT public.cloud_project_remove($1,$2)", owner, project, timeout=15)
        finally:
            await connection.close()

    def _object_folder(self,owner):
        folder=self.root/str(owner)
        for parent in (self.root,*self.root.parents):
            info=parent.lstat()
            if parent.is_symlink() or getattr(info,'st_file_attributes',0)&0x400:raise OSError('CLOUD_PROJECT_STORAGE_REDIRECT')
        folder.mkdir(mode=0o700,exist_ok=True)
        if folder.is_symlink() or getattr(folder.lstat(),'st_file_attributes',0)&0x400:raise OSError('CLOUD_PROJECT_STORAGE_REDIRECT')
        return folder

    @staticmethod
    def _object_stamp(path):
        info=path.lstat()
        if path.is_symlink() or getattr(info,'st_file_attributes',0)&0x400 or not path.is_file() or info.st_nlink!=1:
            raise OSError('CLOUD_PROJECT_OBJECT_REDIRECT')
        if not 0<info.st_size<=MAX_PACKAGE_BYTES:raise OSError('CLOUD_PROJECT_OBJECT_CONFLICT')
        return (info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns)

    def _prepare_object(self,owner,digest,temporary):
        # All byte copying/hashing occurs before acquiring the account SQL lock.
        folder=self._object_folder(owner);target=folder/f'{digest}.zip'
        if temporary.parent!=self.root:raise OSError('CLOUD_PROJECT_STAGING_SCOPE_INVALID')
        stamp=self._object_stamp(temporary)
        with temporary.open('rb') as source:
            if hashlib.file_digest(source,'sha256').hexdigest()!=digest:raise OSError('CLOUD_PROJECT_OBJECT_CONFLICT')
        if self._object_stamp(temporary)!=stamp:raise OSError('CLOUD_PROJECT_OBJECT_CONFLICT')
        existing=None
        if target.exists():
            if target.lstat().st_nlink!=1:self._recover_owned_staging(folder,target,digest)
            existing=self._object_stamp(target)
            if existing[2]!=stamp[2]:raise OSError('CLOUD_PROJECT_OBJECT_CONFLICT')
            with target.open('rb') as source:
                if hashlib.file_digest(source,'sha256').hexdigest()!=digest:raise OSError('CLOUD_PROJECT_OBJECT_CONFLICT')
            if self._object_stamp(target)!=existing:raise OSError('CLOUD_PROJECT_OBJECT_CONFLICT')
        marker=None
        if existing is None:
            with tempfile.NamedTemporaryFile(mode='w',encoding='utf-8',prefix='publish-',suffix='.json',dir=folder,delete=False) as file:
                marker=Path(file.name);json.dump({'format':'YHC_OWNED_STAGING_LINK_V1','source':temporary.name,'stamp':list(stamp),'sha256':digest},file);file.flush();os.fsync(file.fileno())
        return (owner,temporary,stamp,target,existing,marker)

    def _recover_owned_staging(self,folder,target,digest):
        # A crash may leave exactly the recorded staging link and final link.
        # Never unlink an unknown link/object or infer ownership from its name.
        entries=list(folder.iterdir())
        if len(entries)>512:raise OSError('CLOUD_PROJECT_OBJECT_RETRY_REQUIRED')
        for marker in entries:
            if not re.fullmatch(r'publish-[A-Za-z0-9_-]+\.json',marker.name):continue
            try:
                self._object_stamp(marker)
                if marker.stat().st_size>8192:continue
                value=json.loads(marker.read_text(encoding='utf-8'))
                name=value.get('source','')
                if value.get('format')!='YHC_OWNED_STAGING_LINK_V1' or value.get('sha256')!=digest or not re.fullmatch(r'tmp[A-Za-z0-9_-]{1,120}',name):continue
                source=self.root/name
                if not source.exists() or source.is_symlink() or target.is_symlink() or not os.path.samefile(source,target):continue
                info=source.lstat()
                stamp=[info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns]
                if info.st_nlink!=2 or getattr(info,'st_file_attributes',0)&0x400 or stamp!=value.get('stamp'):continue
                with source.open('rb') as stream:
                    if hashlib.file_digest(stream,'sha256').hexdigest()!=digest:continue
                # The final link retains every byte; remove only this recorded,
                # still-identical service-owned temporary name.
                source.unlink();marker.unlink();return
            except (OSError,ValueError,TypeError):continue
        raise OSError('CLOUD_PROJECT_OBJECT_RETRY_REQUIRED')

    def _publish_object(self,prepared):
        owner,source,stamp,target,existing,marker=prepared
        folder=self._object_folder(owner)
        if self._object_stamp(source)!=stamp:raise OSError('CLOUD_PROJECT_OBJECT_CONFLICT')
        if target.exists():
            if existing is None or self._object_stamp(target)!=existing:raise OSError('CLOUD_PROJECT_OBJECT_RETRY_REQUIRED')
        elif existing is not None:raise OSError('CLOUD_PROJECT_OBJECT_RETRY_REQUIRED')
        else:
            os.link(source,target)  # Complete, verified bytes; exclusive O(1) publication.
            source.unlink()  # Source is this request's recorded owned staging name.
            marker.unlink()
        if os.name=='posix':
            for directory in (folder,self.root):
                fd=os.open(directory,os.O_RDONLY|os.O_DIRECTORY)
                try:os.fsync(fd)
                finally:os.close(fd)

    def _persist(self,owner,digest,temporary):
        # Compatibility helper for owned file tests; real upload already has a
        # fully fsynced owned staging file and uses prepare/publish directly.
        import shutil
        self._object_folder(owner)
        with tempfile.NamedTemporaryFile(mode='wb',dir=self.root,delete=False) as stream:
            staged=Path(stream.name)
            try:
                with temporary.open('rb') as source:shutil.copyfileobj(source,stream,1024*1024)
                stream.flush();os.fsync(stream.fileno());stream.close()
                self._publish_object(self._prepare_object(owner,digest,staged))
            finally:stream.close();staged.unlink(missing_ok=True)

    def visual_path(self, owner: UUID, project: UUID):
        return self.root / str(owner) / "visual-designs" / f"{project}.json"

    def prepare_visual_receipt(self,owner:UUID,project:UUID):
        path=self.visual_path(owner,project);stamp=visual_stamp(path)
        if stamp is None:return VisualReceiptSnapshot(path,None,None)
        with path.open('rb') as stream:
            info=os.fstat(stream.fileno())
            if (info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns)!=stamp:raise OSError('CLOUD_PROJECT_VISUAL_CHANGED')
            payload=stream.read(MAX_VISUAL_BYTES+1)
        if len(payload)>MAX_VISUAL_BYTES or visual_stamp(path)!=stamp:raise OSError('CLOUD_PROJECT_VISUAL_CHANGED')
        parse_visual_design(payload)
        return VisualReceiptSnapshot(path,stamp,hashlib.sha256(payload).hexdigest())

    async def save_visual(self, owner: UUID, project: UUID, payload: bytes, expected: str | None):
        path = self.visual_path(owner, project)
        connection = await pooled_connect(self.url, timeout=5)
        try:
            async with connection.transaction():
                await connection.execute("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)",
                                         f"project-visual:{owner}:{project}", timeout=15)
                if not await connection.fetchval("SELECT public.cloud_project_upload_package($1,$2)",
                                                owner, project, timeout=15):
                    raise HTTPException(404, "CLOUD_PROJECT_NOT_FOUND")
                result=await run_in_threadpool(self._save_visual_file, path, payload, expected)
                if self.temporary is not None:await self.temporary.visual_revision(owner,project,result,db=connection)
        finally:
            await connection.close()
        return result

    @staticmethod
    def _save_visual_file(path: Path, payload: bytes, expected: str | None):
        current = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None
        digest = hashlib.sha256(payload).hexdigest()
        if current == digest:
            return digest
        if current != expected:
            raise HTTPException(409, "CLOUD_PROJECT_VISUAL_CHANGED")
        path.parent.mkdir(mode=0o700, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="wb", dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            try:
                stream.write(payload)
                stream.flush()
                os.fsync(stream.fileno())
                stream.close()
                os.replace(temporary, path)
            finally:
                stream.close()
                temporary.unlink(missing_ok=True)
        return digest


def inspect_package(path: Path, project: UUID):
    try:
        with zipfile.ZipFile(path) as archive:
            files = archive.infolist()
            members = {entry.filename for entry in files}
            if (not 1 < len(files) <= 100000 or len(members) != len(files)
                    or "project.json" not in members or "records/project.jsonl" not in members
                    or sum(item.file_size for item in files) > 8 * MAX_PACKAGE_BYTES):
                raise ValueError
            for entry in files:
                name = entry.filename
                if name.startswith("attachments/") and not 0 < entry.file_size <= MAX_ATTACHMENT_BYTES:
                    raise HTTPException(413, "CLOUD_PROJECT_ATTACHMENT_LIMIT")
                if name == "project.json" or re.fullmatch(r"records/[a-z0-9_]+\.jsonl", name):
                    continue
                if not re.fullmatch(r"(?:blocks|attachments)/[0-9a-f]{64}", name):
                    raise ValueError
            with archive.open("project.json") as member:
                raw = member.read(1024 * 1024 + 1)
            if len(raw) > 1024 * 1024:
                raise ValueError
            meta = json.loads(raw)
            if (meta["format"] != "YHC_DESKTOP_PROJECT_V1" or meta["projectId"] != str(project)
                    or not isinstance(meta["missingAttachments"], list)):
                raise ValueError
            assets = meta["attachments"]
            if not isinstance(assets, list) or any(
                f"attachments/{item['sha256']}" not in members or not isinstance(item["name"], str)
                or not SHA256.fullmatch(item['sha256']) or type(item["bytes"]) is not int
                or archive.getinfo(f"attachments/{item['sha256']}").file_size != item["bytes"]
                for item in assets
            ):
                raise ValueError
            if {name for name in members if name.startswith("attachments/")} != {
                    f"attachments/{item['sha256']}" for item in assets}:
                raise ValueError
            for digest in {item["sha256"] for item in assets}:
                with archive.open(f"attachments/{digest}") as member:
                    if hashlib.file_digest(member, "sha256").hexdigest() != digest:
                        raise ValueError
            with archive.open("records/project.jsonl") as records:
                first = records.readline(65537)
            if json.loads(first)["project_id"] != str(project):
                raise ValueError
    except (zipfile.BadZipFile, KeyError, ValueError, TypeError, EOFError, RuntimeError, OSError) as error:
        raise HTTPException(422, "CLOUD_PROJECT_PACKAGE_INVALID") from error


def create_cloud_project_router(accounts, repository: CloudProjectRepository, web=None):
    router = APIRouter(prefix="/api/v2/projects/cloud")
    if getattr(web, "mini_product", False) is True:
        web.mini_project_reader = repository

    async def owner(request: Request):
        if request.query_params:
            raise HTTPException(403, "DENIED_OWNER")
        if web is not None and request.headers.get("authorization") is None:
            return UUID((await web.current_user(request))["userId"])
        try:
            return UUID((await accounts.authenticate(request))["userId"])
        except AccountError as error:
            raise HTTPException(error.status, error.code) from None

    @router.get("")
    async def state(request: Request):
        identity = await owner(request)
        try:
            return await repository.state(identity)
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None

    async def get_package(identity, project):
        try:
            result = await repository.package(identity, project)
            if result is None:
                raise HTTPException(404, "CLOUD_PROJECT_NOT_FOUND")
            path, digest = result
            if not path.is_file():
                raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE")
            return path, digest
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None

    @router.get("/{project}")
    async def project_detail(request: Request, project: UUID):
        path, digest = await get_package(await owner(request), project)
        if request.headers.get("authorization") is not None:
            if request.headers.get("if-none-match") == f'"{digest}"':
                return Response(status_code=304, headers={"ETag":f'"{digest}"',"Cache-Control":"no-store"})
            return FileResponse(path, media_type="application/zip", headers={
                "X-Project-SHA256":digest,"ETag":f'"{digest}"',"Cache-Control":"no-store",
            })
        try:
            return {**await run_in_threadpool(read_metadata, path),"revision":digest}
        except (OSError, zipfile.BadZipFile, ValueError):
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None

    @router.get("/{project}/summary")
    async def project_summary(request: Request, project: UUID):
        """What the list of projects shows of a browser project. The whole input is read when it is opened."""
        path, digest = await get_package(await owner(request), project)
        try:
            summary = await run_in_threadpool(read_summary, path, digest)
        except (OSError, zipfile.BadZipFile, ValueError, KeyError):
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None
        return JSONResponse({"projectId":str(project),"revision":digest,**summary}, headers={"Cache-Control":"private, no-store"})

    @router.get("/{project}/draft")
    async def project_draft(request: Request, project: UUID):
        """Name and input of a browser project, for the list and for going on in another browser."""
        path, digest = await get_package(await owner(request), project)
        try:
            meta = await run_in_threadpool(read_metadata, path)
            editable = meta.get("source") == "H5" and not await run_in_threadpool(is_complete, path)
            draft = await run_in_threadpool(read_draft, path) if editable else None
        except (OSError, zipfile.BadZipFile, ValueError, KeyError):
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None
        return JSONResponse({"projectId":str(project),"name":meta["name"],"source":meta.get("source", "DESKTOP"),
                             "createdAt":meta.get("createdAt"),"attachments":meta["attachments"],"revision":digest,"editable":editable,"draft":draft},
                            headers={"Cache-Control":"private, no-store"})

    @router.delete("/{project}")
    async def remove(request: Request, project: UUID):
        identity = await owner(request)
        if web is None or request.headers.get("authorization") is not None:
            raise HTTPException(403, "WEB_LOGIN_ORIGIN_REJECTED")
        web.check(request, write=True)
        try:
            removed = await repository.remove(identity, project)
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None
        if not removed:
            raise HTTPException(404, "CLOUD_PROJECT_NOT_FOUND")
        return {"projectId":str(project)}

    @router.get("/{project}/visual-design")
    async def get_visual(request: Request, project: UUID):
        identity = await owner(request)
        await get_package(identity, project)
        view = request.headers.get("x-yhcpower-visual-view", "full")
        expected = request.headers.get("x-yhcpower-visual-revision") or request.headers.get("if-match")
        if view not in {"full", "draft", "assets"} or (view == "assets" and not SHA256.fullmatch(expected or "")):
            raise HTTPException(422, "CLOUD_PROJECT_VISUAL_INVALID")
        try:
            path = repository.visual_path(identity, project)
            payload = await run_in_threadpool(path.read_bytes) if path.is_file() else None
            return await run_in_threadpool(visual_design_response, payload, view, expected,
                                           request.headers.get("accept-encoding", ""),
                                           request.headers.get("if-none-match"))
        except OSError:
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None

    @router.put("/{project}/visual-design")
    async def put_visual(request: Request, project: UUID):
        identity = await owner(request)
        if web is not None and request.headers.get("authorization") is None:
            web.check(request, write=True)
        await get_package(identity, project)
        if request.headers.get("content-type", "").split(";")[0] != "application/json":
            raise HTTPException(422, "CLOUD_PROJECT_VISUAL_INVALID")
        base = request.headers.get("if-match")
        if base is not None and not SHA256.fullmatch(base):
            raise HTTPException(422, "CLOUD_PROJECT_VISUAL_INVALID")
        payload = bytearray()
        async for chunk in request.stream():
            if len(payload) + len(chunk) > MAX_VISUAL_BYTES:
                raise HTTPException(413, "CLOUD_PROJECT_VISUAL_SIZE_LIMIT")
            payload.extend(chunk)
        await run_in_threadpool(parse_visual_design, payload)
        if await owner(request) != identity:
            raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
        try:
            return {"revision": await repository.save_visual(identity, project, payload, base)}
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None

    @router.get("/{project}/files/{digest}")
    async def project_file(request: Request, project: UUID, digest: str):
        identity = await owner(request)
        if not SHA256.fullmatch(digest):
            raise HTTPException(404, "CLOUD_PROJECT_NOT_FOUND")
        path, _ = await get_package(identity, project)
        try:
            data = await run_in_threadpool(read_attachment, path, digest)
        except KeyError:
            raise HTTPException(404, "CLOUD_PROJECT_NOT_FOUND") from None
        except (OSError, zipfile.BadZipFile, ValueError):
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None
        return Response(data, media_type="application/octet-stream", headers={
            "Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
            "Content-Disposition":"attachment",
        })

    @router.put("/{project}")
    async def upload(request: Request, project: UUID):
        identity = await owner(request)
        expected = request.headers.get("x-project-sha256", "")
        declared = request.headers.get("content-length", "")
        if request.headers.get("content-type") != "application/zip" or not SHA256.fullmatch(expected):
            raise HTTPException(422, "CLOUD_PROJECT_PACKAGE_INVALID")
        if not declared.isdecimal() or not 0 < int(declared) <= MAX_PACKAGE_BYTES:
            raise HTTPException(413, "CLOUD_PROJECT_SIZE_LIMIT")

        digest = hashlib.sha256()
        size = 0
        try:
            with tempfile.NamedTemporaryFile(mode="wb", dir=repository.root, delete=False) as body:
                path = Path(body.name)
                try:
                    async for chunk in request.stream():
                        size += len(chunk)
                        if size > int(declared):
                            raise HTTPException(413, "CLOUD_PROJECT_SIZE_LIMIT")
                        digest.update(chunk)
                        await run_in_threadpool(body.write, chunk)
                    if size != int(declared) or digest.hexdigest() != expected:
                        raise HTTPException(422, "CLOUD_PROJECT_PACKAGE_INVALID")
                    await run_in_threadpool(body.flush)
                    await run_in_threadpool(os.fsync, body.fileno())
                    body.close()
                    await run_in_threadpool(inspect_package, path, project)
                    if await owner(request) != identity:
                        raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
                    return await repository.save(identity, project, expected, size, path)
                finally:
                    body.close()
                    path.unlink(missing_ok=True)
        except asyncpg.RaiseError as error:
            if error.message in ("CLOUD_PROJECT_ALREADY_UPLOADED", "CLOUD_PROJECT_QUOTA_REACHED"):
                raise HTTPException(409, error.message) from None
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None

    @router.post("/h5")
    async def create_h5(request: Request):
        identity = await owner(request)
        content_type=request.headers.get('content-type','').split(';')[0]
        if (web is None or request.headers.get("authorization") is not None
                or content_type not in ('application/json','application/zip')):
            raise HTTPException(403, "WEB_LOGIN_ORIGIN_REJECTED")
        web.check(request,write=True)
        if content_type=='application/zip':
            expected=request.headers.get('x-project-sha256','')
            declared=request.headers.get('content-length','')
            temporary_transfer=request.headers.get('x-yhcpower-temporary-transfer')
            base=request.headers.get('if-match')
            if not SHA256.fullmatch(expected) or temporary_transfer not in ('true','false') or base is not None and not SHA256.fullmatch(base):
                raise HTTPException(422,'CLOUD_PROJECT_PACKAGE_INVALID')
            if not declared.isdecimal() or not 0<int(declared)<=MAX_PACKAGE_BYTES:raise HTTPException(413,'CLOUD_PROJECT_SIZE_LIMIT')
            if temporary_transfer=='true' and repository.temporary is None:raise HTTPException(503,'TEMPORARY_RELAY_UNAVAILABLE')
            with tempfile.NamedTemporaryFile(mode='wb',dir=repository.root,delete=False) as body:
                incoming=Path(body.name);path=None
                try:
                    size=0;digest=hashlib.sha256()
                    async for chunk in request.stream():
                        size+=len(chunk)
                        if size>int(declared):raise HTTPException(413,'CLOUD_PROJECT_SIZE_LIMIT')
                        digest.update(chunk);await run_in_threadpool(body.write,chunk)
                    if size!=int(declared) or digest.hexdigest()!=expected:raise HTTPException(422,'CLOUD_PROJECT_PACKAGE_INVALID')
                    await run_in_threadpool(body.flush);await run_in_threadpool(os.fsync,body.fileno());body.close()
                    path,project,digest,size=await run_in_threadpool(prepare_h5_saved_package,repository.root,incoming)
                    if await owner(request)!=identity:raise HTTPException(401,'ACCOUNT_SESSION_REQUIRED')
                    result=await repository.save(identity,project,digest,size,path,'H5',base,**({'temporary_transfer':True} if temporary_transfer=='true' else {}))
                    return {'projectId':str(project),**result}
                except asyncpg.RaiseError as error:
                    if error.message in ('CLOUD_PROJECT_ALREADY_UPLOADED','CLOUD_PROJECT_QUOTA_REACHED','CLOUD_PROJECT_VERSION_CHANGED'):
                        raise HTTPException(409,error.message) from None
                    raise HTTPException(503,'CLOUD_PROJECT_STORAGE_UNAVAILABLE') from None
                except (asyncpg.PostgresError,OSError,TimeoutError):raise HTTPException(503,'CLOUD_PROJECT_STORAGE_UNAVAILABLE') from None
                finally:
                    body.close();incoming.unlink(missing_ok=True)
                    if path is not None:path.unlink(missing_ok=True)
        payload = bytearray()
        async for chunk in request.stream():
            if len(payload) + len(chunk) > 28 * 1024 * 1024:
                raise HTTPException(413, "CLOUD_PROJECT_ATTACHMENT_LIMIT")
            payload.extend(chunk)
        try:
            data = json.loads(payload)
            temporary_transfer=data.get('temporaryTransfer',False)
            if type(temporary_transfer) is not bool:raise ValueError
            if temporary_transfer and repository.temporary is None:raise HTTPException(503,'TEMPORARY_RELAY_UNAVAILABLE')
            project = UUID(data["projectId"])
            if project.version != 4:
                raise ValueError
            title = data["name"].strip()
            files = data["attachments"]
            base = data.get("revision")
            if (base is not None and not SHA256.fullmatch(base)
                    or not 0 < len(title) <= 120 or not isinstance(files, list) or len(files) > 4):
                raise ValueError
            previous = None
            if base is not None:
                previous_path, current = await get_package(identity,project)
                if current != base:
                    raise HTTPException(409, "CLOUD_PROJECT_VERSION_CHANGED")
                previous = previous_path
            path, digest, size = await run_in_threadpool(build_h5_package, repository.root, project, title, files, previous,
                draft=data.get("draft"),**({'attachment_budget':64*1024*1024} if temporary_transfer else {}))
        except (KeyError, ValueError, TypeError, AttributeError):
            raise HTTPException(422, "CLOUD_PROJECT_PACKAGE_INVALID") from None
        except OSError:
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None
        try:
            if await owner(request) != identity:
                raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
            result = await repository.save(identity, project, digest, size, path, "H5", base,**({'temporary_transfer':True} if temporary_transfer else {}))
            return {"projectId":str(project), "revision":digest, **result}
        except asyncpg.RaiseError as error:
            if error.message == "CLOUD_PROJECT_ALREADY_UPLOADED":
                return {"projectId":str(project), **await repository.state(identity)}
            if error.message == "CLOUD_PROJECT_QUOTA_REACHED":
                raise HTTPException(409, error.message) from None
            if error.message == "CLOUD_PROJECT_VERSION_CHANGED":
                raise HTTPException(409, error.message) from None
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE") from None
        finally:
            path.unlink(missing_ok=True)

    return router


def prepare_h5_saved_package(root:Path,incoming:Path):
    """Existing full archive transported by H5, without changing business rows."""
    try:
        meta=read_metadata(incoming);project=UUID(meta['projectId'])
        if project.version!=4 or str(project)!=meta['projectId'] or not isinstance(meta['name'],str) or not 0<len(meta['name'].strip())<=120 or meta.get('scopeState')!='ALL_ACTIVE_V1':raise ValueError
        inspect_package(incoming,project)
        with zipfile.ZipFile(incoming) as source:
            entries=source.infolist()
            if 'records/project_version.jsonl' not in source.namelist() or len(entries)>8192 or sum(item.file_size for item in entries)>256*1024*1024 or any(item.file_size>128*1024*1024 for item in entries):raise ValueError
            roots=[json.loads(line) for line in source.read('records/project.jsonl').splitlines()]
            created=next(row['created_at'] for row in roots if row['project_id']==str(project))
            if meta['missingAttachments']:raise ValueError
            meta.update(source='H5',createdAt=created)
            with tempfile.NamedTemporaryFile(dir=root,delete=False) as temporary:path=Path(temporary.name)
            try:
                with zipfile.ZipFile(path,'w',compression=zipfile.ZIP_DEFLATED) as output:
                    output.writestr(stable_zip_info('project.json'),json.dumps(meta,ensure_ascii=False,sort_keys=True))
                    for entry in entries:
                        if entry.filename=='project.json':continue
                        with source.open(entry) as member,output.open(stable_zip_info(entry.filename),'w') as target:shutil.copyfileobj(member,target,64*1024)
                with path.open('r+b') as body:
                    digest=hashlib.file_digest(body,'sha256').hexdigest();os.fsync(body.fileno())
                return path,project,digest,path.stat().st_size
            except BaseException:path.unlink(missing_ok=True);raise
    except (ValueError,KeyError,TypeError,StopIteration,zipfile.BadZipFile):raise HTTPException(422,'CLOUD_PROJECT_PACKAGE_INVALID') from None


def stable_zip_info(name):
    info=zipfile.ZipInfo(name,date_time=(1980,1,1,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED
    info.create_system=3;info.external_attr=0o100600<<16
    return info


MAX_WEB_DRAFT_BYTES = 24 * 1024 * 1024
UNNAMED_PROJECT = "未命名项目"  # A new project opens before it has a name, as on the desktop.


def web_draft(value, title):
    """The project input that the browser edits. The desktop checks it completely when it receives the project."""
    if (not isinstance(value, dict) or value.get("schemaVersion") != 4 or not isinstance(value.get("couplingWorkspace"), dict)
            or (value["projectName"].strip()[:120] or UNNAMED_PROJECT) != title):
        raise ValueError
    text = json.dumps(value, ensure_ascii=False, allow_nan=False)
    if len(text.encode()) > MAX_WEB_DRAFT_BYTES:
        raise HTTPException(413, "CLOUD_PROJECT_SIZE_LIMIT")
    return text


def is_complete(path: Path):
    """A complete desktop archive: its input and results belong together and are never replaced by a browser."""
    with zipfile.ZipFile(path) as archive:
        return "records/project_version.jsonl" in archive.namelist()


def read_draft(path: Path):
    """The saved input of a project that belongs to the browser, or None where there is none."""
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        if "records/project_version.jsonl" in names or "records/project_working_draft.jsonl" not in names:
            return None
        with archive.open("records/project_working_draft.jsonl") as member:
            line = member.readline(3 * MAX_WEB_DRAFT_BYTES)
    draft = json.loads(json.loads(line)["draft_json"])
    return draft if draft.get("schemaVersion") == 4 else None


@lru_cache(maxsize=4096)
def read_summary(path: Path, digest: str):
    """The same fields as the input itself, without the parts that only the opened project needs. A package never
    changes under its digest, so it is read once."""
    meta = read_metadata(path)
    editable = meta.get("source") == "H5" and not is_complete(path)
    draft = read_draft(path) if editable else None
    if draft is not None:
        workspace = draft["couplingWorkspace"]
        given, adopted = workspace["input"], workspace.get("adopted") or {}
        chosen = {given["common"].get(name) for name in ("provinceObjectId", "cityObjectId", "countyObjectId")}
        draft = {"projectName":draft["projectName"],"countryCode":draft["countryCode"],"couplingWorkspace":{
            "input":{"common":given["common"],"models":given["models"],"load":{} if given.get("load") is not None else None,
                     "bill":{"months":[{"totalKwh":month.get("totalKwh")} for month in given["bill"]["months"]]}},
            "adopted":{"preparation":{"regions":[region for region in (adopted.get("preparation") or {}).get("regions") or []
                                                 if region.get("regionObjectId") in chosen]}}}}
    return {"name":meta["name"],"source":meta.get("source", "DESKTOP"),"createdAt":meta.get("createdAt"),
            "editable":editable,"draft":draft}


def build_h5_package(root: Path, project: UUID, title: str, files: list, previous: Path | None = None, *, attachment_budget=None, draft=None):
    from base64 import b64decode

    created_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    text = web_draft(draft, title) if draft is not None else None
    attachments = []
    if previous is not None:
        original = read_metadata(previous)
        if original.get("source") != "H5":
            raise HTTPException(409, "CLOUD_PROJECT_VERSION_CHANGED")
        attachments = list(original["attachments"])
        created_at = original["createdAt"]
    content = {}
    for file in files:
        name = file["name"]
        if not isinstance(name, str) or not 0 < len(name) <= 255 or any(
                c in "/\\" or ord(c) < 32 for c in name):
            raise ValueError
        data = b64decode(file["base64"], validate=True)
        if not 0 < len(data) <= MAX_ATTACHMENT_BYTES:
            raise HTTPException(413, "CLOUD_PROJECT_ATTACHMENT_LIMIT")
        digest = hashlib.sha256(data).hexdigest()
        entry = {"name":name,"sha256":digest,"bytes":len(data)}
        if entry not in attachments:
            attachments.append(entry)
        content[digest] = data
    if attachment_budget is not None and sum(item['bytes'] for item in attachments)>attachment_budget:
        raise HTTPException(413,'CLOUD_PROJECT_ATTACHMENT_LIMIT')
    # A full desktop archive is already frozen business data. An H5 attachment
    # append must never replace its inputs/results with the lightweight V1 draft.
    complete = False
    if previous is not None:
        with zipfile.ZipFile(previous) as source:
            complete = 'records/project_version.jsonl' in source.namelist()
        if text is None and not complete and (kept := read_draft(previous)) is not None:
            name = '' if title == UNNAMED_PROJECT and not kept['projectName'].strip() else title
            text = web_draft({**kept, 'projectName': name}, title)  # New attachments keep the input of the project.
        if complete and draft is not None:
            raise HTTPException(409, 'CLOUD_PROJECT_VERSION_CHANGED')
        if complete:
            inspect_package(previous, project)
            if title != original['name'] or original.get('scopeState')!='ALL_ACTIVE_V1':
                raise HTTPException(409, 'CLOUD_PROJECT_VERSION_CHANGED')
            attachments.sort(key=lambda row:(row['name'],row['sha256']))
    with tempfile.NamedTemporaryFile(dir=root, delete=False) as temporary:
        path = Path(temporary.name)
    try:
        with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            if complete:
                with zipfile.ZipFile(previous) as source:
                    # Stream members under the existing package budget rather
                    # than holding the saved engine archive twice in memory.
                    for entry in source.infolist():
                        if entry.filename in ('project.json', 'records/project_attachment.jsonl'):
                            continue
                        if entry.filename.startswith('attachments/'):
                            content.pop(entry.filename.removeprefix('attachments/'), None)
                        with source.open(entry) as incoming, archive.open(stable_zip_info(entry.filename), 'w') as outgoing:
                            shutil.copyfileobj(incoming, outgoing, 64 * 1024)
                    old_rows = source.read('records/project_attachment.jsonl')
                added = [file for file in attachments if file not in original['attachments']]
                rows=[json.loads(line) for line in old_rows.splitlines()]
                rows.extend({'project_id':str(project),**file} for file in added)
                rows.sort(key=lambda row:(row['project_id'],row['sha256'],row['name']))
                archive.writestr(stable_zip_info('records/project_attachment.jsonl'),''.join(json.dumps(row,ensure_ascii=False)+'\n' for row in rows))
            archive.writestr(stable_zip_info("project.json"), json.dumps({
                **(original if complete else {}),
                "format":"YHC_DESKTOP_PROJECT_V1","projectId":str(project),
                "name":title,"attachments":attachments,"missingAttachments":[],
                "source":"H5","createdAt":created_at,
            }, ensure_ascii=False))
            if not complete:
                archive.writestr(stable_zip_info("records/project.jsonl"), json.dumps({
                "project_id":str(project),"project_kind":"SINGLE_ENTERPRISE","created_at":created_at,
            }) + "\n")
                archive.writestr(stable_zip_info("records/project_working_draft.jsonl"), json.dumps({
                "project_id":str(project),"revision":1,"saved_at":created_at,"draft_json":text or json.dumps({
                    "schemaVersion":1,"projectName":title,"objectiveText":"",
                }, ensure_ascii=False),
            }) + "\n")
                archive.writestr(stable_zip_info("records/project_attachment.jsonl"), "".join(
                json.dumps({"project_id":str(project), **file}, ensure_ascii=False) + "\n" for file in attachments
            ))
            for digest in sorted(content if complete else {file["sha256"] for file in attachments}):
                archive.writestr(stable_zip_info(f"attachments/{digest}"), content[digest] if digest in content else read_attachment(previous, digest))
            if len(attachments) > 100:
                raise HTTPException(413, "CLOUD_PROJECT_ATTACHMENT_LIMIT")
        with path.open("r+b") as body:
            digest = hashlib.file_digest(body, "sha256").hexdigest()
            os.fsync(body.fileno())
        size = path.stat().st_size
        if size > MAX_PACKAGE_BYTES:
            raise HTTPException(413, "CLOUD_PROJECT_SIZE_LIMIT")
        return path, digest, size
    except BaseException:
        path.unlink(missing_ok=True)
        raise


def read_metadata(path: Path):
    with zipfile.ZipFile(path) as archive, archive.open("project.json") as member:
        raw = member.read(1024 * 1024 + 1)
    if len(raw) > 1024 * 1024:
        raise HTTPException(503, "CLOUD_PROJECT_STORAGE_UNAVAILABLE")
    return json.loads(raw)


def read_attachment(path: Path, digest: str):
    with zipfile.ZipFile(path) as archive, archive.open(f"attachments/{digest}") as member:
        data = member.read(MAX_ATTACHMENT_BYTES + 1)
    if len(data) > MAX_ATTACHMENT_BYTES or hashlib.sha256(data).hexdigest() != digest:
        raise ValueError
    return data
