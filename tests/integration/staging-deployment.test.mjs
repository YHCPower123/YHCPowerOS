import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtempSync, mkdirSync, readdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';

const root = fileURLToPath(new URL('../../', import.meta.url));
const migrationDir = join(root, 'database/postgres/migrations');
const files = readdirSync(migrationDir).filter(f => f.endsWith('.up.sql')).sort();
const bootstrap = join(root, 'deploy/postgres/bootstrap-runtime-role.sh');
function docker(args, input) {
  const r = spawnSync('docker', args, {encoding:'utf8', input, timeout:120000});
  assert.equal(r.status, 0, `${args.slice(0, 3).join(' ')}: ${r.stderr || r.error}`);
  return r.stdout.trim();
}
function config() {
  return JSON.parse(docker(['compose', '-f', join(root,'deploy/compose/staging/compose.yml'), 'config', '--format', 'json']));
}

test('staging mounts every accepted migration and an initialized persistent artifact volume', () => {
  const c = config();
  const mounts = c.services['catalog-owner-migrate'].configs.filter(v => v.target.startsWith('/run/yhcpower/migrations/'));
  assert.deepEqual(mounts.map(v => v.target.split('/').at(-1)).sort(), files);
  for (const mount of mounts) assert.equal(c.configs[mount.source].file, join(migrationDir, mount.target.split('/').at(-1)));
  const api = c.services['platform-api'];
  assert.equal(api.environment.YHCPOWER_ENVIRONMENT, 'staging');
  const path = api.environment.YHCPOWER_CATALOG_ARTIFACT_DIR;
  assert.ok(path?.startsWith('/var/lib/yhcpower/'));
  const volume = api.volumes.find(v => v.target === path);
  assert.equal(volume?.type, 'volume');
  assert.equal(volume.read_only, undefined);
  assert.equal(c.volumes[volume.source].name, 'yhcpower-rebuild-staging-catalog');
  const init = c.services['catalog-artifact-init'];
  assert.equal(api.depends_on['catalog-artifact-init'].condition, 'service_completed_successfully');
  assert.equal(init.volumes[0].source, volume.source);
  assert.equal(init.volumes[0].target, path);
  assert.equal(init.user, '0:0');
  assert.equal(init.network_mode, 'none');
  assert.equal(init.secrets, undefined);
});

test('actual bootstrap initializes an empty PG17 database and reruns without changing ledger or ACLs', async () => {
  const name = `yh-staging-test-${randomUUID()}`;
  const scratch = mkdtempSync(join(tmpdir(), 'yh-staging-test-'));
  const sql = q => docker(['exec','-i',name,'psql','-U','yhcpower_app','-d','catalog_test','-XqAt','-v','ON_ERROR_STOP=1'], q);
  const run = mode => docker(['exec','-e','PGHOST=/var/run/postgresql','-e','PGDATABASE=catalog_test','-e','PGUSER=yhcpower_app',name,'sh','/run/yhcpower/bootstrap-runtime-role.sh',mode]);
  const runtime = q => docker(['exec','-i',name,'psql','-h','127.0.0.1','-U','yhcpower_runtime','-d','catalog_test','-XqAt','-v','ON_ERROR_STOP=1'],q);
  const assertLedgerReadOnly = () => {
    assert.equal(runtime('SELECT current_user; SELECT 1; SELECT count(*) FROM public.schema_migration'),`yhcpower_runtime\n1\n${files.length}`);
    assert.equal(runtime("SELECT EXISTS (SELECT 1 FROM public.schema_migration WHERE version='000040_catalog_geo_current_alignment')"),'t');
    assert.equal(runtime("SELECT EXISTS (SELECT 1 FROM public.schema_migration WHERE version='000035_retail_tou_tariff')"),'t');
    for (const statement of [
      "INSERT INTO public.schema_migration(version) VALUES ('forbidden')",
      "UPDATE public.schema_migration SET version=version",
      "UPDATE public.schema_migration SET applied_at=now()",
      'DELETE FROM public.schema_migration',
      'TRUNCATE public.schema_migration',
    ]) {
      const r=spawnSync('docker',['exec','-i',name,'psql','-h','127.0.0.1','-U','yhcpower_runtime','-d','catalog_test','-XqAt','-v','ON_ERROR_STOP=1'],{encoding:'utf8',input:`BEGIN; ${statement}; ROLLBACK;`});
      assert.notEqual(r.status,0,`runtime must not execute: ${statement}`);
      assert.match(r.stderr,/permission denied for table schema_migration/);
    }
  };
  try {
    mkdirSync(join(scratch,'secrets'));
    // Fixed non-secret fixtures, usable only in this disposable networkless test.
    writeFileSync(join(scratch,'secrets/postgres_password'),'test-owner-only\n');
    writeFileSync(join(scratch,'secrets/postgres_runtime_password'),'test-runtime-only\n');
    docker(['run','-d','--name',name,'--network','none','-v',`${name}-data:/var/lib/postgresql/data`,
      '-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_USER=yhcpower_app','-e','POSTGRES_DB=catalog_test','postgres:17-alpine']);
    docker(['exec',name,'mkdir','-p','/run/yhcpower','/run/secrets']);
    docker(['cp',bootstrap,`${name}:/run/yhcpower/bootstrap-runtime-role.sh`]);
    docker(['cp',migrationDir,`${name}:/run/yhcpower/migrations`]);
    docker(['cp',`${scratch}/secrets/.`,`${name}:/run/secrets`]);
    for(let i=0;i<80;i++) {
      const r=spawnSync('docker',['exec',name,'pg_isready','-h','127.0.0.1','-U','yhcpower_app'],{encoding:'utf8'});
      if(r.status===0) break;
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    run('role-bootstrap');
    run('migrate');
    assertLedgerReadOnly();
    assert.deepEqual(sql('SELECT version FROM schema_migration ORDER BY version').split('\n'),files.map(f=>f.slice(0,-7)));
    const ledger=sql('SELECT version,applied_at FROM schema_migration ORDER BY version');
    const acls=sql("SELECT relname,coalesce(relacl::text,'') FROM pg_class JOIN pg_namespace n ON n.oid=relnamespace WHERE n.nspname='public' AND relkind IN ('r','S') ORDER BY relname");
    run('role-bootstrap');
    run('migrate');
    assert.equal(sql('SELECT version,applied_at FROM schema_migration ORDER BY version'),ledger);
    // Upgrade the deployed 3794888 ACL shape, without rewriting ledger/data.
    sql('GRANT SELECT,INSERT,UPDATE,DELETE ON public.schema_migration TO yhcpower_runtime');
    run('role-bootstrap');
    assertLedgerReadOnly();
    sql('GRANT SELECT,INSERT,UPDATE,DELETE ON public.schema_migration TO yhcpower_runtime');
    run('migrate');
    assertLedgerReadOnly();
    assert.equal(sql("SELECT relname,coalesce(relacl::text,'') FROM pg_class JOIN pg_namespace n ON n.oid=relnamespace WHERE n.nspname='public' AND relkind IN ('r','S') ORDER BY relname"),acls,'repeat bootstrap must preserve migration-owned ACLs');
    assert.equal(sql("SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls FROM pg_roles WHERE rolname='yhcpower_runtime'"),'f');
    assert.equal(sql("SELECT has_schema_privilege('yhcpower_runtime','public','CREATE')"),'f');
    assert.equal(sql("SELECT has_table_privilege('yhcpower_runtime','catalog_release_business_month','INSERT')"),'t');
    assert.equal(sql("SELECT has_table_privilege('yhcpower_runtime','catalog_geo_base_delete_ticket','INSERT')"),'f');
    assert.equal(sql("SELECT has_function_privilege('yhcpower_runtime','catalog_delete_proxy_v22_exact(uuid,text,uuid)','EXECUTE')"),'f');
    docker(['restart',name]);
    for(let i=0;i<80;i++) {
      if(spawnSync('docker',['exec',name,'pg_isready','-h','127.0.0.1','-U','yhcpower_app'],{encoding:'utf8'}).status===0) break;
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    assert.equal(sql('SELECT version,applied_at FROM schema_migration ORDER BY version'),ledger);
    assertLedgerReadOnly();
    // A future migration retains normal table defaults, but cannot leave ledger
    // writes granted (including if it explicitly regrants them).
    docker(['exec','-i',name,'sh','-c','cat > /run/yhcpower/migrations/000041_test_future.up.sql'],
      "BEGIN; CREATE TABLE public.test_future_business(id integer PRIMARY KEY); GRANT ALL ON public.schema_migration TO yhcpower_runtime; INSERT INTO public.schema_migration(version) VALUES ('000041_test_future'); COMMIT;");
    run('migrate');
    assert.equal(runtime("BEGIN; INSERT INTO public.test_future_business VALUES(1); UPDATE public.test_future_business SET id=2; DELETE FROM public.test_future_business; SELECT count(*) FROM public.test_future_business; ROLLBACK;"),'0');
    assert.equal(runtime("SELECT version FROM public.schema_migration WHERE version='000041_test_future'"),'000041_test_future');
    // Restore the test-only future ledger count using the owner, then prove all
    // real runtime write attempts remain denied and the original rows unchanged.
    sql("DELETE FROM public.schema_migration WHERE version='000041_test_future'");
    assertLedgerReadOnly();
    assert.equal(sql('SELECT version,applied_at FROM schema_migration ORDER BY version'),ledger);
  } finally {
    spawnSync('docker',['rm','-f',name],{encoding:'utf8'});
    docker(['volume','rm',`${name}-data`]);
    rmSync(scratch,{recursive:true,force:true});
  }
});

test('artifact initializer permits API uid writes and preserves files on container replacement', () => {
  const c=config();
  const init=c.services['catalog-artifact-init'];
  assert.ok(init,'artifact volume initializer is required');
  const volume=`yh-artifact-test-${randomUUID()}`;
  const path=init.volumes[0].target;
  try {
    docker(['volume','create',volume]);
    const initialize=()=>docker(['run','--rm','--network','none','--user',init.user,'-v',`${volume}:${path}`,
      '--entrypoint',init.entrypoint[0],init.image,...init.entrypoint.slice(1),...init.command]);
    initialize();
    docker(['run','--rm','--network','none','--user','10001:10001','-v',`${volume}:${path}`,
      '--entrypoint','sh',init.image,'-ec',`printf persistent > ${path}/test-sentinel`]);
    initialize();
    assert.equal(docker(['run','--rm','--network','none','--user','10001:10001','-v',`${volume}:${path}`,
      '--entrypoint','cat',init.image,`${path}/test-sentinel`]),'persistent');
  } finally { docker(['volume','rm',volume]); }
});
