BEGIN;

-- Additive boundary validation only: no seed, backfill, table or grant changes.
CREATE OR REPLACE FUNCTION public.load_policy_valid_draft(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p jsonb; d jsonb; profile jsonb; weight jsonb; k text; limits text[]; a text; b text;
        cal jsonb; yr jsonb; grp jsonb; item jsonb; year_number integer; seen_years integer[];
        seen_dates text[]; holiday_dates text[]; work_dates text[]; all_group_dates text[]; group_dates text[]; group_ids text[];
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object'
    OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(value) key)
       IS DISTINCT FROM ARRAY['defaultParameters','policy'] THEN RETURN false; END IF;
  p := value->'policy';
  d := value->'defaultParameters';
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(d) IS DISTINCT FROM 'object'
    OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p) key)
      IS DISTINCT FROM ARRAY['afternoon','distribution','evening','initializationAlgorithm','loadAlgorithmVersion','night','ratioDecimalPlaces']
    OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(d) key)
      IS DISTINCT FROM (CASE WHEN d ? 'monthlyProfile' AND d ? 'productionCalendar' THEN ARRAY['monthlyProfile','productionCalendar','productionSchedule']
                            WHEN d ? 'monthlyProfile' THEN ARRAY['monthlyProfile','productionSchedule']
                            WHEN d ? 'productionCalendar' THEN ARRAY['productionCalendar','productionSchedule']
                            ELSE ARRAY['productionSchedule'] END) THEN RETURN false; END IF;
  IF p->>'loadAlgorithmVersion' IS DISTINCT FROM '5.0.0'
    OR p->>'initializationAlgorithm' IS DISTINCT FROM 'SHA256_TRIANGLE_V1'
    OR p->>'distribution' IS DISTINCT FROM 'SYMMETRIC_TRIANGLE'
    OR p->'ratioDecimalPlaces' IS DISTINCT FROM '6'::jsonb
    OR p->>'ratioDecimalPlaces' IS DISTINCT FROM '6'
    OR jsonb_typeof(p->'loadAlgorithmVersion') <> 'string'
    OR jsonb_typeof(p->'initializationAlgorithm') <> 'string'
    OR jsonb_typeof(p->'distribution') <> 'string' THEN RETURN false; END IF;
  FOREACH k IN ARRAY ARRAY['afternoon','evening','night'] LOOP
    IF jsonb_typeof(p->k) IS DISTINCT FROM 'object'
      OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p->k) key)
        IS DISTINCT FROM ARRAY['high','low']
      OR jsonb_typeof(p->k->'low') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p->k->'high') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    a := p->k->>'low'; b := p->k->>'high';
    IF a !~ '^[0-9]+(\.[0-9]{1,6})?$' OR b !~ '^[0-9]+(\.[0-9]{1,6})?$' THEN RETURN false; END IF;
    limits := CASE k WHEN 'afternoon' THEN ARRAY['0.9','1.1']
                    WHEN 'evening' THEN ARRAY['0.7','0.9'] ELSE ARRAY['0.6','0.8'] END;
    IF a::numeric <> limits[1]::numeric OR b::numeric <> limits[2]::numeric THEN RETURN false; END IF;
  END LOOP;
  -- Optional explicit published preset; old payloads stay unchanged.
  IF d ? 'monthlyProfile' THEN
    profile := d->'monthlyProfile';
    IF jsonb_typeof(profile) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
    IF (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(profile) key)
      IS DISTINCT FROM ARRAY['baseRatiosPercent','profileId']
      OR jsonb_typeof(profile->'profileId') IS DISTINCT FROM 'string'
      OR profile->>'profileId' IS DISTINCT FROM 'NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1'
      OR jsonb_typeof(profile->'baseRatiosPercent') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(profile->'baseRatiosPercent') <> 12 THEN RETURN false; END IF;
    FOR weight IN SELECT jsonb_array_elements(profile->'baseRatiosPercent') LOOP
      IF jsonb_typeof(weight) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
      a := weight #>> '{}';
      IF length(a) > 64 OR a !~ '^[0-9]+(\.[0-9]{1,6})?$' THEN RETURN false; END IF;
      IF a::numeric <= 0 THEN RETURN false; END IF;
    END LOOP;
  END IF;

  -- Optional source material. No date inference, country conversion, seed or fallback.
  IF d ? 'productionCalendar' THEN
    cal := d->'productionCalendar';
    IF jsonb_typeof(cal) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
    IF (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(cal) key)
       IS DISTINCT FROM ARRAY['calendarVersion','countryCode','years']
       OR jsonb_typeof(cal->'countryCode') IS DISTINCT FROM 'string'
       OR (cal->>'countryCode') !~ '^[A-Z]{2}$'
       OR jsonb_typeof(cal->'calendarVersion') IS DISTINCT FROM 'string'
       OR length(cal->>'calendarVersion')=0
       OR jsonb_typeof(cal->'years') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(cal->'years')=0 THEN RETURN false; END IF;
    seen_years := ARRAY[]::integer[];
    FOR yr IN SELECT jsonb_array_elements(cal->'years') LOOP
      IF jsonb_typeof(yr) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
      IF (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(yr) key)
         IS DISTINCT FROM (CASE WHEN yr ? 'sourceKind' THEN ARRAY['adjustedWorkdays','coverageStatus','documentNumber','evidenceUrl','holidayGroups','holidays','publishedDate','sourceKind','sourceUrl','year']
                               ELSE ARRAY['adjustedWorkdays','coverageStatus','documentNumber','evidenceUrl','holidayGroups','holidays','publishedDate','sourceUrl','year'] END)
         OR jsonb_typeof(yr->'year') IS DISTINCT FROM 'number'
         OR (yr->>'year') !~ '^[1-9][0-9]{0,3}$'
         OR yr->'coverageStatus' IS DISTINCT FROM '"COMPLETE"'::jsonb
         OR jsonb_typeof(yr->'documentNumber') IS DISTINCT FROM 'string'
         OR jsonb_typeof(yr->'publishedDate') NOT IN ('string','null')
         OR jsonb_typeof(yr->'sourceUrl') NOT IN ('string','null')
         OR jsonb_typeof(yr->'evidenceUrl') NOT IN ('string','null')
         OR jsonb_typeof(yr->'holidays') IS DISTINCT FROM 'array'
         OR jsonb_typeof(yr->'adjustedWorkdays') IS DISTINCT FROM 'array'
         OR jsonb_typeof(yr->'holidayGroups') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
      IF yr ? 'sourceKind' THEN
        IF yr->'sourceKind' IS DISTINCT FROM '"MANUAL"'::jsonb
           OR cal->'calendarVersion' IS DISTINCT FROM '"USER_PRODUCTION_CALENDAR_V1"'::jsonb THEN RETURN false; END IF;
      ELSE
        IF length(yr->>'documentNumber')=0 OR yr->'publishedDate'='null'::jsonb
           OR yr->'sourceUrl'='null'::jsonb OR yr->'evidenceUrl'='null'::jsonb THEN RETURN false; END IF;
      END IF;
      FOREACH k IN ARRAY ARRAY['sourceUrl','evidenceUrl'] LOOP
        IF yr->k <> 'null'::jsonb AND (yr->>k) !~ '^https://[^[:space:]]+$' THEN RETURN false; END IF;
      END LOOP;
      year_number := (yr->>'year')::integer;
      IF year_number=ANY(seen_years) THEN RETURN false; END IF;
      seen_years := array_append(seen_years,year_number);
      a := yr->>'publishedDate';
      IF a IS NOT NULL AND (a !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR a::date::text<>a) THEN RETURN false; END IF;
      FOREACH k IN ARRAY ARRAY['holidays','adjustedWorkdays'] LOOP
        seen_dates := ARRAY[]::text[];
        FOR item IN SELECT jsonb_array_elements(yr->k) LOOP
          IF jsonb_typeof(item) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
          a := item #>> '{}';
          IF a !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR a::date::text<>a
             OR left(a,4)<>lpad(year_number::text,4,'0') OR a=ANY(seen_dates) THEN RETURN false; END IF;
          seen_dates := array_append(seen_dates,a);
        END LOOP;
        IF k='holidays' THEN holiday_dates:=seen_dates; ELSE work_dates:=seen_dates; END IF;
      END LOOP;
      IF holiday_dates && work_dates THEN RETURN false; END IF;
      all_group_dates := ARRAY[]::text[]; group_ids := ARRAY[]::text[];
      FOR grp IN SELECT jsonb_array_elements(yr->'holidayGroups') LOOP
        IF jsonb_typeof(grp) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
        IF (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(grp) key)
           IS DISTINCT FROM ARRAY['dates','endDate','id','name','startDate','year']
           OR grp->'year' IS DISTINCT FROM yr->'year'
           OR jsonb_typeof(grp->'id') IS DISTINCT FROM 'string'
           OR jsonb_typeof(grp->'name') IS DISTINCT FROM 'string' OR length(grp->>'name')=0
           OR jsonb_typeof(grp->'startDate') IS DISTINCT FROM 'string'
           OR jsonb_typeof(grp->'endDate') IS DISTINCT FROM 'string'
           OR jsonb_typeof(grp->'dates') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
        a := grp->>'id';
        IF a NOT LIKE ((cal->>'countryCode')||'-'||year_number::text||'-%') OR a=ANY(group_ids) OR jsonb_array_length(grp->'dates')=0 THEN RETURN false; END IF;
        group_ids := array_append(group_ids,a); group_dates := ARRAY[]::text[];
        FOR item IN SELECT jsonb_array_elements(grp->'dates') LOOP
          IF jsonb_typeof(item) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
          a := item #>> '{}';
          IF a !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR a::date::text<>a OR left(a,4)<>lpad(year_number::text,4,'0')
             OR a=ANY(all_group_dates) THEN RETURN false; END IF;
          group_dates:=array_append(group_dates,a);all_group_dates:=array_append(all_group_dates,a);
        END LOOP;
        IF grp->>'startDate' IS DISTINCT FROM (SELECT min(v) FROM unnest(group_dates) v)
           OR grp->>'endDate' IS DISTINCT FROM (SELECT max(v) FROM unnest(group_dates) v) THEN RETURN false; END IF;
      END LOOP;
      IF (SELECT array_agg(v ORDER BY v) FROM unnest(holiday_dates) v)
         IS DISTINCT FROM (SELECT array_agg(v ORDER BY v) FROM unnest(all_group_dates) v) THEN RETURN false; END IF;
    END LOOP;
    IF cal->>'calendarVersion'='CN_PUBLIC_HOLIDAYS_2025_2026_V1'
       AND (cal->>'countryCode'<>'CN' OR cardinality(seen_years)<>2
            OR NOT (seen_years @> ARRAY[2025,2026])) THEN RETURN false; END IF;
  END IF;

  d := d->'productionSchedule';
  IF jsonb_typeof(d) IS DISTINCT FROM 'object'
    OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(d) key)
      IS DISTINCT FROM ARRAY['holidayDailyVariation','holidayHourlyVariation','nonProductionLoadRatio','normalDailyVariation','normalHourlyVariation'] THEN RETURN false; END IF;
  FOR k IN SELECT jsonb_object_keys(d) LOOP
    IF jsonb_typeof(d->k) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    a := d->>k;
    IF a !~ '^[0-9]+(\.[0-9]{1,6})?$' THEN RETURN false; END IF;
    IF a::numeric < 0 OR a::numeric > (CASE k WHEN 'nonProductionLoadRatio' THEN 1 ELSE 0.5 END) THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
  RETURN false;
END $$;

-- Same owned write entry, transaction lock, revision and ACL; bind optional calendar to target country.
CREATE OR REPLACE FUNCTION public.load_policy_write(action text, country text, request jsonb, actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.load_policy_state%ROWTYPE; value jsonb; keys text[]; required_keys text[]; current_state jsonb;
BEGIN
  IF country IS NULL OR country !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'LOAD_POLICY_COUNTRY_INVALID'; END IF;
  IF actor IS NULL OR actor='00000000-0000-0000-0000-000000000000'::uuid
    OR jsonb_typeof(request) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
  IF action IS NULL OR action NOT IN ('create','save','publish','stop','delete') THEN RAISE EXCEPTION 'LOAD_POLICY_ACTION_INVALID'; END IF;
  SELECT array_agg(key ORDER BY key) INTO keys FROM jsonb_object_keys(request) key;
  required_keys := CASE action
    WHEN 'create' THEN ARRAY['defaultParameters','policy']
    WHEN 'save' THEN ARRAY['defaultParameters','expectedPolicyId','expectedRevision','policy']
    WHEN 'delete' THEN ARRAY['expectedPolicyId','expectedRevision','previewDigest']
    ELSE ARRAY['expectedPolicyId','expectedRevision'] END;
  IF keys IS DISTINCT FROM required_keys THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
  IF action IN ('create','save') THEN
    value := jsonb_build_object('policy',request->'policy','defaultParameters',request->'defaultParameters');
    IF NOT public.load_policy_valid_draft(value)
      OR (value->'defaultParameters' ? 'productionCalendar' AND
          value->'defaultParameters'->'productionCalendar'->>'countryCode' IS DISTINCT FROM country)
      THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
  END IF;
  IF action <> 'create' THEN
    IF jsonb_typeof(request->'expectedPolicyId') IS DISTINCT FROM 'string'
      OR request->>'expectedPolicyId' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      OR jsonb_typeof(request->'expectedRevision') IS DISTINCT FROM 'number'
      OR request->>'expectedRevision' !~ '^[1-9][0-9]*$' THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
    IF action='delete' AND (jsonb_typeof(request->'previewDigest') IS DISTINCT FROM 'string'
      OR request->>'previewDigest' !~ '^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('LOAD_POLICY:'||country,0));
  SELECT * INTO r FROM public.load_policy_state WHERE country_code=country AND policy_code='LOAD_SIMULATION' FOR UPDATE;
  IF action='create' THEN
    IF FOUND THEN RAISE EXCEPTION 'LOAD_POLICY_EXISTS'; END IF;
    INSERT INTO public.load_policy_state(country_code,policy_id,revision,published_revision,draft_payload,updated_by)
      VALUES(country,gen_random_uuid(),1,0,value,actor);
  ELSE
    IF NOT FOUND THEN RAISE EXCEPTION 'LOAD_POLICY_NOT_FOUND'; END IF;
    IF request->>'expectedPolicyId' <> r.policy_id::text OR (request->>'expectedRevision')::numeric <> r.revision
      THEN RAISE EXCEPTION 'LOAD_POLICY_REVISION_CONFLICT'; END IF;
    CASE action
      WHEN 'save' THEN
        UPDATE public.load_policy_state SET draft_payload=value,revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
          WHERE country_code=country AND policy_code='LOAD_SIMULATION';
      WHEN 'publish' THEN
        IF r.draft_payload IS NULL THEN RAISE EXCEPTION 'LOAD_POLICY_DRAFT_MISSING'; END IF;
        IF NOT public.load_policy_valid_draft(r.draft_payload)
          OR (r.draft_payload->'defaultParameters' ? 'productionCalendar' AND
              r.draft_payload->'defaultParameters'->'productionCalendar'->>'countryCode' IS DISTINCT FROM country)
          THEN RAISE EXCEPTION 'LOAD_POLICY_INPUT_INVALID'; END IF;
        UPDATE public.load_policy_state SET
          published_payload=jsonb_build_object('policySnapshot',r.draft_payload->'policy' ||
            jsonb_build_object('policyId',r.policy_id,'policyVersion',(r.published_revision+1)::text),
            'defaultParameters',r.draft_payload->'defaultParameters'),
          draft_payload=NULL,published_revision=published_revision+1,revision=revision+1,
          updated_by=actor,updated_at=clock_timestamp()
          WHERE country_code=country AND policy_code='LOAD_SIMULATION';
      WHEN 'stop' THEN
        UPDATE public.load_policy_state SET published_payload=NULL,
          published_revision=published_revision+CASE WHEN published_payload IS NULL THEN 0 ELSE 1 END,
          revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
          WHERE country_code=country AND policy_code='LOAD_SIMULATION';
      WHEN 'delete' THEN
        current_state := public.load_policy_admin_state(country);
        IF request->>'previewDigest' IS DISTINCT FROM current_state->>'previewDigest'
          THEN RAISE EXCEPTION 'LOAD_POLICY_DELETE_PREVIEW_CHANGED'; END IF;
        DELETE FROM public.load_policy_state WHERE country_code=country AND policy_code='LOAD_SIMULATION';
    END CASE;
  END IF;
  RETURN public.load_policy_admin_state(country);
END $$;

INSERT INTO public.schema_migration(version) VALUES('000049_load_policy_monthly_profile');
COMMIT;
