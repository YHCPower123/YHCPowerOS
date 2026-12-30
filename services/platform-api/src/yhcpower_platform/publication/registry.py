"""The one list of everything the admin publishes and clients use.

A new kind of content is added here once; the admin page "发布与同步", the change counters that
desktop and web ask for, and the tests all read this list. `kinds` are the names the database
counts under (see migration 000143): catalog categories, or the fixed names of other content.
"""
from __future__ import annotations

from dataclasses import dataclass

# How a client gets the content.
COPY = "COPY"   # keeps its own copy for offline work and replaces it after a publication
LIVE = "LIVE"   # reads the published content when it is needed


@dataclass(frozen=True)
class Content:
    key: str
    title: str
    group: str
    pages: tuple[str, ...]          # admin pages that maintain it; the first one is where the list links to
    kinds: tuple[str, ...]
    delivery: str = COPY


CONTENTS: tuple[Content, ...] = (
    Content("regions", "行政区与电网", "基础数据", ("regions",),
            ("ADMIN_REGION", "PRICE_AREA", "GRID_AREA", "REGION_PRICE_AREA_BINDING")),
    Content("tou", "分时时段", "基础数据", ("tou",), ("TOU_PLAN",)),
    Content("proxy-tariffs", "代理购电价", "基础数据", ("proxy-tariffs",), ("PROXY_TARIFF",)),
    Content("residential", "居民电价", "基础数据", ("residential",), ("RETAIL_TOU_TARIFF",)),
    Content("spot", "实时电价", "基础数据", ("spot",), ("REALTIME_TARIFF",)),
    Content("weather", "风光资源", "基础数据", ("weather",), ("WEATHER_RESOURCE",)),
    Content("mechanism-prices", "机制电价", "基础数据", ("grid-prices",), ("MECHANISM_PRICE",)),
    Content("market-references", "上网参考价与碳价", "基础数据", ("grid-prices",), ("ESG_MARKET_REFERENCE",)),
    Content("energy-map", "新能源地图", "新能源地图", ("map-release",), ("ENERGY_MAP",), LIVE),
    Content("carbon", "碳排放因子", "基础数据", ("carbon",), ("PROVINCE_CARBON_REFERENCE",), LIVE),
    Content("storage-revenue", "储能收益参考", "基础数据", ("carbon",), ("STORAGE_REVENUE_REFERENCE",), LIVE),
    Content("rules", "测算规则", "测算规则与参数", ("rule-capacity", "region-rule", "rule-measures", "rule-month-energy"),
            ("CALCULATION_RULE",)),
    Content("month-price-rule", "单月电价推全年", "测算规则与参数", ("rule-month-price",), ("PROXY_TARIFF_RULE",)),
    Content("load", "排班与负荷", "测算规则与参数", ("load",), ("LOAD_POLICY",)),
    Content("params-pv", "光伏参数", "测算规则与参数", ("params-pv",), ("PV_FORMAL_DEFAULTS",)),
    Content("params-cable", "线损参数", "测算规则与参数", ("params-cable",), ("CABLE_LOSS_PROFILE",)),
    Content("params-coupled", "组合项目参数", "测算规则与参数", ("params-coupled",), ("COUPLED_SIMULATION_PROFILE",)),
    Content("params-models", "储能、风电、充电桩和柴油发电参数", "测算规则与参数",
            ("params-storage", "params-wind", "params-charging", "params-diesel"),
            ("SIMULATION_PREVIEW_DEFAULTS", "STORAGE_THRESHOLD")),
    Content("finance", "财务税率", "测算规则与参数", ("finance",), ("FINANCIAL_CALCULATION_PLUGIN",)),
    Content("optimization", "寻优与敏感性", "测算规则与参数", ("optimization",), ("OPTIMIZATION_ANALYSIS_PLUGIN",)),
    Content("products", "产品", "产品与场景", ("products",), ("PRODUCT",)),
    Content("scenes", "应用场景", "产品与场景", ("scenes",), ("PRODUCT_SCENE",)),
    Content("scene-products", "场景产品匹配", "产品与场景", ("scene-products",), ("SCENE_METHOD",)),
    Content("models-3d", "3D 模型、场景、孪生图和效果图", "产品与场景", ("models-3d", "scenes-3d", "twins-3d", "visual-3d"), ("MODELS_3D",)),
    Content("wind-turbines", "风机与风资源参数", "产品与场景", ("products",), ("WIND_PARAMETER",)),
    Content("device-templates", "设备类型和模板", "能碳管理", ("device-templates",), ("DEVICE_TEMPLATES",)),
    Content("proposals", "方案模板与企业信息", "方案与知识", ("proposal-templates", "companies"), ("PROPOSAL_CATALOG",), LIVE),
    Content("knowledge", "知识库", "方案与知识", ("knowledge",), ("KNOWLEDGE",)),
    Content("recognition", "资料识别规则", "方案与知识", ("recognition",), ("DATA_RECOGNITION_PLUGIN",)),
    Content("account-access", "用户权限与云端项目", "用户与运营", ("account-access",), ("ACCOUNT_ACCESS",), LIVE),
    Content("notices", "首页与公告", "用户与运营", ("notices",), ("HOME_INFO", "LOGIN_ANNOUNCEMENT", "PLATFORM_CONTACT"), LIVE),
)

KINDS: frozenset[str] = frozenset(kind for content in CONTENTS for kind in content.kinds)
