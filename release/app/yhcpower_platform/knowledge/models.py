import base64
import binascii
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator
from urllib.parse import urlsplit


Identifier = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9-]{0,63}$")]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=180, pattern=r"^[^\x00]+$")]
BodyText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=24_000, pattern=r"^[^\x00]+$")]
Revision = Annotated[int, Field(strict=True, ge=0, lt=9007199254740991)]
COVER_BYTES = 48 * 1024
COVER_PNG = "data:image/png;base64"
COVER_JPEG = "data:image/jpeg;base64"
JPEG_FRAME_MARKERS = frozenset({0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf})


def cover_dimensions(prefix, image):
    if prefix == COVER_PNG:
        if (image.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR")
                and image.endswith(b"\x00\x00\x00\x00IEND\xaeB`\x82") and b"IDAT" in image):
            return int.from_bytes(image[16:20], "big"), int.from_bytes(image[20:24], "big")
        return ()
    if not (image.startswith(b"\xff\xd8\xff") and image.endswith(b"\xff\xd9") and b"\xff\xda" in image):
        return ()
    index = 2
    while index + 4 < len(image) and image[index] == 0xff:
        index += 1
        if image[index] == 0xff:
            continue
        marker = image[index]
        index += 1
        size = int.from_bytes(image[index:index + 2], "big")
        if size < 2 or index + size > len(image) or marker in (0xd9, 0xda):
            break
        if marker in JPEG_FRAME_MARKERS and size >= 8:
            return int.from_bytes(image[index + 5:index + 7], "big"), int.from_bytes(image[index + 3:index + 5], "big")
        index += size
    return ()


class KnowledgeError(Exception):
    def __init__(self, code, status):
        self.code, self.status = code, status
        super().__init__(code)


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SaveFeatured(Input):
    expectedRevision: Revision
    articles: list[Identifier] = Field(max_length=8)

    @field_validator("articles")
    @classmethod
    def validate_articles(cls, value):
        if len(set(value)) != len(value):
            raise ValueError("An article can be featured once")
        return value


class Citation(Input):
    id: Identifier
    title: ShortText
    locator: ShortText | None = None
    url: str | None = Field(default=None, max_length=1600)

    @field_validator("url")
    @classmethod
    def validate_url(cls, value):
        if value is not None:
            try:
                url = urlsplit(value)
                if (url.scheme != "https" or not url.hostname or url.username or url.password
                        or any(char.isspace() or ord(char) < 32 for char in value)):
                    raise ValueError()
            except ValueError:
                raise ValueError("An HTTPS source link is required") from None
        return value


class Excerpt(Input):
    id: Identifier
    section: ShortText
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1400)]
    sources: list[Citation] = Field(min_length=1, max_length=8)


class Layer(Input):
    id: Literal["A", "B", "C", "ARTICLE"]
    text: BodyText


class WechatSource(Input):
    account: ShortText
    originalUrl: str = Field(max_length=1000)
    publishedOn: date | None

    @field_validator("originalUrl")
    @classmethod
    def validate_article_url(cls, value):
        try:
            url = urlsplit(value)
            if (url.scheme != "https" or url.netloc != "mp.weixin.qq.com"
                    or not (url.path == "/s" and url.query or url.path.startswith("/s/") and len(url.path) > 3)
                    or url.fragment or any(char.isspace() or ord(char) < 32 for char in value)):
                raise ValueError()
        except ValueError:
            raise ValueError("A WeChat article link is required") from None
        return value


class DemoClip(Input):
    id: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9-]{0,31}$")]
    anchor: ShortText
    caption: ShortText


class ReaderDemo(Input):
    path: Annotated[str, StringConstraints(pattern=r"^/knowledge-v2/demos/[0-9]{2}-[a-z0-9-]+\.html$")]
    inline: list[DemoClip] = Field(max_length=32)


DrawingName = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z-]{0,31}$")]
FigureText = Annotated[str, StringConstraints(min_length=1, max_length=60, pattern=r"^[^\x00]+$")]
Tone = Literal["blue", "green", "orange", "red", "purple", "yellow", "teal", "grey"]
Place = Annotated[float, Field(ge=-600, le=1200)]


class SceneItem(Input):
    art: DrawingName
    x: Place
    y: Place
    s: float | None = Field(default=None, gt=0, le=6)
    tone: Tone | None = None
    look: DrawingName | None = None
    dx: Place | None = None
    dy: Place | None = None


class SceneLabel(Input):
    text: FigureText
    x: Place
    y: Place
    tone: Literal["light", "dark", "warm"] | None = None


class Scene(Input):
    sky: DrawingName
    items: list[SceneItem] = Field(max_length=24)
    labels: list[SceneLabel] | None = Field(default=None, max_length=8)


class FigureItem(Input):
    icon: DrawingName | None = None
    name: Annotated[str, StringConstraints(max_length=40)]
    text: Annotated[str, StringConstraints(max_length=60)] | None = None
    value: float | None = Field(default=None, ge=0)


class FigurePanel(Input):
    title: FigureText
    kind: Literal["flow", "bars", "rows", "pair", "big", "curve"]
    tone: Literal["blue", "yellow", "green", "red"] | None = None
    items: list[FigureItem] = Field(min_length=1, max_length=13)


class FigureAnswer(Input):
    name: FigureText
    text: FigureText


class Figure(Input):
    title: FigureText
    say: FigureText | None = None
    answer: FigureAnswer
    panels: list[FigurePanel] = Field(min_length=2, max_length=6)
    key: FigureText


class ReaderMedia(Input):
    scene: Scene | None = None
    figure: Figure | None = None
    order: int | None = Field(default=None, strict=True, ge=1, le=1000)
    thumbnail: Annotated[str, StringConstraints(pattern=r"^/knowledge-v2/assets/thumbs/[a-z0-9-]+-landscape\.jpg$")] | None = None
    image: Annotated[str, StringConstraints(pattern=r"^/knowledge-v2/assets/covers/[a-z0-9-]+-landscape\.jpg$")] | None = None
    demo: ReaderDemo | None = None
    visualAssets: list[Identifier] | None = Field(default=None, max_length=8)
    links: list[Identifier] | None = Field(default=None, min_length=1, max_length=8)
    direct: bool | None = None
    supersedes: list[Identifier] | None = Field(default=None, min_length=1, max_length=8)

    @model_validator(mode="after")
    def validate_media(self):
        if self.figure and not self.scene:
            raise ValueError("A figure needs its scene")
        if (self.thumbnail is None) != (self.image is None):
            raise ValueError("Both sizes of the landscape cover are required")
        if self.direct and len(self.links or []) != 1:
            raise ValueError("A direct entry requires one target")
        return self


class Article(Input):
    categoryId: Identifier
    title: ShortText
    summary: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    coverImage: str | None = Field(default=None, max_length=COVER_BYTES // 3 * 4 + len("data:image/jpeg;base64,"))
    aliases: list[ShortText] = Field(default_factory=list, max_length=24)
    kind: Literal["KNOWLEDGE", "WECHAT"]
    visibility: Literal["GUEST", "LOGIN", "OEM", "MEMBER"] = "LOGIN"
    sourceVersion: ShortText | None = None
    layers: list[Layer] = Field(min_length=1, max_length=3)
    sources: list[Citation] = Field(default_factory=list, max_length=24)
    excerpts: list[Excerpt] = Field(default_factory=list, max_length=24)
    externalSource: WechatSource | None = None
    reader: ReaderMedia | None = None

    @field_validator("coverImage")
    @classmethod
    def validate_cover(cls, value):
        if value is None:
            return None
        prefix, _, payload = value.partition(",")
        if prefix in (COVER_PNG, COVER_JPEG):
            try:
                image = base64.b64decode(payload, validate=True)
            except (ValueError, binascii.Error):
                image = b""
            dimensions = cover_dimensions(prefix, image)
            if len(image) <= COVER_BYTES and dimensions and all(1 <= side <= 1280 for side in dimensions):
                return value
        raise ValueError("A PNG or JPEG cover up to 48 KiB and 1280 pixels per side is required")

    @model_validator(mode="after")
    def validate_content(self):
        layer_ids = [layer.id for layer in self.layers]
        expected = ["A", "B", "C"] if self.kind == "KNOWLEDGE" else ["ARTICLE"]
        if layer_ids != expected or (self.externalSource is None) != (self.kind == "KNOWLEDGE"):
            raise ValueError("Article structure is invalid")
        if len({part.id for part in self.excerpts}) != len(self.excerpts):
            raise ValueError("Duplicate excerpt identifiers")
        if len({source.id for source in self.sources}) != len(self.sources):
            raise ValueError("Duplicate source identifiers")
        return self


class SaveArticle(Article):
    expectedRevision: Revision


class SaveCategory(Input):
    expectedRevision: Revision
    label: ShortText
    position: int = Field(strict=True, ge=0, le=9999)


class ChangePublication(Input):
    expectedRevision: Revision
    desktop: bool = Field(strict=True)
    ai: bool = Field(strict=True)


class Expected(Input):
    expectedRevision: Revision
