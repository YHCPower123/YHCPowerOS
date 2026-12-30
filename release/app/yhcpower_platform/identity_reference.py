from __future__ import annotations

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class IdentityReferenceModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        frozen=True,
        populate_by_name=False,
    )


class UserReference(IdentityReferenceModel):
    contract_version: Literal["1.0.0"] = Field(alias="contractVersion")
    user_id: UUID = Field(alias="userId")


class OemReference(IdentityReferenceModel):
    contract_version: Literal["1.0.0"] = Field(alias="contractVersion")
    oem_id: UUID = Field(alias="oemId")


class RoleReference(IdentityReferenceModel):
    contract_version: Literal["1.0.0"] = Field(alias="contractVersion")
    role_id: UUID = Field(alias="roleId")


class MembershipReference(IdentityReferenceModel):
    contract_version: Literal["1.0.0"] = Field(alias="contractVersion")
    membership_id: UUID = Field(alias="membershipId")


class EntitlementReference(IdentityReferenceModel):
    contract_version: Literal["1.0.0"] = Field(alias="contractVersion")
    entitlement_id: UUID = Field(alias="entitlementId")
