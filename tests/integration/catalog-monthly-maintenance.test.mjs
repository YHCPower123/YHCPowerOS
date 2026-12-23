import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const migrations = fileURLToPath(new URL("../../database/postgres/migrations/", import.meta.url));
const platformApi = fileURLToPath(new URL("../../services/platform-api/", import.meta.url));
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = uid(999);
function docker(args, input, allowFailure = false) {
  const result = spawnSync("docker", args, { encoding: "utf8", input, shell: false });
  if (!allowFailure && result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
  return result;
}
function sql(container, statement, allowFailure = false) {
  return docker(["exec", "-i", container, "psql", "-U", "postgres", "-d", "catalog_test",
    "-v", "ON_ERROR_STOP=1", "-qAt"], statement, allowFailure);
}
function migration(container, number) {
  const name = readdirSync(migrations).find((item) => item.startsWith(String(number).padStart(6, "0") + "_") && item.endsWith(".up.sql"));
  assert.ok(name);
  sql(container, readFileSync(new URL(name, `file:///${migrations.replaceAll("\\", "/")}/`), "utf8"));
  if (number === 10) sql(container, "ALTER TABLE public.catalog_ui_generation OWNER TO yhcpower_app;");
}

test("explicit segment boundaries persist, draft edits do not revise formal data, failed mutations roll back", async () => {
  const container = `yhcpower-monthly-maintenance-${randomUUID()}`;
  const password = randomBytes(18).toString("hex");
  try {
    docker(["run", "--detach", "--name", container, "--tmpfs", "/var/lib/postgresql/data",
      "-p", "127.0.0.1::5432", "-e", `POSTGRES_PASSWORD=${password}`,
      "-e", "POSTGRES_DB=catalog_test", "postgres:17-alpine"]);
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      if (sql(container, "SELECT 1", true).status === 0) { ready = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.ok(ready);
    sql(container, "CREATE ROLE yhcpower_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; CREATE ROLE yhcpower_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;");
    for (let number = 1; number <= 16; number++) migration(container, number);
    sql(container, `DO $$ DECLARE item record; BEGIN
      FOR item IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
        EXECUTE format('ALTER TABLE public.%I OWNER TO yhcpower_app',item.tablename);
      END LOOP; END $$;`);
    for (let number = 17; number <= 38; number++) migration(container, number);
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${uid(1)}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${uid(2)}','TOU_PLAN','GLOBAL',now(),'${actor}'),
        ('${uid(3)}','TOU_PLAN','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES
        ('${uid(101)}','${uid(1)}',1,'DRAFT','2025-01-01 00:00+00',now(),'${actor}','1.0.0'),
        ('${uid(102)}','${uid(2)}',1,'DRAFT','2025-01-01 00:00+00',now(),'${actor}','3.0.0'),
        ('${uid(103)}','${uid(3)}',1,'DRAFT','2026-07-01 00:00+00',now(),'${actor}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES
        ('${uid(201)}','${uid(101)}','TEST_SOURCE','synthetic://third-country'),
        ('${uid(202)}','${uid(102)}','APPROVED_BASE_TABLE','synthetic://old'),
        ('${uid(203)}','${uid(103)}','APPROVED_BASE_TABLE','synthetic://new');
      INSERT INTO price_area(release_id,price_area_code,display_name)
        VALUES('${uid(101)}','XX_AREA','第三国');
      INSERT INTO catalog_price_area_country(price_area_object_id,country_code) VALUES('${uid(1)}','XX');
      INSERT INTO catalog_release_business_month(release_id,business_month) VALUES
        ('${uid(101)}','2025-01'),('${uid(102)}','2025-01'),('${uid(103)}','2026-07');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(101)}';
      INSERT INTO tou_plan_v3(release_id,price_area_object_id,price_area_release_id,display_name,
        applicable_cities,applicable_user_categories,applicable_user_types) VALUES
        ('${uid(102)}','${uid(1)}','${uid(101)}','old',ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]),
        ('${uid(103)}','${uid(1)}','${uid(101)}','new',ARRAY['ALL'],ARRAY[]::text[],ARRAY[]::text[]);
      INSERT INTO tou_period_v3(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order) VALUES
        ('${uid(102)}',6,'ALL_DAYS',0,1440,'FLAT',1),('${uid(103)}',7,'ALL_DAYS',0,1440,'PEAK',1);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id IN ('${uid(102)}','${uid(103)}');`);
    const before = Number(sql(container, "SELECT revision FROM catalog_formal_data_revision").stdout.trim());
    migration(container, 39);
    migration(container, 40);
    assert.equal(Number(sql(container, "SELECT revision FROM catalog_formal_data_revision").stdout.trim()), before + 1);
    assert.equal(sql(container, `SELECT business_end_month FROM catalog_release_business_month WHERE release_id='${uid(102)}'`).stdout.trim(), "2026-07");
    sql(container, `UPDATE catalog_release_business_month SET stopped_from_month='2026-06' WHERE release_id='${uid(102)}';`);
    const stoppedRevision = Number(sql(container, "SELECT revision FROM catalog_formal_data_revision").stdout.trim());
    assert.equal(stoppedRevision, before + 2);
    const invalid = sql(container, `BEGIN; UPDATE catalog_release_business_month SET business_month='2026-01' WHERE release_id='${uid(102)}'; COMMIT;`, true);
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /BUSINESS_MONTH_IMMUTABLE/);
    assert.equal(Number(sql(container, "SELECT revision FROM catalog_formal_data_revision").stdout.trim()), stoppedRevision);
    // A migration or legitimate next-segment delete must never rederive the old end.
    const preview = JSON.parse(sql(container, `SELECT catalog_tou_current_delete_preview('${uid(103)}')`).stdout.trim());
    assert.equal(preview.blocked, false);
    sql(container, `SELECT catalog_delete_tou_current_exact('${uid(103)}','${preview.fingerprint}','${actor}')`);
    assert.equal(sql(container, `SELECT business_end_month FROM catalog_release_business_month WHERE release_id='${uid(102)}'`).stdout.trim(), "2026-07");
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release_business_month WHERE release_id='${uid(103)}'`).stdout.trim(), "0");
    sql(container, `INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
      VALUES('${uid(104)}','${uid(2)}',2,'DRAFT','2026-08-01 00:00+00',now(),'${actor}','3.0.0');
      INSERT INTO catalog_release_business_month(release_id,business_month) VALUES('${uid(104)}','2026-08');`);
    const draftBefore = Number(sql(container, "SELECT revision FROM catalog_formal_data_revision").stdout.trim());
    sql(container, `UPDATE catalog_release_business_month SET business_month='2026-09' WHERE release_id='${uid(104)}'`);
    assert.equal(Number(sql(container, "SELECT revision FROM catalog_formal_data_revision").stdout.trim()), draftBefore);
    // A third country's explicit billing month needs no national time-zone branch.
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES('${uid(4)}','RETAIL_TOU_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES('${uid(105)}','${uid(4)}',1,'DRAFT','1900-01-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES('${uid(204)}','${uid(105)}','TEST_SOURCE','synthetic://explicit-third-country');
      INSERT INTO catalog_release_business_month(release_id,business_month,business_end_month)
        VALUES('${uid(105)}','2026-06','2026-07');
      INSERT INTO retail_tou_tariff(release_id,country_code,price_area_object_id,price_area_release_id,
        billing_period,use_purpose,voltage_band,voltage_band_label,currency,energy_unit,tax_included)
        VALUES('${uid(105)}','XX','${uid(1)}','${uid(101)}','2026-06','INDUSTRIAL','SOURCE_BAND','Source','USD','USD/kWh',false);
      INSERT INTO retail_tou_rate(release_id,tier_code,energy_price)
        VALUES('${uid(105)}','FLAT',0.1234567890123456789),('${uid(105)}','VALLEY',0);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(105)}';`);
    assert.equal(sql(container, `SELECT energy_price FROM retail_tou_rate WHERE release_id='${uid(105)}' AND tier_code='FLAT'`).stdout.trim(), "0.1234567890123456789");
    assert.equal(sql(container, `SELECT energy_price FROM retail_tou_rate WHERE release_id='${uid(105)}' AND tier_code='VALLEY'`).stdout.trim(), "0");
    // The older V4 format must delete only its own rows. An independent
    // published price can retain the now-unavailable reference unchanged.
    sql(container, `
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES
        ('${uid(11)}','PRICE_AREA','GLOBAL',now(),'${actor}'),
        ('${uid(12)}','TOU_PLAN','GLOBAL',now(),'${actor}'),
        ('${uid(13)}','PROXY_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version) VALUES
        ('${uid(111)}','${uid(11)}',1,'DRAFT','2026-08-01 00:00+00',now(),'${actor}','1.0.0'),
        ('${uid(112)}','${uid(12)}',1,'DRAFT','2026-08-01 00:00+00',now(),'${actor}','4.0.0'),
        ('${uid(113)}','${uid(13)}',1,'DRAFT','2026-08-01 00:00+00',now(),'${actor}','3.0.0');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES
        ('${uid(211)}','${uid(111)}','TEST_SOURCE','synthetic://CN-area'),
        ('${uid(212)}','${uid(112)}','TEST_SOURCE','synthetic://V4'),
        ('${uid(213)}','${uid(113)}','TEST_SOURCE','synthetic://independent-price');
      INSERT INTO price_area(release_id,price_area_code,display_name) VALUES('${uid(111)}','CN_TEST','synthetic');
      INSERT INTO catalog_price_area_country(price_area_object_id,country_code) VALUES('${uid(11)}','CN');
      INSERT INTO catalog_release_business_month(release_id,business_month,business_end_month) VALUES
        ('${uid(111)}','2026-08',NULL),('${uid(112)}','2026-08',NULL),('${uid(113)}','2026-08','2026-09');
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}' WHERE release_id='${uid(111)}';
      INSERT INTO tou_plan_v4(release_id,price_area_object_id,price_area_release_id,display_name,
        user_category,user_type,billing_mode,voltage_level)
        VALUES('${uid(112)}','${uid(11)}','${uid(111)}','synthetic','industry','normal','single','source');
      INSERT INTO tou_period_v4(release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
        VALUES('${uid(112)}',8,'ALL_DAYS',0,1440,'FLAT',1);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}' WHERE release_id='${uid(112)}';
      INSERT INTO proxy_tariff_v3(release_id,price_area_object_id,price_area_release_id,billing_period,
        tou_plan_release_id,currency,energy_unit,tax_included)
        VALUES('${uid(113)}','${uid(11)}','${uid(111)}','2026-08','${uid(112)}','CNY','CNY/kWh',true);
      INSERT INTO proxy_tariff_rate_v3(release_id,tier_code,energy_price) VALUES('${uid(113)}','FLAT',0.765432109876543219);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}' WHERE release_id='${uid(113)}';`);
    const v4stop = JSON.parse(sql(container, `SELECT catalog_tou_v4_monthly_stop_preview('${uid(112)}','2026-08')`).stdout.trim());
    sql(container, `SELECT catalog_stop_tou_v4_monthly('${uid(112)}','2026-08','${v4stop.fingerprint}','${actor}')`);
    assert.equal(sql(container, `SELECT stopped_from_month FROM catalog_release_business_month WHERE release_id='${uid(112)}'`).stdout.trim(), "2026-08");
    const v4delete = JSON.parse(sql(container, `SELECT catalog_tou_v4_current_delete_preview('${uid(112)}')`).stdout.trim());
    assert.equal(v4delete.references.proxyTariffV3, 1);
    assert.equal(v4delete.blocked, false);
    sql(container, `SELECT catalog_delete_tou_v4_current_exact('${uid(112)}','${v4delete.fingerprint}','${actor}')`);
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id='${uid(112)}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT count(*) FROM tou_v4_boundary WHERE target_release_id='${uid(112)}'`).stdout.trim(), "0");
    assert.equal(sql(container, `SELECT status FROM catalog_release WHERE release_id='${uid(113)}'`).stdout.trim(), "PUBLISHED");
    assert.equal(sql(container, `SELECT energy_price FROM proxy_tariff_rate_v3 WHERE release_id='${uid(113)}'`).stdout.trim(), "0.765432109876543219");
    const retailBefore = sql(container, "SELECT revision FROM catalog_formal_data_revision").stdout.trim();
    const wrongReference = sql(container, `BEGIN;
      INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
        VALUES('${uid(5)}','RETAIL_TOU_TARIFF','GLOBAL',now(),'${actor}');
      INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
        VALUES('${uid(106)}','${uid(5)}',1,'DRAFT','1900-01-01 00:00+00',now(),'${actor}','1.0.0');
      INSERT INTO catalog_release_business_month(release_id,business_month,business_end_month)
        VALUES('${uid(106)}','2026-06','2026-07');
      INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator)
        VALUES('${uid(205)}','${uid(106)}','TEST_SOURCE','synthetic://wrong-area-reference');
      INSERT INTO retail_tou_tariff SELECT '${uid(106)}',country_code,price_area_object_id,'${uid(102)}',
        billing_period,use_purpose,'OTHER_BAND',voltage_band_label,currency,energy_unit,tax_included
        FROM retail_tou_tariff WHERE release_id='${uid(105)}';
      INSERT INTO retail_tou_rate VALUES('${uid(106)}','FLAT',0);
      UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by='${actor}'
        WHERE release_id='${uid(106)}'; COMMIT;`, true);
    assert.notEqual(wrongReference.status, 0);
    assert.match(wrongReference.stderr, /RETAIL_TOU_PRICE_AREA_IDENTITY_MISMATCH/);
    assert.equal(sql(container, `SELECT count(*) FROM catalog_release WHERE release_id='${uid(106)}'`).stdout.trim(), "0");
    assert.equal(sql(container, "SELECT revision FROM catalog_formal_data_revision").stdout.trim(), retailBefore);
    // Exercise the production Domain -> Repository transaction, not a SQL-only
    // imitation: correcting the same business segment must purge its old value.
    sql(container, `ALTER ROLE yhcpower_app LOGIN PASSWORD '${password}'`);
    const port = docker(["port", container, "5432/tcp"]).stdout.trim().split(":").at(-1);
    const scenario = `
import asyncio, os
from contextlib import asynccontextmanager
from copy import deepcopy
from decimal import Decimal
from uuid import UUID
import asyncpg
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService
from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest, CatalogRuntimeError
from yhcpower_platform.catalog_runtime.monthly_catalog import plan_publication, plan_month_maintenance, select_month
from yhcpower_platform.catalog_runtime.v22_review import V22EditValues, V22TariffRevisionService, COMPONENTS

async def scenario():
    repo = PostgresCatalogRepository(os.environ["MONTHLY_TEST_DATABASE_URL"], os.environ["MONTHLY_TEST_DATABASE_URL"])
    service = CatalogService(repo)
    # Same synthetic DB record through classified HTTP, Admin detail and
    # immutable scoped package. Exact text is compared after JSON decoding.
    import json, tempfile, httpx
    from pathlib import Path
    from yhcpower_platform.main import create_app
    from yhcpower_platform.settings import Settings
    from yhcpower_platform.catalog_distribution.snapshot import read_formal_snapshot, restrict_snapshot
    from yhcpower_platform.catalog_distribution.artifacts import ArtifactStore
    context=json.loads(Path('../../tests/fixtures/catalog-access-behavior.json').read_text())['cases'][0]['input']['context']
    context['edition']['defaultCountry']='CN'
    context['grants']=[dict(grantRef='TEST:exact-chain',countryCodes=['CN'],featureCodes=['PROXY_TARIFF'],operations=['READ','MAINTAIN','MANIFEST','CHUNK'],scope={'scopeType':'GLOBAL','ownerOemId':None})]
    app=create_app(settings=Settings(environment='dev',version_manifest_path=Path('/tmp/SYNTHETIC-unused.json')),catalog_repository=repo,catalog_access_provider=lambda _:context,catalog_access_test_mode=True)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
        api=await client.get('/api/v2/catalog/proxy-tariffs/effective',params={'countryCode':'CN','priceAreaObjectId':'${uid(11)}','billingPeriod':'2026-08'})
        admin_http=await client.get('/api/v1/admin/catalog/proxy-tariffs/${uid(113)}',headers={'X-YHCPower-Actor-Id':'${actor}'})
        assert api.status_code==admin_http.status_code==200,(api.text,admin_http.text)
        assert api.json()['record']['data']['rates'][0]['energyPrice']=='0.765432109876543219'
        assert admin_http.json()['data']==api.json()['record']['data']
    connection=await asyncpg.connect(os.environ['MONTHLY_TEST_DATABASE_URL'])
    try:
        snapshot=await read_formal_snapshot(connection,include_country_index=True)
        assert str(await connection.fetchval('SELECT energy_price FROM proxy_tariff_rate_v3 WHERE release_id=$1::uuid','${uid(113)}'))=='0.765432109876543219'
    finally:
        await connection.close()
    scoped=restrict_snapshot(snapshot,country_code='CN',feature_codes=['PROXY_TARIFF'])
    with tempfile.TemporaryDirectory(prefix='yh-synthetic-readback-') as temp:
        store=ArtifactStore(Path(temp)).scoped(scoped['contentScope'])
        manifest=store.publish(scoped,current_revision=lambda:snapshot['revision'])
        chunk=next(c for c in manifest['chunks'] if c['catalogType']=='proxy-tariffs')
        packaged=json.loads(store.chunk(manifest['packageId'],chunk['chunkId']))
        record=next(r for r in packaged['records'] if r['release']['releaseId']=='${uid(113)}')
        assert record['data']==api.json()['record']['data']
        if os.environ.get('YH_SYNTHETIC_HANDOFF_OUTPUT'):
            Path(os.environ['YH_SYNTHETIC_HANDOFF_OUTPUT']).write_text(json.dumps({
                'dataClass':'SYNTHETIC','countryCode':'CN','month':'2026-08',
                'request':{'method':'GET','path':'/api/v2/catalog/proxy-tariffs/effective','query':{'countryCode':'CN','priceAreaObjectId':'${uid(11)}','billingPeriod':'2026-08'}},
                'response':api.json(),'adminDetail':admin_http.json(),'manifest':manifest,'proxyChunk':packaged,
                'note':'Synthetic isolated PG evidence; not real tariffs, production identity or browser acceptance.'},ensure_ascii=False,indent=2)+'\\n')
    original = (await repo.get("${uid(105)}"))[1]
    draft = await service.copy_to_draft("retail-tou-tariffs", "${uid(105)}", "${actor}")
    data = deepcopy(draft["data"])
    data["rates"] = [{"tierCode": "FLAT", "energyPrice": "0.234567890123456789"}]
    request = CatalogDraftRequest.model_validate({**{field: draft["release"].get(field) for field in (
        "categoryCode", "objectId", "scopeType", "ownerOemId", "validFrom", "validTo",
        "businessMonth", "businessEndMonth", "sourceRefs")}, "data": data})
    await service.update_draft("retail-tou-tariffs", draft["release"]["releaseId"], request, "${actor}")
    published = await service.publish("retail-tou-tariffs", draft["release"]["releaseId"], "${actor}")
    assert await repo.get("${uid(105)}") is None, "correction retained the old formal value"
    assert published["release"]["businessEndMonth"] == original["release"]["businessEndMonth"]
    selected = await service.select_retail_tou_effective(country_code="XX", price_area_object_id="${uid(1)}",
        billing_period="2026-06", use_purpose="INDUSTRIAL", voltage_band="SOURCE_BAND")
    assert selected["record"]["data"]["rates"][0]["energyPrice"] == "0.234567890123456789"
    replacement = await service.copy_to_draft("retail-tou-tariffs", published["release"]["releaseId"], "${actor}")
    replacement_id = replacement["release"]["releaseId"]
    formal_id = published["release"]["releaseId"]
    admin = await asyncpg.connect(os.environ["MONTHLY_TEST_ADMIN_URL"])
    try:
        revision = await admin.fetchval("SELECT revision FROM catalog_formal_data_revision")
        generation = await admin.fetchval("SELECT generation FROM catalog_ui_generation WHERE catalog_type='retail-tou-tariffs'")
        # Inject a failure after the old formal row has been purged but before
        # the new row is published. All removals/revisions must roll back.
        await admin.execute(f"""CREATE FUNCTION test_monthly_publish_failure() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
              IF NEW.release_id='{replacement_id}'::uuid AND NEW.status='PUBLISHED' THEN
                IF EXISTS(SELECT 1 FROM catalog_release WHERE release_id='{formal_id}'::uuid) THEN
                  RAISE EXCEPTION 'TEST_CORRECTION_DID_NOT_PURGE';
                END IF;
                RAISE EXCEPTION 'TEST_AFTER_PURGE_FAILURE';
              END IF;
              RETURN NEW;
            END $$;
            CREATE TRIGGER zzz_test_monthly_publish_failure BEFORE UPDATE ON catalog_release
              FOR EACH ROW EXECUTE FUNCTION test_monthly_publish_failure();""")
        try:
            await service.publish("retail-tou-tariffs", replacement_id, "${actor}")
            raise AssertionError("injected publication failure did not happen")
        except asyncpg.RaiseError as error:
            assert "TEST_AFTER_PURGE_FAILURE" in str(error)
        finally:
            await admin.execute("DROP TRIGGER zzz_test_monthly_publish_failure ON catalog_release; DROP FUNCTION test_monthly_publish_failure();")
        assert (await repo.get(formal_id))[1] == selected["record"]
        assert (await repo.get(replacement_id))[1]["release"]["status"] == "DRAFT"
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == revision
        assert await admin.fetchval("SELECT generation FROM catalog_ui_generation WHERE catalog_type='retail-tou-tariffs'") == generation
        # A saved draft is mutable but a stale publication plan may not discard
        # that newly saved edit, even though draft Save has no formal revision.
        state = await repo.publication_snapshot("retail-tou-tariffs", replacement_id)
        expected = next(item for item in state["records"] if item["release"]["releaseId"] == replacement_id)
        plan = plan_publication(expected, state["records"])
        plan["record"]["release"].update(status="PUBLISHED", publishedAt=published["release"]["publishedAt"], publishedBy="${actor}")
        revised_data = deepcopy(expected["data"])
        revised_data["voltageBandLabel"] = "Saved after review"
        request = CatalogDraftRequest.model_validate({**{field: expected["release"].get(field) for field in (
            "categoryCode", "objectId", "scopeType", "ownerOemId", "validFrom", "validTo",
            "businessMonth", "businessEndMonth", "sourceRefs")}, "data": revised_data})
        await service.update_draft("retail-tou-tariffs", replacement_id, request, "${actor}")
        try:
            await repo.apply_publication("retail-tou-tariffs", plan, expected, state["revision"])
            raise AssertionError("stale draft was published")
        except CatalogRuntimeError as error:
            assert error.code == "VERSION_CONFLICT"
        assert (await repo.get(formal_id))[1] == selected["record"]
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == revision
        replacement = await service.publish("retail-tou-tariffs", replacement_id, "${actor}")
        assert await repo.get(formal_id) is None
        # Stop is not a protection against a user-confirmed permanent deletion.
        await service.inactivate("retail-tou-tariffs", replacement_id, "${actor}")
        stopped = await service.select_retail_tou_effective(country_code="XX", price_area_object_id="${uid(1)}",
            billing_period="2026-06", use_purpose="INDUSTRIAL", voltage_band="SOURCE_BAND")
        assert stopped["status"] == "STOPPED"
        preview = await service.preview_retail_tou_current_delete(replacement_id)
        await service.delete_retail_tou_current_exact(replacement_id, preview["fingerprint"], "${actor}")
        assert await repo.get(replacement_id) is None
        missing = await service.select_retail_tou_effective(country_code="XX", price_area_object_id="${uid(1)}",
            billing_period="2026-06", use_purpose="INDUSTRIAL", voltage_band="SOURCE_BAND")
        assert missing["status"] == "MISSING"
        assert await admin.fetchval("SELECT count(*) FROM retail_tou_rate") == 0
        # The same correction semantics apply to the area-wide TOU segment:
        # keep its explicit stop/end and never inactivate an old candidate.
        tou_draft = await service.copy_to_draft("tou-plans", "${uid(102)}", "${actor}")
        tou_id = tou_draft["release"]["releaseId"]
        tou_published = await service.publish("tou-plans", tou_id, "${actor}")
        assert await repo.get("${uid(102)}") is None
        assert tou_published["release"]["businessEndMonth"] == "2026-07"
        assert tou_published["release"]["stoppedFromMonth"] == "2026-06"
        next_data = deepcopy(tou_published["data"])
        next_data["periods"] = [{"month": 7, "dayTypeCode": "ALL_DAYS", "startMinute": 0,
            "endMinute": 1440, "tierCode": "PEAK", "order": 1}]
        request = CatalogDraftRequest.model_validate(dict(categoryCode="TOU_PLAN", objectId=None, scopeType="GLOBAL", ownerOemId=None,
            validFrom="1900-01-01T00:00:00Z", validTo=None, businessMonth="2026-07",
            sourceRefs=tou_published["release"]["sourceRefs"], data=next_data))
        next_draft = await service.create_draft("tou-plans", request, "${actor}", schema_version="3.0.0")
        next_id = next_draft["release"]["releaseId"]
        await service.publish("tou-plans", next_id, "${actor}")
        next_month = await service.select_price_area_effective("tou-plans", "${uid(1)}", "2026-07", country_code="XX")
        assert next_month["record"]["release"]["releaseId"] == next_id
        stop_preview = await service.preview_tou_monthly_stop(next_id, "2026-07")
        await service.stop_tou_monthly(next_id, "2026-07", stop_preview["fingerprint"], "${actor}")
        assert (await repo.get(next_id))[1]["release"]["stoppedFromMonth"] == "2026-07"
        assert str(await admin.fetchval("SELECT stopped_by FROM catalog_release_business_month WHERE release_id=$1::uuid", next_id)) == "${actor}"
        assert await admin.fetchval("SELECT stopped_at IS NOT NULL FROM catalog_release_business_month WHERE release_id=$1::uuid", next_id)
        stopped_tou = await service.select_price_area_effective("tou-plans", "${uid(1)}", "2026-07", country_code="XX")
        assert stopped_tou["status"] == "STOPPED"
        preview = await service.preview_tou_current_delete(next_id)
        await service.delete_tou_current_exact(next_id, preview["fingerprint"], "${actor}")
        assert (await repo.get(tou_id))[1]["release"]["businessEndMonth"] == "2026-07"
        gap = await service.select_price_area_effective("tou-plans", "${uid(1)}", "2026-07", country_code="XX")
        assert gap["status"] == "MISSING"
        # Both stored TOU formats are the same area-wide monthly identity.
        # A third country and unrelated technical time cannot block publication.
        v4_data = dict(priceAreaObjectId="${uid(1)}", priceAreaReleaseId="${uid(101)}",
            displayName="Area-wide", userCategory="source-industry", userType="source-user",
            billingMode="source-mode", voltageLevel="source-voltage", periods=next_data["periods"])
        v4_request = CatalogDraftRequest.model_validate(dict(categoryCode="TOU_PLAN", objectId=None,
            scopeType="GLOBAL", ownerOemId=None, validFrom="1900-01-01T00:00:00Z", validTo=None,
            businessMonth="2026-07", sourceRefs=tou_published["release"]["sourceRefs"], data=v4_data))
        v4_draft = await service.create_draft("tou-plans", v4_request, "${actor}", schema_version="4.0.0")
        v4_id = v4_draft["release"]["releaseId"]
        await service.publish("tou-plans", v4_id, "${actor}")
        chosen = await service.select_price_area_effective("tou-plans", "${uid(1)}", "2026-07",
            country_code="XX", user_category="another-class", voltage_level="another-voltage")
        assert chosen["record"]["release"]["releaseId"] == v4_id
        # Correction changes format, not the scope/key. It removes V4 physically.
        same_month = await service.create_draft("tou-plans", request, "${actor}", schema_version="3.0.0")
        same_id = same_month["release"]["releaseId"]
        await service.publish("tou-plans", same_id, "${actor}")
        assert await repo.get(v4_id) is None
        chosen = await service.select_price_area_effective("tou-plans", "${uid(1)}", "2026-07", country_code="XX")
        assert chosen["record"]["release"]["releaseId"] == same_id
        # Different technical times must not create a second route to overlap.
        overlap_request = v4_request.model_copy(update={"valid_from": "1910-01-01T00:00:00Z"})
        overlap = await service.create_draft("tou-plans", overlap_request, "${actor}", schema_version="4.0.0")
        overlap_id = overlap["release"]["releaseId"]
        before_conflict = await admin.fetchval("SELECT revision FROM catalog_formal_data_revision")
        try:
            await admin.execute("UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by=$2::uuid WHERE release_id=$1::uuid", overlap_id, "${actor}")
            raise AssertionError("cross-format duplicate bypassed the formal monthly key")
        except asyncpg.UniqueViolationError as error:
            assert "CURRENT_FORMAL_VALUE_CONFLICT" in str(error)
        assert (await repo.get(overlap_id))[1]["release"]["status"] == "DRAFT"
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == before_conflict
        wrong_ref = v4_request.model_copy(update={"data": {**v4_data, "priceAreaReleaseId": "${uid(111)}"}})
        wrong_draft = await service.create_draft("tou-plans", wrong_ref, "${actor}", schema_version="4.0.0")
        assert any(issue.code == "PRICE_AREA_IDENTITY_MISMATCH" and issue.severity == "BLOCK"
            for issue in await service.validate_record(wrong_draft))
        try:
            await admin.execute("UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by=$2::uuid WHERE release_id=$1::uuid",
                wrong_draft["release"]["releaseId"], "${actor}")
            raise AssertionError("present wrong area identity was published")
        except asyncpg.RaiseError as error:
            assert "PRICE_AREA_IDENTITY_MISMATCH" in str(error)
        august_request = v4_request.model_copy(update={"business_month": "2026-08", "data": {
            **v4_data, "periods": [{"month": 8, "dayTypeCode": "ALL_DAYS", "startMinute": 0,
                "endMinute": 1440, "tierCode": "VALLEY", "order": 1}]}})
        august = await service.create_draft("tou-plans", august_request, "${actor}", schema_version="4.0.0")
        august_id = august["release"]["releaseId"]
        await service.publish("tou-plans", august_id, "${actor}")
        assert (await repo.get(same_id))[1]["release"]["businessEndMonth"] == "2026-08"
        boundary_revision = await admin.fetchval("SELECT revision FROM catalog_formal_data_revision")
        try:
            await admin.execute("UPDATE catalog_release_business_month SET business_end_month='2026-09' WHERE release_id=$1::uuid", same_id)
            raise AssertionError("boundary extension created a second formal value")
        except asyncpg.UniqueViolationError as error:
            assert "CURRENT_FORMAL_VALUE_CONFLICT" in str(error)
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == boundary_revision
        stop_preview = await service.preview_tou_monthly_stop(august_id, "2026-08")
        await service.stop_tou_monthly(august_id, "2026-08", stop_preview["fingerprint"], "${actor}")
        july = await service.select_price_area_effective("tou-plans", "${uid(1)}", "2026-07", country_code="XX")
        assert july["record"]["release"]["releaseId"] == same_id
        stopped_august = await service.select_price_area_effective("tou-plans", "${uid(1)}", "2026-08", country_code="XX")
        assert stopped_august["status"] == "STOPPED"
        preview = await service.preview_tou_current_delete(august_id)
        await service.delete_tou_current_exact(august_id, preview["fingerprint"], "${actor}")
        assert (await repo.get(same_id))[1]["release"]["businessEndMonth"] == "2026-08"
        august_gap = await service.select_price_area_effective("tou-plans", "${uid(1)}", "2026-08", country_code="XX")
        assert august_gap["status"] == "MISSING"
        # The deleted target leaves only its existing UUID anchor, no catalog
        # value. A new TOU draft retaining that reference remains maintainable.
        await admin.execute("""INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
            VALUES('${uid(88)}','PRICE_AREA','GLOBAL',now(),'${actor}');
            INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
            VALUES('${uid(888)}','${uid(88)}',1,'DRAFT','1900-01-01',now(),'${actor}','1.0.0');
            DELETE FROM catalog_release WHERE release_id='${uid(888)}';""")
        absent_ref_request = august_request.model_copy(update={"business_month": "2026-09", "data": {
            **v4_data, "priceAreaReleaseId": "${uid(888)}", "periods": [{"month": 9, "dayTypeCode": "ALL_DAYS",
                "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1}]}})
        absent = await service.create_draft("tou-plans", absent_ref_request, "${actor}", schema_version="4.0.0")
        absent_id = absent["release"]["releaseId"]
        assert any(issue.code == "PRICE_AREA_RELEASE_NOT_FOUND" and issue.severity == "WARNING"
            for issue in await service.validate_record(absent))
        # A stale RR snapshot cannot commit a boundary over a concurrently
        # published segment: the existing atomic revision update aborts it.
        stale = await asyncpg.connect(os.environ["MONTHLY_TEST_DATABASE_URL"])
        stale_transaction = stale.transaction(isolation="repeatable_read")
        await stale_transaction.start()
        try:
            assert await stale.fetchval("SELECT business_end_month FROM catalog_release_business_month WHERE release_id=$1::uuid", same_id) == "2026-08"
            await service.publish("tou-plans", absent_id, "${actor}")
            after_publication = await admin.fetchval("SELECT revision FROM catalog_formal_data_revision")
            try:
                await stale.execute("UPDATE catalog_release_business_month SET business_end_month='2026-10' WHERE release_id=$1::uuid", same_id)
                raise AssertionError("stale monthly snapshot committed an overlapping boundary")
            except asyncpg.SerializationError:
                pass
            await stale_transaction.rollback()
            assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == after_publication
            assert (await repo.get(same_id))[1]["release"]["businessEndMonth"] == "2026-08"
        finally:
            if stale.is_in_transaction():
                await stale_transaction.rollback()
            await stale.close()
        september = await service.select_price_area_effective("tou-plans", "${uid(1)}", "2026-09", country_code="XX")
        assert september["record"]["release"]["releaseId"] == absent_id
        # Proxy uses the same Domain plan and owned transaction, with voltage
        # retained as a true key. Stopping cannot prevent a physical correction.
        proxy_source = (await repo.get("${uid(113)}"))[1]
        proxy_draft = await service.copy_to_draft("proxy-tariffs", "${uid(113)}", "${actor}")
        proxy_id = proxy_draft["release"]["releaseId"]
        proxy_data = deepcopy(proxy_draft["data"])
        proxy_data["rates"] = [{"tierCode": "FLAT", "energyPrice": "0"}]
        proxy_request = CatalogDraftRequest.model_validate(dict(categoryCode="PROXY_TARIFF",
            objectId=proxy_draft["release"]["objectId"], scopeType="GLOBAL", ownerOemId=None,
            validFrom="1900-01-01T00:00:00Z", validTo=None,
            sourceRefs=proxy_draft["release"]["sourceRefs"], data=proxy_data))
        await service.update_draft("proxy-tariffs", proxy_id, proxy_request, "${actor}")
        proxy_published = await service.publish("proxy-tariffs", proxy_id, "${actor}")
        assert await repo.get("${uid(113)}") is None
        assert proxy_published["release"]["businessEndMonth"] == "2026-09"
        stopped_proxy = await service.inactivate("proxy-tariffs", proxy_id, "${actor}")
        assert stopped_proxy["release"]["stoppedFromMonth"] == "2026-08"
        proxy_corrected = await service.copy_to_draft("proxy-tariffs", proxy_id, "${actor}")
        corrected_id = proxy_corrected["release"]["releaseId"]
        await service.publish("proxy-tariffs", corrected_id, "${actor}")
        assert await repo.get(proxy_id) is None
        corrected = (await repo.get(corrected_id))[1]
        assert corrected["release"]["stoppedFromMonth"] == "2026-08"
        assert Decimal(corrected["data"]["rates"][0]["energyPrice"]) == 0
        independent_request = CatalogDraftRequest.model_validate({**proxy_request.model_dump(by_alias=True, mode="json"),
            "objectId": None, "data": {**proxy_data, "voltageLevel": "independent-voltage"}})
        independent = await service.create_draft("proxy-tariffs", independent_request, "${actor}", schema_version="3.0.0")
        independent_id = independent["release"]["releaseId"]
        await service.publish("proxy-tariffs", independent_id, "${actor}")
        preview = await admin.fetchval("SELECT catalog_proxy_v22_delete_preview($1::uuid)", corrected_id)
        import json
        preview = json.loads(preview) if isinstance(preview, str) else preview
        assert preview["releaseIds"] == [corrected_id]
        await admin.fetchval("SELECT catalog_delete_proxy_v22_exact($1::uuid,$2,$3::uuid)",
            corrected_id, preview["fingerprint"], "${actor}")
        assert await repo.get(corrected_id) is None
        assert not await admin.fetchval("SELECT EXISTS(SELECT 1 FROM proxy_tariff_rate_v3 WHERE release_id=$1::uuid)", corrected_id)
        assert (await repo.get("${uid(111)}"))[1]["release"]["status"] == "PUBLISHED"
        assert (await repo.get(independent_id))[1]["release"]["status"] == "PUBLISHED"
        other_preview = json.loads(await admin.fetchval("SELECT catalog_proxy_v22_delete_preview($1::uuid)", independent_id))
        await admin.fetchval("SELECT catalog_delete_proxy_v22_exact($1::uuid,$2,$3::uuid)",
            independent_id, other_preview["fingerprint"], "${actor}")
        assert not (await service.list_published_tariff_year("${uid(11)}", 2026))["items"]
        # One group action preserves the unselected months on two independent
        # source areas. The same shared source in the request is written once.
        range_sources = []
        for number in (601, 602, 603, 604):
            area_id, area_release = str(UUID(int=number)), str(UUID(int=number + 100))
            await admin.execute("""INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by)
                VALUES($1::uuid,'PRICE_AREA','GLOBAL',now(),$2::uuid)""", UUID(area_id), UUID("${actor}"))
            await admin.execute("""INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,
                created_at,created_by,schema_version) VALUES($1::uuid,$2::uuid,1,'DRAFT','2026-01-01',now(),$3::uuid,'1.0.0')""",
                UUID(area_release), UUID(area_id), UUID("${actor}"))
            await admin.execute("INSERT INTO price_area(release_id,price_area_code,display_name) VALUES($1::uuid,$2,$2)",
                UUID(area_release), f"XX_RANGE_{number}")
            await admin.execute("INSERT INTO catalog_price_area_country(price_area_object_id,country_code) VALUES($1::uuid,'XX')",
                UUID(area_id))
            await admin.execute("INSERT INTO catalog_release_business_month(release_id,business_month) VALUES($1::uuid,'2026-01')",
                UUID(area_release))
            await admin.execute("INSERT INTO catalog_release_source(source_id,release_id,source_type_code,locator) VALUES($1::uuid,$2::uuid,'TEST_SOURCE','synthetic://range-area')",
                UUID(int=number+300), UUID(area_release))
            await admin.execute("UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by=$2::uuid WHERE release_id=$1::uuid",
                UUID(area_release), UUID("${actor}"))
            if number in (603,604):
                await admin.execute("INSERT INTO tou_price_area_source(target_price_area_object_id,source_price_area_object_id) VALUES($1::uuid,$2::uuid)",
                    UUID(area_id), UUID(int=601))
                continue
            query = CatalogDraftRequest.model_validate(dict(categoryCode="TOU_PLAN", objectId=None,
                scopeType="GLOBAL", ownerOemId=None, validFrom="1900-01-01T00:00:00Z", validTo=None,
                businessMonth="2026-01", businessEndMonth="2027-01",
                sourceRefs=[dict(sourceId=str(UUID(int=number+200)), sourceTypeCode="TEST_SOURCE", locator="synthetic://monthly-range")],
                data=dict(priceAreaObjectId=area_id, priceAreaReleaseId=area_release, displayName="range-source",
                    applicableCities=["ALL"], applicableUserCategories=[], applicableUserTypes=[],
                    periods=[dict(month=m, dayTypeCode="ALL_DAYS", startMinute=0, endMinute=1440,
                        tierCode="FLAT", order=m) for m in range(1,13) if number != 602 or m != 10])))
            range_draft = await service.create_draft("tou-plans", query, "${actor}", schema_version="3.0.0")
            formal = await service.publish("tou-plans", range_draft["release"]["releaseId"], "${actor}")
            range_sources.append((await repo.get(formal["release"]["releaseId"]))[1])
        from yhcpower_platform.catalog_runtime.models import CatalogMonthRangeRequest
        shared_scope = CatalogMonthRangeRequest.model_validate(dict(countryCode="XX", month="2026-07",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=[str(UUID(int=603)),str(UUID(int=604))], dimensions={}))
        shared_preview = await service.preview_month_range("tou-plans", shared_scope, "DELETE")
        assert shared_preview["targetCount"] == shared_preview["changeCount"] == 1
        assert shared_preview["impactedPriceAreaObjectIds"] == [str(UUID(int=n)) for n in (601,603,604)]
        for source in range_sources:
            assert await repo.get(source["release"]["releaseId"]) is not None
        # An explicitly mapped source may have a missing country reference;
        # that is not permission to hide its surviving formal TOU payload.
        await admin.execute("DELETE FROM catalog_price_area_country WHERE price_area_object_id=$1::uuid", UUID(int=601))
        try:
            dangling_preview = await service.preview_month_range("tou-plans", shared_scope, "DELETE")
            assert dangling_preview["targetCount"] == 1
            assert dangling_preview["impactedPriceAreaObjectIds"] == shared_preview["impactedPriceAreaObjectIds"]
        finally:
            await admin.execute("INSERT INTO catalog_price_area_country(price_area_object_id,country_code) VALUES($1::uuid,'XX')", UUID(int=601))
        # All business values stay in existing mutable DRAFT release payloads.
        # Save/reload/retry/re-save never revises formal data or clones drafts.
        draft_scope = CatalogMonthRangeRequest.model_validate(dict(countryCode="XX", month="2026-07",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=[str(UUID(int=n)) for n in (601,602,603,604)], dimensions={}))
        draft_patch = {"periods": [dict(month=7, dayTypeCode="ALL_DAYS", startMinute=0, endMinute=1440, tierCode="PEAK", order=7)]}
        draft_preview = await service.preview_month_range("tou-plans", draft_scope, "UPDATE", draft_patch)
        before_group_save = await admin.fetchval("SELECT revision FROM catalog_formal_data_revision")
        draft_group = await service.save_month_range_draft("tou-plans", draft_scope, draft_patch, draft_preview["fingerprint"], "${actor}")
        assert len(draft_group["members"]) == 2
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == before_group_save
        assert await CatalogService(repo).get_month_range_draft("tou-plans", draft_group["groupId"]) == draft_group
        retried = await service.save_month_range_draft("tou-plans", draft_scope, draft_patch, draft_preview["fingerprint"], "${actor}")
        assert retried == draft_group
        saved_ids = [member["record"]["release"]["releaseId"] for member in draft_group["members"]]
        saved_versions = [member["record"]["release"]["version"] for member in draft_group["members"]]
        try:
            await service.publish("tou-plans", saved_ids[0], "${actor}")
            raise AssertionError("one group member was published independently")
        except CatalogRuntimeError as error:
            assert error.code == "CATALOG_GROUP_ACTION_REQUIRED"
        draft_group = await service.save_month_range_draft("tou-plans", draft_scope, {"displayName":"saved-group"},
            draft_group["fingerprint"], "${actor}", group_id=draft_group["groupId"])
        assert [member["record"]["release"]["releaseId"] for member in draft_group["members"]] == saved_ids
        assert [member["record"]["release"]["version"] for member in draft_group["members"]] == saved_versions
        assert all(member["record"]["data"]["displayName"] == "saved-group" for member in draft_group["members"])
        assert all(next(p for p in member["record"]["data"]["periods"] if p["month"] == 7)["tierCode"] == "PEAK"
                   for member in draft_group["members"])
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == before_group_save
        assert await admin.fetchval("SELECT count(*) FROM catalog_maintenance_draft_group") == 1
        assert await admin.fetchval("SELECT count(*) FROM catalog_maintenance_draft_member") == 2
        # A second member Save failure preserves the latest whole mutable group.
        save_generation = await admin.fetchval("SELECT generation FROM catalog_ui_generation WHERE catalog_type='tou-plans'")
        second_saved_object = draft_group["members"][1]["record"]["release"]["objectId"]
        await admin.execute(f"""CREATE FUNCTION test_group_save_failure() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN IF NEW.object_id='{second_saved_object}'::uuid AND NEW.status='DRAFT' THEN
                RAISE EXCEPTION 'TEST_SECOND_GROUP_SAVE_FAILURE'; END IF; RETURN NEW; END $$;
            CREATE TRIGGER zzz_test_group_save_failure BEFORE UPDATE ON catalog_release
                FOR EACH ROW EXECUTE FUNCTION test_group_save_failure();""")
        try:
            await service.save_month_range_draft("tou-plans", draft_scope, {"displayName":"must-rollback"},
                draft_group["fingerprint"], "${actor}", group_id=draft_group["groupId"])
            raise AssertionError("second member Save failure was not atomic")
        except asyncpg.RaiseError as error:
            assert "TEST_SECOND_GROUP_SAVE_FAILURE" in str(error)
        finally:
            await admin.execute("DROP TRIGGER zzz_test_group_save_failure ON catalog_release; DROP FUNCTION test_group_save_failure();")
        assert await service.get_month_range_draft("tou-plans", draft_group["groupId"]) == draft_group
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == before_group_save
        assert await admin.fetchval("SELECT generation FROM catalog_ui_generation WHERE catalog_type='tou-plans'") == save_generation
        publication_preview = await service.preview_month_range_draft_publication("tou-plans", draft_group["groupId"])
        group = plan_month_maintenance(range_sources, "2026-07", "UPDATE", draft_patch)
        assert publication_preview["targetCount"] == 2 and publication_preview["changeCount"] == 2
        assert publication_preview["impactedPriceAreaObjectIds"] == [str(UUID(int=n)) for n in (601,602,603,604)]
        group_revision = await admin.fetchval("SELECT revision FROM catalog_formal_data_revision")
        group_generation = await admin.fetchval("SELECT generation FROM catalog_ui_generation WHERE catalog_type='tou-plans'")
        # Fail only on the second source after both originals have been purged.
        # Every inserted slice, deletion, revision and UI generation must roll back.
        second_object = range_sources[1]["release"]["objectId"]
        await admin.execute(f"""CREATE FUNCTION test_month_group_failure() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
              IF NEW.object_id='{second_object}'::uuid AND NEW.status='PUBLISHED' THEN
                RAISE EXCEPTION 'TEST_SECOND_RANGE_SOURCE_FAILURE';
              END IF;
              RETURN NEW;
            END $$;
            CREATE TRIGGER zzz_test_month_group_failure BEFORE UPDATE ON catalog_release
              FOR EACH ROW EXECUTE FUNCTION test_month_group_failure();""")
        try:
            await service.publish_month_range_draft("tou-plans", draft_group["groupId"], publication_preview["fingerprint"], "${actor}")
            raise AssertionError("range fault did not abort")
        except asyncpg.RaiseError as error:
            assert "TEST_SECOND_RANGE_SOURCE_FAILURE" in str(error)
        finally:
            await admin.execute("DROP TRIGGER zzz_test_month_group_failure ON catalog_release; DROP FUNCTION test_month_group_failure();")
        for source in range_sources:
            assert (await repo.get(source["release"]["releaseId"]))[1] == source
            assert await admin.fetchval("SELECT count(*) FROM catalog_release WHERE object_id=$1::uuid AND status IN ('PUBLISHED','INACTIVE')", UUID(source["release"]["objectId"])) == 1
        assert await service.get_month_range_draft("tou-plans", draft_group["groupId"]) == draft_group
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == group_revision
        assert await admin.fetchval("SELECT generation FROM catalog_ui_generation WHERE catalog_type='tou-plans'") == group_generation
        applied = await service.publish_month_range_draft("tou-plans", draft_group["groupId"], publication_preview["fingerprint"], "${actor}")
        assert len(applied["records"]) == 6
        assert await repo.get_maintenance_draft_group(draft_group["groupId"]) is None
        assert await admin.fetchval("SELECT count(*) FROM catalog_maintenance_draft_group") == 0
        assert await admin.fetchval("SELECT count(*) FROM catalog_maintenance_draft_member") == 0
        for identity, version in zip(saved_ids, saved_versions):
            published = (await repo.get(identity))[1]
            assert published["release"]["status"] == "PUBLISHED" and published["release"]["version"] == version
            assert published["data"]["displayName"] == "saved-group"
        after_publish_revision = await admin.fetchval("SELECT revision FROM catalog_formal_data_revision")
        try:
            await service.publish_month_range_draft("tou-plans", draft_group["groupId"], publication_preview["fingerprint"], "${actor}")
            raise AssertionError("a consumed group created another formal version")
        except CatalogRuntimeError as error:
            assert error.code == "NOT_FOUND"
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == after_publish_revision
        # No-op review and abandon remove only their owned DRAFTs/metadata.
        noop_preview = await service.preview_month_range("tou-plans", draft_scope, "UPDATE", {})
        noop_group = await service.save_month_range_draft("tou-plans", draft_scope, {}, noop_preview["fingerprint"], "${actor}")
        noop_publication = await service.preview_month_range_draft_publication("tou-plans", noop_group["groupId"])
        assert noop_publication["targetCount"] == 2 and noop_publication["changeCount"] == 0
        noop_result = await service.publish_month_range_draft("tou-plans", noop_group["groupId"], noop_publication["fingerprint"], "${actor}")
        assert noop_result["records"] == [] and noop_result["revision"] == after_publish_revision
        for member in noop_group["members"]:
            assert await repo.get(member["record"]["release"]["releaseId"]) is None
        abandon_preview = await service.preview_month_range("tou-plans", draft_scope, "UPDATE", {})
        abandoned = await service.save_month_range_draft("tou-plans", draft_scope, {}, abandon_preview["fingerprint"], "${actor}")
        await service.abandon_month_range_draft("tou-plans", abandoned["groupId"], abandoned["fingerprint"])
        assert await repo.get_maintenance_draft_group(abandoned["groupId"]) is None
        for member in abandoned["members"]:
            assert await repo.get(member["record"]["release"]["releaseId"]) is None
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == after_publish_revision
        for source in range_sources:
            assert await repo.get(source["release"]["releaseId"]) is None
            for month, wanted in (("2026-06","FLAT"),("2026-07","PEAK"),("2026-08","FLAT")):
                selected = await service.select_price_area_effective("tou-plans", source["data"]["priceAreaObjectId"], month, country_code="XX")
                assert selected["status"] == "RESOLVED"
                assert next(p["tierCode"] for p in selected["record"]["data"]["periods"] if p["month"] == int(month[5:])) == wanted
        july_sources = [value for value in applied["records"] if value["release"]["businessMonth"] == "2026-07"]
        deletion = plan_month_maintenance(july_sources, "2026-07", "DELETE")
        current_revision = await admin.fetchval("SELECT revision FROM catalog_formal_data_revision")
        all_scope = CatalogMonthRangeRequest.model_validate(dict(countryCode="XX", month="2026-07",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=[str(UUID(int=n)) for n in (601,602,603,604)], dimensions={}))
        range_preview = await service.preview_month_range("tou-plans", all_scope, "DELETE")
        assert range_preview["targetCount"] == 2
        assert range_preview["impactedPriceAreaObjectIds"] == [str(UUID(int=n)) for n in (601,602,603,604)]
        try:
            await service.delete_month_range("tou-plans", all_scope, shared_preview["fingerprint"], "${actor}")
        except CatalogRuntimeError as error:
            assert error.code == "VERSION_CONFLICT"
        else:
            raise AssertionError("An earlier shared subset preview must not delete the current larger set")
        await service.delete_month_range("tou-plans", all_scope, range_preview["fingerprint"], "${actor}")
        for source in range_sources:
            for month, status in (("2026-06","RESOLVED"),("2026-07","MISSING"),("2026-08","RESOLVED")):
                selected = await service.select_price_area_effective("tou-plans", source["data"]["priceAreaObjectId"], month, country_code="XX")
                assert selected["status"] == status
        try:
            await repo.apply_month_maintenance("tou-plans", group, range_sources, group_revision, "${actor}")
            raise AssertionError("stale range was accepted")
        except CatalogRuntimeError as error:
            assert error.code == "VERSION_CONFLICT"
        # September correction must preserve the actual right-hand absence or
        # stop, rather than manufacturing an active October slice.
        august_sources = sorted([value for value in applied["records"] if value["release"]["businessMonth"] == "2026-08"],
                                key=lambda value: value["data"]["priceAreaObjectId"])
        stop_scope = CatalogMonthRangeRequest.model_validate(dict(countryCode="XX", month="2026-10",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=[str(UUID(int=603)),str(UUID(int=604))], dimensions={}))
        stop = await service.preview_month_range("tou-plans", stop_scope, "STOP")
        assert stop["targetCount"] == stop["changeCount"] == 1
        stopped_group = await service.stop_month_range("tou-plans", stop_scope, stop["fingerprint"], "${actor}")
        august_sources[0] = stopped_group["records"][0]
        # Represent an already normalized legacy INACTIVE formal segment.
        # Only this synthetic test uses the owned delete ticket to set it up.
        async with admin.transaction():
            await admin.execute("INSERT INTO catalog_tou_exact_delete_ticket(transaction_id,release_id,object_id) VALUES(txid_current(),$1::uuid,$2::uuid)",
                UUID(august_sources[0]["release"]["releaseId"]), UUID(august_sources[0]["release"]["objectId"]))
            await admin.execute("UPDATE catalog_release SET status='INACTIVE' WHERE release_id=$1::uuid",
                UUID(august_sources[0]["release"]["releaseId"]))
            await admin.execute("DELETE FROM catalog_tou_exact_delete_ticket WHERE transaction_id=txid_current() AND release_id=$1::uuid",
                UUID(august_sources[0]["release"]["releaseId"]))
        august_sources[0] = (await repo.get(august_sources[0]["release"]["releaseId"]))[1]
        assert august_sources[0]["release"]["status"] == "INACTIVE"
        september_plan = plan_month_maintenance(august_sources, "2026-09", "UPDATE", {
            "periods": [dict(month=9, dayTypeCode="ALL_DAYS", startMinute=0, endMinute=1440, tierCode="PEAK", order=9)]})
        await repo.apply_month_maintenance("tou-plans", september_plan, august_sources,
            await admin.fetchval("SELECT revision FROM catalog_formal_data_revision"), "${actor}")
        for index, source in enumerate(august_sources):
            for month, wanted in (("2026-08","RESOLVED"),("2026-09","RESOLVED"),
                                  ("2026-10","STOPPED" if index == 0 else "MISSING"),
                                  ("2026-11","STOPPED" if index == 0 else "RESOLVED")):
                selected = await service.select_price_area_effective("tou-plans", source["data"]["priceAreaObjectId"], month, country_code="XX")
                assert selected["status"] == wanted, (source["data"]["priceAreaObjectId"], month, selected["status"], wanted)
        # Real V22 Admin save/publish must join the same explicit-month transaction.
        v22_data = {**proxy_source["data"], "billingPeriod": "2026-08", "touPlanReleaseId": None,
            "userCategory": "工商业用电", "userType": "常规代理购电", "billingMode": "单一制",
            "voltageLevel": "10千伏"}
        v22_request = CatalogDraftRequest.model_validate(dict(categoryCode="PROXY_TARIFF", objectId=None,
            scopeType="GLOBAL", ownerOemId=None, validFrom="1900-01-01T00:00:00Z", validTo=None,
            sourceRefs=proxy_source["release"]["sourceRefs"], data=v22_data))
        v22_base = await service.create_draft("proxy-tariffs", v22_request, "${actor}", schema_version="3.0.0")
        base_id = v22_base["release"]["releaseId"]
        await admin.execute("""INSERT INTO proxy_tariff_v22_detail(release_id,source_price_area_name,
            province_code,agency_price_cny_kwh,workbook_sha256,sheet_row,source_locator)
            VALUES($1::uuid,'测试省网','CN_P_44',0.12345,$2,42,'synthetic://v22')""", base_id, "a" * 64)
        await admin.execute("UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by=$2::uuid WHERE release_id=$1::uuid", base_id, "${actor}")
        approved_copy = await service.copy_to_draft("proxy-tariffs", base_id, "${actor}")
        approved_id = approved_copy["release"]["releaseId"]
        approved_formal = await service.publish("proxy-tariffs", approved_id, "${actor}")
        assert approved_formal == (await repo.get(approved_id))[1]
        assert approved_formal["data"]["dataStatus"] == "V22_APPROVED"
        assert approved_formal["data"]["agencyPurchasePriceCnyPerKwh"] == "0.12345"
        base_id = approved_id
        v22 = V22TariffRevisionService.from_database_url(os.environ["MONTHLY_TEST_DATABASE_URL"], os.environ["MONTHLY_TEST_DATABASE_URL"])
        # Deterministically hold the delete-side locks. A clone must wait for
        # revision before touching the release, not hold release while waiting
        # for the delete's object lock.
        clone_connection = await asyncpg.connect(os.environ["MONTHLY_TEST_DATABASE_URL"])
        observer = await asyncpg.connect(os.environ["MONTHLY_TEST_DATABASE_URL"])
        @asynccontextmanager
        async def clone_context():
            yield clone_connection
        cloning = V22TariffRevisionService(clone_context)
        holder = admin.transaction()
        await holder.start()
        clone_task = None
        try:
            await admin.fetchval("SELECT revision FROM catalog_formal_data_revision WHERE singleton=true FOR UPDATE")
            await admin.fetchval("SELECT object_id FROM catalog_object WHERE object_id=$1::uuid FOR UPDATE", v22_base["release"]["objectId"])
            clone_task = asyncio.create_task(cloning.create_draft(base_id, "${actor}"))
            for attempt in range(100):
                waiting = await admin.fetchval("SELECT wait_event_type='Lock' FROM pg_stat_activity WHERE pid=$1", clone_connection.get_server_pid())
                if waiting:
                    break
                await asyncio.sleep(0.01)
            assert waiting, "clone did not enter the controlled lock wait"
            async with observer.transaction():
                await observer.fetchval("SELECT release_id FROM catalog_release WHERE release_id=$1::uuid FOR UPDATE NOWAIT", base_id)
        finally:
            await holder.rollback()
            if clone_task is not None:
                editing = await asyncio.wait_for(clone_task, timeout=5)
            await clone_connection.close()
            await observer.close()
        editing_id = editing["release"]["releaseId"]
        assert editing["release"]["businessMonth"] == "2026-08"
        fields = dict(priceAreaObjectId="${uid(11)}", billingPeriod="2026-07",
            sourcePriceAreaName="修正省网", provinceCode="CN_P_44", userCategory="工商业用电",
            userType="常规代理购电", billingMode="单一制", voltageLevel="35千伏",
            agencyPurchasePriceCnyPerKwh="0", pendingAgencyPriceText=None, taxIncluded=True,
            pricesCnyPerKwh=dict(sharp=None, peak="0.8", flat="0.3", valley="0", deepValley=None),
            componentsCnyPerKwh={code: ("-0.01" if code == "LINE_LOSS_FEE" else None) for code in COMPONENTS},
            otherAreaMonthCategoryText=None, demandPriceCnyPerKwMonth=None, capacityPriceCnyPerKvaMonth=None)
        saved = await v22.save_draft(editing_id, 1, V22EditValues.model_validate(fields))
        assert saved["release"]["businessMonth"] == "2026-07"
        assert saved["release"]["businessEndMonth"] == "2026-08"
        assert saved["release"]["releaseId"] == editing_id and saved["data"]["draftRevision"] == 2
        assert (await v22.get(base_id))["data"]["agencyPurchasePriceCnyPerKwh"] == "0.12345"
        # Only identity/boundaries of relevant formal records may be read for
        # publication. Unrelated nationwide rows must not trigger N full views.
        scale_fixture = admin.transaction()
        await scale_fixture.start()
        try:
            from uuid import uuid4
            for ordinal in range(10):
                object_id, extra_id = uuid4(), uuid4()
                await admin.execute("INSERT INTO catalog_object SELECT $1::uuid,category_code,scope_type,owner_oem_id,created_at,created_by FROM catalog_object WHERE object_id=$2::uuid",
                    object_id, v22_base["release"]["objectId"])
                await admin.execute("INSERT INTO catalog_release SELECT $1::uuid,$2::uuid,1,'DRAFT',valid_from,valid_to,created_at,created_by,NULL,NULL,schema_version FROM catalog_release WHERE release_id=$3::uuid",
                    extra_id, object_id, base_id)
                await admin.execute("INSERT INTO catalog_release_business_month SELECT $1::uuid,business_month,business_end_month,stopped_from_month FROM catalog_release_business_month WHERE release_id=$2::uuid", extra_id, base_id)
                await admin.execute("""INSERT INTO proxy_tariff_v3
                    SELECT $1::uuid,price_area_object_id,price_area_release_id,city,grid_zone,user_category,user_type,
                    $3,billing_mode,capacity_band,billing_period,tou_plan_release_id,currency,energy_unit,
                    tax_included,capacity_price_cny_per_kva_month,demand_price_cny_per_kw_month,price_component,
                    data_status,source_level,source_name,source_url,publish_date,collect_date,pending_component_codes
                    FROM proxy_tariff_v3 WHERE release_id=$2::uuid""", extra_id, base_id, f"unrelated-{ordinal}")
                await admin.execute("INSERT INTO proxy_tariff_v22_detail SELECT $1::uuid,source_price_area_name,province_code,agency_price_cny_kwh,pending_agency_price_text,other_area_month_category_text,workbook_sha256,sheet_row,source_locator,NULL,1 FROM proxy_tariff_v22_detail WHERE release_id=$2::uuid", extra_id, base_id)
                await admin.execute("INSERT INTO catalog_release_source SELECT $1::uuid,$2::uuid,source_type_code,locator,source_version,sha256 FROM catalog_release_source WHERE release_id=$3::uuid", uuid4(), extra_id, base_id)
                await admin.execute("UPDATE catalog_release SET status='PUBLISHED',published_at=now(),published_by=$2::uuid WHERE release_id=$1::uuid", extra_id, "${actor}")
            calls = []
            with admin.query_logger(calls.append):
                relevant = await repo.publication_records(admin, "proxy-tariffs", editing_id)
                await asyncio.sleep(0)
            assert {item["release"]["releaseId"] for item in relevant} == {base_id, editing_id}
            assert len(calls) <= 10, f"publication performed {len(calls)} queries for one edit"
        finally:
            await scale_fixture.rollback()
        revision_before = await admin.fetchval("SELECT revision FROM catalog_formal_data_revision")
        generations_before = await admin.fetch("SELECT * FROM catalog_ui_generation ORDER BY catalog_type")
        await admin.execute("""CREATE FUNCTION fail_v22_after_purge() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
            IF NEW.release_id='""" + editing_id + """'::uuid AND NEW.status='PUBLISHED' THEN
                RAISE EXCEPTION 'V22_PUBLICATION_TEST_FAULT'; END IF; RETURN NEW; END; $$;
            CREATE TRIGGER zz_fail_v22_after_purge BEFORE UPDATE OF status ON catalog_release
                FOR EACH ROW EXECUTE FUNCTION fail_v22_after_purge();""")
        try:
            await v22.publish(editing_id, 2, "${actor}")
            raise AssertionError("fault-injected V22 publication unexpectedly succeeded")
        except asyncpg.RaiseError as error:
            assert str(error) == "V22_PUBLICATION_TEST_FAULT"
        assert (await v22.get(base_id))["release"]["status"] == "PUBLISHED"
        assert await v22.get(editing_id) == saved
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == revision_before
        assert await admin.fetch("SELECT * FROM catalog_ui_generation ORDER BY catalog_type") == generations_before
        await admin.execute("DROP TRIGGER zz_fail_v22_after_purge ON catalog_release; DROP FUNCTION fail_v22_after_purge()")
        try:
            await v22.save_draft(editing_id, 1, V22EditValues.model_validate(fields))
            raise AssertionError("stale V22 draft save unexpectedly succeeded")
        except CatalogRuntimeError as error:
            assert error.code == "VERSION_CONFLICT"
        published_v22 = await v22.publish(editing_id, 2, "${actor}")
        assert await repo.get(base_id) is None
        assert published_v22["data"]["agencyPurchasePriceCnyPerKwh"] == "0"
        assert published_v22["data"]["baseReleaseId"] is None
        assert published_v22["release"]["businessMonth"] == "2026-07"
        chosen_v22 = await service.select_price_area_effective("proxy-tariffs", "${uid(11)}", "2026-07",
            country_code="CN", user_category="工商业用电", user_type="常规代理购电",
            billing_mode="单一制", voltage_level="35千伏")
        assert chosen_v22["record"] == published_v22
        await service.inactivate("proxy-tariffs", editing_id, "${actor}")
        stopped_edit = await v22.create_draft(editing_id, "${actor}")
        await v22.save_draft(stopped_edit["release"]["releaseId"], 1, V22EditValues.model_validate(fields))
        stopped_corrected = await service.publish("proxy-tariffs", stopped_edit["release"]["releaseId"], "${actor}")
        assert stopped_corrected["data"]["baseReleaseId"] is None
        assert stopped_corrected == (await repo.get(stopped_corrected["release"]["releaseId"]))[1]
        assert await repo.get(editing_id) is None
        assert stopped_corrected["release"]["stoppedFromMonth"] == "2026-07"
        stopped_id = stopped_corrected["release"]["releaseId"]
        generic_edit = await service.copy_to_draft("proxy-tariffs", stopped_id, "${actor}")
        generic_id = generic_edit["release"]["releaseId"]
        assert (await repo.get(generic_id))[1]["data"]["agencyPurchasePriceCnyPerKwh"] == "0"
        generic_data = {**generic_edit["data"], "agencyPurchasePriceCnyPerKwh": "0.456789",
            "otherAreaMonthCategoryText": "preserve V22 fields"}
        generic_request = CatalogDraftRequest.model_validate(dict(categoryCode="PROXY_TARIFF",
            objectId=generic_edit["release"]["objectId"], scopeType="GLOBAL", ownerOemId=None,
            validFrom="1900-01-01T00:00:00Z", validTo=None,
            sourceRefs=generic_edit["release"]["sourceRefs"], data=generic_data))
        await service.update_draft("proxy-tariffs", generic_id, generic_request, "${actor}")
        saved_generic = (await repo.get(generic_id))[1]
        assert saved_generic["data"]["draftRevision"] == 2
        assert saved_generic["data"]["otherAreaMonthCategoryText"] == "preserve V22 fields"
        generic_formal = await service.publish("proxy-tariffs", generic_id, "${actor}")
        assert generic_formal == (await repo.get(generic_id))[1]
        assert generic_formal["data"]["agencyPurchasePriceCnyPerKwh"] == "0.456789"
        assert generic_formal["release"]["stoppedFromMonth"] == "2026-07"
        assert await repo.get(stopped_id) is None
        # Copy without editing is legal on the generic entry. Publishing must
        # not invent an edited-source label or return a different authority view.
        untouched = await service.copy_to_draft("proxy-tariffs", generic_id, "${actor}")
        untouched_id = untouched["release"]["releaseId"]
        untouched_formal = await service.publish("proxy-tariffs", untouched_id, "${actor}")
        untouched_readback = (await repo.get(untouched_id))[1]
        assert untouched_formal == untouched_readback
        assert untouched_readback["data"]["draftRevision"] == 1
        assert untouched_readback["data"]["dataStatus"] == generic_formal["data"]["dataStatus"] == "V22_ADMIN_CORRECTION"
        assert untouched_readback["data"]["agencyPurchasePriceCnyPerKwh"] == "0.456789"
        assert untouched_readback["data"]["sourceWorkbookSha256"] == generic_formal["data"]["sourceWorkbookSha256"]
        assert untouched_readback["data"]["sourceSheetRow"] == generic_formal["data"]["sourceSheetRow"]
        assert untouched_readback["release"]["stoppedFromMonth"] == "2026-07"
        year_records = await repo.list_published_price_area_year_records("${uid(11)}", 2026)
        assert next(item for item in year_records if item["release"]["releaseId"] == untouched_id) == untouched_readback
        assert await repo.get(generic_id) is None
        # The same group Workflow operates on the sole full A-AA V22 payload.
        price_scope = CatalogMonthRangeRequest.model_validate(dict(countryCode="CN", month="2026-07",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=["${uid(11)}"],
            dimensions={"userCategory":["工商业用电"],"userType":["常规代理购电"],"billingMode":["单一制"],"voltageLevel":["35千伏"]}))
        price_patch = dict(agencyPurchasePriceCnyPerKwh=None, capacityPriceCnyPerKvaMonth=0,
                          otherAreaMonthCategoryText="group-V22-edit")
        price_preview = await service.preview_month_range("proxy-tariffs", price_scope, "UPDATE", price_patch)
        assert price_preview["targetCount"] == 1
        before_price_save = await admin.fetchval("SELECT revision FROM catalog_formal_data_revision")
        price_group = await service.save_month_range_draft("proxy-tariffs", price_scope, price_patch, price_preview["fingerprint"], "${actor}")
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == before_price_save
        price_publication = await service.preview_month_range_draft_publication("proxy-tariffs", price_group["groupId"])
        assert price_publication["targetCount"] == 1 and price_publication["changeCount"] == 1
        price_result = await service.publish_month_range_draft("proxy-tariffs", price_group["groupId"], price_publication["fingerprint"], "${actor}")
        assert len(price_result["records"]) == 1 and await repo.get(untouched_id) is None
        group_price = price_result["records"][0]
        stopped_id = group_price["release"]["releaseId"]
        assert stopped_id == price_group["members"][0]["record"]["release"]["releaseId"]
        assert group_price == (await repo.get(stopped_id))[1]
        assert group_price["release"]["stoppedFromMonth"] == "2026-07"
        assert group_price["data"]["agencyPurchasePriceCnyPerKwh"] is None
        assert group_price["data"]["capacityPriceCnyPerKvaMonth"] == "0"
        assert group_price["data"]["otherAreaMonthCategoryText"] == "group-V22-edit"
        for preserved_field in ("sourceWorkbookSha256","sourceSheetRow","sourceLocator","rates","components"):
            assert group_price["data"][preserved_field] == untouched_readback["data"][preserved_field]
        assert group_price["data"]["draftRevision"] == price_group["members"][0]["record"]["data"]["draftRevision"]
        assert await repo.get_maintenance_draft_group(price_group["groupId"]) is None
        delete_preview = await v22.preview_delete(stopped_id)
        await v22.delete_exact(stopped_id, delete_preview["fingerprint"], "${actor}")
        assert await repo.get(stopped_id) is None
        assert not (await service.list_published_tariff_year("${uid(11)}", 2026))["items"]
        # Explicit CREATE uses the same mutable group and atomic publication,
        # with no invented old source and no new formal values on ordinary Save.
        new_scope = CatalogMonthRangeRequest.model_validate(dict(countryCode="XX", month="2027-07",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=[str(UUID(int=n)) for n in (601,602)], dimensions={}))
        new_rows = []
        for n in (601,602):
            area_release = await admin.fetchval("SELECT cr.release_id FROM catalog_release cr JOIN price_area pa USING(release_id) WHERE cr.object_id=$1::uuid", UUID(int=n))
            new_rows.append(dict(schemaVersion="3.0.0", draft=CatalogDraftRequest.model_validate(dict(
                categoryCode="TOU_PLAN", objectId=None, scopeType="GLOBAL", ownerOemId=None,
                validFrom="2027-07-01T00:00:00Z", validTo=None, businessMonth="2027-07", businessEndMonth="2027-08",
                sourceRefs=[dict(sourceId="${actor}", sourceTypeCode="TEST_SOURCE", locator="synthetic://supplied-month")],
                data=dict(priceAreaObjectId=str(UUID(int=n)), priceAreaReleaseId=str(area_release), displayName="provided",
                    applicableCities=[], applicableUserCategories=[], applicableUserTypes=[],
                    periods=[dict(month=7, dayTypeCode="ALL_DAYS", startMinute=0, endMinute=1440, tierCode="FLAT", order=1)])))))
        before_create = await admin.fetchval("SELECT revision FROM catalog_formal_data_revision")
        new_group = await service.create_month_range_draft("tou-plans", new_scope, new_rows, "${actor}")
        assert new_group["operation"] == "CREATE" and len(new_group["members"]) == 2
        assert all(m["sourceReleaseId"] is None for m in new_group["members"])
        assert await CatalogService(repo).get_month_range_draft("tou-plans", new_group["groupId"]) == new_group
        assert await service.create_month_range_draft("tou-plans", new_scope, new_rows, "${actor}") == new_group
        member_changes = {m["record"]["release"]["releaseId"]: dict(displayName="provided-"+str(i))
                          for i,m in enumerate(new_group["members"],1)}
        new_group = await service.save_month_range_draft("tou-plans", new_scope, {}, new_group["fingerprint"], "${actor}",
            group_id=new_group["groupId"], member_patches=member_changes)
        assert {m["record"]["data"]["displayName"] for m in new_group["members"]} == {"provided-1","provided-2"}
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == before_create
        new_publication = await service.preview_month_range_draft_publication("tou-plans", new_group["groupId"])
        assert new_publication["changeCount"] == 2
        second_id = new_group["members"][1]["record"]["release"]["releaseId"]
        create_generation = await admin.fetchval("SELECT generation FROM catalog_ui_generation WHERE catalog_type='tou-plans'")
        await admin.execute(f"""CREATE FUNCTION fail_group_create() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
            IF NEW.release_id='{second_id}'::uuid AND NEW.status='PUBLISHED' THEN RAISE EXCEPTION 'second CREATE failure'; END IF;
            RETURN NEW; END $$;
            CREATE TRIGGER zzz_fail_group_create BEFORE UPDATE OF status ON catalog_release FOR EACH ROW EXECUTE FUNCTION fail_group_create();""")
        try:
            await service.publish_month_range_draft("tou-plans", new_group["groupId"], new_publication["fingerprint"], "${actor}")
            raise AssertionError("CREATE group publication was not atomic")
        except asyncpg.RaiseError as error:
            assert "second CREATE failure" in str(error)
        finally:
            await admin.execute("DROP TRIGGER zzz_fail_group_create ON catalog_release; DROP FUNCTION fail_group_create()")
        assert await CatalogService(repo).get_month_range_draft("tou-plans", new_group["groupId"]) == new_group
        assert await admin.fetchval("SELECT revision FROM catalog_formal_data_revision") == before_create
        assert await admin.fetchval("SELECT generation FROM catalog_ui_generation WHERE catalog_type='tou-plans'") == create_generation
        created = await service.publish_month_range_draft("tou-plans", new_group["groupId"], new_publication["fingerprint"], "${actor}")
        assert len(created["records"]) == 2 and await repo.get_maintenance_draft_group(new_group["groupId"]) is None
        assert {r["release"]["releaseId"] for r in created["records"]} == set(member_changes)
        for value in created["records"]:
            assert value == (await repo.get(value["release"]["releaseId"]))[1]
            assert select_month([value], "2027-06")["status"] == "MISSING"
            assert select_month([value], "2027-07")["status"] == "RESOLVED"
            assert select_month([value], "2027-08")["status"] == "MISSING"
    finally:
        await admin.close()

asyncio.run(scenario())
`;
    const result = spawnSync("python", ["-"], { input: scenario, encoding: "utf8", cwd: platformApi, shell: false,
      env: { ...process.env, PYTHONPATH: "src", MONTHLY_TEST_DATABASE_URL:
        `postgresql://yhcpower_app:${password}@127.0.0.1:${port}/catalog_test`,
        MONTHLY_TEST_ADMIN_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/catalog_test` } });
    assert.equal(result.status, 0, `${result.error ?? ""}\n${result.stdout}\n${result.stderr}`);
  } finally {
    docker(["rm", "--force", container], undefined, true);
  }
});
