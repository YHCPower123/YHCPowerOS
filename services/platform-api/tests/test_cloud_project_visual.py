import base64
import json
from uuid import uuid4

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from yhcpower_platform.cloud_project import CloudProjectRepository, create_cloud_project_router, parse_visual_design


def design_bytes(scene_name="factory"):
    return json.dumps({
        "version": 1,
        "draft": {"schema": "yhc.site.canvas.v1",
                  "scene": {"schema": "yhc.site.v1", "name": scene_name}},
        "capacity": {"pvKw": 55, "moduleCount": 100, "qualified": True},
    }).encode()


def test_design_is_scoped_and_writes_require_the_current_revision(tmp_path):
    repository = CloudProjectRepository("", tmp_path)
    project, owner_a, owner_b = uuid4(), uuid4(), uuid4()
    first_path = repository.visual_path(owner_a, project)
    first_path.parent.parent.mkdir()
    second_path = repository.visual_path(owner_b, project)
    first, second = design_bytes(), design_bytes("warehouse")
    revision = repository._save_visual_file(first_path, first, None)
    assert repository._save_visual_file(first_path, first, None) == revision
    assert not second_path.exists()
    with pytest.raises(HTTPException) as error:
        repository._save_visual_file(first_path, second, None)
    assert error.value.status_code == 409
    assert first_path.read_bytes() == first
    updated = repository._save_visual_file(first_path, second, revision)
    assert updated != revision and first_path.read_bytes() == second


def test_design_requires_v62_working_scene_and_keeps_capacity_as_design_data():
    payload = parse_visual_design(design_bytes())
    assert payload["capacity"]["pvKw"] == 55
    with pytest.raises(HTTPException) as error:
        parse_visual_design(b'{"version":1,"draft":{"schema":"project-input"}}')
    assert error.value.status_code == 422


def test_project_can_open_draft_before_duplicate_image_payloads(tmp_path):
    owner_id, project_id = uuid4(), uuid4()
    package = tmp_path / "package.zip"
    package.touch()

    class Accounts:
        async def authenticate(self, request):
            return {"userId": str(owner_id)}

    class Repository(CloudProjectRepository):
        async def package(self, owner, project):
            return (package, "test") if (owner, project) == (owner_id, project_id) else None

    repo = Repository("", tmp_path)
    path = repo.visual_path(owner_id, project_id)
    path.parent.parent.mkdir()
    design = json.loads(design_bytes())
    image = {"$blob": "data:image/png;base64," + base64.b64encode(b"a" * 3000).decode()}
    reference = {"$blob": "data:image/png;base64,Yg==", "name": "base.png"}
    design["outputs"] = {"png": image, "images": [{"label": "saved", "image": image}]}
    design["media"] = {"references": [{"view": "top", "file": reference}],
                       "gallery": {"views": [{"image": image}], "results": []}}
    revision = repo._save_visual_file(path, json.dumps(design).encode(), None)
    app = FastAPI()
    app.include_router(create_cloud_project_router(Accounts(), repo))
    client = TestClient(app, headers={"Authorization": "Bearer test"})
    url = f"/api/v2/projects/cloud/{project_id}/visual-design"

    draft = client.get(url, headers={"X-YHCPower-Visual-View": "draft"})
    assert draft.json() == {"revision": revision, "hasAssets": True,
                            "design": {**json.loads(design_bytes()), "media": {"references": design["media"]["references"]}}}
    headers = {"X-YHCPower-Visual-View": "assets", "X-YHCPower-Visual-Revision": revision}
    assets = client.get(url, headers=headers)
    assert assets.status_code == 200
    assert assets.headers["content-encoding"] == "gzip"
    assert assets.headers["cache-control"] == "private, no-cache"
    assert assets.headers["etag"] == f'"{revision}"'
    cached = client.get(url, headers={**headers, "If-None-Match": assets.headers["etag"]})
    assert cached.status_code == 304 and cached.content == b""
    wire = assets.json()
    assert wire["files"] == [image["$blob"]]
    assert wire["design"]["outputs"]["png"] == {"$blob": 0}
    assert wire["design"]["media"]["gallery"]["views"][0]["image"] == {"$blob": 0}
    assert "references" not in wire["design"]["media"]
    assert client.get(url, headers={**headers, "X-YHCPower-Visual-Revision": "0" * 64}).status_code == 409
    assert client.get(url, headers={**headers, "If-None-Match": f'"{revision}"',
                                   "X-YHCPower-Visual-Revision": "0" * 64}).status_code == 409
    assert "content-encoding" not in client.get(url, headers={**headers, "Accept-Encoding": "gzip;q=0"}).headers
    assert client.get(url).json() == {"revision": revision, "design": design}


def test_model_draft_requires_complete_references_and_preserves_ordinary_projects():
    item = json.loads(design_bytes())
    assert parse_visual_design(design_bytes()) == item
    scene = item['draft']['scene']
    model = dict(productId='sku', configurationVersion='rev', version=1, kind='storage',
                 sizeMm=[500, 1000, 400], quads=[[1, 0,0,0, 1,0,0, 1,1,0, 0,1,0] for _ in range(6)])
    scene.update(schema='yhc.site.v2', devices=[dict(id='d', productId='sku', kind='storage', visual=model)],
                 settings={}, visualIndex=[['d','sku','rev',1,'storage','',False,500,1000,400]])
    assert parse_visual_design(json.dumps(item).encode()) == item
    for update in (dict(visualIndex=[]), dict(schema='yhc.site.v3'), dict(devices=[]),
                   dict(devices=[dict(id='d', productId='sku', kind='storage')])):
        broken = {**item, 'draft': {**item['draft'], 'scene': {**scene, **update}}}
        with pytest.raises(HTTPException) as exc:
            parse_visual_design(json.dumps(broken).encode())
        assert exc.value.status_code == 422
