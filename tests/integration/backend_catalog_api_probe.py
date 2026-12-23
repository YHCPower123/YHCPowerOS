from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from uuid import uuid4


BASE_URL = os.environ.get("CATALOG_API_BASE_URL", "http://127.0.0.1:8000")
ACTOR_ID = str(uuid4())


def request(method: str, path: str, payload: dict[str, object] | None = None, *, actor: bool = False) -> dict[str, object]:
    headers = {"Accept": "application/json"}
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode("utf-8")
    if actor:
        headers["X-YHCPower-Actor-Id"] = ACTOR_ID
    response = urllib.request.urlopen(urllib.request.Request(BASE_URL + path, data=data, headers=headers, method=method), timeout=10)
    return json.loads(response.read())


def draft(category: str, data: dict[str, object]) -> dict[str, object]:
    return {
        "categoryCode": category, "objectId": None, "scopeType": "GLOBAL", "ownerOemId": None,
        "validFrom": "2026-01-01T00:00:00Z", "validTo": None,
        "sourceRefs": [{"sourceId": str(uuid4()), "sourceTypeCode": "SYNTHETIC_SOURCE", "locator": "synthetic://backend-catalog-api-probe"}],
        "data": data,
    }


def create_and_publish(catalog_type: str, payload: dict[str, object]) -> dict[str, object]:
    created = request("POST", f"/api/v1/admin/catalog/{catalog_type}", payload, actor=True)
    release = created["release"]
    assert isinstance(release, dict)
    return request("POST", f"/api/v1/admin/catalog/{catalog_type}/{release['releaseId']}/publish", actor=True)


def main() -> None:
    try:
        request("POST", "/api/v1/admin/catalog/geo-grid", draft("ADMIN_REGION", {}))
    except urllib.error.HTTPError as error:
        assert error.code == 422
    else:
        raise AssertionError("admin endpoint must require X-YHCPower-Actor-Id")

    region = create_and_publish("geo-grid", draft("ADMIN_REGION", {"regionCode": "REGION_SYNTHETIC", "displayName": "Synthetic region", "level": "COUNTRY", "parentRegionReleaseId": None, "active": True}))
    region_release = region["release"]
    assert isinstance(region_release, dict)
    tou = create_and_publish("tou-plans", draft("TOU_PLAN", {"regionReleaseId": region_release["releaseId"], "gridAreaReleaseId": None, "displayName": "Synthetic TOU", "userCategoryCode": "INDUSTRIAL_GENERAL", "voltageLevelCode": "VOLTAGE_SYNTHETIC", "periods": [{"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1}]}))
    tou_release = tou["release"]
    assert isinstance(tou_release, dict)
    tariff = create_and_publish("proxy-tariffs", draft("PROXY_TARIFF", {"regionReleaseId": region_release["releaseId"], "gridAreaReleaseId": None, "userCategoryCode": "INDUSTRIAL_GENERAL", "voltageLevelCode": "VOLTAGE_SYNTHETIC", "billingPeriod": "2026-01", "touPlanReleaseId": tou_release["releaseId"], "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": True, "rates": [{"tierCode": "FLAT", "energyPrice": 0.2}]}))
    tariff_release = tariff["release"]
    assert isinstance(tariff_release, dict)
    candidates = request("GET", f"/api/v1/catalog/proxy-tariffs?regionReleaseId={region_release['releaseId']}&billingPeriod=2026-01")
    items = candidates["items"]
    assert isinstance(items, list) and len(items) == 1
    exact = request("GET", f"/api/v1/catalog/proxy-tariffs/{tariff_release['releaseId']}")
    assert exact["record"] == tariff
    print(json.dumps({"status": "ok", "regionReleaseId": region_release["releaseId"], "touPlanReleaseId": tou_release["releaseId"], "proxyTariffReleaseId": tariff_release["releaseId"]}))


if __name__ == "__main__":
    main()
