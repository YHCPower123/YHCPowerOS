from __future__ import annotations

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class ModelPluginReleaseReference(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        frozen=True,
        populate_by_name=False,
    )

    contract_version: Literal["1.0.0"] = Field(alias="contractVersion")
    plugin_id: UUID = Field(alias="pluginId")
    plugin_release_id: UUID = Field(alias="pluginReleaseId")
    plugin_code: str = Field(
        alias="pluginCode",
        pattern=r"^[A-Z][A-Z0-9_]{1,63}$",
    )
    version: int = Field(ge=1, strict=True)
