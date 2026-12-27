from __future__ import annotations

from datetime import date
import re
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StrictBool, StrictInt, StringConstraints, model_validator

Wants = Literal["OEM", "TEAM_OEM", "CUSTOM", "ENERGY", "COOPERATION", "OTHER"]
WANTS = {"OEM": "开通 OEM", "TEAM_OEM": "团队 OEM", "CUSTOM": "定制专属版本", "ENERGY": "能碳管理与设备接入", "COOPERATION": "合作与代理", "OTHER": "其他"}
Source = Literal["PHONE", "WECHAT", "EXHIBITION", "REFERRAL", "OTHER"]
SOURCES = {"REGISTERED": "自己注册", "PHONE": "电话", "WECHAT": "微信", "EXHIBITION": "展会", "REFERRAL": "朋友介绍", "OTHER": "其他"}
Way = Literal["PHONE", "WECHAT", "VISIT", "MESSAGE", "OTHER"]
CLOSED = {"WON": "已成交", "LOST": "未成交"}


class CustomerError(Exception):
    def __init__(self, code: str, status: int = 422):
        super().__init__(code)
        self.code, self.status = code, status


def phone_number(value: str) -> str:
    """Digits as they can be dialled; people write spaces, brackets and dashes between them."""
    number = re.sub(r"[\s()（）-]", "", value)
    if number and not re.fullmatch(r"\+?[0-9]{5,20}", number):
        raise ValueError("PHONE")
    return number


def distinct(values: list[str]) -> list[str]:
    if len(set(values)) != len(values):
        raise ValueError("REPEATED")
    return values


Phone = Annotated[str, Field(max_length=40), AfterValidator(phone_number)]
Word = Annotated[str, StringConstraints(min_length=1, max_length=20)]
Words = Annotated[list[Word], Field(max_length=20), AfterValidator(distinct)]
Name = Annotated[str, Field(max_length=40)]
Company = Annotated[str, Field(max_length=80)]
Region = Annotated[str, Field(max_length=40)]
Detail = Annotated[str, Field(max_length=500)]
Amount = Annotated[StrictInt, Field(ge=0, le=100_000_000_000)]
Stage = Annotated[str, Field(pattern=r"^[A-Z][A-Z0-9_]{0,39}$")]


class Input(BaseModel):
    # Names and phones never go into an error message or the log.
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, hide_input_in_errors=True)


class Enquiry(Input):
    key: UUID
    name: Annotated[str, Field(min_length=1, max_length=40)]
    phone: Annotated[Phone, Field(min_length=5)]
    wants: Wants
    region: Region = ""
    detail: Detail = ""


class NewCustomer(Input):
    name: Annotated[str, Field(min_length=1, max_length=40)]
    company: Company = ""
    region: Region = ""
    phone: Phone = ""
    source: Source


class CustomerChange(Input):
    """Only what is sent is changed."""
    name: Name | None = None
    company: Company | None = None
    region: Region | None = None
    phone: Phone | None = None
    tags: Words | None = None
    doNotContact: StrictBool | None = None
    nextContactOn: date | None = None

    @model_validator(mode="after")
    def something(self):
        if any(getattr(self, field) is None for field in self.model_fields_set - {"nextContactOn"}) or not self.model_fields_set:
            raise ValueError("EMPTY")
        return self


class Note(Input):
    way: Way
    content: Annotated[str, Field(min_length=1, max_length=1000)]
    # The next date is always said: a day, or none.
    nextContactOn: date | None


class NewDeal(Input):
    wants: Wants
    detail: Detail = ""
    amountFen: Amount | None = None


class DealChange(Input):
    wants: Wants
    detail: Detail = ""
    amountFen: Amount | None = None
    stage: Stage
    lostReason: Annotated[str, Field(max_length=20)] = ""


class Assign(Input):
    ownerId: UUID | None


class Merge(Input):
    into: UUID


class Message(Input):
    key: UUID
    title: Annotated[str, Field(min_length=1, max_length=20)]
    detail: Annotated[str, Field(min_length=1, max_length=300)]


class Step(Input):
    key: Stage
    title: Annotated[str, Field(min_length=1, max_length=10)]


class Reminders(Input):
    """None switches a reminder off."""
    unpaid: StrictBool
    expiringDays: Annotated[StrictInt, Field(ge=1, le=60)] | None
    projectsFull: StrictBool
    inactiveDays: Annotated[StrictInt, Field(ge=7, le=365)] | None


class Settings(Input):
    assignTo: UUID | None
    steps: Annotated[list[Step], Field(min_length=1, max_length=8)]
    tags: Words
    lostReasons: Annotated[Words, Field(min_length=1)]
    reminders: Reminders

    @model_validator(mode="after")
    def steps_are_distinct(self):
        keys, titles = [step.key for step in self.steps], [step.title for step in self.steps]
        if keys[0] != "NEW" or set(keys) & set(CLOSED) or len(set(keys)) != len(keys) or len({*titles, *CLOSED.values()}) != len(titles) + 2:
            raise ValueError("STEPS")
        return self


class SaveSettings(Input):
    expectedRevision: Annotated[StrictInt, Field(ge=1)]
    content: Settings


class Find(Input):
    """The filters of the customer list; empty means everything."""
    search: Annotated[str, Field(max_length=80)] = ""
    owner: Annotated[str, Field(pattern=r"^(ME|NONE|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})?$")] = ""
    tier: Literal["", "REGISTERED", "OEM", "TEAM_OEM", "NONE"] = ""
    stage: Annotated[str, Field(pattern=r"^([A-Z][A-Z0-9_]{0,39})?$")] = ""
    region: Region = ""
    tag: Annotated[str, Field(max_length=20)] = ""
