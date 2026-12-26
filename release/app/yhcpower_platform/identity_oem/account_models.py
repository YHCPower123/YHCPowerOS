from datetime import date
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, SecretStr, StrictInt, field_validator


class AccountInput(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    loginName: str = Field(pattern=r"^[A-Za-z0-9_.-]{3,80}$")

    @field_validator("loginName")
    @classmethod
    def normalized_name(cls, value):
        return value.lower()


class ProvisionRequest(AccountInput):
    displayName: str = Field(min_length=1, max_length=120)


class LoginRequest(AccountInput):
    password: SecretStr = Field(min_length=12, max_length=256)


class ActivationRequest(LoginRequest):
    activationToken: SecretStr = Field(min_length=43, max_length=43)


class RenameAccountRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True, str_strip_whitespace=True)
    displayName: str = Field(min_length=1, max_length=120)

    @field_validator("displayName")
    @classmethod
    def single_line(cls, value):
        if any(ord(character) < 32 or 127 <= ord(character) <= 159 or character in "\u2028\u2029"
               for character in value):
            raise ValueError("display name must be a single line")
        return value


class AccountListQuery(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    status: Literal["PENDING_ACTIVATION", "ACTIVE"] | None = None
    brand: str | None = Field(default=None, max_length=120)
    search: str | None = Field(default=None, max_length=120)
    tier: Literal["REGISTERED", "OEM", "TEAM_OEM"] | None = None
    registeredFrom: date | None = None
    registeredTo: date | None = None
    limit: StrictInt = Field(default=50, ge=1, le=200)
    offset: StrictInt = Field(default=0, ge=0, le=9223372036854775807)
