"""GEO selection inputs of one request; no stored catalog mutation."""
from typing import Any


def resolution_month_groups(records, absences, months):
    """Conservative equivalent instants within one immutable GEO snapshot.

    The selector only compares the query month/instant with these boundaries;
    versions, parent references and publication ordering are snapshot constants.
    Include original technical instants too: extra splits are safe. Malformed
    unrelated data only disables reuse, leaving validation to the normal path.
    No result or grouping survives this batch operation.
    """
    from bisect import bisect_right
    from datetime import datetime, timedelta
    from .models import CatalogRuntimeError
    from .monthly_catalog import require_month

    def instant(value):
        at = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if at.utcoffset() != timedelta(0):
            raise ValueError('Only explicit UTC boundaries can be grouped')
        return at

    try:
        boundaries = set()
        for record in records:
            release = record['release']
            for field in ('validFrom', 'validTo'):
                if release.get(field) is not None:
                    boundaries.add(instant(release[field]))
            for field in ('businessMonth', 'businessEndMonth', 'stoppedFromMonth'):
                if release.get(field) is not None:
                    boundaries.add(instant(require_month(release[field])+'-01T00:00:00Z'))
        for gap in absences:
            for field in ('validFrom', 'validTo'):
                if gap.get(field) is not None:
                    boundaries.add(instant(gap[field]))
        ordered = sorted(boundaries)
        return [bisect_right(ordered, instant(require_month(month)+'-01T00:00:00Z')) for month in months]
    except (CatalogRuntimeError, ValueError, TypeError, AttributeError, KeyError):
        return list(range(len(months)))


def scope_geo_records(records: list[dict[str, Any]], country: str,
                      region_ids: tuple[str, ...] = (), *, scope_type: str = 'GLOBAL',
                      owner_oem_id: str | None = None) -> list[dict[str, Any]]:
    records = [r for r in records if (r['release']['scopeType'], r['release'].get('ownerOemId'))
               == (scope_type, owner_oem_id)]
    regions = [r for r in records if r['release']['categoryCode'] == 'ADMIN_REGION'
               and r['release']['status'] in ('PUBLISHED', 'INACTIVE')]
    by_release = {r['release']['releaseId']: r for r in regions}
    by_object = {}
    for row in sorted(regions, key=lambda r: r['release']['version']):
        by_object[row['release']['objectId']] = row
    countries = {}
    def root(identity):
        path = set()
        row = by_object.get(identity)
        while row is not None and row['release']['releaseId'] not in path:
            release_id = row['release']['releaseId']
            if release_id in countries:
                return countries[release_id]
            path.add(release_id)
            if row['data']['level'] == 'COUNTRY':
                result = row['data']['regionCode']
                countries.update({key: result for key in path})
                return result
            row = by_release.get(row['data'].get('parentRegionReleaseId'))
        return None
    allowed = {identity for identity in by_object if root(identity) == country}
    if region_ids:
        descendants = {region_ids[-1]}
        children = {}
        for row in regions:
            parent = by_release.get(row['data'].get('parentRegionReleaseId'))
            if parent:
                children.setdefault(parent['release']['objectId'], set()).add(row['release']['objectId'])
        pending = list(descendants)
        while pending:
            for child in children.get(pending.pop(), ()):
                if child not in descendants:
                    descendants.add(child)
                    pending.append(child)
        allowed &= descendants | set(region_ids)
    def applicable(row):
        if row['release']['categoryCode'] != 'REGION_PRICE_AREA_BINDING':
            return True
        identity = row['data'].get('regionObjectId')
        if identity is None:
            parent = by_release.get(row['data'].get('regionReleaseId'))
            identity = parent['release']['objectId'] if parent else None
        return identity in allowed
    return [row for row in records if applicable(row)]


def geo_resolution_records(records, region_object_ids, grid_area_object_id):
    all_regions = [record for record in records if record["release"]["categoryCode"] == "ADMIN_REGION"]
    descendants = set(region_object_ids)
    if region_object_ids:
        descendants = {region_object_ids[0]}
        while True:
            parents = {record["release"]["releaseId"] for record in all_regions
                       if record["release"].get("status") in ("PUBLISHED", "INACTIVE")
                       and record["release"]["objectId"] in descendants}
            expanded = descendants | {record["release"]["objectId"] for record in all_regions
                                      if record["release"].get("status") in ("PUBLISHED", "INACTIVE")
                                      and record["data"].get("parentRegionReleaseId") in parents}
            if expanded == descendants:
                break
            descendants = expanded
    binding_objects = {record["release"]["objectId"] for record in records if record["release"]["categoryCode"] == "REGION_PRICE_AREA_BINDING" and record["release"].get("schemaVersion") == "2.0.0" and record["data"].get("regionObjectId") in descendants}
    bindings = [record for record in records if record["release"]["categoryCode"] == "REGION_PRICE_AREA_BINDING" and record["release"].get("schemaVersion") == "2.0.0" and record["release"]["objectId"] in binding_objects and record["release"]["status"] in ("PUBLISHED", "INACTIVE")]
    relevant_regions = set(region_object_ids) | {record["data"]["regionObjectId"] for record in bindings if record["data"].get("regionObjectId")}
    by_release = {record["release"]["releaseId"]: record for record in all_regions}
    for object_id in tuple(relevant_regions):
        for region in all_regions:
            if region["release"]["objectId"] != object_id:
                continue
            parent_release = region["data"].get("parentRegionReleaseId")
            visited: set[str] = set()
            while parent_release and parent_release not in visited:
                visited.add(parent_release)
                parent = by_release.get(parent_release)
                if parent is None:
                    break
                relevant_regions.add(parent["release"]["objectId"])
                parent_release = parent["data"].get("parentRegionReleaseId")
    regions = [record for record in all_regions if record["release"]["objectId"] in relevant_regions]
    area_ids = {record["data"]["priceAreaObjectId"] for record in bindings}
    areas = [record for record in records if record["release"]["categoryCode"] == "PRICE_AREA" and record["release"]["objectId"] in area_ids]
    grids = [record for record in records if record["release"]["categoryCode"] == "GRID_AREA" and record["release"]["objectId"] == grid_area_object_id]
    grid_release_ids = {record["release"]["releaseId"] for record in grids}
    grid_bindings = [record for record in records if record["release"]["categoryCode"] == "REGION_GRID_BINDING" and record["data"].get("gridAreaReleaseId") in grid_release_ids]
    return {"adminRegions": regions, "priceAreas": areas, "bindings": bindings,
            "gridAreas": grids, "regionGridBindings": grid_bindings, "absences": []}


def region_country(records, region_object_id):
    from .repository import _choose_current_geo_revision
    seen: set[str] = set()
    current = region_object_id
    while current not in seen:
        seen.add(current)
        candidates = [item for _, item in records.values()
                      if item["release"]["categoryCode"] == "ADMIN_REGION"
                      and item["release"]["objectId"] == current
                      and item["release"]["status"] in ("PUBLISHED", "INACTIVE")]
        chosen = _choose_current_geo_revision(candidates)
        if chosen is None or chosen["release"]["status"] != "PUBLISHED":
            return None
        if chosen["data"]["level"] == "COUNTRY":
            return chosen["data"]["regionCode"]
        parent = chosen["data"].get("parentRegionReleaseId")
        linked = records.get(parent)
        if linked is None:
            return None
        current = linked[1]["release"]["objectId"]
    return None


class GeoReadSnapshot:
    """One operation's view of MVCC data. The records may be shared with other requests: never change them."""
    def __init__(self, records, absences, area_countries, *, region_countries=None, price_availability=None, residential_geo_scopes=None):
        self.residential_geo_scopes = residential_geo_scopes or []
        self.price_availability = price_availability
        self.records = records
        self.absences = absences
        self.area_countries = area_countries
        self.region_countries = region_countries or {}
        self.by_id = {r['release']['releaseId']: ('geo-grid', r) for r in records}


    def scoped_records(self, country, region_ids=(), *, scope_type='GLOBAL', owner_oem_id=None, preserve_region_ids=()):
        # Selection-only views belong to this immutable MVCC read, never a service cache.
        key = (country, tuple(region_ids), scope_type, owner_oem_id, tuple(preserve_region_ids))
        cache = self.__dict__.setdefault('_selection_scopes', {})
        if key in cache:
            return cache[key]
        rows = scope_geo_records(self.records, country, tuple(region_ids),
                                 scope_type=scope_type, owner_oem_id=owner_oem_id)
        if not region_ids:
            cache[key] = rows
            return rows
        index = self.__dict__.get('_selection_index')
        if index is None:
            admins = [r for r in self.records if r['release']['categoryCode'] == 'ADMIN_REGION']
            by_release = {r['release']['releaseId']: r for r in admins}
            by_object, children = {}, {}
            for row in admins:
                by_object.setdefault(row['release']['objectId'], []).append(row)
                parent = by_release.get(row['data'].get('parentRegionReleaseId'))
                if parent and row['release']['status'] in ('PUBLISHED', 'INACTIVE'):
                    children.setdefault(parent['release']['objectId'], set()).add(row['release']['objectId'])
            index = (by_release, by_object, children)
            self._selection_index = index
        by_release, by_object, children = index
        required = set(region_ids) | set(preserve_region_ids)
        # Navigation needs every city in the province; counties need only exact paths/bindings.
        pending, descendants = [region_ids[0]], {region_ids[0]}
        for identity in pending:
            for child in children.get(identity, ()):
                if child not in descendants:
                    descendants.add(child)
                    pending.append(child)
        required.update(identity for identity in descendants
                        if any(r['data'].get('level') == 'CITY' for r in by_object.get(identity, ())))
        required.update(row['release']['objectId'] for row in rows
                        if row['release']['categoryCode'] == 'ADMIN_REGION'
                        and row['data'].get('level') == 'COUNTRY')
        for row in rows:
            if row['release']['categoryCode'] == 'REGION_PRICE_AREA_BINDING':
                identity = row['data'].get('regionObjectId')
                linked = by_release.get(row['data'].get('regionReleaseId'))
                if identity:
                    required.add(identity)
                elif linked:
                    required.add(linked['release']['objectId'])
        pending = list(required)
        for identity in pending:
            for row in by_object.get(identity, ()):
                parent = by_release.get(row['data'].get('parentRegionReleaseId'))
                if parent and parent['release']['objectId'] not in required:
                    required.add(parent['release']['objectId'])
                    pending.append(parent['release']['objectId'])
        cache[key] = [row for row in rows if row['release']['categoryCode'] != 'ADMIN_REGION'
                      or row['release']['objectId'] in required]
        return cache[key]

    async def list_residential_geo_scopes(self,country_code):
        return [r for r in self.residential_geo_scopes if r['countryCode']==country_code]

    async def list(self, catalog_type):
        if catalog_type != 'geo-grid':
            raise ValueError('GEO snapshot cannot read other catalogs')
        return self.records

    async def get_price_area_countries(self, object_ids=None):
        return {k:v for k,v in self.area_countries.items() if object_ids is None or k in object_ids}

    async def get_region_country_code(self, object_id):
        if object_id in self.region_countries:
            return self.region_countries[object_id]
        return region_country(self.by_id, object_id)

    async def list_geo_current_absences(self, effective_at):
        from datetime import datetime
        at = datetime.fromisoformat(effective_at.replace('Z','+00:00'))
        return [gap for gap in self.absences
                if datetime.fromisoformat(gap['validFrom'].replace('Z','+00:00')) <= at
                and (gap.get('validTo') is None or at < datetime.fromisoformat(gap['validTo'].replace('Z','+00:00')))]

    async def get_price_area_resolution_records(self, region_ids, grid_id):
        cache = self.__dict__.setdefault('_resolution_records', {})
        key = (tuple(region_ids), grid_id)
        if key not in cache:
            result = geo_resolution_records(self.records, region_ids, grid_id)
            result['absences'] = self.absences
            cache[key] = result
        return dict(cache[key])
