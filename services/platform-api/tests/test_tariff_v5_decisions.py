from __future__ import annotations

import asyncio
from dataclasses import replace
import os

import asyncpg
import pytest

from yhcpower_platform.catalog_import.tariff_v5_decisions import V5TariffDecisionService, _select_values
from yhcpower_platform.catalog_import.tariff_v5_publication import partition_source_rows


def _row(key: str, row_key: str, value: str) -> dict[str, str]:
    return {"business_key": key, "row_key": row_key, "flat_cny_kwh": value,
            "cleaning_status": "CONFLICT" if key == "conflict" else "CLEAN"}


def test_main_conflict_requires_exact_source_choice_and_preserves_zero() -> None:
    group = partition_source_rows([_row("conflict", "r1", "0"), _row("conflict", "r2", "0.2")], [])["conflict"]
    with pytest.raises(Exception, match="Choose one source row"):
        _select_values(group, None, {})
    selected, values, choices = _select_values(group, "r1", {})
    assert selected["row_key"] == "r1"
    assert values["rates"] == [{"tierCode": "FLAT", "energyPrice": "0"}]
    assert choices == []


def test_partial_component_choice_keeps_other_code_pending() -> None:
    row = _row("clear", "r1", "")
    components = [
        {"row_key": "r1", "component_code": code, "price_cny_kwh": value, "source_locator": "source"}
        for code, value in (("A", "0"), ("A", "0.2"), ("B", "1"), ("B", "2"))
    ]
    group = partition_source_rows([row], components)["clear"]
    _, values, chosen = _select_values(group, None, {"A": 0})
    assert values["components"] == [{"componentCode": "A", "energyPrice": "0"}]
    assert values["pendingComponentCodes"] == ["B"]
    assert len(chosen) == 1
    continued = replace(group, clear_components={"A": "0"}, pending_component_codes=("B",))
    _, values, _ = _select_values(continued, None, {"B": 1})
    assert values["components"] == [
        {"componentCode": "A", "energyPrice": "0"},
        {"componentCode": "B", "energyPrice": "2"},
    ]
    assert values["pendingComponentCodes"] == []


@pytest.mark.skipif(not os.getenv("YHC_V5_DECISION_TEST_DATABASE_URL"), reason="local development database URL not supplied")
@pytest.mark.parametrize("candidate_id,expected_main_conflict", [
    ("333b0b3e-19e5-593b-8745-f025806747df", False),
    ("43fa23bb-e529-587c-b361-b22da0ceec71", True),
])
def test_real_publication_rolls_back_entire_outer_transaction(
    monkeypatch: pytest.MonkeyPatch, candidate_id: str, expected_main_conflict: bool,
) -> None:
    """Exercise every insert/FK/trigger against dev without retaining a user decision."""
    async def run() -> None:
        url = os.environ["YHC_V5_DECISION_TEST_DATABASE_URL"]
        service = V5TariffDecisionService(url)
        page = await service.list_choices(candidate_id, page=1, page_size=50, year=None, month=None)
        choice = next(item for item in page["items"] if item["mainPriceConflict"] == expected_main_conflict)
        selections = ({choice["pendingComponentCodes"][0]: 0}
                      if not expected_main_conflict else {})
        original_connect = asyncpg.connect

        class RollbackConnection:
            def __init__(self, connection: asyncpg.Connection, outer: asyncpg.Transaction) -> None:
                self.connection = connection
                self.outer = outer

            def __getattr__(self, name: str):
                return getattr(self.connection, name)

            async def close(self) -> None:
                await self.outer.rollback()
                await self.connection.close()

        async def connect_rolled(*args, **kwargs):
            connection = await original_connect(*args, **kwargs)
            outer = connection.transaction()
            await outer.start()
            return RollbackConnection(connection, outer)

        monkeypatch.setattr(asyncpg, "connect", connect_rolled)
        result = await service.publish_choice(
            candidate_id, candidate_revision=page["candidateRevision"],
            business_key=choice["businessKey"],
            expected_publication_revision=choice["publicationRevision"],
            selected_row_key=choice["rowOptions"][0]["rowKey"] if expected_main_conflict else None,
            component_choices=selections,
            actor_id="00000000-0000-4000-8000-000000000001",
        )
        assert result["status"] == "PUBLISHED" and result["publicationRevision"] == (1 if expected_main_conflict else 2)
        connection = await original_connect(url)
        try:
            assert not await connection.fetchval("SELECT EXISTS(SELECT 1 FROM catalog_release WHERE release_id=$1::uuid)", result["releaseId"])
        finally:
            await connection.close()

    asyncio.run(run())


@pytest.mark.skipif(not os.getenv("YHC_V5_DECISION_TEST_DATABASE_URL"), reason="local development database URL not supplied")
def test_stale_revision_and_sequential_component_choices_preserve_old_release(monkeypatch: pytest.MonkeyPatch) -> None:
    async def run() -> None:
        url = os.environ["YHC_V5_DECISION_TEST_DATABASE_URL"]
        candidate_id = "6c1a322c-f5cf-5c8b-93c1-26567965185b"
        service = V5TariffDecisionService(url)
        first_page = await service.list_choices(candidate_id, page=1, page_size=50, year=None, month=None)
        chosen = None
        for page_number in range(1, 12):
            page = first_page if page_number == 1 else await service.list_choices(
                candidate_id, page=page_number, page_size=50, year=None, month=None)
            chosen = next((item for item in page["items"] if not item["mainPriceConflict"]
                           and len(item["pendingComponentCodes"]) >= 2), None)
            if chosen is not None:
                break
        assert chosen is not None
        first_code, second_code = chosen["pendingComponentCodes"][:2]
        original_connect = asyncpg.connect
        connection = await original_connect(url)
        outer = connection.transaction()
        await outer.start()

        class SharedConnection:
            def __getattr__(self, name: str):
                return getattr(connection, name)

            async def close(self) -> None:
                pass

        async def connect_shared(*args, **kwargs):
            return SharedConnection()

        monkeypatch.setattr(asyncpg, "connect", connect_shared)
        arguments = dict(candidate_revision=first_page["candidateRevision"],
                         business_key=chosen["businessKey"], selected_row_key=None,
                         actor_id="00000000-0000-4000-8000-000000000001")
        try:
            with pytest.raises(Exception, match="published while you were reviewing"):
                await service.publish_choice(candidate_id, expected_publication_revision=0,
                                             component_choices={first_code: 0}, **arguments)
            first = await service.publish_choice(candidate_id,
                                                 expected_publication_revision=chosen["publicationRevision"],
                                                 component_choices={first_code: 0}, **arguments)
            old_pending = await connection.fetchval(
                "SELECT pending_component_codes FROM proxy_tariff_v3 WHERE release_id=$1::uuid", first["releaseId"])
            old_components = await connection.fetch(
                "SELECT component_code,energy_price FROM proxy_tariff_component_v3 WHERE release_id=$1::uuid ORDER BY component_code",
                first["releaseId"])
            second = await service.publish_choice(candidate_id,
                                                  expected_publication_revision=first["publicationRevision"],
                                                  component_choices={second_code: 0}, **arguments)
            assert second["publicationRevision"] == first["publicationRevision"] + 1
            assert await connection.fetchval("SELECT status FROM catalog_release WHERE release_id=$1::uuid", first["releaseId"]) == "INACTIVE"
            assert await connection.fetchval("SELECT status FROM catalog_release WHERE release_id=$1::uuid", second["releaseId"]) == "PUBLISHED"
            assert len(second["pendingComponentCodes"]) == len(old_pending) - 1
            assert await connection.fetchval(
                "SELECT pending_component_codes FROM proxy_tariff_v3 WHERE release_id=$1::uuid", first["releaseId"]) == old_pending
            assert await connection.fetch(
                "SELECT component_code,energy_price FROM proxy_tariff_component_v3 WHERE release_id=$1::uuid ORDER BY component_code",
                first["releaseId"]) == old_components
            new_components = await connection.fetch(
                "SELECT component_code,energy_price FROM proxy_tariff_component_v3 WHERE release_id=$1::uuid ORDER BY component_code",
                second["releaseId"])
            assert first_code in [item["component_code"] for item in new_components]
            assert second_code in [item["component_code"] for item in new_components]
        finally:
            await outer.rollback()
            await connection.close()

    asyncio.run(run())
