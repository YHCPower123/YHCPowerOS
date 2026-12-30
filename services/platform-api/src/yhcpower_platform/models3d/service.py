from __future__ import annotations

import asyncio
from base64 import b64encode
from pathlib import Path
import time

from ..calculation_rules.models import CalculationRuleError
from ..data_supply.content import supplied
from .files import ModelFileError, check, check_model, check_thumb, file_id
from .models import MODELS, SCENES_KEY, TWINS, VISUAL, defaults

INTERIORS = Path(__file__).with_name("interior")


class Models3dService:
    """Reads what the pages of "3D管理" published, and keeps the files that belong to it."""
    def __init__(self, rules, repository, *, now=time.monotonic, keep_seconds=5):
        self.rules, self.repository = rules, repository
        self.now, self.keep_seconds, self.cached = now, keep_seconds, None

    async def published(self) -> dict:
        if self.cached is None or self.now() - self.cached[0] > self.keep_seconds:
            contents, revisions = {}, []
            for key, fallback in defaults().items():
                row = await self.rules.state("CN", key)
                contents[key] = row["published"] if row and row["published"] else fallback
                revisions.append(row["publishedRevision"] or 0 if row else 0)
            self.cached = self.now(), {"contractVersion": "1.0.0", "revision": ".".join(map(str, revisions)),
                                       "models": contents[MODELS]["models"], "scenes": contents[SCENES_KEY]["scenes"],
                                       "visual": contents[VISUAL], "twins": contents[TWINS]["twins"]}
        return self.cached[1]

    async def current(self) -> dict:
        """For everybody. The wording that is added to the AI request stays on the server."""
        answer = await self.published()
        return {**answer, "visual": {key: value for key, value in answer["visual"].items() if key != "extra"}}

    async def visual(self) -> dict:
        try:
            return (await self.published())["visual"]
        except CalculationRuleError:
            return defaults()[VISUAL]

    async def scene_names(self) -> dict[str, str]:
        """The scenes that are shown, with their names."""
        return {item["id"]: item["name"] for item in (await self.published())["scenes"] if not item["hidden"]}

    async def keep(self, data: bytes, actor: str) -> dict:
        await asyncio.to_thread(check, data)
        name = file_id(data)
        await self.repository.keep(name, data, actor)
        return {"file": name, "bytes": len(data)}

    async def file(self, name: str) -> bytes:
        data = await self.repository.file(name)
        if data is None:
            raise ModelFileError("MODEL_3D_NOT_FOUND", 404)
        return data

    async def check_files(self, content: dict) -> None:
        """A draft may only name files that were uploaded."""
        files = {item[key] for item in content["models"] for key in ("file", "thumb") if item.get(key)}
        if files and await self.repository.missing(sorted(files)):
            raise CalculationRuleError("CALCULATION_RULE_INVALID:有模型文件没有上传成功，请重新上传", 422)

    async def interior_file(self, name: str) -> bytes:
        try:
            return await asyncio.to_thread(supplied("interior", f"{name}.glbz", INTERIORS).read_bytes)
        except OSError:
            raise ModelFileError("MODEL_3D_NOT_FOUND", 404) from None

    async def interior(self, name: str) -> dict:
        return {"contentBase64": b64encode(await self.interior_file(name)).decode("ascii")}

    async def own(self, owner: str) -> dict:
        return {"items": await self.repository.own(owner)}

    async def own_file(self, owner: str, model: str) -> dict:
        data = await self.repository.own_file(owner, model)
        if data is None:
            raise ModelFileError("MODEL_3D_NOT_FOUND", 404)
        return {"contentBase64": b64encode(data).decode("ascii")}

    async def save_own(self, owner: str, model: str, body) -> dict:
        new = None
        if body.file is not None:
            data, thumb = body.file.model, body.file.thumb
            await asyncio.to_thread(check_model, data)
            check_thumb(thumb)
            new = file_id(data), data, thumb, body.file.size, body.file.floor
        saved = await self.repository.save_own(owner, model, body.name, sorted(set(body.products)), new)
        if saved is None:
            raise ModelFileError("MODEL_3D_NOT_FOUND", 404)
        return saved

    async def remove_own(self, owner: str, model: str) -> None:
        await self.repository.remove_own(owner, model)

    async def own_twins(self, owner: str) -> dict:
        return {"items": await self.repository.own_twins(owner)}

    async def save_twin(self, owner: str, twin: str, body) -> dict:
        return await self.repository.save_twin(owner, twin, body.name, body.site, sorted(set(body.projects)), body.units)

    async def remove_twin(self, owner: str, twin: str) -> None:
        await self.repository.remove_twin(owner, twin)

    async def user_twins(self) -> dict:
        return {"items": await self.repository.user_twins()}
