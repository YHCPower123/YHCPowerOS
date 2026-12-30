"""Validation and template identity for proposal catalog releases."""
import base64
import binascii
import re
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ProposalKind = Literal['templates', 'companies']
LEGACY_TEMPLATE_FORMATS = {'brief-v1': ['H5', 'PNG'], 'detail-v1': ['PDF']}
BUILTIN_LEVELS = {'brief-v1': 'BRIEF', 'detail-v1': 'DETAILED'}
TEMPLATE_FORMATS = ('H5', 'PNG', 'PPT', 'PDF', 'WORD', 'EXCEL')
PLATFORM_COMPANY_ID = '6354843f-2e44-4e65-9bf4-8f38a73bf6c7'
ProposalScope = Literal['PLATFORM', 'OEM']
MAX_IMAGE_BYTES = 512 * 1024
IMAGE_DATA_URL = re.compile(r'data:image/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})')
ShortText = Annotated[str, Field(max_length=200)]


class ProposalCatalogError(Exception):
    def __init__(self, code, status, fields=()):
        super().__init__(code)
        self.status = status
        self.detail = {'code': code, 'missingFields': fields} if fields else code


class Content(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)

    @field_validator('*', mode='before')
    @classmethod
    def valid_text(cls, value):
        if isinstance(value, str):
            value.encode('utf-8')
            if '\x00' in value:
                raise ValueError('Embedded NUL')
        return value


class NamedContent(Content):
    name: ShortText = ''


class TemplateVariant(Content):
    level: Literal['BRIEF', 'DETAILED']
    format: Literal['H5', 'PNG', 'PPT', 'PDF', 'WORD', 'EXCEL']


class TemplateContent(NamedContent):
    variants: list[TemplateVariant] = Field(default_factory=list, max_length=12)

    @model_validator(mode='after')
    def distinct_variants(self):
        if len({(variant.level, variant.format) for variant in self.variants}) != len(self.variants):
            raise ValueError('Duplicate template variant')
        return self


class Case(Content):
    name: ShortText = ''
    description: str = Field(default='', max_length=2000)


class Contact(Content):
    name: ShortText = ''
    phone: str = Field(default='', max_length=80)


class CompanyContent(NamedContent):
    introduction: str = Field(default='', max_length=5000)
    address: str = Field(default='', max_length=500)
    website: str = Field(default='', max_length=1000)
    phone: str = Field(default='', max_length=80)
    logo: str | None = None
    qrCode: str | None = None
    cases: list[Case] = Field(default_factory=list, max_length=30)
    contacts: list[Contact] = Field(default_factory=list, max_length=30)

    @field_validator('website')
    @classmethod
    def valid_website(cls, value):
        if value:
            url = urlsplit(value)
            if (url.scheme not in ('http', 'https') or not url.hostname or url.username is not None
                    or any(character.isspace() or character == '\\' for character in value)):
                raise ValueError('Website must be an absolute HTTP(S) URL')
        return value

    @field_validator('logo', 'qrCode')
    @classmethod
    def valid_image(cls, value):
        if value is None:
            return value
        if len(value) <= 4 * ((MAX_IMAGE_BYTES + 2) // 3) + len('data:image/jpeg;base64,'):
            match = IMAGE_DATA_URL.fullmatch(value)
            if match:
                mime, encoded = match.groups()
                try:
                    image = base64.b64decode(encoded, validate=True)
                except binascii.Error:
                    image = b''
                signature = b'\x89PNG\r\n\x1a\n' if mime == 'png' else b'\xff\xd8\xff'
                if len(signature) < len(image) <= MAX_IMAGE_BYTES and image.startswith(signature):
                    return value
        raise ValueError('Expected PNG/JPEG image data up to 512 KiB')


class RevisionInput(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    expectedRevision: int = Field(ge=0, lt=9007199254740991)


class SaveInput(RevisionInput):
    content: dict
    scope: ProposalScope | None = None
    ownerAccountId: str | None = None
    companyId: str | None = None
