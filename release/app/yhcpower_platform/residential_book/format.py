"""One price per place. The page, the workbook and the stored record all convert through here."""
from __future__ import annotations

from decimal import Decimal, InvalidOperation
from hashlib import sha256
import json
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictInt, model_validator

BANDS = ("PEAK", "FLAT", "VALLEY")
BAND_NAMES = {"PEAK": "峰", "FLAT": "平", "VALLEY": "谷"}
# Schemes written by this module. Everything else is an earlier record, kept only as a source.
SCHEME = re.compile(r"^HOME(_[0-9A-F]{10})?$")
MAX_TIERS = 4
FIRST_MONTH = "2023-01"

Month = Annotated[str, Field(pattern=r"^20[0-9]{2}-(0[1-9]|1[0-2])$")]
Text = Annotated[str, Field(max_length=500)]
Hours = tuple[Annotated[StrictInt, Field(ge=0, le=1440)], Annotated[StrictInt, Field(ge=0, le=1440)]]


class BookError(Exception):
    """A sentence for the person who fills in the price."""


def number(value: str | None, name: str) -> str | None:
    if value is None or not str(value).strip():
        return None
    try:
        parsed = Decimal(str(value).strip())
    except InvalidOperation:
        raise BookError(f"{name}要填数字") from None
    if not parsed.is_finite() or parsed < 0 or parsed >= 1_000_000:
        raise BookError(f"{name}超出了合理范围")
    return format(parsed.normalize(), "f") if parsed else "0"


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Tier(Strict):
    """The kWh this tier goes up to; the last one has no limit. An unknown price stays empty."""
    upTo: str | None = None
    price: str | None = None
    PEAK: str | None = None
    FLAT: str | None = None
    VALLEY: str | None = None


class Season(Strict):
    months: Annotated[list[Annotated[StrictInt, Field(ge=1, le=12)]], Field(min_length=1, max_length=12)]
    tiers: Annotated[list[Tier], Field(min_length=1, max_length=MAX_TIERS)]
    hours: dict[Literal["PEAK", "FLAT", "VALLEY"], list[Hours]] = Field(default_factory=dict)


class Price(Strict):
    name: Annotated[str, Field(min_length=1, max_length=80)]
    priceAreaObjectId: str
    # Cities or counties inside the price area. Empty: every place of the area without its own price.
    regionObjectIds: Annotated[list[str], Field(max_length=200)] = Field(default_factory=list)
    fromMonth: Month
    # The last month it applies to; empty while no end is known.
    toMonth: Month | None = None
    tierBasis: Literal["YEAR", "MONTH"]
    # NONE: the place has no peak and valley price. UNKNOWN: not collected yet.
    timeOfUse: Literal["YES", "NONE", "UNKNOWN"]
    seasons: Annotated[list[Season], Field(min_length=1, max_length=12)]
    source: Text = ""
    sourceUrl: Text = ""
    note: Text = ""

    @model_validator(mode="after")
    def cleaned(self):
        self.regionObjectIds = sorted(set(self.regionObjectIds))
        for season in self.seasons:
            season.months = sorted(set(season.months))
        return self


def next_month(month: str) -> str:
    year, value = int(month[:4]), int(month[5:])
    return f"{year + value // 12:04d}-{value % 12 + 1:02d}"


def previous_month(month: str) -> str:
    year, value = int(month[:4]), int(month[5:])
    return f"{year - (value == 1):04d}-{(value - 2) % 12 + 1:02d}"


def season_name(months: list[int]) -> str:
    return "全年" if len(months) == 12 else "、".join(str(month) for month in months) + "月"


def check(price: Price) -> Price:
    """Normalised numbers, or a sentence that says what to correct."""
    result = price.model_copy(deep=True)
    if result.fromMonth < FIRST_MONTH:
        raise BookError(f"生效月份不能早于 {FIRST_MONTH}")
    if result.toMonth and result.toMonth < result.fromMonth:
        raise BookError("结束月份不能早于生效月份")
    if result.sourceUrl and not re.match(r"^https?://\S+$", result.sourceUrl):
        raise BookError("来源链接要以 http 开头")
    months = [month for season in result.seasons for month in season.months]
    if sorted(months) != list(range(1, 13)):
        missing = [str(month) for month in range(1, 13) if month not in months]
        raise BookError(f"还缺 {'、'.join(missing)} 月的价格" if missing else "有的月份填了两次")
    for season in result.seasons:
        name = season_name(season.months)
        previous = Decimal(0)
        for position, tier in enumerate(season.tiers):
            title = f"{name}第{position + 1}档"
            tier.upTo, tier.price = number(tier.upTo, title + "电量上限"), number(tier.price, title + "电价")
            if tier.price is None:
                raise BookError(f"{title}没有填电价")
            last = position == len(season.tiers) - 1
            if last and tier.upTo is not None:
                raise BookError(f"{name}最后一档不用填电量上限")
            if not last:
                if tier.upTo is None:
                    raise BookError(f"{title}没有填电量上限")
                if Decimal(tier.upTo) <= previous:
                    raise BookError(f"{title}的电量上限要大于前一档")
                previous = Decimal(tier.upTo)
            for band in BANDS:
                value = number(getattr(tier, band), title + BAND_NAMES[band] + "价")
                if value is not None and result.timeOfUse != "YES":
                    raise BookError(f"{name}填了{BAND_NAMES[band]}价，请把“峰谷电价”选为“有”")
                setattr(tier, band, value)
        hours = {band: sorted(spans) for band, spans in season.hours.items() if spans}
        if result.timeOfUse != "YES":
            if hours:
                raise BookError(f"{name}填了时段，请把“峰谷电价”选为“有”")
            season.hours = {}
            continue
        priced = {band for band in BANDS if any(getattr(tier, band) is not None for tier in season.tiers)}
        if not priced:
            raise BookError(f"{name}没有填峰谷电价")
        for band in BANDS:
            if (band in priced) != (band in hours):
                raise BookError(f"{name}的{BAND_NAMES[band]}{'时段没有填' if band in priced else '价没有填'}")
        spans = sorted(span for band in hours for span in hours[band])
        if any(start >= end for start, end in spans) or any(a[1] > b[0] for a, b in zip(spans, spans[1:])):
            raise BookError(f"{name}的时段有重叠或填反了")
        if spans[0][0] != 0 or spans[-1][1] != 1440 or any(a[1] != b[0] for a, b in zip(spans, spans[1:])):
            raise BookError(f"{name}的时段没有填满 24 小时")
        season.hours = hours
    return result


def scheme(price: Price) -> str:
    """The same place always writes the same series, whatever it is called."""
    if not price.regionObjectIds:
        return "HOME"
    return "HOME_" + sha256("|".join(sorted(price.regionObjectIds)).encode()).hexdigest()[:10].upper()


def _fact(value: str | None, status: str) -> dict:
    return {"status": "KNOWN", "value": value} if value is not None else {"status": status, "value": None}


def to_record(price: Price, area_release_id: str) -> dict:
    """The stored form, which desktops and calculations read."""
    empty = "UNKNOWN" if price.timeOfUse == "UNKNOWN" else "NOT_APPLICABLE"
    seasons = []
    for season in price.seasons:
        tiers, lower = [], "0"
        for tier in season.tiers:
            tiers.append({"lowerExclusiveKwh": lower, "upperInclusiveKwh": tier.upTo, "allDayPrice": _fact(tier.price, "UNKNOWN"),
                          "prices": {band: _fact(getattr(tier, band), "UNKNOWN" if band in season.hours else empty) for band in BANDS}})
            lower = tier.upTo or lower
        seasons.append({
            "seasonId": season_name(season.months),
            "applicability": {"kind": "ALL_YEAR"} if len(season.months) == 12 else {"kind": "MONTHS", "months": season.months},
            "periods": {band: {"status": "KNOWN", "intervals": [{"startMinute": a, "endMinute": b} for a, b in season.hours[band]]}
                        if band in season.hours else {"status": empty, "intervals": []} for band in BANDS},
            "tiers": tiers})
    content = json.dumps(price.model_dump(), ensure_ascii=False, sort_keys=True)
    return {"countryCode": "CN", "priceAreaObjectId": price.priceAreaObjectId, "priceAreaReleaseId": area_release_id,
            "usePurpose": "RESIDENTIAL", "voltageBand": "LT_1_KV", "schemeCode": scheme(price), "displayName": price.name,
            "effectiveFromMonth": price.fromMonth, "effectiveToMonthExclusive": next_month(price.toMonth) if price.toMonth else None,
            "currency": "CNY", "energyUnit": "CNY/kWh", "taxTreatment": "INCLUDED",
            "cycle": {"kind": "CALENDAR_YEAR"} if price.tierBasis == "YEAR" else {"kind": "BILLING_MONTH", "boundaryDescription": "按月计算"},
            "seasons": seasons,
            "provenance": {"kind": "USER_FILE", "recordId": scheme(price), "version": "1",
                           "fileSha256": sha256(content.encode()).hexdigest(), "fieldPaths": {}},
            "sourceNotes": json.dumps({"regions": price.regionObjectIds, "source": price.source, "sourceUrl": price.sourceUrl, "note": price.note}, ensure_ascii=False)}


def from_record(data: dict) -> dict:
    """The page's form of a record that this module wrote."""
    try:
        notes = json.loads((data.get("sourceNotes") or "{}").split("\n", 1)[0])
    except ValueError:
        notes = {}
    seasons, states = [], set()
    for season in data["seasons"]:
        rule = season["applicability"]
        states |= {period["status"] for period in season["periods"].values()}
        seasons.append({
            "months": list(range(1, 13)) if rule["kind"] == "ALL_YEAR" else sorted(rule["months"]),
            "tiers": [{"upTo": tier["upperInclusiveKwh"], "price": tier["allDayPrice"]["value"],
                       **{band: tier["prices"][band]["value"] for band in BANDS}} for tier in season["tiers"]],
            "hours": {band: [[span["startMinute"], span["endMinute"]] for span in season["periods"][band]["intervals"]]
                      for band in BANDS if season["periods"][band]["status"] == "KNOWN"}})
    end = data["effectiveToMonthExclusive"]
    return {"name": data["displayName"], "priceAreaObjectId": data["priceAreaObjectId"], "regionObjectIds": sorted(notes.get("regions", [])),
            "fromMonth": data["effectiveFromMonth"], "toMonth": previous_month(end) if end else None,
            "tierBasis": "MONTH" if data["cycle"]["kind"] == "BILLING_MONTH" else "YEAR",
            "timeOfUse": "YES" if "KNOWN" in states else "UNKNOWN" if "UNKNOWN" in states else "NONE",
            "seasons": seasons, "source": notes.get("source", ""), "sourceUrl": notes.get("sourceUrl", ""), "note": notes.get("note", "")}
