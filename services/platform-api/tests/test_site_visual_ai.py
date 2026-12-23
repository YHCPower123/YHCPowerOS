import asyncio
import base64
import json
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI, HTTPException
from PIL import Image, ImageDraw, PngImagePlugin

from test_ai_models import ADMIN, ROOT, app_and_transport, configured
from test_product_web_login import PREFIX as WEB_LOGIN, TOKEN as WEB_TOKEN, WEB, client_for
from yhcpower_platform import ai_models
from yhcpower_platform.consumption_billing import ACCOUNT_TOKEN_HEADER, BillingRule, SiteVisualPrices
from yhcpower_platform.settings import Settings


ADMIN_HEADERS = {"x-test-role": "admin"}
MEMBER_HEADERS = {"x-test-role": "member"}
OBSERVATION = {
    "schema": "yhc.site-image-observation.v1", "status": "ok",
    "assets": [{
        "id": "a1", "kind": "building", "points": [[0, 0], [.5, 0], [.5, .5], [0, .5]],
        "closed": True, "category": "factory", "roof": "gable",
    }],
}


def image_url(image_bytes=None):
    if image_bytes is None:
        output = BytesIO()
        metadata = PngImagePlugin.PngInfo()
        metadata.add_text("comment", "synthetic-private-metadata")
        Image.new("RGB", (40, 20), "green").save(output, "PNG", pnginfo=metadata)
        image_bytes = output.getvalue()
    return "data:image/png;base64," + base64.b64encode(image_bytes).decode("ascii")


def test_site_recognition_only_sends_one_sanitized_image_to_the_checked_model(tmp_path, monkeypatch):
    async def run():
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        calls = []

        def get_models(key, model):
            assert key == "synthetic-deepseek-key" and model == "deepseek-flash"
            return True

        async def complete(url, key, payload):
            assert url == "https://api.deepseek.com/chat/completions"
            assert payload["model"] == "deepseek-flash" and payload["stream"] is False
            parts = payload["messages"][-1]["content"]
            assert len(parts) == 2
            transmitted = base64.b64decode(parts[1]["image_url"]["url"].split(",")[1])
            assert b"synthetic-private-metadata" not in transmitted
            assert Image.open(BytesIO(transmitted)).size == (40, 20)
            calls.append(payload)
            return json.dumps(OBSERVATION)

        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            body = {"view": "top", "image": image_url()}
            assert (await client.post(ROOT + "/site-recognize", json=body)).status_code == 403
            from yhcpower_platform import site_visual_ai

            monkeypatch.setattr(site_visual_ai, "deepseek_supports_images", get_models)
            monkeypatch.setattr(ai_models, "complete", complete)
            assert (await client.put(ADMIN, json=configured(), headers=ADMIN_HEADERS)).status_code == 200
            status = await client.get(ROOT + "/site-visual-status", headers=MEMBER_HEADERS)
            assert status.json() == {"recognizeDestination": "DeepSeek", "renderDestination": None}
            for invalid in ({**body, "view": "north"}, {**body, "projectId": "other"},
                            {**body, "image": "https://example.com/another-project.png"},
                            {**body, "image": image_url(b"\x89PNG\r\n\x1a\ninvalid")}):
                response = await client.post(ROOT + "/site-recognize", json=invalid, headers=MEMBER_HEADERS)
                assert response.status_code in (415, 422)
            assert not calls
            result = await client.post(ROOT + "/site-recognize", json=body, headers=MEMBER_HEADERS)
            assert result.status_code == 200
            assert len(calls) == 1
            assert result.json()["sceneVision"] == {
                "schema": "yhc.site-vision.v1", "scale": "approximate", "orientation": "unknown",
                "assets": [{
                    "id": "a1", "kind": "building", "name": "厂房",
                    "points": [[-30, -15], [0, -15], [0, 0], [-30, 0]], "closed": True, "height": None,
                    "profile": {"category": "factory", "roof": "gable"},
                    "unknowns": ["屋面形态待复核", "未实测尺寸和檐高"],
                }],
                "unknowns": ["归一化轮廓按显示比例转换，尺寸与北向待确认。"],
            }
            assert result.json()["status"] == "candidate"

    asyncio.run(run())


def test_site_observation_rejects_untrusted_geometry_and_returns_explicit_no_detection():
    from yhcpower_platform import site_visual_ai

    for invalid in (
        {"height": 5},
        {"points": [[0, 0], [1, 1], [0, 1], [1, 0]]},
        {"points": [[0, 0], [1, False], [1, 1]]},
        {"points": [[0, 0], [1, 0], [1, 1], [0, 0]]},
        {"points": [[0, 0], [1, 0], [1, 1], [-1, 0]]},
        {"closed": False},
    ):
        body = {**OBSERVATION, "assets": [{**OBSERVATION["assets"][0], **invalid}]}
        with pytest.raises(HTTPException, match="AI_SITE_OBSERVATION_INVALID"):
            site_visual_ai.normalize_observation(json.dumps(body), 100, 100)
    no_detection = {"schema": OBSERVATION["schema"], "status": "no_detection", "assets": [], "unknowns": ["视角倾斜"]}
    assert site_visual_ai.normalize_observation(json.dumps(no_detection), 100, 100) == {
        "status": "no_detection", "unknowns": ["视角倾斜"],
    }


def test_site_render_requires_explicit_supported_model_and_launches_only_a_fixed_image_edit(tmp_path, monkeypatch):
    async def run():
        from yhcpower_platform import site_visual_ai

        monkeypatch.setenv("YHCPOWER_SITE_RENDER_MODEL", "qwen-image-2.0-pro")
        transport, _ = app_and_transport(tmp_path, monkeypatch, [])
        calls = []

        async def render(workspace, key, model, image, _receipt, *, extra):
            calls.append((workspace, key, model, image))
            return image

        monkeypatch.setattr(site_visual_ai, "render_qwen_image", render)
        monkeypatch.setattr(site_visual_ai, "deepseek_supports_images", lambda *_: False)
        body = {"image": image_url()}
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            route = ROOT + "/site-render"
            assert (await client.post(route, json=body, headers=MEMBER_HEADERS)).status_code == 503
            config = configured()
            assert (await client.put(ADMIN, json=config, headers=ADMIN_HEADERS)).status_code == 200
            assert (await client.post(route, json=body)).status_code == 403
            payload = {**body, "instruction": "model input must remain server controlled"}
            assert (await client.post(route, json=payload, headers=MEMBER_HEADERS)).status_code == 422
            assert not calls
            result = await client.post(route, json=body, headers=MEMBER_HEADERS)
            assert result.status_code == 200
            assert len(calls) == 1 and calls[0][:3] == (
                "", "synthetic-qwen-key", "qwen-image-2.0-pro",
            )
            assert result.json() == {"image": calls[0][3]}

    asyncio.run(run())


def test_seedream_flash_uses_the_ark_endpoint_and_provider_usage(monkeypatch):
    from yhcpower_platform import site_visual_ai

    image = image_url()
    calls = []

    def response(request, *_):
        body = json.loads(request.data)
        calls.append(body)
        assert request.full_url == "https://ark.cn-beijing.volces.com/api/v3/images/generations"
        assert request.get_header("Authorization") == "Bearer synthetic-ark-key"
        assert body["model"] == "doubao-seedream-5-0-flash-260915"
        assert body["image"] == image and body["response_format"] == "b64_json" and body["watermark"] is True
        assert "光伏逆变器" in body["prompt"] and "储能电池柜" in body["prompt"]
        assert "横68%纵64%" in body["prompt"] and "横73%纵61%" in body["prompt"]
        assert "保留原有道路" in body["prompt"]
        assert "正交左侧立面" in body["prompt"] and "距画面顶部约58%" in body["prompt"]
        assert "地平线上方" in body["prompt"] and "地平线下方" in body["prompt"]
        with BytesIO() as file:
            Image.new("RGB", (40, 20), "green").save(file, "JPEG")
            jpeg = base64.b64encode(file.getvalue()).decode()
        result = {"model": body["model"], "data": [{"b64_json": jpeg, "output_format": "jpeg"}],
                  "usage": {"generated_images": 1, "input_images": 1}}
        return json.dumps(result).encode(), "application/json", 200

    monkeypatch.setattr(site_visual_ai, "_provider_response", response)
    receipt = {}
    scene_devices = [
        site_visual_ai.SceneDevice(kind="inverter", x=68, y=64),
        site_visual_ai.SceneDevice(kind="storage", x=73, y=61),
    ]
    output = asyncio.run(site_visual_ai.render_seedream_image(
        "synthetic-ark-key", image, receipt, scene_devices=scene_devices,
        view_context=site_visual_ai.RenderViewContext(view="left", background="split", horizonY=58),
    ))
    assert len(calls) == 1 and output.startswith("data:image/jpeg;base64,")
    assert receipt["generatedImages"] == 1 and receipt["providerHttpStatus"] == 200


def test_seedream_render_prompt_keeps_ground_only_and_open_sky_distinct():
    from yhcpower_platform import site_visual_ai

    framing = site_visual_ai.RenderViewContext
    top = site_visual_ai.seedream_render_prompt(framing(view="top", background="ground"))
    sky = site_visual_ai.seedream_render_prompt(framing(view="angle", background="sky"))
    assert "正上方俯视" in top and "不出现天空或地平线" in top
    assert "保持原透视镜头" in sky and "空旷区域为天空" in sky


def test_site_render_requires_a_quote_and_reuses_the_saved_result(tmp_path, monkeypatch):
    from yhcpower_platform import site_visual_ai

    key = tmp_path / "fixture-ark.key"
    key.write_text("synthetic-ark-test-key")
    monkeypatch.setenv("YHCPOWER_AI_SETTINGS_FILE", str(tmp_path / "ai.json"))
    monkeypatch.setenv("YHCPOWER_SITE_RENDER_MODEL", site_visual_ai.SEEDREAM_RENDER_MODEL)
    monkeypatch.setenv("YHCPOWER_ARK_SITE_API_KEY_FILE", str(key))
    rule = BillingRule(revision=4, siteVisual=SiteVisualPrices(
        recognizeCacheHitCnyPerMillion="0.04", recognizeCacheMissCnyPerMillion="2",
        recognizeOutputCnyPerMillion="8", recognizeMaxPoints=80,
        renderModel=site_visual_ai.SEEDREAM_RENDER_MODEL, renderProviderCny="0.12",
    ))
    replies = {}
    invocations = []

    class Wallet:
        async def site_rule(self):
            return rule

        async def begin_site(self, token, operation, consent, image, published, *, model):
            assert token == WEB_TOKEN and operation == "site-render" and model == site_visual_ai.SEEDREAM_RENDER_MODEL
            assert published == rule
            clean_image, devices, framing = image.splitlines()
            assert clean_image.startswith("data:image/png;base64,")
            assert json.loads(devices) == [{"kind": "inverter", "x": 68, "y": 64}]
            assert json.loads(framing) == {"view": "left", "background": "split", "horizonY": 58}
            return replies.get(consent.requestId, consent.requestId)

        async def finish_site(self, hold, calls, result):
            assert len(calls) == 1 and calls[0]["generatedImages"] == 1
            replies[hold] = {**result, "deductedPoints": 240}
            return replies[hold]

    async def subject(_request):
        return {"subject": {"user": {"userId": "synthetic-account"}}}

    async def render(key_value, image, receipt, *, scene_devices, view_context, extra):
        assert key_value == "synthetic-ark-test-key"
        assert view_context.horizonY == 58
        invocations.append([(device.kind, device.x, device.y) for device in scene_devices])
        receipt.update(attempted=True, generatedImages=1)
        return image

    monkeypatch.setattr(site_visual_ai, "render_seedream_image", render)
    access = SimpleNamespace(require_platform_subject=subject, require_platform_administrator=subject)
    repository = SimpleNamespace(live_wallet=Wallet(), simulate_local=False)
    app = FastAPI()
    settings = Settings(environment="dev", version_manifest_path=tmp_path / "version.json")
    app.include_router(ai_models.create_ai_router(settings, access, None, repository))

    async def run():
        headers = {ACCOUNT_TOKEN_HEADER: WEB_TOKEN}
        body = {"image": image_url()}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            status = (await client.get(ROOT + "/site-visual-status", headers=headers)).json()
            assert status["renderDestination"] == site_visual_ai.SEEDREAM_DESTINATION
            assert status["renderSceneDevices"] is True
            assert status["renderViewContext"] is True
            assert status["billing"]["renderMaxPoints"] == 240
            path = ROOT + "/site-render"
            assert (await client.post(path, headers=headers, json=body)).json()["detail"] == "AI_SITE_QUOTE_REQUIRED"
            assert not invocations
            body["billing"] = {"requestId": str(uuid4()), "ruleRevision": 4}
            body["sceneDevices"] = [{"kind": "inverter", "x": 68, "y": 64, "name": "private name"}]
            assert (await client.post(path, headers=headers, json=body)).status_code == 422
            assert not invocations
            body["sceneDevices"] = [{"kind": "inverter", "x": 68, "y": 64}]
            body["viewContext"] = {"view": "left", "background": "split", "horizonY": "58"}
            assert (await client.post(path, headers=headers, json=body)).status_code == 422
            assert not invocations
            body["viewContext"]["horizonY"] = 58
            first = await client.post(path, headers=headers, json=body)
            retry = await client.post(path, headers=headers, json=body)
            assert first.status_code == retry.status_code == 200
            assert first.json() == retry.json() and first.json()["deductedPoints"] == 240
            assert invocations == [[("inverter", 68, 64)]]

    asyncio.run(run())


def encode_image(image, format="PNG"):
    data = BytesIO()
    image.save(data, format)
    return f"data:image/{format.lower()};base64," + base64.b64encode(data.getvalue()).decode("ascii")


@pytest.fixture
def geometry_site(tmp_path, monkeypatch, request):
    from yhcpower_platform import site_visual_ai

    key = tmp_path / "ark.key"
    key.write_text("synthetic-ark-test-key")
    monkeypatch.setenv("YHCPOWER_AI_SETTINGS_FILE", str(tmp_path / "ai.json"))
    monkeypatch.setenv("YHCPOWER_SITE_RENDER_MODEL", site_visual_ai.SEEDREAM_RENDER_MODEL)
    monkeypatch.setenv("YHCPOWER_ARK_SITE_API_KEY_FILE", str(key))
    rule = BillingRule(revision=4, siteVisual=SiteVisualPrices(
        recognizeCacheHitCnyPerMillion="0.04", recognizeCacheMissCnyPerMillion="2",
        recognizeOutputCnyPerMillion="8", recognizeMaxPoints=80,
        renderModel=site_visual_ai.SEEDREAM_RENDER_MODEL, renderProviderCny="0.12",
    ))
    holds = {}
    replies = {}

    class Wallet:
        async def site_rule(self):
            return rule

        async def begin_site(self, token, operation, consent, input_data, published, *, model):
            assert token == WEB_TOKEN and operation == "site-render" and model == rule.siteVisual.renderModel
            assert published == rule and consent.ruleRevision == rule.revision
            request_id = consent.requestId
            existing = holds.setdefault(request_id, input_data)
            if existing != input_data:
                raise HTTPException(409, "AI_SITE_REQUEST_MISMATCH")
            return replies.get(request_id, request_id)

        async def finish_site(self, hold, calls, result):
            assert len(calls) == 1 and calls[0]["generatedImages"] == 1
            replies[hold] = {**result, "deductedPoints": 240}
            return replies[hold]

    async def subject(_request):
        return {"subject": {"user": {"userId": "synthetic-account"}}}

    access = SimpleNamespace(require_platform_subject=subject, require_platform_administrator=subject)
    repository = SimpleNamespace(live_wallet=Wallet(), simulate_local=False)
    app = FastAPI()
    environment = getattr(request, "param", "dev")
    online = {
        "database_url": "postgresql://synthetic/test",
        "product_wechat_official": True,
        "product_web_origin": "https://staging.example.com",
        "wechat_login_origin": "https://staging.example.com",
        "wechat_login_credentials_dir": tmp_path,
    } if environment == "staging" else {}
    settings = Settings(environment=environment, version_manifest_path=tmp_path / "version.json", **online)
    async def visual_settings():
        # The admin page chooses how the surroundings are drawn.
        return {"surroundings": "BLOCKS" if settings.environment == "staging" else "NONE", "extra": "天空用多云。"}

    app.include_router(ai_models.create_ai_router(settings, access, None, repository, visual_settings=visual_settings))
    return httpx.ASGITransport(app=app), holds, replies


def geometry_input():
    primary = Image.new("RGB", (120, 80), (140, 154, 173))
    regions = Image.new("L", primary.size, 160)
    paint = ImageDraw.Draw(primary)
    ids = ImageDraw.Draw(regions)
    for rect, region, color in (
        ((0, 44, 119, 79), 128, (106, 135, 95)),
        ((5, 48, 112, 72), 96, (136, 130, 115)),
        ((5, 48, 39, 60), 96, (49, 48, 41)),
        ((43, 30, 88, 47), 64, (154, 154, 146)),
        ((41, 19, 91, 29), 32, (147, 147, 143)),
        ((47, 22, 82, 23), 192, (35, 61, 91)),
        ((47, 26, 82, 27), 192, (35, 61, 91)),
        ((91, 48, 96, 55), 224, (212, 129, 65)),
        ((97, 48, 101, 55), 0, (65, 47, 32)),
    ):
        paint.rectangle(rect, fill=color)
        ids.rectangle(rect, fill=region)
    return primary, regions, {
        "image": encode_image(primary),
        "billing": {"requestId": str(uuid4()), "ruleRevision": 4},
        "viewContext": {"view": "left", "background": "split", "horizonY": 55},
        "framing": {"standardView": encode_image(Image.new("RGB", (80, 50), "blue"), "JPEG"),
                    "regions": encode_image(regions)},
    }


def test_seedream_prompt_explains_panel_directions_and_separate_roof_faces():
    from yhcpower_platform import site_visual_ai

    array = {"panelCount": 78, "widthM": 2, "depthM": 1.2, "tiltDeg": 12, "clearanceM": .65,
             "rack": "raised-tilt", "onRoof": True, "rows": 6, "columns": 13, "azimuthDeg": 180}
    facts = site_visual_ai.RenderSceneFacts.model_validate({
        "calibrated": True, "buildings": [{"widthM": 28, "depthM": 15, "eaveM": 8, "roof": "gable", "roofPitchDeg": 18}],
        "arrays": [{**array, "roofAspectDeg": 0}, {**array, "roofAspectDeg": 180}],
    })
    view = site_visual_ai.RenderViewContext(view="left", background="split", horizonY=88)
    prompt = site_visual_ai.seedream_model_description(facts, view)
    for phrase in ("双坡屋面、坡度18°", "北侧坡面", "南侧坡面", "6排×13列", "相对水平面倾斜12°",
                   "低边朝南", "最小竖向净空0.65米", "阵列在屋脊处断开", "可见的板边和支架"):
        assert phrase in prompt
    assert prompt.count("低边朝南") == 2


@pytest.mark.parametrize("geometry_site", ["staging"], indirect=True)
@pytest.mark.parametrize("use_photo", [False, True])
def test_staging_perspective_uses_approved_style_and_selected_photo(geometry_site, use_photo, monkeypatch):
    from yhcpower_platform import site_visual_ai

    transport, holds, replies = geometry_site
    _, _, body = geometry_input()
    body["viewContext"] = {"view": "angle", "background": "ground"}
    if use_photo:
        body["framing"]["photo"] = encode_image(Image.new("RGB", (90, 60), "green"), "JPEG")
    body["framing"]["sceneFacts"] = {"calibrated": True, "buildings": [{"widthM": 20, "depthM": 12, "eaveM": 6,
        "roof": "flat"}], "arrays": []}
    image_out = Image.new("RGB", (120, 80), "tan")
    calls = []

    def provider(request, *_):
        payload = json.loads(request.data)
        calls.append(payload)
        data = {"model": payload["model"], "data": [{"b64_json": encode_image(image_out, "JPEG").split(",")[1]}],
                "usage": {"generated_images": 1, "input_images": len(payload["image"])}}
        return json.dumps(data).encode(), "application/json", 200

    monkeypatch.setattr(site_visual_ai, "_provider_response", provider)

    async def run():
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            headers = {ACCOUNT_TOKEN_HEADER: WEB_TOKEN}
            path = ROOT + "/site-render"
            first = await client.post(path, headers=headers, json=body)
            assert first.status_code == 200, first.text
            retry = await client.post(path, headers=headers, json=body)
            assert retry.json() == first.json()
            return first.json()

    result = asyncio.run(run())
    assert len(calls) == len(holds) == len(replies) == 1
    payload, = calls
    assert payload["model"] == site_visual_ai.SEEDREAM_RENDER_MODEL
    assert len(payload["image"]) == (3 if use_photo else 2)
    with Image.open(BytesIO(base64.b64decode(payload["image"][1].split(",")[1]))) as style:
        assert style.size == (2764, 1440)
    assert "淡蓝色半透明建筑示意体块" in payload["prompt"] and "20×12米" in payload["prompt"]
    assert payload["prompt"].endswith("天空用多云。")
    if use_photo:
        with Image.open(BytesIO(base64.b64decode(payload["image"][2].split(",")[1]))) as photo:
            assert photo.size == (90, 60)
        assert "第三张" in payload["prompt"] and "外立面" in payload["prompt"]
    assert result["image"].startswith("data:image/jpeg;") and result["deductedPoints"] == 240


def test_geometry_render_uses_references_once_and_preserves_model_pixels(geometry_site, monkeypatch):
    from yhcpower_platform import site_visual_ai

    transport, holds, replies = geometry_site
    source, regions, body = geometry_input()
    body["framing"]["photo"] = encode_image(Image.new("RGB", (90, 60), "green"), "JPEG")
    facts = {"calibrated": True, "buildings": [{"widthM": 20, "depthM": 12, "eaveM": 6, "roof": "flat"}],
             "arrays": [{"panelCount": 81, "widthM": 2, "depthM": 1.2, "tiltDeg": 0, "clearanceM": .12,
                         "rack": "low-profile", "onRoof": True, "rows": 9, "columns": 9}]}
    body["framing"]["sceneFacts"] = facts
    swatches = Image.new("RGB", (360, 240))
    draw = ImageDraw.Draw(swatches)
    for index, color in enumerate(("tan", "silver", "gray", "green", "skyblue", "peachpuff")):
        x, y = index % 3 * 120, index // 3 * 120
        draw.rectangle((x, y, x + 119, y + 119), fill=color)
    # The provider can return recognizable shapes even when instructed to produce flat material panels.
    draw.polygon(((8, 97), (57, 21), (93, 67), (93, 103)), fill="red")
    draw.rectangle((172, 25, 216, 73), fill="black")
    calls = []

    def provider(request, *_):
        payload = json.loads(request.data)
        calls.append(payload)
        result = {"model": payload["model"], "data": [{"b64_json": encode_image(swatches, "JPEG").split(",")[1],
                                                      "output_format": "jpeg"}],
                  "usage": {"generated_images": 1, "input_images": 3}}
        return json.dumps(result).encode(), "application/json", 200

    monkeypatch.setattr(site_visual_ai, "_provider_response", provider)

    async def run():
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            headers = {ACCOUNT_TOKEN_HEADER: WEB_TOKEN}
            status = await client.get(ROOT + "/site-visual-status", headers=headers)
            assert status.json().get("renderGeometryReferences") is True
            assert status.json().get("renderSceneFacts") is True
            path = ROOT + "/site-render"
            first = await client.post(path, headers=headers, json=body)
            assert first.status_code == 200, first.text
            body["framing"]["regions"] = encode_image(regions.convert("RGBA"))
            retry = await client.post(path, headers=headers, json=body)
            assert retry.json() == first.json() and first.json()["deductedPoints"] == 240
            facts["arrays"][0]["clearanceM"] = 1.2
            mismatched = await client.post(path, headers=headers, json=body)
            assert mismatched.status_code == 409 and mismatched.json()["detail"] == "AI_SITE_REQUEST_MISMATCH"
            facts["arrays"][0]["clearanceM"] = .12
            changed = regions.copy()
            changed.putpixel((0, 0), 0)
            body["framing"]["regions"] = encode_image(changed)
            mismatched = await client.post(path, headers=headers, json=body)
            assert mismatched.status_code == 409 and mismatched.json()["detail"] == "AI_SITE_REQUEST_MISMATCH"
            body["framing"]["regions"] = encode_image(regions)
            for name in ("photo", "standardView"):
                previous = body["framing"][name]
                body["framing"][name] = encode_image(Image.new("RGB", (90, 60), "orange"), "JPEG")
                mismatched = await client.post(path, headers=headers, json=body)
                assert mismatched.json()["detail"] == "AI_SITE_REQUEST_MISMATCH"
                body["framing"][name] = previous
            return first.json()["image"]

    artifact = asyncio.run(run())
    assert len(calls) == len(holds) == len(replies) == 1
    payload, = calls
    assert isinstance(payload["image"], list) and len(payload["image"]) == 3
    assert payload["watermark"] is True and "3列" in payload["prompt"] and "2行" in payload["prompt"]
    for fragment in ("20×12米", "檐高6米", "9排×9列", "81块", "0.12米", "左侧立面", "55%"):
        assert fragment in payload["prompt"]
    reference_sizes = [(120, 80), (80, 50), (90, 60)]
    for transmitted, size in zip(payload["image"], reference_sizes, strict=True):
        with Image.open(BytesIO(base64.b64decode(transmitted.split(",")[1]))) as reference:
            assert reference.size == size
    with Image.open(BytesIO(base64.b64decode(artifact.split(",")[1]))) as output:
        assert output.size == source.size and output.format == "PNG"
        assert "Seedream" in output.info["Description"]
        roof_by_source = []
        changed_count = 0
        for y in range(source.height):
            for x in range(source.width):
                before, after = source.getpixel((x, y)), output.getpixel((x, y))
                region = regions.getpixel((x, y))
                if region in {0, 192, 224}:
                    assert before == after
                elif region == 32:
                    roof_by_source.append(after)
                    changed_count += before != after
        assert changed_count > 200
        # Fine grain is bounded on a uniform roof, even when the input swatch contains a false gable.
        for channel in zip(*roof_by_source, strict=True):
            assert max(channel) - min(channel) <= 10
        assert sum(output.getpixel((20, 54))) < sum(output.getpixel((65, 54))) / 2
        assert output.getpixel((2, 43)) != output.getpixel((2, 44))


def test_geometry_render_samples_directional_material_microtexture():
    from yhcpower_platform.site_visual_materials import compose_materials

    source = Image.new("RGB", (96, 96), (172, 172, 172))
    roof = Image.new("L", source.size, 32)
    swatches = Image.new("RGB", (360, 240), (172, 172, 172))
    draw = ImageDraw.Draw(swatches)
    for y in range(0, 120, 2):
        draw.line((0, y, 119, y), fill=(156, 156, 156))

    with Image.open(BytesIO(compose_materials(source, roof, swatches))) as result:
        horizontal = vertical = 0
        for y in range(1, 96):
            for x in range(1, 96):
                pixel = result.getpixel((x, y))[0]
                horizontal += abs(pixel - result.getpixel((x - 1, y))[0])
                vertical += abs(pixel - result.getpixel((x, y - 1))[0])
        assert vertical > 2 * horizontal > 0


def test_geometry_render_rejects_unsafe_inputs_before_wallet_or_provider(geometry_site, monkeypatch):
    from yhcpower_platform import site_visual_ai

    transport, holds, _ = geometry_site
    source, regions, body = geometry_input()

    def unexpected(*_):
        pytest.fail("invalid geometry input reached the provider")

    monkeypatch.setattr(site_visual_ai, "_provider_response", unexpected)
    invalid_colour = regions.convert("RGB")
    invalid_colour.putpixel((4, 4), (160, 160, 159))
    invalid_alpha = regions.convert("RGBA")
    invalid_alpha.putpixel((4, 4), (160, 160, 160, 0))
    invalid_class = regions.copy()
    invalid_class.putpixel((4, 4), 159)
    bad_framing = (
        ({"standardView": "https://private.invalid/image.jpg"}, 415),
        ({"photo": "data:image/jpeg;base64,malformed!"}, 415),
        ({"regions": encode_image(regions, "JPEG")}, 415),
        ({"regions": image_url(b"broken")}, 415),
        ({"regions": encode_image(invalid_colour)}, 422),
        ({"regions": encode_image(invalid_alpha)}, 422),
        ({"regions": encode_image(invalid_class)}, 422),
        ({"regions": encode_image(Image.new("L", (121, 80), 160))}, 422),
        ({"regions": encode_image(Image.new("L", source.size, 192))}, 422),
        ({"regions": "data:image/png;base64," + "A" * (730 * 1024)}, 413),
        ({"standardView": encode_image(Image.new("RGB", (2050, 2050), "blue"))}, 413),
        ({"photo": "data:image/jpeg;base64," + "A" * (8 * 1024 * 1024)}, 413),
        ({"instruction": "untrusted field"}, 422),
    )

    async def run():
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            headers = {ACCOUNT_TOKEN_HEADER: WEB_TOKEN}
            for fields, status in bad_framing:
                result = await client.post(ROOT + "/site-render", headers=headers, json={
                    **body, "framing": {**body["framing"], **fields},
                })
                assert result.status_code == status, result.text

    asyncio.run(run())
    assert not holds


def test_provider_adapters_verify_live_metadata_and_fetch_only_documented_image_results(monkeypatch):
    from yhcpower_platform import site_visual_ai

    response_host = "https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com"
    calls = []
    output = BytesIO()
    metadata = Image.Exif()
    metadata[270] = "synthetic JPEG metadata"
    Image.new("RGB", (16, 8), "green").save(output, "JPEG", exif=metadata)
    provider_jpeg = output.getvalue()

    def response(request, *_):
        calls.append(request)
        if request.full_url == "https://api.deepseek.com/models":
            return json.dumps({"data": [{
                "id": "deepseek-flash", "owned_by": "deepseek", "input_modalities": ["text", "image"],
            }]}).encode(), "application/json", 200
        if request.full_url in {
            "https://synthetic-test.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation",
            "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation",
        }:
            payload = json.loads(request.data)
            assert payload["model"] == site_visual_ai.APPROVED_RENDER_MODEL
            assert payload["parameters"] == {"n": 1, "prompt_extend": False}
            assert "https://" not in payload["input"]["messages"][0]["content"][0]["image"]
            return json.dumps({"output": {"choices": [{
                "finish_reason": "stop", "message": {"content": [{"image": response_host + "/picture.jpg?test=1"}]},
            }]}}).encode(), "application/json", 200
        assert request.full_url == response_host + "/picture.jpg?test=1"
        assert request.get_header("Authorization") is None
        return provider_jpeg, "image/jpeg", 200

    monkeypatch.setattr(site_visual_ai, "_provider_response", response)
    assert site_visual_ai.deepseek_supports_images("synthetic-test-credential", "deepseek-flash")
    assert not site_visual_ai.deepseek_supports_images("synthetic-test-credential", "deepseek-v4-pro")
    result = asyncio.run(site_visual_ai.render_qwen_image(
        "synthetic-test", "synthetic-test-credential", site_visual_ai.APPROVED_RENDER_MODEL, image_url(),
    ))
    assert result.startswith("data:image/jpeg;base64,")
    assert b"synthetic JPEG metadata" not in base64.b64decode(result.split(",")[1])
    assert len(calls) == 4
    response_host = "https://dashscope-a717.oss-accelerate.aliyuncs.com"
    result = asyncio.run(site_visual_ai.render_qwen_image(
        "", "synthetic-test-credential", site_visual_ai.APPROVED_RENDER_MODEL, image_url(),
    ))
    assert result.startswith("data:image/jpeg;base64,")
    assert calls[4].full_url.startswith("https://dashscope.aliyuncs.com/")
    assert len(calls) == 6
    response_host = "https://another-project.example"
    with pytest.raises(HTTPException, match="AI_SITE_RENDER_FAILED"):
        asyncio.run(site_visual_ai.render_qwen_image(
            "synthetic-test", "synthetic-test-credential", site_visual_ai.APPROVED_RENDER_MODEL, image_url(),
        ))
    assert len(calls) == 7


def test_h5_visual_ai_requires_the_active_same_origin_cookie(tmp_path, monkeypatch):
    from yhcpower_platform import site_visual_ai

    tmp_path.chmod(0o700)
    path = tmp_path / "ai.json"
    path.write_text(json.dumps({"chatEnabled": True, "deepseek": {"apiKey": "synthetic-deepseek-key"}}))
    path.chmod(0o600)
    monkeypatch.setenv("YHCPOWER_AI_SETTINGS_FILE", str(path))
    monkeypatch.setattr(site_visual_ai, "deepseek_supports_images", lambda *_: True)

    async def complete(*_):
        return json.dumps(OBSERVATION)

    monkeypatch.setattr(ai_models, "complete", complete)
    client, accounts, _ = client_for(tmp_path)
    route = ROOT + "/site-recognize"
    render_route = ROOT + "/site-render"
    body = {"view": "top", "image": image_url()}
    origin = {"Origin": WEB}
    assert client.get(ROOT + "/site-visual-status").status_code == 401
    assert client.post(route, headers=origin, json=body).status_code == 401
    assert client.post(render_route, headers=origin, json={"image": image_url()}).status_code == 401
    assert client.post(WEB_LOGIN + "/start", headers=origin).status_code == 200
    assert client.post(WEB_LOGIN + "/poll", headers=origin).status_code == 200
    assert client.get(ROOT + "/site-visual-status").json() == {
        "recognizeDestination": "DeepSeek", "renderDestination": None,
    }
    for extra in ({"Origin": "https://other.invalid"}, {"Authorization": f"Bearer {WEB_TOKEN}"},
                  {"x-yhc-consumption-session": WEB_TOKEN}):
        assert client.post(route, headers={**origin, **extra}, json=body).status_code == 403
        assert client.post(render_route, headers={**origin, **extra}, json={"image": image_url()}).status_code == 403
    accepted = client.post(route, headers=origin, json=body)
    assert accepted.json()["status"] == "candidate"
    assert accepted.headers["Cache-Control"] == "no-store"
    assert client.post(render_route, headers=origin, json={"image": image_url()}).json() == {
        "detail": "AI_SITE_RENDER_UNAVAILABLE",
    }
    accounts.sessions.clear()
    assert client.post(route, headers=origin, json=body).status_code == 401


def test_kind_floors_and_colours_choose_the_common_model():
    from yhcpower_platform.site_visual_ai import normalize_observation

    observed = json.loads(json.dumps(OBSERVATION))
    asset = observed["assets"][0]
    asset.update(category="apartment", roof="flat", floors=11, roofColor="#A0A0A0", wallColor=None)
    building = normalize_observation(json.dumps(observed), 320, 180)["sceneVision"]["assets"][0]
    assert building["name"] == "住宅楼"
    assert building["profile"] == {"category": "office", "style": "apartment", "roof": "flat", "floors": 11,
                                   "colors": {"roof": "#a0a0a0"}}
    asset.update(category="warehouse", roof="gable")
    building = normalize_observation(json.dumps(observed), 320, 180)["sceneVision"]["assets"][0]
    assert building["profile"] == {"category": "factory", "style": "warehouse", "roof": "gable", "colors": {"roof": "#a0a0a0"}}
