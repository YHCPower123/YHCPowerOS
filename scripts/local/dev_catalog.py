"""本机开发库的基础数据：只在对应的表还空着时，从随软件发布的那一份装入一次。

只给 web-preview-api.py 使用，不在 platform-api 包里。已有数据的表不改动，所以在本机总后台
改过的内容，重启后还在。
"""
import collections
import hashlib
import json
import os
import urllib.parse
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path
from uuid import UUID, uuid5

import asyncpg
from county_climate import county_rows
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.province_carbon_reference import ProvinceCarbonReferenceDataV2
from yhcpower_platform.scene_methods.wind_repository import PostgresWindParametersRepository
from yhcpower_platform.storage_revenue_reference import StorageRevenueReferenceData
from yhcpower_platform.weather_resource import reference_hours

ACTOR = UUID('00000000-0000-4000-8000-000000000001')
# 改写后的知识库样稿和配图，只在本机给负责人看。
SAMPLES = Path(__file__).resolve().parent / 'knowledge-samples'
PRESET_TIME = datetime.fromisoformat('2026-01-01T00:00:00+00:00')


def local_database(url):
    parts = urllib.parse.urlsplit(url)
    return parts.hostname == '127.0.0.1' and parts.path.endswith('_dev')


def spot_record(record):
    """The package keeps a month of prices as one curve; the database keeps each hour."""
    data = dict(record['data'])
    curve = data.pop('curve')
    start = datetime.fromisoformat(curve['start'])
    data['hourly'] = [dict(timestamp=(start + timedelta(hours=slot)).isoformat(), priceCnyPerKwh=price, band=band,
                           sourcePriceText=None if price is None else format(Decimal(price).normalize(), 'f'),
                           sourceRow=None, durationMinutes=60)
                      for slot, (price, band) in enumerate(zip(curve['prices'], curve['bands']))]
    return dict(release={**record['release'], 'sourceRefs': []}, data=data)


class Batch:
    """Collects the repository's inserts, so that they run together."""

    def __init__(self):
        self.rows = collections.OrderedDict()

    async def execute(self, query, *values):
        self.rows.setdefault(query, []).append(values)


async def insert_records(connection, url, records):
    """Published records of the packaged release, as they were published."""
    time = lambda text: datetime.fromisoformat(text.replace('Z', '+00:00')) if text else None
    repository, batch = PostgresCatalogRepository(url), Batch()
    objects, releases, months, sources, references, areas = {}, [], [], [], [], set()
    for number, record in enumerate(records, 1):
        release, data = record['release'], record['data']
        release_id, object_id = UUID(release['releaseId']), UUID(release['objectId'])
        if data.get('dataStatus') in ('V22_APPROVED', 'V22_ADMIN_CORRECTION'):
            # The package leaves out the workbook row, or the earlier price that a correction
            # replaced; the table asks for one of them. The prices stay as published.
            data.update(dataStatus='V22_APPROVED', sourceWorkbookSha256='0' * 64, sourceSheetRow=2,
                        sourceLocator='package', sourcePriceAreaName='package')
        await repository._insert_payload(batch, record)
        start = time(release['validFrom'])
        objects[object_id] = (object_id, release['categoryCode'], release['scopeType'], None, start, ACTOR)
        releases.append((release_id, object_id, release['version'], 'PUBLISHED', start, time(release['validTo']), start, ACTOR,
                         start, ACTOR, release['schemaVersion'], number if release['categoryCode'] == 'TOU_PLAN' else None))
        if release['businessMonth']:
            months.append((release_id, release['businessMonth'], release['businessEndMonth'], release['stoppedFromMonth']))
        sources += [(UUID(source['sourceId']), release_id, source['sourceTypeCode'], source.get('locator') or 'package')
                    for source in release['sourceRefs']]
        region = release['categoryCode'] == 'ADMIN_REGION'
        references.append((release_id, (data.get('regionCode') or 'CN')[:2] if region else None))
        if release['categoryCode'] == 'PRICE_AREA':
            areas.add((object_id, 'VN' if 'VN' in data['priceAreaCode'] else 'CN'))
    many = connection.executemany
    await many('insert into catalog_object values($1,$2,$3,$4,$5,$6)', list(objects.values()))
    await many('insert into catalog_release values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', releases)
    for query, rows in batch.rows.items():
        await many(query, rows)
    await many('insert into catalog_release_business_month(release_id,business_month,business_end_month,stopped_from_month) values($1,$2,$3,$4)', months)
    await many('insert into catalog_release_source(source_id,release_id,source_type_code,locator) values($1,$2,$3,$4) on conflict do nothing', sources)
    await many('insert into catalog_reference_object values($1) on conflict do nothing', [(value,) for value in objects])
    await many('insert into catalog_reference_release values($1,$2) on conflict do nothing', references)
    await many('insert into catalog_price_area_country values($1,$2) on conflict do nothing', list(areas))
    return len(releases)


def reference_records(category, schema, fields, rows, monthly=True, **extra):
    """Published rows of the admin console, exported as a plain table, in the form of catalog records."""
    for row in rows:
        month = row['effectiveFromMonth']
        object_id = uuid5(ACTOR, f"{category}|{row['regionObjectId']}")
        yield dict(
            release=dict(releaseId=str(uuid5(object_id, month)), objectId=str(object_id), categoryCode=category, scopeType='GLOBAL',
                         version=1, validFrom=f'{month}-01T00:00:00Z', validTo=None, schemaVersion=schema,
                         businessMonth=month if monthly else None,
                         businessEndMonth=row['effectiveToMonthExclusive'], stoppedFromMonth=None,
                         sourceRefs=[dict(sourceId=str(uuid5(object_id, 'source')), sourceTypeCode='REFERENCE_DOCUMENT', locator='export')]),
            data={**{key: row.get(key) for key in fields}, **extra})


async def load_schedules(connection, load):
    rows = [(UUID(item['policyId']), item['current']['revision'],
             json.dumps({key: item['current'][key] for key in ('policySnapshot', 'defaultParameters')}),
             item['name'], item['systemDefault'], ACTOR) for item in load['configurations']['items']]
    await connection.executemany(
        'insert into load_policy_state(country_code,policy_id,revision,published_revision,published_payload,'
        "configuration_name,system_default,named_configuration,updated_by) values('CN',$1,$2,$2,$3::jsonb,$4,$5,true,$6)", rows)
    return len(rows)


async def load_presets(connection, plugins):
    """Default parameters, each stored as the published release of its own key."""
    found = {}
    lists = [plugins['financial'], plugins['optimization'], *plugins['recognition'].values(),
             *(row['snapshot'] for row in plugins['presets'])]
    for row in lists:
        found.update((item['releaseId'], item) for item in row['items'])
    for row in plugins['presets']:
        found.update((item['releaseId'], item) for item in row['dependencies'])
    # A parameter set can still use an earlier release of a key; only the newest one is current.
    newest = {}
    for item in sorted(found.values(), key=lambda item: item['version']):
        newest[item['objectId']] = item
    for item in newest.values():
        await connection.execute('insert into catalog_object values($1,$2,$3,null,$4,$5)', UUID(item['objectId']), item['category'],
                                 'GLOBAL', PRESET_TIME, ACTOR)
        await connection.execute(
            'insert into simulation_preset_key(object_id,country_code,category_code,preset_key,revision,current_release_id) values($1,$2,$3,$4,$5,$6)',
            UUID(item['objectId']), item['countryCode'], item['category'], item['presetKey'], item['version'], UUID(item['releaseId']))
    for item in found.values():
        current = newest[item['objectId']] is item
        await connection.execute(
            'insert into catalog_release values($1,$2,$3,$4,$5,null,$5,$6,$5,$6,$7,null)', UUID(item['releaseId']), UUID(item['objectId']),
            item['version'], 'PUBLISHED' if current else 'INACTIVE', PRESET_TIME, ACTOR, '1.0.0')
        await connection.execute('insert into simulation_preset_value values($1,$2::jsonb,$3,$4,$5)', UUID(item['releaseId']),
                                 json.dumps(item['configuration']), item['configuration']['contractVersion'], item['contentSha256'], ACTOR)
    for value in plugins['suites'].values():
        suite = value['suite']
        await connection.execute('insert into coupled_parameter_suite(release_id,payload,payload_sha256,updated_by) values($1,$2::jsonb,$3,$4)',
                                 UUID(suite['profile']['releaseId']), json.dumps(suite['payload']), suite['suiteSha256'], ACTOR)
    return len(found)


async def load_defaults(connection, plugins):
    rows = [(row['modelCode'], row['revision'], json.dumps(row['defaults']), ACTOR) for row in plugins['previewDefaults']]
    await connection.executemany('insert into simulation_preview_defaults(model_code,revision,defaults,updated_by) values($1,$2,$3::jsonb,$4)', rows)
    return len(rows)


async def load_products(connection, products):
    many = connection.executemany
    rows = []
    for number, item in enumerate((item for item in products['items'] if item['current']), 1):
        record, draft = item['current'], item['current']['draft']
        rows.append((number, record['productId'], record['revision'], draft['category'], draft.get('brand') or '', draft['name'], json.dumps(record)))
    await many('insert into product_catalog_state values($1,$2,$3,$4,$5,$6::jsonb,$6::jsonb,$3,$4,$5)', [row[1:] for row in rows])
    await many("insert into product_catalog_change values($1,$2,'UPSERT')", [(row[1], row[0]) for row in rows])
    await connection.execute('update product_catalog_clock set revision=$1', products['productRevision'])
    return len(rows)


async def load_scenes(connection, products):
    many = connection.executemany
    await many('insert into product_scene_reference values($1,$2::jsonb)', [(row['sceneId'], json.dumps(row)) for row in products['references']])
    scenes = [row['current'] for row in products['scenes'] if row['current']]
    await many('insert into product_scene_state values($1,$2,$3::jsonb,$3::jsonb)',
               [(row['sceneId'], row['revision'], json.dumps(row)) for row in scenes])
    # Both kinds of change share one clock.
    await many('insert into product_scene_change values($1,$2)', [(row['sceneId'], number) for number, row in enumerate(scenes, 1)])
    rows = [row for row in products['configurations'] if row['current']]
    await many('insert into product_scene_configuration_state values($1,$2,$3,$4::jsonb,$4::jsonb)',
               [(UUID(row['configurationId']), row['current']['baseSceneId'], row['current']['revision'], json.dumps(row['current'])) for row in rows])
    await many('insert into product_scene_configuration_change values($1,$2)',
               [(UUID(row['configurationId']), row['revision']) for row in rows])
    await connection.execute('update product_scene_clock set revision=$1', products['sceneRevision'])
    return len(rows)


async def load_scene_methods(connection, methods):
    for row in methods['rows']:
        record = row['record']
        await connection.execute(
            'insert into scene_method_state(country_code,scene_id,revision,current_record,distribution_revision,updated_by) values($1,$2,$3,$4::jsonb,$5,$6)',
            record['countryCode'], record['sceneId'], record['revision'], json.dumps(record), row['revision'], ACTOR)
    await connection.execute('insert into scene_method_clock values($1,$2) on conflict(country_code) do update set revision=excluded.revision',
                             'CN', methods['head']['methodRevision'])
    return len(methods['rows'])


async def load_wind(connection, url, wind):
    repository = PostgresWindParametersRepository(url)
    for row in wind['rows']:
        record = row['record']
        configuration, key = record['configuration'], (record['countryCode'], record['parameterId'])
        await connection.execute(
            'insert into wind_parameter_state(country_code,parameter_id,kind,revision,published_revision,configuration_version,content_sha256,updated_by)'
            ' values($1,$2,$3,$4,$4,$5,$6,$7)', *key, configuration['kind'], record['revision'], UUID(record['configurationVersion']),
            record['contentSha256'], ACTOR)
        await repository._put(connection, *key, 'PUBLISHED', configuration)
        await connection.execute('insert into wind_parameter_change values($1,$2,$3)', *key, row['revision'])
    await connection.execute('insert into wind_parameter_clock values($1,$2) on conflict(country_code) do update set revision=excluded.revision',
                             'CN', wind['head']['windRevision'])
    return len(wind['rows'])


async def load_weather(connection, resources):
    rows = [(row['countryCode'], UUID(row['regionObjectId']), row['year'], row['level'], row['resourceVersion'], row['artifactSha256'],
             json.dumps(row), ACTOR) for row in resources]
    await connection.executemany(
        'insert into weather_resource_current(country_code,region_object_id,source_year,resource_level,resource_version,artifact_sha256,metadata,updated_by)'
        ' values($1,$2,$3,$4,$5,$6,$7::jsonb,$8)', rows)
    await connection.execute('update weather_resource_revision set revision=revision+1')
    return len(rows)


async def share_coefficients(connection, parents):
    """市、县没有自己的光伏参考值时，沿用上级的修正系数；原有数据沿用的是省的参考小时数。"""
    rows = {row['regionObjectId']: row for row in (json.loads(value[0]) for value in await connection.fetch(
        "select metadata from weather_resource_current where country_code='CN' and source_year=2024"))}
    changed = reference_hours.share_coefficients(rows, parents)
    if changed:
        await connection.executemany(
            'update weather_resource_current set metadata=$1::jsonb,resource_version=$2,updated_by=$3,updated_at=clock_timestamp()'
            " where country_code='CN' and source_year=2024 and region_object_id=$4",
            [(json.dumps(row), row['resourceVersion'], ACTOR, UUID(row['regionObjectId'])) for row in changed])
        await connection.execute('update weather_resource_revision set revision=revision+1')
        print(f'已让 {len(changed)} 个地区沿用上级的光伏修正系数', flush=True)


async def load_knowledge(connection, common):
    full, public = (json.loads((common / name).read_text(encoding='utf-8')) for name in ('knowledge-basic-r81.json', 'knowledge-public-r81.json'))
    visibility = {card['id']: card.get('visibility', 'LOGIN') for card in public['cards']}
    answers = {row['id']: row for row in full['retrieval']}
    # The migrations bring a few sample categories; an empty library takes the released ones instead.
    await connection.execute('delete from platform_knowledge_category')
    await connection.executemany('insert into platform_knowledge_category values($1,$2,$3,1)',
                                 [(row['id'], row['label'], row['position']) for row in full['categories']])
    for card in full['cards']:
        answer = answers.get(card['id'], {})
        content = {key: card.get(key) for key in ('categoryId', 'title', 'summary', 'kind', 'sourceVersion', 'layers', 'sources', 'externalSource')}
        content.update(visibility=visibility[card['id']], aliases=answer.get('aliases', []), excerpts=answer.get('excerpts', []))
        if card.get('reader'):
            content['reader'] = card['reader']
        encoded = json.dumps(content, ensure_ascii=False)
        await connection.execute('insert into platform_knowledge_article(id,draft,revision,updated_by,last_version,active_version)'
                                 ' values($1,$2::jsonb,1,$3,$4,$4)', card['id'], encoded, ACTOR, card['version'])
        await connection.execute('insert into platform_knowledge_version(article_id,version,content,desktop,ai,published_by,published_at)'
                                 ' values($1,$2,$3::jsonb,true,$4,$5,$6)', card['id'], card['version'], encoded, bool(answer), ACTOR,
                                 datetime.fromisoformat(card['publishedAt']))
    await connection.execute('update platform_knowledge_head set revision=greatest(revision+1,$1)', full['revision'])
    return len(full['cards'])


FEATURED = ['PV-ARTICLE-07', 'ES-ARTICLE-16', 'WIND-ARTICLE-03', 'EVSE-ARTICLE-04', 'MG-ARTICLE-09', 'SG-FINANCE']


async def load_knowledge_samples(connection):
    """Puts the rewritten sample articles on top of the released ones; an article changed since then stays as it is."""
    added = 0
    async with connection.transaction():
        for row in json.loads((SAMPLES / 'articles.json').read_text(encoding='utf-8')):
            encoded = json.dumps(row['content'], ensure_ascii=False)
            # Every sample adds one version and one revision; a save on the local admin page adds a revision more.
            version = await connection.fetchval(
                'update platform_knowledge_article set draft=$2::jsonb,revision=revision+1,updated_by=$3,updated_at=now(),'
                'last_version=last_version+1,active_version=last_version+1 where id=$1 and active_version=last_version'
                " and revision=last_version-$4::integer+1 and draft->>'sourceVersion' is distinct from $5 returning last_version",
                row['id'], encoded, ACTOR, row['releasedVersion'], row['content']['sourceVersion'])
            if version is None:
                continue
            await connection.execute('insert into platform_knowledge_version(article_id,version,content,desktop,ai,published_by)'
                                     ' values($1,$2,$3::jsonb,true,true,$4)', row['id'], version, encoded, ACTOR)
            added += 1
        # Until someone chooses the recommended articles on the local admin page, the rewritten ones stand there.
        chosen = await connection.fetchval("update platform_knowledge_head set featured=$1 where featured='{}' returning true", FEATURED)
        if added or chosen:
            await connection.execute('update platform_knowledge_head set revision=revision+1')
    print(f'已更新 {added} 篇知识库样稿' if added else '知识库样稿没有变化', flush=True)


async def load_catalog(url, folder):
    """Fills the empty parts of a development database from the packaged release."""
    if not local_database(url):
        raise SystemExit('只能装入本机开发库')
    read = lambda name: json.loads((folder / name).read_text(encoding='utf-8'))
    additions, products = read('additions.json'), read('products.json')
    tariffs, plugins = additions['tariffs']['CN'], additions['plugins']['CN']
    connection = await asyncpg.connect(url)
    try:
        async def fill(name, table, load):
            if await connection.fetchval(f'select exists(select 1 from {table})'):
                print(f'本机开发库已有{name}，不改动', flush=True)
                return
            async with connection.transaction():
                # The rows were checked when they were published; their history is not in the package.
                await connection.execute('set local session_replication_role=replica')
                print(f'已装入 {await load()} 条{name}', flush=True)
        records = lambda rows: lambda: insert_records(connection, url, rows)
        if not await connection.fetchval('select exists(select 1 from catalog_release)'):
            files = ('geo-grid', 'tou-plans', 'proxy-tariffs', 'retail-tou-tariffs')
            await fill('地区和电价数据', 'admin_region', records([record for name in files for record in read(f'tariff/{name}.json')['records']]))
        async with connection.transaction():
            # The package leaves out where the residential prices came from; the page asks for a source.
            await connection.execute('set local session_replication_role=replica')
            await connection.execute(
                "update residential_tariff set payload=payload||jsonb_build_object('provenance',jsonb_build_object("
                "'kind','USER_FILE','recordId',release_id::text,'version','1','fileSha256',$1::text,'fieldPaths','{}'::jsonb))"
                " where not payload ? 'provenance'",
                hashlib.sha256((folder / 'tariff/retail-tou-tariffs.json').read_bytes()).hexdigest())
        await fill('各省电价规则', 'proxy_tariff_rule', records(tariffs['rules']['records']))
        await fill('排班参数', 'load_policy_state', lambda: load_schedules(connection, plugins['load']))
        await fill('实时电价', 'realtime_price_month', records([spot_record(row) for row in tariffs['spot']]))
        await fill('机制电价', 'mechanism_price', records([row for value in tariffs['mechanisms'].values() for row in value['records']]))
        await fill('上网交易参考价和碳价', 'esg_market_reference', records(tariffs['marketReferences']['records']))
        export = folder.parents[3] / '基础数据只读导出-20261223/正式服总后台只读补充-20261223'
        for name, file, table, details in (
                ('省级碳排放因子', '01-省级碳排放因子.json', 'province_carbon_reference',
                 ('PROVINCE_CARBON_REFERENCE', '2.0.0', ProvinceCarbonReferenceDataV2.model_fields)),
                ('独立储能收益参考', '02-独立储能收益参考.json', 'storage_revenue_reference',
                 ('STORAGE_REVENUE_REFERENCE', '1.0.0', StorageRevenueReferenceData.model_fields))):
            if (export / file).is_file():
                rows = json.loads((export / file).read_text(encoding='utf-8'))['records']
                # The factor has no price of its own: the page takes the national price of the month.
                extra = dict(monthly=False, priceUnit='CNY/tCO2', priceSourceMode='NATIONAL_CEA_MONTHLY') if table == 'province_carbon_reference' else {}
                await fill(name, table, records(list(reference_records(*details, rows, **extra))))
        await fill('测算默认参数', 'simulation_preset_key', lambda: load_presets(connection, plugins))
        await fill('各模型默认参数', 'simulation_preview_defaults', lambda: load_defaults(connection, plugins))
        await fill('产品', 'product_catalog_state', lambda: load_products(connection, products))
        await fill('应用场景', 'product_scene_reference', lambda: load_scenes(connection, products))
        await fill('场景计算方法', 'scene_method_state', lambda: load_scene_methods(connection, plugins['sceneMethods']))
        await fill('风电参数', 'wind_parameter_state', lambda: load_wind(connection, url, plugins['windParameters']))
        weather = read('weather/manifest.json')
        await fill('省市气候资源', 'weather_resource_current', lambda: load_weather(connection, weather['baseResources']))
        if (folder / 'weather/annual').is_dir():
            kept = Path(os.environ['YHCPOWER_VERSION_MANIFEST']).absolute().parent / 'county-climate.json.gz'
            await fill('区县气候资源', "weather_resource_current where resource_level='COUNTY'",
                       lambda: load_weather(connection, county_rows(folder / 'weather', weather, kept)))
        await share_coefficients(connection, {row['regionObjectId']: row['parentRegionObjectId'] for row in weather['regions']})
        common = folder.parents[1] / 'common'
        if (common / 'knowledge-basic-r81.json').is_file():
            await fill('知识库文章', 'platform_knowledge_article', lambda: load_knowledge(connection, common))
            await load_knowledge_samples(connection)
        await connection.execute('analyze')
    finally:
        await connection.close()
