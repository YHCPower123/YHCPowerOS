"""The rule files for people name every column that the tables have."""
from pathlib import Path

from yhcpower_platform.data_import.mechanism_price import MechanismPrice
from yhcpower_platform.data_import.province_reference import ProvinceCarbon, StorageRevenue
from yhcpower_platform.data_import.proxy_tariff import ProxyTariffMonth
from yhcpower_platform.data_import.pv_reference import PvReferenceHours
from yhcpower_platform.data_import.tou_plan import SLOTS, TouPlanMonth
from yhcpower_platform.residential_book.workbook import COLUMNS
from yhcpower_platform.weather_resource.collect import ADDRESS, HEADERS
from yhcpower_platform.weather_resource.importer import PARAMS

RULES = Path(__file__).resolve().parents[3] / "docs/data-collection"


def section(file: str, title: str) -> str:
    text = (RULES / file).read_text(encoding="utf-8")
    assert f"\n## {title}\n" in text
    return text.split(f"\n## {title}\n")[1].split("\n## ")[0]


def headers(kind) -> list[str]:
    return [column.header for column in kind(None).columns]


def test_every_column_has_a_rule():
    tables = [("电价.md", "分时时段", [c.header for c in TouPlanMonth.columns if c.header not in SLOTS]),
              ("电价.md", "代理购电价", [c.header for c in ProxyTariffMonth.columns]), ("电价.md", "居民电价", COLUMNS),
              ("上网电价和市场.md", "机制电价", [c.header for c in MechanismPrice.columns]),
              ("上网电价和市场.md", "碳排放因子", headers(ProvinceCarbon)), ("上网电价和市场.md", "独立储能收益", headers(StorageRevenue)),
              ("气候和光伏.md", "光伏参考小时数", [c.header for c in PvReferenceHours.columns]),
              ("气候和光伏.md", "气候资源", [*HEADERS, ADDRESS, *PARAMS.values()])]
    for file, title, columns in tables:
        text = section(file, title)
        assert columns and not [name for name in columns if name not in text], title


def test_tables_are_named_as_in_the_admin():
    text = "".join(path.read_text(encoding="utf-8") for path in RULES.glob("*.md"))
    for kind in (TouPlanMonth, ProxyTariffMonth, MechanismPrice, ProvinceCarbon, StorageRevenue, PvReferenceHours):
        assert f"「表格导入 → {kind.title}」" in text
