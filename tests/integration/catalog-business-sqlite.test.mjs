import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
const root=new URL('../../database/sqlite/migrations/',import.meta.url);
const name='000010_catalog_business_projection.up.sql';
const migration=()=>readFileSync(new URL(name,root),'utf8');
function old(){const db=new DatabaseSync(':memory:');for(const file of readdirSync(root).filter(f=>f.endsWith('.up.sql')&&f<name).sort())db.exec(readFileSync(new URL(file,root),'utf8'));return db;}
test('upgrades 000009 without changing old package bytes and accepts business relations',()=>{
 const db=old(),id='a'.repeat(64),manifest='{"old":"exact bytes"}';
 db.prepare('INSERT INTO platform_catalog_package VALUES (?,1,?,\'now\',1)').run(id,manifest);
 const data='{"price":"0.0000","pending":null}',draft='{"schemaVersion":1,"objectiveText":"历史原值","projectName":"old"}';
 db.prepare("INSERT INTO platform_catalog_record (package_id,catalog_type,release_id,ordinal,object_id,category_code,schema_version,status,valid_from,release_json,data_json) VALUES (?,'proxy-tariffs','r',0,'o','PROXY_TARIFF','3.0.0','PUBLISHED','2026-01-01T00:00:00Z','{}',?)").run(id,data);
 db.prepare("INSERT INTO local_unassigned_draft VALUES ('active','00000000-0000-4000-8000-000000000001',1,?,'2026-01-01T00:00:00Z')").run(draft);
 db.exec(migration());
 assert.equal(db.prepare('SELECT data_json FROM platform_catalog_record').get().data_json,data);
 assert.equal(db.prepare('SELECT data_origin_json FROM platform_catalog_record').get().data_origin_json,null);
 assert.equal(db.prepare('SELECT draft_json FROM local_unassigned_draft').get().draft_json,draft);
 assert.equal(db.prepare('SELECT manifest_json FROM platform_catalog_package').get().manifest_json,manifest);
 db.prepare("INSERT INTO platform_catalog_relation VALUES (?,'geo-grid','selectionExclusions',0,?)").run(id,'{"releaseId":"old","reason":"REPLACED_GEO_BINDING"}');
 assert.equal(db.prepare('SELECT count(*) n FROM schema_migration').get().n,10);assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);db.close();
});
test('new database supports migration and rollback leaves 000009 intact',()=>{
 const db=old();const before=db.prepare('SELECT sql FROM sqlite_master WHERE name=\'platform_catalog_relation\'').get().sql;
 // Inject a deterministic failure immediately before COMMIT in our own in-memory database.
 try{db.exec(migration().replace('COMMIT;','SELECT * FROM deliberately_missing_table; COMMIT;'));assert.fail('must fail');}catch(e){db.exec('ROLLBACK;');}
 assert.equal(db.prepare('SELECT sql FROM sqlite_master WHERE name=\'platform_catalog_relation\'').get().sql,before);
 assert.equal(db.prepare('SELECT count(*) n FROM schema_migration').get().n,9);assert.equal(db.prepare('PRAGMA table_info(platform_catalog_record)').all().some(r=>r.name==='data_origin_json'),false);
 db.exec(migration());assert.equal(db.prepare('PRAGMA table_info(platform_catalog_record)').all().some(r=>r.name==='data_origin_json'),true);db.close();
});

test('down migration refuses retained business packages without partial changes',()=>{
 const db=old();db.exec(migration());
 db.prepare("INSERT INTO platform_catalog_package VALUES (?,1,?, 'now',1)").run('b'.repeat(64),'{"projection":"business-1"}');
 const down=readFileSync(new URL('000010_catalog_business_projection.down.sql',root),'utf8');
 assert.throws(()=>db.exec(down),/CHECK/);db.exec('ROLLBACK;');
 assert.equal(db.prepare('SELECT count(*) n FROM schema_migration').get().n,10);db.close();
});
