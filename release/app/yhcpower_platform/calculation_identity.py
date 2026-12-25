from __future__ import annotations

from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from yhcpower_platform.plugin_reference import ModelPluginReleaseReference


class CalculationCoreReference(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        frozen=True,
        populate_by_name=False,
    )

    contract_version: Literal["1.0.0"] = Field(alias="contractVersion")
    calculation_core_version: str = Field(
        alias="calculationCoreVersion",
        min_length=1,
        pattern=r".*\S.*",
    )

    @field_validator("calculation_core_version")
    @classmethod
    def reject_dynamic_aliases(cls, value: str) -> str:
        if value in {"latest", "current"}:
            raise ValueError("calculation core version must be fixed")
        return value


class CalculationRunIdentity(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        frozen=True,
        populate_by_name=False,
    )

    contract_version: Literal["1.0.0"] = Field(alias="contractVersion")
    run_id: UUID = Field(alias="runId")
    project_version_id: UUID = Field(alias="projectVersionId")
    location_snapshot_id: UUID = Field(alias="locationSnapshotId")
    snapshot_id: UUID = Field(alias="snapshotId")
    parameter_snapshot_id: UUID = Field(alias="parameterSnapshotId")
    calculation_core: CalculationCoreReference = Field(alias="calculationCore")
    model_plugin_releases: tuple[ModelPluginReleaseReference, ...] = Field(
        alias="modelPluginReleases",
        min_length=1,
    )

    @model_validator(mode="after")
    def reject_duplicate_plugin_references(self) -> Self:
        signatures = tuple(
            plugin.model_dump_json(by_alias=True)
            for plugin in self.model_plugin_releases
        )
        if len(set(signatures)) != len(signatures):
            raise ValueError("model plugin release references must be unique")
        return self


class CalculationResultReference(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        frozen=True,
        populate_by_name=False,
    )

    contract_version: Literal["1.0.0"] = Field(alias="contractVersion")
    result_version_id: UUID = Field(alias="resultVersionId")
    run_id: UUID = Field(alias="runId")
