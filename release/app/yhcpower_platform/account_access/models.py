"""Who may use which module, and how many cloud projects each kind of user keeps.

One published rule (`ACCOUNT_ACCESS`, stored with the calculation rules) answers both questions.
A module added to a client is added here once; the admin page and the checks read this list.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictInt, model_validator

RULE_KEY = "ACCOUNT_ACCESS"
VISITOR, REGISTERED, OEM, TEAM_OEM = "VISITOR", "REGISTERED", "OEM", "TEAM_OEM"
TIERS = {VISITOR: "游客", REGISTERED: "注册用户", OEM: "OEM 用户", TEAM_OEM: "团队 OEM 用户"}
CLIENTS = {"desktop": "桌面端", "web": "网页端"}
# USE: open and work. VIEW: the page shows, working on it asks for what is missing. HIDE: no entry at all.
LEVELS = {"HIDE": 0, "VIEW": 1, "USE": 2}


@dataclass(frozen=True)
class Module:
    key: str
    title: str
    group: str
    sign_in: tuple[str, ...] = ()       # clients where the feature itself cannot run for a visitor
    display_on_web: bool = False        # the browser has no working version of this page


BOTH = ("desktop", "web")
MODULES: tuple[Module, ...] = (
    Module("ai-chat", "AI 对话", "工作台", BOTH),
    Module("library", "项目库", "工作台", ("web",)),
    Module("project", "项目测算", "工作台", ("web",)),
    Module("price-library", "电价库", "资料库"),
    Module("knowledge", "知识库", "资料库"),
    Module("products", "产品库", "资料库"),
    Module("energy-map", "电力地图", "资料库"),
    Module("project-hall", "项目大厅", "资料库"),
    Module("climate-resource", "气候资源数据", "资料库", display_on_web=True),
    Module("esg-basic-data", "碳排放及ESG基础数据", "资料库", display_on_web=True),
    Module("iot-operations", "能碳管理", "能碳管理", display_on_web=True),
    Module("coupling-workspace", "多模型耦合测算", "模拟测算", BOTH),
    Module("pv-simulation-tool", "光伏模拟仿真", "模拟测算", BOTH),
    Module("storage-simulation-tool", "储能模拟仿真", "模拟测算", BOTH),
    Module("wind-simulation-tool", "风电模拟仿真", "模拟测算", BOTH),
    Module("charging-simulation-tool", "充电桩模拟仿真", "模拟测算", BOTH),
    Module("diesel-simulation-tool", "柴油发电模拟仿真", "模拟测算", BOTH),
    Module("load-configuration", "负荷数据模拟", "模拟测算", display_on_web=True),
    Module("cable-loss", "线损模拟仿真", "模拟测算", display_on_web=True),
    Module("finance-tool", "财务测算", "方案与工具", display_on_web=True),
    Module("optimization-tool", "寻优&敏感性分析", "方案与工具", display_on_web=True),
    Module("scene-tools", "应用场景", "方案与工具", display_on_web=True),
    Module("rooftop-visual", "AI效果图", "方案与工具", display_on_web=True),
    Module("data-recognition", "负荷与电费单识别", "方案与工具", display_on_web=True),
    Module("ai-rules", "AI 问答规则", "方案与工具", display_on_web=True),
    Module("proposal-templates", "方案输出模板", "方案与工具", display_on_web=True),
    Module("proposal-companies", "企业信息及名片管理", "方案与工具", display_on_web=True),
)
MODULE_KEYS = tuple(module.key for module in MODULES)
# Hidden until the owner opens them: the map once it may be shown, the hall while it is a demonstration.
CLOSED_AT_FIRST = ("energy-map", "project-hall")
SIMULATIONS = tuple(module.key for module in MODULES if module.key.endswith("-simulation-tool")) + ("coupling-workspace",)

Level = Literal["USE", "VIEW", "HIDE"]
RuleId = Annotated[str, Field(strict=True, pattern=r"^[a-z][a-z0-9-]{0,39}$")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProjectTerms(Strict):
    projects: Annotated[StrictInt, Field(ge=0, le=10000)]
    keepDays: Annotated[StrictInt, Field(ge=1, le=365)] | None


class TierTerms(Strict):
    REGISTERED: ProjectTerms
    OEM: ProjectTerms
    TEAM_OEM: ProjectTerms


class TierLevels(Strict):
    VISITOR: Level
    REGISTERED: Level
    OEM: Level
    TEAM_OEM: Level

    @model_validator(mode="after")
    def ordered(self):
        value = {tier: LEVELS[getattr(self, tier)] for tier in TIERS}
        if not value[VISITOR] <= value[REGISTERED] <= min(value[OEM], value[TEAM_OEM]):
            raise ValueError("权限不能越高级越少：游客不能多于注册用户，注册用户不能多于 OEM 用户和团队 OEM 用户")
        return self


class AccessRule(Strict):
    key: RuleId
    name: Annotated[str, Field(strict=True, min_length=1, max_length=20)]
    levels: TierLevels


class ModuleRules(Strict):
    desktop: RuleId
    web: RuleId


class AddOn(Strict):
    """More cloud projects for OEM users, bought for one year at a time."""
    projects: Annotated[StrictInt, Field(ge=1, le=10000)]
    yearlyPriceFen: Annotated[StrictInt, Field(ge=1, le=10_000_000)]


class SpaceMb(Strict):
    REGISTERED: Annotated[StrictInt, Field(ge=1, le=10_000_000)]
    OEM: Annotated[StrictInt, Field(ge=1, le=10_000_000)]
    TEAM_OEM: Annotated[StrictInt, Field(ge=1, le=10_000_000)]


class SpaceAddOn(Strict):
    """More room for files, for every signed-in user, bought for one year at a time."""
    gb: Annotated[StrictInt, Field(ge=1, le=1000)]
    yearlyPriceFen: Annotated[StrictInt, Field(ge=1, le=10_000_000)]


class BuildFiles(Strict):
    """The photos and files of 工程记录 on the server. build_space_terms in the database has the same numbers for a rule without them."""
    fileMb: Annotated[StrictInt, Field(ge=1, le=20)]   # build_records/limits.py
    spaceMb: SpaceMb
    addOn: SpaceAddOn


BUILD_FILES = {"fileMb": 6, "spaceMb": {REGISTERED: 100, OEM: 1024, TEAM_OEM: 5120}, "addOn": {"gb": 10, "yearlyPriceFen": 9900}}


class AccountAccessRule(Strict):
    tiers: TierTerms
    addOn: AddOn = AddOn(projects=100, yearlyPriceFen=9900)  # versions before add-ons existed have none
    buildFiles: BuildFiles = BuildFiles.model_validate(BUILD_FILES)  # as above
    rules: Annotated[list[AccessRule], Field(min_length=1, max_length=20)]
    modules: dict[str, ModuleRules]

    @model_validator(mode="after")
    def complete(self):
        rules = {rule.key: rule for rule in self.rules}
        if len(rules) != len(self.rules) or len({rule.name.strip() for rule in self.rules}) != len(self.rules):
            raise ValueError("规则名称不能重复")
        if set(self.modules) != set(MODULE_KEYS):
            raise ValueError("每个模块都要选择规则")
        for module in MODULES:
            for client, client_name in CLIENTS.items():
                rule = rules.get(getattr(self.modules[module.key], client))
                if rule is None:
                    raise ValueError(f"“{module.title}”在{client_name}使用的规则已经删除，请重新选择")
                if client == "web" and module.display_on_web and "USE" in rule.levels.model_dump().values():
                    raise ValueError(f"“{module.title}”在网页端只能展示，不能选择“{rule.name}”")
                if client in module.sign_in and rule.levels.VISITOR == "USE":
                    raise ValueError(f"“{module.title}”在{client_name}需要登录后才能运行，不能选择“{rule.name}”")
        return self


def default_rule() -> dict:
    """What the clients did before this rule existed; migrations 000147, 000150, 000159, 000183 and 000186 publish it."""
    def rule(key, name, *levels):
        return {"key": key, "name": name, "levels": dict(zip(TIERS, levels))}
    return {
        "tiers": {REGISTERED: {"projects": 10, "keepDays": 15}, OEM: {"projects": 100, "keepDays": None},
                  TEAM_OEM: {"projects": 300, "keepDays": None}},
        "addOn": {"projects": 100, "yearlyPriceFen": 9900},
        "buildFiles": BUILD_FILES,   # not published by a migration
        "rules": [rule("everyone", "所有人可用", "USE", "USE", "USE", "USE"),
                  rule("signed-in", "登录后可用", "VIEW", "USE", "USE", "USE"),
                  rule("oem", "OEM 用户可用", "VIEW", "VIEW", "USE", "USE"),
                  rule("team-oem", "团队 OEM 用户可用", "VIEW", "VIEW", "VIEW", "USE"),
                  rule("display", "只展示页面", "VIEW", "VIEW", "VIEW", "VIEW"),
                  rule("hidden", "不显示", "HIDE", "HIDE", "HIDE", "HIDE")],
        "modules": {module.key: {
            "desktop": "signed-in" if "desktop" in module.sign_in else "everyone",
            "web": "display" if module.display_on_web else "signed-in" if "web" in module.sign_in else "everyone",
        } if module.key not in CLOSED_AT_FIRST else {"desktop": "hidden", "web": "hidden"}
            for module in MODULES},
    }
