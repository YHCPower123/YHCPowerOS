"""Project machine-readable source warnings from formal catalog source identities."""

from __future__ import annotations

from typing import Any


def source_issues(source_refs: list[dict[str, Any]]) -> list[dict[str, str]]:
    """A user-confirmed date is not itself a discrepancy; the source says so explicitly."""
    return [
        {
            "severity": "WARNING",
            "code": "EFFECTIVE_DATE_USER_CONFIRMED_PUBLIC_NOTICE_DIFF",
            "sourceId": source["sourceId"],
        }
        for source in source_refs
        if source.get("sourceTypeCode") == "PUBLIC_IMPLEMENTATION_DISCREPANCY"
        and isinstance(source.get("sourceId"), str)
    ]
