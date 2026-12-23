from __future__ import annotations

from yhcpower_platform.catalog_import.tariff_v5_publication import partition_source_rows, project_key_values


def source_row(key: str, row_key: str, price: str | None, *, status: str = "CLEAN") -> dict[str, str]:
    return {
        "business_key": key, "row_key": row_key, "cleaning_status": status,
        "flat_cny_kwh": "" if price is None else price,
    }


def component(row_key: str, code: str, value: str) -> dict[str, str]:
    return {"row_key": row_key, "component_code": code, "price_cny_kwh": value,
            "source_locator": f"source#{row_key}:{code}:{value}"}


def test_partition_source_rows_never_chooses_conflicting_main_price() -> None:
    rows = [source_row("conflict", "r1", "0", status="CONFLICT"),
            source_row("conflict", "r2", "0.2", status="CONFLICT"),
            source_row("clear", "r3", None)]
    groups = partition_source_rows(rows, [])
    assert groups["conflict"].selected_row is None
    assert {row["row_key"] for row in groups["conflict"].source_rows} == {"r1", "r2"}
    assert groups["clear"].selected_row["flat_cny_kwh"] == ""


def test_partition_source_rows_keeps_zero_and_marks_only_disputed_component() -> None:
    rows = [source_row("key", "r1", "0")]
    components = [component("r1", "CLEAR_ZERO", "0"), component("r1", "DISPUTED", "0"),
                  component("r1", "DISPUTED", "0.2")]
    group = partition_source_rows(rows, components)["key"]
    assert group.selected_row is rows[0]
    assert group.clear_components == {"CLEAR_ZERO": "0"}
    assert group.pending_component_codes == ("DISPUTED",)
    assert [item["price_cny_kwh"] for item in group.component_options["DISPUTED"]] == ["0", "0.2"]
    formal = project_key_values(group)
    assert formal["rates"] == [{"tierCode": "FLAT", "energyPrice": "0"}]
    assert formal["components"] == [{"componentCode": "CLEAR_ZERO", "energyPrice": "0"}]
    assert formal["pendingComponentCodes"] == ["DISPUTED"]


def test_identical_duplicate_prices_are_one_key_without_losing_sources() -> None:
    rows = [source_row("key", "later", "0.5", status="DUPLICATE"),
            source_row("key", "earlier", "0.5", status="DUPLICATE")]
    group = partition_source_rows(rows, [component("later", "FEE", "0.1")])["key"]
    assert group.selected_row["row_key"] == "earlier"
    assert group.clear_components == {"FEE": "0.1"}
    assert len(group.source_rows) == 2
