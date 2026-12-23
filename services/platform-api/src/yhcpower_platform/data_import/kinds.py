"""What an importable table looks like. Each kind of data describes its columns and how to read and write itself."""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
import re


class ImportError_(Exception):
    """A message for the person at the screen, in their words."""

    def __init__(self, code: str, message: str, status: int = 422):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


@dataclass(frozen=True)
class Column:
    field: str
    header: str
    kind: str = "text"            # text | number | yesno | month
    identity: bool = False        # part of what makes a row "the same row"
    required: bool = False
    note: str = ""
    minimum: Decimal | None = None
    readonly: bool = False        # shown in the download for orientation, never read back


@dataclass(frozen=True)
class Parameter:
    name: str
    label: str
    pattern: str
    example: str


def lines(text: str) -> str:
    """Line breaks kept, everything else about spacing made the same on both sides of a comparison."""
    kept = [re.sub(r"[^\S\n]+", " ", line).strip() for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    return "\n".join(kept).strip("\n")


def number_text(value) -> str:
    """One spelling per number, so 0.650 in the sheet and 0.65 in the system count as equal."""
    if value is None or value == "":
        return ""
    if isinstance(value, bool):
        raise InvalidOperation
    number = Decimal(str(value).strip().replace(",", "")) if not isinstance(value, float) else Decimal(repr(value))
    if not number.is_finite():
        raise InvalidOperation
    number = number.quantize(Decimal("0.00000001")).normalize()
    text = format(number, "f")
    return "0" if text in ("-0", "") else text


def cell_text(column: Column, value) -> str:
    """The stored spelling of one cell; raises ValueError with what to fix."""
    if column.kind == "number":
        try:
            text = number_text(value)
        except (InvalidOperation, ValueError):
            raise ValueError(f"“{column.header}”填的“{value}”不是数字，请改成类似 0.6532 的数值，没有就留空") from None
        if text and column.minimum is not None and Decimal(text) < column.minimum:
            raise ValueError(f"“{column.header}”不能小于 {column.minimum}")
        return text
    if column.kind == "month":
        if hasattr(value, "strftime"):
            return value.strftime("%Y-%m")
        text = "" if value is None else str(int(value) if isinstance(value, float) and value.is_integer() else value).strip()
        found = re.fullmatch(r"([0-9]{4})[-/.年]?(0?[1-9]|1[0-2])月?", text)
        if text and found is None:
            raise ValueError(f"“{column.header}”请填成 2026-01 这样的年月")
        return f"{found[1]}-{int(found[2]):02d}" if found else ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    text = "" if value is None else str(value)
    # A name is one line. A remark may have several, and they are kept as written.
    text = re.sub(r"\s+", " ", text).strip() if column.identity or column.kind == "yesno" else lines(text)
    if column.kind == "yesno":
        if text in ("", "是", "含税", "Y", "y", "TRUE", "True", "true", "1"):
            return "是"
        if text in ("否", "不含税", "N", "n", "FALSE", "False", "false", "0"):
            return "否"
        raise ValueError(f"“{column.header}”请填“是”或“否”")
    return text


class Kind:
    """One importable table. Subclasses say where its rows live."""
    key: str
    title: str
    page: str                      # the admin page it belongs to
    role: str = "DATA"
    columns: tuple[Column, ...]
    parameters: tuple[Parameter, ...] = ()
    notes: tuple[str, ...] = ()
    unknown: str | None = None     # set when a row that matches nothing published is a mistake, not a new row

    def label(self, values: dict[str, str]) -> str:
        return " / ".join(values[c.field] for c in self.columns if c.identity and values.get(c.field))

    def key_of(self, values: dict[str, str]) -> tuple[str, ...]:
        return tuple(values.get(c.field, "") for c in self.columns if c.identity)

    def skip(self, values: dict[str, str]) -> bool:
        """A line the person left unfilled on purpose; it is not part of the upload."""
        return False

    async def defaults(self) -> dict[str, str]:
        """What to offer first for each parameter."""
        return {}

    async def checker(self, parameters: dict[str, str]):
        """A function that says what is wrong with one row's values, or None."""
        return lambda values: None

    async def current(self, parameters: dict[str, str]) -> list[dict]:
        """Published rows now: [{'values': {...}, 'ref': anything the kind needs to change that row}]."""
        raise NotImplementedError

    async def apply(self, parameters: dict[str, str], added: list[dict], changed: list[dict], *, source: str, actor_id: str) -> None:
        """Publish added rows ({'values'}) and changed rows ({'values','before','ref'}) for everyone."""
        raise NotImplementedError
