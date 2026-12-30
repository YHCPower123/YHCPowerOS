"""What the admin page group "3D管理" publishes: the model library, the scenes, the settings of AI renderings
and the example twins.

The library itself ships with the applications (`apps/desktop/frontend/public/models3d/library.json`).
Only what differs from it is published here, so a client that has never been online still has every model.
"""
from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StringConstraints, model_validator

from ..knowledge.visual_references import SCENES

MODELS, SCENES_KEY, VISUAL, TWINS = "MODELS_3D", "SCENES_3D", "VISUAL_3D", "TWINS_3D"
GROUPS = ("光伏组件", "逆变器", "储能", "风电", "充电", "柴油发电", "变配电", "电缆", "桥架", "辅材与施工",
          "建筑", "植物", "道路场地", "车辆", "场地配套", "其他")

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
ModelId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")]
ProductId = Annotated[str, StringConstraints(pattern=r"^[^\s\x00-\x1f]{1,160}$")]
FileId = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]
Metres = Annotated[float, Field(gt=0, le=500, allow_inf_nan=False)]
Size = Annotated[list[Metres], Field(min_length=3, max_length=3)]
Floor = Annotated[float, Field(ge=-500, le=500, allow_inf_nan=False)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ModelChange(Strict):
    """A changed model of the shipped library, or a new one, which then brings its own file."""
    id: ModelId
    name: Text | None = None
    group: Literal[GROUPS] | None = None
    products: Annotated[list[ProductId], Field(max_length=300)] | None = None
    hidden: StrictBool = False
    file: FileId | None = None
    thumb: FileId | None = None
    bytes: Annotated[StrictInt, Field(ge=1, le=16_000_000)] | None = None
    size: Size | None = None
    floor: Floor | None = None

    @model_validator(mode="after")
    def file_with_its_facts(self):
        facts = (self.thumb, self.bytes, self.size, self.floor)
        if any(fact is None for fact in facts) if self.file else any(fact is not None for fact in facts):
            raise ValueError(f"“{self.name or self.id}”的模型文件不完整，请重新上传")
        return self


class ModelLibraryRule(Strict):
    models: Annotated[list[ModelChange], Field(max_length=2000)]

    @model_validator(mode="after")
    def one_model_per_product(self):
        if len({item.id for item in self.models}) != len(self.models):
            raise ValueError("同一个模型出现了两次，请刷新后重试")
        used: dict[str, str] = {}
        for item in self.models:
            for product in (item.products or []) if not item.hidden else []:
                if product in used:
                    raise ValueError(f"产品 {product} 同时用了“{used[product]}”和“{item.name or item.id}”，只能选一个")
                used[product] = item.name or item.id
        return self


class SceneChange(Strict):
    id: Literal[tuple(SCENES)]
    name: Text
    hidden: StrictBool = False


class SceneRule(Strict):
    """Every scene in the order in which it is shown."""
    scenes: Annotated[list[SceneChange], Field(max_length=100)]

    @model_validator(mode="after")
    def once(self):
        if len({item.id for item in self.scenes}) != len(self.scenes):
            raise ValueError("同一个场景出现了两次，请刷新后重试")
        return self


class VisualRule(Strict):
    """Settings of the page AI效果图."""
    generate: StrictBool = True
    hour: Annotated[StrictInt, Field(ge=6, le=18)] = 10
    surroundings: Literal["NONE", "BLOCKS"] = "NONE"
    extra: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] = ""


# The sites that `visual-v62/twin-sites.js` draws, with how many devices of a kind have a place there.
TwinSite = Literal["factory", "park", "pv", "storage", "charger"]
ProjectId = Annotated[str, StringConstraints(pattern=r"^[^\s\x00-\x1f]{1,160}$")]


class TwinChange(Strict):
    """A digital twin that the platform keeps: which site it draws and for which projects it is shown."""
    id: ModelId
    name: Text
    site: TwinSite
    projects: Annotated[list[ProjectId], Field(max_length=100)] = []
    hidden: StrictBool = False


class TwinRule(Strict):
    twins: Annotated[list[TwinChange], Field(max_length=200)]

    @model_validator(mode="after")
    def one_twin_per_project(self):
        if len({item.id for item in self.twins}) != len(self.twins):
            raise ValueError("同一个孪生图出现了两次，请刷新后重试")
        used: dict[str, str] = {}
        for item in self.twins:
            for project in set(item.projects) if not item.hidden else ():
                if project in used:
                    raise ValueError(f"“{used[project]}”和“{item.name}”用在了同一个项目上，每个项目只能选一个")
                used[project] = item.name
        return self


SAMPLE = "sample:plant-"


def default_twins() -> dict:
    return {"twins": [
        {"id": "example-factory", "name": "光储充工厂", "site": "factory", "hidden": False, "projects": [SAMPLE + key for key in (
            "90a65aad47324fb9aa150d4938e1b529", "27b528982bae4815b4c9c4fc05f50469", "c5b87ce1a9604e0f8d3a6b7214f0e001")]},
        {"id": "example-park", "name": "制造业园区", "site": "park", "hidden": False, "projects": ["samples"]}]}


def default_scenes() -> dict:
    return {"scenes": [{"id": key, "name": name, "hidden": False} for key, (name, _) in SCENES.items()]}


def defaults() -> dict[str, dict]:
    """What the clients do before anything is published; migrations 000152 and 000181 publish the same."""
    return {MODELS: {"models": []}, SCENES_KEY: default_scenes(), VISUAL: VisualRule().model_dump(), TWINS: default_twins()}
