"""What the official account answers by itself, edited in the admin."""
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

# WeChat takes at most 2048 bytes per text reply; the links to the site are added to it.
ReplyText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500, pattern=r'^[^\x00-\x09\x0b-\x1f<>]*$')]


class SaveServiceAccountReplies(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expectedRevision: int = Field(strict=True, ge=1, lt=2**53 - 1)
    welcome: ReplyText
    answerEnabled: bool = Field(strict=True)
    answer: ReplyText
