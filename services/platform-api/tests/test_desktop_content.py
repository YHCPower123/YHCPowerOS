import asyncio
import hashlib

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from yhcpower_platform import desktop_content
from yhcpower_platform.desktop_content import DesktopContent, create_desktop_content_router, lesson_files, models_files, shares

MODEL = "ab" * 16


def card(identity, visibility="LOGIN", **reader):
    return {"id": identity, "visibility": visibility, "canRead": visibility != "MEMBER", "reader": reader}


class Knowledge:
    async def snapshot(self, authenticated):
        assert authenticated
        return {"cards": [card("A", thumbnail="/knowledge-v2/assets/thumbs/a-landscape.jpg", image="/knowledge-v2/assets/covers/a-landscape.jpg",
                               demo={"path": "/knowledge-v2/demos/01-a.html"}),
                          card("M", "MEMBER", thumbnail="/knowledge-v2/assets/thumbs/m-landscape.jpg", image="/knowledge-v2/assets/covers/m-landscape.jpg")]}


class Models:
    repository = None

    def __init__(self):
        self.repository = self

    async def current(self):
        return {"models": [{"file": MODEL}, {"file": "not-uploaded"}]}

    async def file(self, name):
        return b"published" if name == MODEL else None


class Gate:
    async def require_platform_subject(self, request):
        if request.headers.get("authorization") != "yes":
            raise HTTPException(401)


def folder(tmp_path):
    release, supplied = tmp_path / "release", tmp_path / "supplied"
    for root, name, content in ((release, "web/models3d/files/one.glbz", b"one"), (release, "web/models3d/library.json", b"{}"),
                                (release, "web/visual-v62/scene.html", b"page"), (release, "web/visual-v62/assets/old.glb", b"retired"), (release, "web/visual-v62/assets/typical-scenes/cell.glb", b"before"),
                                (supplied, "web/visual-v62/assets/typical-scenes/cell.glb", b"after"), (supplied, "interior/secret.glbz", b"members"),
                                (release, "web/index.html", b"site"), (release, "knowledge-v2/assets/thumbs/a-landscape.jpg", b"small a"),
                                (release, "knowledge-v2/assets/covers/a-landscape.jpg", b"big a"), (release, "knowledge-v2/demos/01-a.html", b"demo"),
                                (release, "knowledge-v2/runtime/runtime.js", b"js"), (release, "knowledge-v2/assets/thumbs/m-landscape.jpg", b"small m"),
                                (release, "knowledge-v2/assets/covers/m-landscape.jpg", b"big m"), (release, "knowledge-v2/assets/covers/old-landscape.jpg", b"old")):
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_bytes(content)
    return {"YHCPOWER_VERSION_MANIFEST": str(release / "manifest.json"), "YHCPOWER_CONTENT_DIR": str(supplied)}


def test_member_content_and_program_pages_stay_out(tmp_path, monkeypatch):
    environment = folder(tmp_path)
    monkeypatch.setenv("YHCPOWER_CONTENT_DIR", environment["YHCPOWER_CONTENT_DIR"])
    models = models_files(environment)
    assert set(models) == {"web/models3d/files/one.glbz", "web/visual-v62/assets/typical-scenes/cell.glb"}
    assert models["web/visual-v62/assets/typical-scenes/cell.glb"].read_bytes() == b"after"
    lessons = lesson_files(asyncio.run(Knowledge().snapshot(True)), environment)
    assert set(lessons) == {"knowledge-v2/assets/thumbs/a-landscape.jpg", "knowledge-v2/assets/covers/a-landscape.jpg", "knowledge-v2/demos/01-a.html",
                            "knowledge-v2/runtime/runtime.js", "knowledge-v2/assets/thumbs/m-landscape.jpg"}
    assert [(row["ready"], row["sizeBytes"]) for row in shares(environment)][0] == (True, 8)
    monkeypatch.delenv("YHCPOWER_CONTENT_DIR")
    assert not any(row["ready"] for row in shares({}))  # a site without pictures still makes installers


def test_installed_programs_fetch_what_changed(tmp_path, monkeypatch):
    environment = folder(tmp_path)
    monkeypatch.setenv("YHCPOWER_CONTENT_DIR", environment["YHCPOWER_CONTENT_DIR"])
    monkeypatch.setattr(desktop_content, "BATCH_BYTES", 14)
    app = FastAPI()
    app.include_router(create_desktop_content_router(DesktopContent(Knowledge(), Models(), environment), Gate()))
    client = TestClient(app)
    assert client.get(desktop_content.PATH).status_code == 401
    assert client.post(desktop_content.PATH, json={"files": ["0" * 64]}).status_code == 401
    client.headers["authorization"] = "yes"
    files = {row["name"]: row for row in client.get(desktop_content.PATH).json()["files"]}
    assert len(files) == 8 and not any("interior" in name or "covers/m-" in name for name in files)
    wanted = [files[f"models-3d/files/{MODEL}"], files["web/models3d/files/one.glbz"]]
    answer = client.post(desktop_content.PATH, json={"files": [row["sha256"] for row in wanted]})
    assert answer.content == b"publishedone" and int(answer.headers["content-length"]) == 12
    assert [row["sizeBytes"] for row in wanted] == [9, 3] and wanted[1]["sha256"] == hashlib.sha256(b"one").hexdigest()
    assert client.post(desktop_content.PATH, json={"files": ["0" * 64]}).json()["detail"] == "DESKTOP_CONTENT_CHANGED"
    assert client.post(desktop_content.PATH, json={"files": [wanted[0]["sha256"]] * 2}).status_code == 422
