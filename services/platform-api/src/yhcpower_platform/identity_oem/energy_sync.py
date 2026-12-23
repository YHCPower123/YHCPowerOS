"""Opt-in energy mirror contract. Not mounted by the live product.
The host supplies trusted session, subscription, site assignment and transaction adapters.
No checkout, entitlement changes, site polling or device commands in this module.
"""
from dataclasses import dataclass
from datetime import datetime, timezone
from ipaddress import IPv4Address, IPv4Network
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictInt, model_validator

from .account_service import AccountError


@dataclass(frozen=True)
class Lease:
    tenant: UUID
    owner: UUID
    site: UUID
    epoch: UUID
    expires: datetime
    packs: int
    publish: bool  # Derived server-side from the enrolled collector, never from a body field.


class Conflict(HTTPException):
    def __init__(self):
        super().__init__(409, "ENERGY_REVISION_CONFLICT")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)


class ReadingInfo(Strict):
    id: UUID
    name: str = Field(min_length=1, max_length=32)
    unit: str = Field(min_length=1, max_length=16)
    code: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_一-龥-][A-Za-z0-9_.一-龥-]{0,63}$")
    scale: float = Field(strict=True, ge=-1e9, le=1e9)
    offset: float = Field(strict=True, ge=-1e12, le=1e12)


class Point(ReadingInfo):
    fc: Literal[3, 4]
    address: StrictInt = Field(ge=0, le=65535)
    format: Literal["int16", "uint16", "int32", "uint32", "float32"]
    order: Literal["ABCD", "BADC", "CDAB", "DCBA"]


class MqttPoint(ReadingInfo):
    key: str = Field(pattern=r"^[A-Za-z0-9_一-龥-][A-Za-z0-9_.一-龥-]{0,63}$")


class DeviceInfo(Strict):
    id: UUID
    name: str = Field(min_length=1, max_length=32)
    kind: StrictInt = Field(ge=0, le=12)
    gatewayId: UUID | None = None
    host: str | None = Field(default=None, max_length=15)
    port: StrictInt = Field(ge=1, le=65535)
    seconds: StrictInt = Field(ge=1, le=86400)
    timeout: StrictInt = Field(ge=100, le=30000)


class Device(DeviceInfo):
    protocol: Literal["Modbus TCP"]
    unitId: StrictInt = Field(ge=1, le=247)
    points: list[Point] = Field(min_length=1)


class MqttDevice(DeviceInfo):
    protocol: Literal["MQTT"]
    gatewayId: UUID
    topic: str | None = Field(default=None, max_length=160,
        pattern=r"^/?[A-Za-z0-9_.一-龥-]+(/[A-Za-z0-9_.一-龥-]+)*$")
    sn: str | None = Field(default=None,pattern=r"^[A-Za-z0-9_一-龥-][A-Za-z0-9_.一-龥-]{0,63}$")
    points: list[MqttPoint] = Field(min_length=1)


class Manifest(Strict):
    version: Literal[1]
    includeHost: bool = Field(strict=True)
    includeSeries: bool = Field(strict=True)
    devices: list[Device | MqttDevice] = Field(min_length=1)

    @model_validator(mode="after")
    def validate_points(self):
        ids = set()
        mappings = set()
        gateways = {}
        for d in self.devices:
            if d.id in ids or d.timeout > d.seconds * 1000 or (d.host is not None) != self.includeHost:
                raise ValueError("device")
            ids.add(d.id)
            if d.host and not any(IPv4Address(d.host) in IPv4Network(cidr)
                                  for cidr in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
                raise ValueError("network")
            if self.includeHost and not d.host:
                raise ValueError("missing host")
            if d.gatewayId:
                gateway = (d.host, d.port, d.protocol)
                if gateways.setdefault(d.gatewayId, gateway) != gateway:
                    raise ValueError("gateway")
            if isinstance(d,MqttDevice):
                if (d.sn is not None) != self.includeHost or (d.topic is not None) != self.includeHost:
                    raise ValueError("restricted mapping")
                if self.includeHost:
                    mapping = (d.gatewayId,d.topic,d.sn)
                    if mapping in mappings:
                        raise ValueError("device mapping")
                    mappings.add(mapping)
            used = set()
            codes = set()
            for p in d.points:
                if p.code is not None:
                    if p.code in codes:
                        raise ValueError("duplicate code")
                    codes.add(p.code)
                if isinstance(p,MqttPoint):
                    if p.id in ids or not p.scale or p.key in {"SN","__proto__","prototype","constructor"} or p.key in used:
                        raise ValueError("field")
                    ids.add(p.id)
                    used.add(p.key)
                    continue
                width = 1 if p.format.endswith("16") else 2
                if p.id in ids or not p.scale or width == 1 and p.order not in ("ABCD","BADC"):
                    raise ValueError("point")
                ids.add(p.id)
                for address in range(p.address, p.address + width):
                    register = (p.fc, address)
                    if address > 65535 or register in used:
                        raise ValueError("register")
                    used.add(register)
        return self


class Change(Strict):
    base: StrictInt = Field(ge=0)
    requestId: UUID
    config: Manifest


class Reading(Strict):
    id: UUID
    at: StrictInt = Field(ge=1)
    value: float | None = Field(strict=True)


class Page(Strict):
    revision: StrictInt = Field(ge=1)
    records: list[Reading] = Field(min_length=1, max_length=1000)


def key(lease):
    return lease.tenant, lease.owner, lease.site, lease.epoch


def allowed(lease, count=1):
    if (lease.expires <= datetime.now(timezone.utc) or type(lease.packs) is not int
            or lease.packs < 1 or count > lease.packs * 100):
        raise HTTPException(403, "ENERGY_PLAN_REQUIRED")


def revise(current, lease, change):
    count = sum(len(d.points) for d in change.config.devices)
    allowed(lease, count)
    body = change.model_dump(mode="json", exclude_none=True)
    rev = current["revision"] if current else 0
    if current and current["change"]["requestId"] == body["requestId"]:
        if current["change"] != body:
            raise Conflict()
        return current, {"revision": rev, "points": count}
    if change.base != rev:
        raise Conflict()
    # Retain the old version for local reconciliation. It is never part of a new grant or view.
    versions = current["versions"] if current else {}
    versions[rev + 1] = {"change": body, "readings": {}}
    updated = {"revision": rev + 1, "change": body, "points": count, "versions": versions}
    return updated, {"revision": rev + 1, "points": count}


def ingest(current, lease, page):
    if not current or page.revision != current["revision"]:
        raise Conflict()
    allowed(lease, current["points"])
    config = current["change"]["config"]
    if not config["includeSeries"]:
        raise HTTPException(403, "SERIES_NOT_SELECTED")
    bound = {p["id"] for d in config["devices"] for p in d["points"]}
    readings = current["versions"][page.revision]["readings"]
    new = {}
    for item in page.records:
        k = (item.at, str(item.id))
        if k[1] not in bound or item.at > datetime.now(timezone.utc).timestamp() + 5:
            raise HTTPException(400, "UNBOUND_READING")
        if k in new or k in readings and readings[k] != item.value:
            raise Conflict()
        if k not in readings:
            new[k] = item.value
    readings.update(new)
    return current, {"revision": page.revision, "accepted": len(new)}


def create_energy_router(accounts, commerce, assignments, repository):
    """Only for explicit host registration. update must apply its callback in one transaction."""
    async def private(response: Response):
        response.headers["Cache-Control"] = "no-store"

    router = APIRouter(prefix="/api/v2/energy-sync", dependencies=[Depends(private)])

    async def resolve(request: Request, site: UUID):
        if request.query_params:
            raise HTTPException(403, "SCOPE")
        try:
            account = await accounts.authenticate(request)
        except AccountError as err:
            raise HTTPException(err.status, err.code) from None
        owner = UUID(str(account["userId"]))
        if not await commerce.personal_member(owner):
            raise HTTPException(403, "PERSONAL_MEMBER_REQUIRED")
        lease = await assignments.resolve(request, owner, site)
        if (not lease or lease.owner != owner or lease.site != site
                or (request.method != "GET" and lease.publish is not True)):
            raise HTTPException(403, "ENERGY_ACCESS_REQUIRED")
        allowed(lease)
        return lease

    @router.put("/{site}")
    async def save(body: Change, lease: Lease = Depends(resolve)):
        return await repository.update(key(lease), lambda old: revise(old, lease, body))

    @router.post("/{site}/readings")
    async def append(body: Page, lease: Lease = Depends(resolve)):
        return await repository.update(key(lease), lambda old: ingest(old, lease, body))

    @router.get("/{site}")
    async def read(lease: Lease = Depends(resolve)):
        snapshot = await repository.read(key(lease))
        if not snapshot:
            raise HTTPException(404, "NO_REPLICA")
        allowed(lease, snapshot["points"])
        rev = snapshot["revision"]
        data = snapshot["versions"][rev]["readings"]
        # Limit the history page, never the number of purchased points. A
        # paged response also carries a complete last-known value per point.
        latest = {}
        for (t, p), value in data.items():
            if p not in latest or latest[p]["at"] < t:
                latest[p] = {"at": t, "value": value}
        return {"revision": rev, "config": snapshot["change"]["config"], "latest": latest,
                "records": [{"id": p, "at": t, "value": data[t, p]} for t, p in sorted(data)[-1000:]]}
    return router
