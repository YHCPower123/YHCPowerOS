"""What the public download page offers, and its administrator-only editor."""
import re
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from ..site_identity import OWN_HOSTS

HOSTS = {
    'baidu': re.compile(r'pan\.baidu\.com'),
    'quark': re.compile(r'pan\.quark\.cn'),
    'wework': re.compile(r'(?:drive|work|doc)\.weixin\.qq\.com|docs\.qq\.com'),
    'feishu': re.compile(r'(?:[a-z0-9-]+\.)*feishu\.cn'),
}
# Installers in the site's own object storage, on a host of the site's own domain.
SERVER_HOST = OWN_HOSTS
Link = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2048)]
Version = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r'^(?:[0-9]{1,6}(?:\.[0-9]{1,6}){2})?$')]
NET_DISKS = ('baidu', 'quark')
CHANNELS = {'baidu': '百度网盘', 'quark': '夸克网盘', 'wework': '企业微信', 'feishu': '飞书'}


def older(version, than):
    return bool(version and than) and tuple(map(int, version.split('.'))) < tuple(map(int, than.split('.')))


def behind(settings):
    """The channels on the download page that still hold an older installer."""
    return [channel for channel in settings['channels'] if channel['enabled'] and older(channel.get('version'), settings['version'])]


def https_link(value, hosts):
    """The parsed link when it is a plain https address on one of the hosts."""
    if not re.fullmatch(r'[\x21-\x7e]+', value) or re.search(r'[\\"\'<>]', value):
        return None
    try:
        url = urlsplit(value)
    except ValueError:
        return None
    if url.scheme != 'https' or url.netloc != url.hostname or not hosts.fullmatch(url.netloc) or len(url.path) < 2:
        return None
    return url


class DownloadChannel(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: Literal['baidu', 'quark', 'wework', 'feishu']
    url: Link
    code: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r'^[A-Za-z0-9]{0,16}$')]
    version: Version = ''  # what lies there; somebody uploads it by hand
    enabled: bool = Field(strict=True)

    @model_validator(mode='after')
    def link_belongs_to_the_channel(self):
        if (self.url or self.enabled) and https_link(self.url, HOSTS[self.id]) is None:
            raise ValueError('The link must be an https address of this channel')
        return self


class DownloadSettings(BaseModel):
    model_config = ConfigDict(extra='forbid')
    version: Version
    sizeBytes: int = Field(strict=True, ge=0, lt=2**40)
    sha256: Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, pattern=r'^(?:[0-9a-fA-F]{64})?$')]
    serverUrl: Link
    # What else lies on the net disks, shown on their cards.
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=40, pattern=r'^[^\x00-\x1f]*$')] = ''
    channels: list[DownloadChannel] = Field(min_length=len(HOSTS), max_length=len(HOSTS))

    @field_validator('serverUrl')
    @classmethod
    def file_in_our_storage(cls, value):
        url = https_link(value, SERVER_HOST) if value else None
        if value and (url is None or url.query or url.fragment or not url.path.lower().endswith(('.zip', '.exe'))):
            raise ValueError('The link must be an installer on the download domain')
        return value

    @model_validator(mode='after')
    def every_channel_once(self):
        if {channel.id for channel in self.channels} != set(HOSTS):
            raise ValueError('Every channel appears once')
        return self


class SaveDownloadSettings(DownloadSettings):
    expectedRevision: int = Field(strict=True, ge=1, lt=2**53 - 1)
