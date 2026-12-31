"""What waits for someone: unpublished drafts and monthly data that is about to run out."""
from __future__ import annotations

import json

from ..system_settings.map_source import refused_today

# The last month each kind of monthly data covers, over the whole country.
LATEST = """
SELECT o.category_code,max(m.business_month) AS month FROM public.catalog_release_business_month m
JOIN public.catalog_release r USING(release_id) JOIN public.catalog_object o USING(object_id)
WHERE r.status='PUBLISHED' AND o.category_code IN ('PROXY_TARIFF','REALTIME_TARIFF') GROUP BY 1
"""


async def read_overview(connection):
    waiting = [{"page": row["page"], "count": row["waiting"]} for row in await connection.fetch("SELECT page,waiting FROM public.admin_waiting_drafts()")]
    latest = {row["category_code"]: row["month"] for row in await connection.fetch(LATEST)}
    return {"drafts": waiting, "mapRefused": await refused_today(connection), "latestMonths": [
        {"page": page, "month": latest.get(code)} for code, page in
        (("PROXY_TARIFF", "proxy-tariffs"), ("REALTIME_TARIFF", "spot"))]}


async def read_business(connection):
    """Users, payments and withdrawals as totals; see migration 000145."""
    value = await connection.fetchval("SELECT public.admin_business_summary()")
    return json.loads(value) if isinstance(value, str) else value
