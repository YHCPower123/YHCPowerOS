from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .settings import Environment


SEMVER_PATTERN = (
    r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)"
    r"(?:-(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)"
    r"(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?"
    r"(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$"
)
RFC3339_UTC_PATTERN = r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$"


class BuildManifest(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    contractVersion: Literal["1.0.0"]
    applicationVersion: str = Field(pattern=SEMVER_PATTERN)
    gitCommit: str = Field(pattern=r"^[0-9a-f]{40}$")
    buildId: str = Field(min_length=1)
    artifactSha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    builtAt: str = Field(pattern=RFC3339_UTC_PATTERN)
    schemaVersion: Literal["0001"]

    @field_validator("buildId")
    @classmethod
    def validate_build_id(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("buildId must contain a non-whitespace character")
        return value

    @field_validator("builtAt")
    @classmethod
    def validate_built_at(cls, value: str) -> str:
        try:
            parsed = datetime.fromisoformat(value.removesuffix("Z") + "+00:00")
        except ValueError as error:
            raise ValueError("builtAt must be an RFC3339 UTC timestamp") from error
        if parsed.utcoffset() is None or parsed.utcoffset().total_seconds() != 0:
            raise ValueError("builtAt must be an RFC3339 UTC timestamp")
        return value


class VersionResponse(BuildManifest):
    environment: Environment


def load_version_response(path: Path, environment: Environment) -> VersionResponse:
    raw_manifest = json.loads(path.read_text(encoding="utf-8"))
    manifest = BuildManifest.model_validate(raw_manifest)
    return VersionResponse(**manifest.model_dump(), environment=environment)
