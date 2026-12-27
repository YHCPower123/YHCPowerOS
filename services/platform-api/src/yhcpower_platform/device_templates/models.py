"""Device types with their standard readings, and the templates of brands and models.

A project connects a device once. Because every device of a type has the same readings, the
maintenance pages and the energy and carbon pages can use it without another setup.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_validator

KEY = "DEVICE_TEMPLATES"
TypeId = Literal["PV", "STORAGE", "CHARGER", "METER", "WIND", "WATER", "GAS", "HEAT"]
Code = Annotated[str, Field(strict=True, pattern=r"^[a-z][a-z0-9_]{0,31}$")]
Name = Annotated[str, Field(strict=True, min_length=1, max_length=32, pattern=r"^\S(?:[^\x00-\x1f]*\S)?$")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Reading(Strict):
    code: Code
    name: Name
    unit: Annotated[str, Field(strict=True, min_length=1, max_length=16, pattern=r"^\S+$")]
    mode: Literal["rate", "counter", "gauge"]


class DeviceType(Strict):
    id: TypeId
    name: Name
    readings: Annotated[list[Reading], Field(min_length=1, max_length=40)]

    @model_validator(mode="after")
    def distinct(self):
        if len({row.code for row in self.readings}) != len(self.readings):
            raise ValueError(f"{self.name}的读数编码不能重复")
        return self


class TemplatePoint(Strict):
    code: Code
    address: Annotated[StrictInt, Field(ge=0, le=65535)]
    fc: Literal[3, 4]
    format: Literal["int16", "uint16", "int32", "uint32", "float32"]
    order: Literal["ABCD", "CDAB", "BADC", "DCBA"]
    scale: Annotated[float, Field(ge=-1e9, le=1e9, allow_inf_nan=False)]
    offset: Annotated[float, Field(ge=-1e12, le=1e12, allow_inf_nan=False)]


class DeviceTemplate(Strict):
    id: Annotated[str, Field(strict=True, pattern=r"^[a-z0-9][a-z0-9-]{0,47}$")]
    type: TypeId
    brand: Name
    model: Annotated[str, Field(strict=True, min_length=1, max_length=48)]
    protocol: Literal["Modbus TCP"]
    note: Annotated[str, Field(strict=True, max_length=200)]
    hidden: StrictBool
    points: Annotated[list[TemplatePoint], Field(max_length=40)]


class DeviceTemplateRule(Strict):
    types: Annotated[list[DeviceType], Field(min_length=1, max_length=8)]
    templates: Annotated[list[DeviceTemplate], Field(max_length=300)]

    @model_validator(mode="after")
    def matching(self):
        types = {row.id: row for row in self.types}
        if len(types) != len(self.types):
            raise ValueError("设备类型不能重复")
        if len({row.id for row in self.templates}) != len(self.templates):
            raise ValueError("设备模板不能重复")
        for item in self.templates:
            title = f"{item.brand} {item.model}"
            if item.type not in types:
                raise ValueError(f"{title}的设备类型已不存在")
            codes = [point.code for point in item.points]
            if len(set(codes)) != len(codes):
                raise ValueError(f"{title}有重复的读数")
            if not set(codes) <= {row.code for row in types[item.type].readings}:
                raise ValueError(f"{title}有设备类型里没有的读数")
            used: set[tuple[int, int]] = set()
            for point in item.points:
                width = 1 if point.format.endswith("16") else 2
                if not point.scale:
                    raise ValueError(f"{title}的倍率不能为 0")
                if width == 1 and point.order not in ("ABCD", "BADC"):
                    raise ValueError(f"{title}的 16 位读数只能选 AB 或 BA 字节序")
                cells = {(point.fc, point.address + step) for step in range(width)}
                if point.address + width > 65536 or cells & used:
                    raise ValueError(f"{title}的寄存器地址重叠或超出范围")
                used |= cells
        return self


def defaults() -> dict:
    """What ships with the program; the migration publishes the same content."""
    return json.loads(Path(__file__).with_name("defaults.json").read_text("utf-8"))
