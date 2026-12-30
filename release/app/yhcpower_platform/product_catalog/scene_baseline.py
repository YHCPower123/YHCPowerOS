"""Import product associations to existing business scene identities, not model presets."""
from __future__ import annotations

import copy
import hashlib
from pathlib import Path
import re

from .sources import SourceConflict


def read_scene_baseline(taxonomy, mapping):
    taxonomy, mapping = Path(taxonomy), Path(mapping)
    taxonomy_text, mapping_text = taxonomy.read_text(encoding="utf-8"), mapping.read_text(encoding="utf-8")
    taxonomy_rows, mapping_rows = _rows(taxonomy_text), _rows(mapping_text)
    scenes, strategies = {}, {}
    for line, cells in taxonomy_rows:
        identity = cells[0].strip("`")
        if not re.fullmatch(r"(?:PV|WIND|ESS|EVSE|DG)-[HCL]-[A-Z_]+", identity):
            continue
        if identity in scenes:
            raise SourceConflict("SCENE_REFERENCE_DUPLICATE: " + identity)
        scenes[identity] = {"sceneId": identity, "primaryClass": cells[1], "order": int(cells[2]),
                           "name": cells[3], "taxonomyLine": line}
    for line, cells in mapping_rows:
        identity = cells[0].strip("`")
        if not re.fullmatch(r"(?:PV|WIND|ESS|EVSE|DG)-[HCL]-[A-Z_]+", identity):
            continue
        if identity not in scenes:
            raise SourceConflict("SCENE_REFERENCE_NOT_FOUND: " + identity)
        if identity in strategies:
            raise SourceConflict("SCENE_STRATEGY_DUPLICATE: " + identity)
        strategies[identity] = {"expression": cells[2], "conditions": cells[3], "mappingLine": line}

    resolved = {}
    resolving = set()

    def resolve(identity):
        if identity in resolved:
            return copy.deepcopy(resolved[identity])
        if identity not in strategies:
            raise SourceConflict("SCENE_STRATEGY_REFERENCE_NOT_FOUND: " + identity)
        if identity in resolving:
            raise SourceConflict("SCENE_STRATEGY_CYCLE: " + identity)
        resolving.add(identity)
        expression = strategies[identity]["expression"]
        roles = {}
        manual = []
        if identity in _REUSE and _REUSE_CLAUSE[identity] in expression:
            for parent in _REUSE[identity]:
                inherited=resolve(parent)["roles"]
                roles.update({role:ids for role,ids in inherited.items()
                              if identity not in ('PV-H-PV_ESS_GRID','PV-C-OFFGRID') or role=='PV_MODULE'})
        for segment in expression.split("；"):
            ids = _product_ids(segment)
            if not ids:
                continue
            if identity == "WIND-L-OFFSHORE":
                manual.extend(ids)
                roles["WIND"] = []
                continue
            model = _MODEL[identity.split("-")[0]]
            if model != "PV":
                role = model
            elif "组件" in segment:
                role = "PV_MODULE"
            elif "1500/800" in segment:
                role = "PV_INVERTER_1500_800"
            elif "1600/1000" in segment:
                role = "PV_INVERTER_1600_1000"
            elif "逆变器" in segment:
                role = "PV_INVERTER"
            else:
                raise SourceConflict("SCENE_ROLE_NOT_EXPLICIT: " + identity)
            roles[role] = ids
        if not roles:
            raise SourceConflict("SCENE_STRATEGY_NOT_EXPLICIT: " + identity)
        resolving.remove(identity)
        resolved[identity] = {"roles": roles, "manualOnlyProductIds": manual}
        return copy.deepcopy(resolved[identity])

    result = []
    for identity, scene in scenes.items():
        source = strategies.get(identity)
        if source is None:
            raise SourceConflict("SCENE_STRATEGY_REFERENCE_NOT_FOUND: " + identity)
        result.append({**scene, **resolve(identity), "modelCode": _MODEL[identity.split("-")[0]],
            "taxonomyDocumentId": _metadata(taxonomy_text, "文档ID"),
            "taxonomyVersion": _metadata(taxonomy_text, "版本"),
            "taxonomySha256": hashlib.sha256(taxonomy.read_bytes()).hexdigest(),
            "mappingDocumentId": _metadata(mapping_text, "文档ID"),
            "mappingVersion": _metadata(mapping_text, "版本"),
            "mappingSha256": hashlib.sha256(mapping.read_bytes()).hexdigest(),
            "mappingLine": source["mappingLine"], "conditions": source["conditions"],
            "pluginReleaseId": None})
    return result


def _metadata(text, label):
    match = re.search(r">\s*" + label + r"：`([^`]+)`", text)
    if not match:
        raise SourceConflict("SCENE_SOURCE_METADATA_MISSING: " + label)
    return match[1]


def _rows(text):
    for line, value in enumerate(text.splitlines(), 1):
        if value.startswith("|"):
            cells = [part.strip() for part in re.split(r"(?<!\\)\|", value.strip().strip("|"))]
            if len(cells) == 5:
                yield line, cells


def _product_ids(expression):
    ids = []
    for content in re.findall(r"`([^`]+)`", expression):
        for identity in content.split(">"):
            identity = identity.strip()
            if not re.fullmatch(r"(?:PV-[SML]-\d+|INV-[A-Z]+-\d+|WT-[SML]-\d+|DG-\d+-[AB]|AC-B-001|DC-L-G-030|DC-F-H-120|FC-F-001|SC-A-001|[HCK]\d+)", identity):
                raise SourceConflict("SCENE_PRODUCT_ID_NOT_EXPLICIT: " + identity)
            identity = _STORAGE_IDS.get(identity, identity)
            for old, new in (("INV-HS-", "INV-HY-"), ("INV-HC-", "INV-OFF-"), ("INV-U-", "INV-G-")):
                if identity.startswith(old):
                    identity = new + identity[len(old):]
                    break
            if identity in ids:
                raise SourceConflict("SCENE_PRODUCT_DUPLICATE: " + identity)
            ids.append(identity)
    return ids


_MODEL = {"PV": "PV", "WIND": "WIND", "ESS": "STORAGE", "EVSE": "CHARGING", "DG": "DIESEL"}
_STORAGE_IDS = {"H03": "ESS-H-003", "H05": "ESS-H-005", "H10": "ESS-H-010", "H30": "ESS-H-030",
    "C233": "ESS-C-233", "C261": "ESS-C-261", "C522": "ESS-C-522", "K2032": "ESS-L-2032", "K5015": "ESS-L-5015"}
# These are explicit reuse statements from the approved map, import-only; no defaults or thresholds.
_REUSE = {
    "PV-H-PV_ESS_GRID": ("PV-H-GRID",), "PV-H-FLAT_ROOF": ("PV-H-SLOPED_ROOF",),
    "PV-H-CANOPY": ("PV-H-SLOPED_ROOF",), "PV-C-PV_ESS": ("PV-C-GENERAL", "ESS-C-GENERAL"),
    "PV-C-LARGE": ("PV-C-GENERAL",), "PV-C-OFFGRID": ("PV-C-GENERAL",),
    "PV-L-MOUNTAIN": ("PV-L-GROUND",), "PV-L-GREEN_DIRECT": ("PV-L-GROUND",),
    "PV-L-AGRIVOLTAIC": ("PV-L-GROUND",), "PV-L-FISHERY": ("PV-L-GROUND",),
    "WIND-L-PLAIN": ("WIND-L-MOUNTAIN",), "WIND-L-GOBI": ("WIND-L-MOUNTAIN",),
    "ESS-C-PV_CONSUMPTION": ("ESS-C-GENERAL",), "ESS-C-PARK_MICROGRID": ("ESS-C-GENERAL",),
    "ESS-C-TRANSFORMER_AREA": ("ESS-C-GENERAL",), "ESS-C-BACKUP": ("ESS-C-GENERAL",),
    "ESS-L-GENERATION_SIDE": ("ESS-L-GRID_SIDE",), "ESS-L-GRID_FORMING": ("ESS-L-GRID_SIDE",),
    "EVSE-H-COMMUNITY_SHARED": ("EVSE-H-HOME",), "EVSE-C-PARK_STATION": ("EVSE-C-FAST_STATION",),
    "EVSE-C-SERVICE_AREA_FAST": ("EVSE-C-FAST_STATION",), "EVSE-L-HEAVY_TRUCK_FLEET": ("EVSE-L-SUPERCHARGE",),
    "EVSE-L-SERVICE_AREA_SUPER": ("EVSE-L-SUPERCHARGE",),
    "DG-H-HOUSEHOLD_BACKUP": ("DG-H-RENEWABLE_BACKUP",), "DG-H-OFFGRID_PRIMARY": ("DG-H-RENEWABLE_BACKUP",),
}
# Bound to the actual approved source expression, not the scene ID alone.
_REUSE_CLAUSE = {
    'PV-H-PV_ESS_GRID':'组件同户用并网','PV-H-FLAT_ROOF':'同斜屋顶光伏','PV-H-CANOPY':'同斜屋顶光伏',
    'PV-C-PV_ESS':'光伏侧复用工商业组件、并网逆变器顺序；储能侧进入工商业储能策略',
    'PV-C-LARGE':'复用一般工商业光伏策略','PV-C-OFFGRID':'组件复用工商业组件顺序',
    **{key:'复用地面光伏电站策略' for key in ('PV-L-MOUNTAIN','PV-L-GREEN_DIRECT','PV-L-AGRIVOLTAIC','PV-L-FISHERY')},
    **{key:'同山地风电站产品顺序' for key in ('WIND-L-PLAIN','WIND-L-GOBI')},
    **{key:'复用工商业储能策略' for key in ('ESS-C-PV_CONSUMPTION','ESS-C-PARK_MICROGRID','ESS-C-TRANSFORMER_AREA','ESS-C-BACKUP')},
    **{key:'复用电网侧储能产品顺序' for key in ('ESS-L-GENERATION_SIDE','ESS-L-GRID_FORMING')},
    'EVSE-H-COMMUNITY_SHARED':'复用家用充电顺序',
    **{key:'复用快充站顺序' for key in ('EVSE-C-PARK_STATION','EVSE-C-SERVICE_AREA_FAST')},
    **{key:'复用超充站顺序' for key in ('EVSE-L-HEAVY_TRUCK_FLEET','EVSE-L-SERVICE_AREA_SUPER')},
    **{key:'复用户用柴油顺序' for key in ('DG-H-HOUSEHOLD_BACKUP','DG-H-OFFGRID_PRIMARY')},
}
