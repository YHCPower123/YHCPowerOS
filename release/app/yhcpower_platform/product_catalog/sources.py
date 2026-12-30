"""Explicit one-time migration input. This is not a runtime catalog reader."""
from __future__ import annotations

import copy
from contextlib import closing
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re
import sqlite3

from .models import ProductDraft, ProductPrice


class SourceConflict(ValueError):
    def __init__(self, message, product_ids=()):
        super().__init__(message)
        self.product_ids = tuple(product_ids)


def to_product_draft(row):
    """Normalize explicit facts only. Unparsed qualifiers/ranges remain evidence."""
    category, subcategory = _CATEGORY_NAMES[row["category"]]
    fields = [field for group in row["groups"] for field in group["fields"]]
    identity = row["productId"]

    def scalar(labels, target_unit):
        values = {_exact_number(f["value"], f.get("unit"), target_unit) for f in fields
                  if f["label"] in labels and f.get("status") != "MISSING"}
        values.discard(None)
        if len(values) > 1:
            raise SourceConflict("SOURCE_SCALAR_CONFLICT: " + "/".join(labels), [identity])
        return next(iter(values)) if values else None

    parameters = {"kind": category}
    for key, labels, unit in _SCALAR_FIELDS.get(category, ()):
        parameters[key] = scalar(labels, unit)
    # Existing curated technical values retain precedence, never old model defaults.
    curated = {s["field"]: s for s in row.get("specifications", []) if s.get("value") is not None}
    curated_keys = {
        "PV_MODULE": {"ratedPowerWp": "ratedPowerWp"},
        "WIND": {"ratedPowerKw": "ratedPowerKw", "cutInSpeedMps": "cutInSpeedMps", "ratedSpeedMps": "ratedSpeedMps", "cutOutSpeedMps": "cutOutSpeedMps"},
        "STORAGE": {"ratedEnergyKwh": "ratedEnergyKwh"},
    }
    for old_key, target_key in curated_keys.get(category, {}).items():
        if old_key in curated:
            parameters[target_key] = curated[old_key]["value"]
    if category == "PV_INVERTER":
        conditions = []
        for field in fields:
            if field["label"] != "业务/额定功率(kW)" or field.get("status") == "MISSING":
                continue
            parts = str(field["value"]).split("；")
            matches = [re.fullmatch(r"\s*([\d.]+)[（(]([^）)]+)[）)]\s*", part) for part in parts]
            if matches and all(matches):
                conditions.extend({"powerKw": m[1], "condition": m[2]} for m in matches)
        if conditions:
            parameters["ratedPowerConditions"] = conditions
    basic = row["basic"]
    dimensions = {"text": basic.get("size", "")}
    for old_key, target_key in (("lengthMm", "lengthMm"), ("widthMm", "widthMm"), ("heightMm", "heightMm")):
        if old_key in curated:
            dimensions[target_key] = curated[old_key]["value"]
    # Generic three numbers do not identify orientation. Only explicit axes map.
    named_size = next((f for f in fields if f["label"] == "尺寸：宽×高×深(mm)"), None)
    if named_size:
        match = re.fullmatch(r"\s*([\d.]+)×([\d.]+)×([\d.]+)(?:\s*mm)?\s*", basic.get("size", ""))
        if match:
            dimensions.update(widthMm=match[1], heightMm=match[2], depthMm=match[3])
    weight_text = basic.get("weight", "")
    weight = {"text": weight_text, "kg": _exact_number(weight_text, None, "kg"),
              "kgPerMeter": _exact_number(weight_text, None, "kg/m")}
    old_price = row.get("price") or {}
    price = {key: value for key, value in old_price.items() if key in ProductPrice.model_fields}
    return ProductDraft.model_validate({"name": basic["name"], "category": category,
        "subcategory": subcategory, "brand": basic.get("brand", ""), "model": identity,
        "description": "", "dimensions": dimensions, "weight": weight,
        "parameters": parameters, "price": price})


_CATEGORY_NAMES = {
    "光伏组件": ("PV_MODULE", "MODULE"), "逆变器": ("PV_INVERTER", "INVERTER"),
    "风电机组": ("WIND", "TURBINE"), "储能系统": ("STORAGE", "SYSTEM"),
    "充电桩": ("CHARGING", "CHARGER"), "柴油发电机组": ("DIESEL", "GENERATOR"),
    "箱式变电站": ("TRANSFORMER", "BOX"), "汇流箱": ("MATERIAL", "COMBINER"),
    "电缆": ("MATERIAL", "CABLE"), "桥架": ("MATERIAL", "TRAY"),
    "辅材": ("MATERIAL", "ACCESSORY"), "支架导轨": ("MATERIAL", "RAIL"),
    "一次屏柜": ("MATERIAL", "PRIMARY_CABINET"), "二次屏柜": ("MATERIAL", "SECONDARY_CABINET"),
    "预制舱": ("MATERIAL", "PREFABRICATED_CABIN"), "其他": ("MATERIAL", "OTHER"),
}

_SCALAR_FIELDS = {
    "PV_MODULE": (
        ("ratedPowerWp", ("Pmax(W)",), "W"), ("vocV", ("Voc(V)",), "V"),
        ("iscA", ("Isc(A)",), "A"), ("vmpV", ("Vmp(V)",), "V"), ("impA", ("Imp(A)",), "A"),
        ("efficiencyPercent", ("效率(%)",), "%"), ("gammaPmaxPercentPerC", ("γPmax(%/℃)",), "%/℃"),
        ("betaVocPercentPerC", ("βVoc(%/℃)",), "%/℃"), ("alphaIscPercentPerC", ("αIsc(%/℃)",), "%/℃"),
    ),
    "PV_INVERTER": (
        ("businessPowerKw", ("业务功率档(kW)",), "kW"),
        ("ratedPowerKw", ("官方额定有功(kW)", "额定功率(kW)", "业务/额定功率(kW)"), "kW"),
        ("maximumVoltageDcV", ("最大直流电压(V)",), "V"),
        ("voltageAcV", ("额定交流电压",), "V"),
        ("maximumEfficiencyPercent", ("最大效率",), "%"),
        ("backupRatedPowerKw", ("备电额定(kW)",), "kW"),
    ),
    "WIND": (
        ("ratedPowerKw", ("额定功率",), "kW"), ("rotorDiameterM", ("风轮直径",), "m"),
        ("cutInSpeedMps", ("切入/启动风速",), "m/s"), ("ratedSpeedMps", ("额定风速",), "m/s"),
        ("cutOutSpeedMps", ("切出风速",), "m/s"),
    ),
    "STORAGE": (
        ("ratedEnergyKwh", ("实际容量(kWh)", "标称容量", "电池标称能量"), "kWh"),
        ("pcsRatedPowerKw", ("PCS额定功率",), "kW"),
    ),
    "CHARGING": (
        ("hostPowerKw", ("充电主机/设备功率",), "kW"),
        ("perGunPowerKw", ("单枪最大功率",), "kW"),
        ("maximumOutputCurrentA", ("最大输出电流",), "A"),
    ),
    "DIESEL": (
        ("frequencyHz", ("频率",), "Hz"), ("displacementLiters", ("发动机排量",), "L"),
    ),
    "TRANSFORMER": (
        ("ratedCapacityKva", ("实际容量(kVA)", "产品库实际标称容量"), "kVA"),
        ("noLoadLossKw", ("空载损耗P0(kW)",), "kW"), ("loadLossKw", ("负载损耗Pk(kW)",), "kW"),
        ("noLoadCurrentPercent", ("空载电流I0(%)",), "%"),
        ("shortCircuitImpedancePercent", ("短路阻抗Uk(%)",), "%"),
    ),
    "MATERIAL": (
        ("soilCurrentA", ("土壤中允许载流量(A)",), "A"),
        ("airCurrentA", ("空气中允许载流量(A)",), "A"),
        ("outerDiameterMm", ("电缆外径(mm)", "外径(mm)"), "mm"),
    ),
}


def _exact_number(value, source_unit, target_unit):
    match = re.fullmatch(r"\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(MWp|kWp|Wp|MW|kW|W|MWh|kWh|Wh|kVA|V|A|mm|m/s|kg/m|kg|m|Hz|L|%/℃|%)?\s*", str(value))
    if not match:
        return None
    unit = match[2] or source_unit
    if unit is None:
        return None  # Numeric source without an identified unit is not a quantity.
    number = Decimal(match[1].replace(",", ""))
    if unit == target_unit:
        return number
    conversion = {("MW", "kW"): Decimal(1000), ("W", "kW"): Decimal("0.001"),
        ("MWh", "kWh"): Decimal(1000), ("Wh", "kWh"): Decimal("0.001")}
    return number * conversion[(unit, target_unit)] if (unit, target_unit) in conversion else None


def read_current_product_snapshot(database, source_root):
    """Read current heads only, in one read-only transaction; never import old services.

    Raw references are migration evidence, not executable model inputs. Prices are
    already-maintained scalar values: no source range/minimum or model-name math.
    """
    database, source_root = Path(database).resolve(), Path(source_root).resolve()
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        heads = db.execute("""SELECT h.entity_id,h.version_id,h.enabled,h.sequence,
            v.body_json,v.sha256,v.published_at,v.kind,v.entity_id AS version_entity
            FROM managed_catalog_heads h LEFT JOIN managed_catalog_versions v
              ON v.version_id=h.version_id WHERE h.kind='PRODUCT' ORDER BY h.entity_id""").fetchall()
        supplements = db.execute("""SELECT h.product_id,h.kind,h.version_id,v.body_json,v.sha256,
            v.product_id AS version_product,v.kind AS version_kind
            FROM product_supplement_heads h LEFT JOIN product_supplement_versions v
              ON v.version_id=h.version_id JOIN managed_catalog_heads c
              ON c.kind='PRODUCT' AND c.entity_id=h.product_id
            WHERE h.kind IN ('technical','price')""").fetchall()
        documents = db.execute("SELECT sha256,path,content FROM product_supplement_sources").fetchall()

    current = {}
    for row in supplements:
        identity = row["product_id"]
        if row["body_json"] is None:
            raise SourceConflict("CURRENT_VERSION_NOT_FOUND", [identity])
        if row["version_product"] != identity or row["version_kind"] != row["kind"]:
            raise SourceConflict("CURRENT_VERSION_OWNER_MISMATCH", [identity])
        current[(identity, row["kind"])] = (row["version_id"], _verified_body(row, identity))

    products = []
    for row in heads:
        identity = row["entity_id"]
        if row["body_json"] is None:
            raise SourceConflict("CURRENT_VERSION_NOT_FOUND", [identity])
        if row["kind"] != "PRODUCT" or row["version_entity"] != identity:
            raise SourceConflict("CURRENT_VERSION_OWNER_MISMATCH", [identity])
        body = _verified_body(row, identity)
        if body.get("productId") != identity:
            raise SourceConflict("PRODUCT_ID_MISMATCH", [identity])
        technical_version, technical = current.get((identity, "technical"), (None, {}))
        price_version, price = current.get((identity, "price"), (None, None))
        if price is not None and price.get("priceType") != "FIXED_PRICE":
            raise SourceConflict("CURRENT_PRICE_NOT_FIXED", [identity])
        groups = _current_groups(technical)
        products.append({
            "productId": identity, "category": body["category"],
            "status": "STOPPED" if not row["enabled"] else "PUBLISHED" if row["published_at"] else "DRAFT",
            "catalogVersion": row["version_id"], "catalogSequence": row["sequence"],
            "catalogSha256": row["sha256"], "publishedAt": row["published_at"],
            "parameterVersion": technical_version, "priceVersion": price_version,
            "basic": _current_basic(body, technical, groups), "price": copy.deepcopy(price),
            "groups": groups, "specifications": copy.deepcopy((body.get("simulation") or {}).get("specifications", [])),
            "sourceReferences": copy.deepcopy(technical.get("sources", [])),
            # Retain manual overrides for exact migration comparison, not as a runtime schema.
            "migrationOverrides": copy.deepcopy(technical.get("overrides", {})),
        })

    sources = []
    references = {}
    for product in products:
        refs = [*product["sourceReferences"],
                *(f["source"] for group in product["groups"] for f in group["fields"])]
        if product["price"] and product["price"].get("source"):
            refs.append(product["price"]["source"])
        references[product["productId"]] = {(r["path"], r["sha256"]) for r in refs}
    used = set().union(*references.values()) if references else set()
    available = set()
    for document in documents:
        key = (document["path"], document["sha256"])
        if key not in used:
            continue
        affected = [identity for identity, refs in references.items() if key in refs]
        target = (source_root / document["path"]).resolve()
        if not target.is_relative_to(source_root):
            raise SourceConflict("SOURCE_PATH_OUTSIDE_ROOT", affected)
        if hashlib.sha256(document["content"].encode()).hexdigest() != document["sha256"]:
            raise SourceConflict("STORED_SOURCE_HASH_MISMATCH", affected)
        if not target.is_file() or hashlib.sha256(target.read_bytes()).hexdigest() != document["sha256"]:
            raise SourceConflict("SOURCE_CONTENT_CHANGED: " + document["path"], affected)
        available.add(key)
        sources.append({"path": document["path"], "sha256": document["sha256"]})
    if used - available:
        raise SourceConflict("CURRENT_SOURCE_NOT_FOUND", [identity for identity, refs in references.items()
            if refs & (used - available)])
    return {"products": products, "sources": sorted(sources, key=lambda s: s["path"])}


def _digest(value):
    canonical = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(canonical.encode()).hexdigest()


def _verified_body(row, identity):
    body = json.loads(row["body_json"])
    if _digest(body) != row["sha256"]:
        raise SourceConflict("CURRENT_VERSION_HASH_MISMATCH", [identity])
    return body


def _split_size_weight(value):
    match = re.fullmatch(r"\s*(.+?\bmm)\s*[／/；;]\s*(.+?(?:kg|吨|t)[^；;]*)[。.]?\s*", str(value))
    return (match[1].strip(), match[2].strip().rstrip("。")) if match else None


def _current_groups(technical):
    overrides = technical.get("overrides", {})
    groups = []
    for group in technical.get("groups", []):
        fields = []
        for index, field in enumerate(group["fields"]):
            key = "parameter:" + _digest([field["source"], field["label"], index])[:24]
            item = {**copy.deepcopy(field), "key": key, "originalValue": field["rawValue"],
                    "value": overrides.get(key, field["rawValue"])}
            if key in overrides:
                item["status"] = "ADMIN_VALUE"
            parts = _split_size_weight(field["rawValue"]) if "尺寸" in field["label"] and "重" in field["label"] else None
            if not parts:
                fields.append(item)
                continue
            for suffix, label, part in zip(("size", "weight"), ("尺寸", "湿重" if "湿重" in field["label"] else "重量"), parts):
                split_key = key + ":" + suffix
                fields.append({**item, "key": split_key, "label": label, "sourceLabel": field["label"],
                    "originalValue": part, "value": overrides.get(split_key, part), "unit": None,
                    "status": "ADMIN_VALUE" if split_key in overrides else field["status"]})
        groups.append({**copy.deepcopy(group), "fields": fields})
    return groups


def _current_basic(body, technical, groups):
    basic = {key: body.get(key, "") for key in ("name", "brand", "power", "capacity", "size", "weight", "summary")}
    fields = [field for group in groups for field in group["fields"]]
    size = basic["size"]
    if not size or size.startswith("按") or size == "—":
        field = next((f for f in fields if "尺寸" in f["label"] and f.get("status") != "MISSING"), None)
        if field:
            basic["size"] = str(field["value"]) + (" mm" if field.get("unit") == "mm" and "mm" not in str(field["value"]) else "")
    # Only explicitly curated current specifications; model names are never numbers.
    for specification in (body.get("simulation") or {}).get("specifications", []):
        target = {"ratedPowerWp": "power", "ratedPowerKw": "power", "ratedEnergyKwh": "capacity"}.get(specification["field"])
        if target and specification.get("value") is not None:
            basic[target] = str(specification["value"]) + " " + specification["unit"]
    basic.update(technical.get("core", {}))
    parts = _split_size_weight(basic["size"])
    if parts:
        basic["size"] = parts[0]
        if not basic["weight"]:
            basic["weight"] = parts[1]
    weight = next((f for f in fields if any(s in f["label"] for s in ("重量", "湿重", "米重")) and "尺寸" not in f["label"]), None)
    if weight and not basic["weight"]:
        basic["weight"] = str(weight["value"])
        unit = weight.get("unit")
        if unit and unit not in basic["weight"] and re.fullmatch(r"[约≤≥<>\d.,×xX*\s]+", basic["weight"]):
            basic["weight"] += " " + unit
    if weight and "湿重" in weight["label"] and basic["weight"] and "湿重" not in basic["weight"]:
        basic["weight"] = "湿重 " + basic["weight"]
    return basic
