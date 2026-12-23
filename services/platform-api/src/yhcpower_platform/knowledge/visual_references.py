"""Versioned links from reviewed knowledge articles to DOT V62 teaching assets."""
from typing import Literal, TypedDict


class VisualReference(TypedDict):
    articleId: str
    articleVersion: int
    assetId: str
    assetVersion: Literal["V62"]
    label: str
    path: str


SCENES = {
    "typical-house": ("户用屋顶光伏", "typical-scenes.html?scene=house"),
    "typical-house-storage": ("户用光储", "typical-scenes.html?scene=house-storage"),
    "commercial-lv": ("工商业屋顶光伏", "typical-scenes.html?scene=roof"),
    "storage-ci-cabinet": ("工商业储能", "typical-scenes.html?scene=ci-storage"),
    "charge-depot": ("光储充电站", "typical-scenes.html?scene=charge"),
    "pv-assets": ("集中式光伏电站", "typical-scenes.html?scene=field"),
    "storage-flow": ("集中式储能电站", "typical-scenes.html?scene=big-storage"),
    "wind-farm": ("风电场", "typical-scenes.html?scene=wind"),
    "microgrid-grid-pv-storage-ev": ("光储充微电网", "typical-scenes.html?scene=grid-solar"),
    "microgrid-grid-wind-pv-storage": ("风光储微电网", "typical-scenes.html?scene=grid-wind"),
    "typical-island": ("离网微电网（海岛）", "typical-scenes.html?scene=island"),
    "microgrid-grid-wind-pv-storage-ev": ("智能微电网", "typical-scenes.html?scene=smart"),
    "ci-cabinet-interior": ("储能柜内部", "typical-scenes.html?scene=cabinet"),
    "ev-vehicle-dc": ("充电桩和汽车", "typical-scenes.html?scene=charging"),
    "wind-exterior": ("风机结构", "typical-scenes.html?scene=turbine"),
    "pv-grid-guide": ("光伏怎么并网", "typical-scenes.html?scene=connect"),
}

_ARTICLE_ASSETS = {
    ("SG-SERIES-PV", 2): ("commercial-lv", "pv-assets"),
    ("PV-ARTICLE-20", 1): ("commercial-lv", "pv-assets"),
    ("KB-PV-CHECK", 1): ("commercial-lv",),
    ("KB-PV-SIZING", 1): ("pv-assets", "commercial-lv"),
    ("SG-SERIES-STORAGE", 2): ("storage-ci-cabinet", "ci-cabinet-interior", "storage-flow"),
    ("KB-ES-DURATION", 1): ("ci-cabinet-interior", "storage-flow"),
    ("SG-SERIES-CHARGE", 2): ("charge-depot", "ev-vehicle-dc", "microgrid-grid-pv-storage-ev"),
    ("KB-EV-SITE", 1): ("charge-depot",),
    ("KB-EV-SIZING", 1): ("charge-depot", "ev-vehicle-dc"),
    ("KB-EV-COMBO", 1): ("microgrid-grid-pv-storage-ev",),
    ("SG-SERIES-WIND", 2): ("wind-farm", "wind-exterior"),
    ("KB-WIND-COMBO", 1): ("microgrid-grid-wind-pv-storage",),
    ("KB-PARK-ASSETS", 1): ("microgrid-grid-wind-pv-storage-ev",),
    ("KN-05-0009", 1): ("pv-grid-guide", "commercial-lv"),
}

_VISUAL_TOPIC_TERMS = {
    ("SG-SERIES-PV", 2): (("装机功率", "装机容量"), ("发电量",)),
}


def visual_topic_matches(article_id: str, article_version: int, question: str) -> bool:
    terms = _VISUAL_TOPIC_TERMS.get((article_id, article_version))
    return bool(terms and all(any(term in question for term in group) for group in terms))


def visual_references(article_id: str, article_version: int, assets=None, names=None) -> list[VisualReference]:
    """`names` are the scenes the admin shows, with the names chosen there; without them every scene shows."""
    references: list[VisualReference] = []
    for asset_id in assets if assets is not None else _ARTICLE_ASSETS.get((article_id, article_version), ()):
        if asset_id not in SCENES or (names is not None and asset_id not in names):
            continue
        label, entry = SCENES[asset_id]
        references.append({
            "articleId": article_id, "articleVersion": article_version,
            "assetId": asset_id, "assetVersion": "V62", "label": label if names is None else names[asset_id], "path": f"/visual-v62/{entry}",
        })
    return references
