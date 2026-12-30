"""Repository projection of explicit resident group geography; no price selection."""
async def read_residential_geo_scopes(connection, country_code=None):
    if not await connection.fetchval("SELECT to_regclass('public.residential_tariff_geo_scope') IS NOT NULL"):
        return []
    rows=await connection.fetch("""SELECT scope.* FROM public.residential_tariff_geo_scope scope
      WHERE ($1::text IS NULL OR scope.country_code=$1) AND EXISTS (
       SELECT 1 FROM public.catalog_release r JOIN public.residential_tariff t USING(release_id)
       JOIN public.catalog_object o USING(object_id)
       WHERE r.object_id=scope.object_id AND r.status='PUBLISHED' AND o.scope_type='GLOBAL'
        AND o.owner_oem_id IS NULL AND t.country_code=scope.country_code)
      ORDER BY scope.country_code,scope.object_id""",country_code)
    return [{'countryCode':row['country_code'],'objectId':str(row['object_id']),
      'regionObjectIds':[str(v) for v in row['region_object_ids']],
      'excludedRegionObjectIds':[str(v) for v in row['excluded_region_object_ids']],
      'qualification':row['qualification']} for row in rows]
