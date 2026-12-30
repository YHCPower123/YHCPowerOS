"""Catalog-owned revision Boundary for a dependent engineering publication.

The two reads bracket the existing MVCC GEO projection. Formal revisions are
monotonic and advance with all formal mutations. The same expected revision is
locked inside the dependent publication transaction before its first write.
"""
from __future__ import annotations
from ..database import connect as pooled_connect
import asyncpg
from .repository import PostgresCatalogRepository
from .service import CatalogService
async def read_resource_publication_context(database_url: str, country_code: str, business_month: str) -> dict:
    connection=await pooled_connect(database_url)
    try:
        before=await connection.fetchval("SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true")
        geo=await CatalogService(PostgresCatalogRepository(database_url)).list_published_geo_options(country_code,business_month+"-01T00:00:00Z",business_month=business_month)
        after=await connection.fetchval("SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true")
        if before!=after:raise ValueError("GEO_REVISION_CHANGED_DURING_READ")
        return {"geo":geo,"revision":before}
    finally:await connection.close()
async def lock_expected_publication_revision(connection, expected_revision: int) -> None:
    if type(expected_revision) is not int or expected_revision<0:raise ValueError("explicit catalog revision is required")
    actual=await connection.fetchval("SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
    if actual!=expected_revision:raise ValueError("GEO_REVISION_CHANGED_BEFORE_PUBLICATION")
