from __future__ import annotations

import asyncio
from collections import OrderedDict
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, replace
import hashlib
import json
from typing import Any


CATALOG_UI_SNAPSHOT_KEYS = ("geo-grid", "tou-plans", "proxy-tariffs")


@dataclass(frozen=True, slots=True)
class CatalogUiSnapshotResult:
    body: bytes
    etag: str
    generation: int
    source_updated_at: str
    stale: bool = False
    refresh_failed: bool = False
    cache_status: str = "bypass"
    snapshot_cache_bytes: int = 0
    total_cache_bytes: int = 0
    snapshot_bypass_count: int = 0


GenerationLoader = Callable[[str], Awaitable[tuple[int, str]]]
SnapshotBuilder = Callable[[str, int, str], Awaitable[dict[str, Any]]]


class CatalogUiSnapshotCache:
    """Fixed-key encoded-byte cache; it never persists bodies or request variants."""

    def __init__(
        self,
        *,
        max_snapshot_bytes_per_key: int = 2 * 1024 * 1024,
        max_snapshot_bytes: int = 6 * 1024 * 1024,
        max_replacement_peak_bytes: int = 8 * 1024 * 1024,
        max_region_entries: int = 128,
        max_region_bytes_per_entry: int = 1024 * 1024,
        max_region_bytes: int = 8 * 1024 * 1024,
    ) -> None:
        self.max_snapshot_bytes_per_key = max_snapshot_bytes_per_key
        self.max_snapshot_bytes = max_snapshot_bytes
        self.max_replacement_peak_bytes = max_replacement_peak_bytes
        self.max_region_entries = max_region_entries
        self.max_region_bytes_per_entry = max_region_bytes_per_entry
        self.max_region_bytes = max_region_bytes
        self._snapshots: dict[str, CatalogUiSnapshotResult] = {}
        self._snapshot_bytes = 0
        self._region_entries: OrderedDict[str, bytes] = OrderedDict()
        self._region_bytes = 0
        self._key_locks = {key: asyncio.Lock() for key in CATALOG_UI_SNAPSHOT_KEYS}
        self._global_rebuild = asyncio.Semaphore(1)
        self._ledger_lock = asyncio.Lock()
        self._snapshot_bypass_count = 0
        self.max_observed_replacement_peak = 0

    @staticmethod
    def _validate_key(catalog_type: str) -> None:
        if catalog_type not in CATALOG_UI_SNAPSHOT_KEYS:
            raise ValueError("catalog UI snapshot key must be one of the three GLOBAL catalog types")

    @staticmethod
    def _encode(payload: dict[str, Any]) -> bytes:
        return json.dumps(
            payload,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")

    @staticmethod
    def _etag(body: bytes) -> str:
        return f'"{hashlib.sha256(body).hexdigest()}"'

    def _validated_body(self, catalog_type: str, payload: dict[str, Any]) -> bytes:
        if payload.get("catalogType") != catalog_type:
            raise ValueError("snapshot builder returned a different catalog type")
        if "generatedAt" in payload:
            raise ValueError("snapshot bodies cannot contain request-time timestamps")
        return self._encode(payload)

    def _with_counters_unlocked(self, result: CatalogUiSnapshotResult) -> CatalogUiSnapshotResult:
        return replace(
            result,
            snapshot_cache_bytes=self._snapshot_bytes,
            total_cache_bytes=self.total_bytes,
            snapshot_bypass_count=self._snapshot_bypass_count,
        )

    async def _with_current_counters(self, result: CatalogUiSnapshotResult) -> CatalogUiSnapshotResult:
        async with self._ledger_lock:
            return self._with_counters_unlocked(result)

    async def get(
        self,
        catalog_type: str,
        generation_loader: GenerationLoader,
        builder: SnapshotBuilder,
    ) -> CatalogUiSnapshotResult:
        self._validate_key(catalog_type)
        generation, source_updated_at = await generation_loader(catalog_type)
        cached = self._snapshots.get(catalog_type)
        if cached is not None and cached.generation == generation:
            return await self._with_current_counters(cached)

        async with self._key_locks[catalog_type]:
            generation, source_updated_at = await generation_loader(catalog_type)
            cached = self._snapshots.get(catalog_type)
            if cached is not None and cached.generation == generation:
                return await self._with_current_counters(cached)
            try:
                async with self._global_rebuild:
                    payload = await builder(catalog_type, generation, source_updated_at)
                    body = self._validated_body(catalog_type, payload)
                    confirmed_generation, confirmed_updated_at = await generation_loader(catalog_type)
                    if (confirmed_generation, confirmed_updated_at) != (generation, source_updated_at):
                        payload = await builder(catalog_type, confirmed_generation, confirmed_updated_at)
                        body = self._validated_body(catalog_type, payload)
                        final_generation, final_updated_at = await generation_loader(catalog_type)
                        if (final_generation, final_updated_at) != (confirmed_generation, confirmed_updated_at):
                            raise RuntimeError("catalog snapshot generation changed during rebuild")
                        generation, source_updated_at = final_generation, final_updated_at
                result = CatalogUiSnapshotResult(
                    body=body,
                    etag=self._etag(body),
                    generation=generation,
                    source_updated_at=source_updated_at,
                )
                if len(body) <= self.max_snapshot_bytes_per_key:
                    async with self._ledger_lock:
                        old_size = 0 if cached is None else len(cached.body)
                        replacement_peak = self._snapshot_bytes + len(body)
                        self.max_observed_replacement_peak = max(self.max_observed_replacement_peak, replacement_peak)
                        next_size = self._snapshot_bytes - old_size + len(body)
                        if replacement_peak <= self.max_replacement_peak_bytes and next_size <= self.max_snapshot_bytes:
                            self._snapshot_bytes = next_size
                            result = self._with_counters_unlocked(replace(result, cache_status="stored"))
                            self._snapshots[catalog_type] = result
                if result.cache_status != "stored":
                    async with self._ledger_lock:
                        self._snapshot_bypass_count += 1
                        result = self._with_counters_unlocked(result)
                return result
            except Exception:
                if cached is None:
                    raise
                stale = CatalogUiSnapshotResult(
                    body=cached.body,
                    etag=cached.etag,
                    generation=cached.generation,
                    source_updated_at=cached.source_updated_at,
                    stale=True,
                    refresh_failed=True,
                    cache_status="stale",
                )
                return await self._with_current_counters(stale)

    async def get_region(self, key: str) -> bytes | None:
        async with self._ledger_lock:
            value = self._region_entries.get(key)
            if value is not None:
                self._region_entries.move_to_end(key)
            return value

    async def put_region(self, key: str, body: bytes) -> bool:
        if len(body) > self.max_region_bytes_per_entry:
            return False
        async with self._ledger_lock:
            previous = self._region_entries.pop(key, None)
            if previous is not None:
                self._region_bytes -= len(previous)
            self._region_entries[key] = body
            self._region_bytes += len(body)
            while len(self._region_entries) > self.max_region_entries or self._region_bytes > self.max_region_bytes:
                _, evicted = self._region_entries.popitem(last=False)
                self._region_bytes -= len(evicted)
            return key in self._region_entries

    @property
    def snapshot_bytes(self) -> int:
        return self._snapshot_bytes

    @property
    def region_bytes(self) -> int:
        return self._region_bytes

    @property
    def total_bytes(self) -> int:
        return self._snapshot_bytes + self._region_bytes
