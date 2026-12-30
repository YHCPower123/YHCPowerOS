"""The electricity ledger: where each kWh went, whose it was, and that nothing in it can be changed unnoticed."""
import asyncio
from datetime import date, datetime, timedelta, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
from uuid import uuid4

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.admin_staff.policy import Person, change, refusal
from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request
from yhcpower_platform.identity_oem.account_service import AccountError
from yhcpower_platform.power_ledger import carbon, ledger, samples
from yhcpower_platform.power_ledger.ledger import LedgerError
from yhcpower_platform.power_ledger.repository import PowerLedgerRepository
from yhcpower_platform.power_ledger.routes import ADMIN_PATH, PATH, create_power_ledger_router

ID = str(uuid4())
MODULE = Path(__file__).parents[3] / 'packages/domain/src/powerLedger.js'


def flows(store=(0, 0), efficiency=900, capacity=10_000, **energy):
    result = ledger.allocate(energy, store, efficiency, capacity)
    return {name: wh for name, wh in result['flows'].items() if wh}, result


def test_pv_serves_the_load_then_the_battery_and_the_rest_is_sold():
    assert flows(PV=1000, OUT=300, CHARGE=200)[0] == {'pvLoad': 500, 'pvCharge': 200, 'pvOut': 300}
    assert flows(PV=300, IN=500, DISCHARGE=200, store=(0, 900))[0] == {'pvLoad': 300, 'disLoad': 200, 'gridLoad': 500}
    assert flows(IN=700, CHARGE=600)[0] == {'gridLoad': 100, 'gridCharge': 600}
    # Sold and bought within the same 15 minutes: both meters are right, so the load got less from PV.
    split, result = flows(PV=1000, IN=100, OUT=400)
    assert split == {'pvLoad': 600, 'pvOut': 400, 'gridLoad': 100} and result['load'] == 700 and result['fits']
    assert not flows(PV=100, OUT=500)[1]['fits']


def test_the_battery_gives_back_the_mix_it_was_charged_with():
    _, charged = flows(PV=1000, IN=3000, CHARGE=4000)
    assert charged['store'] == [900, 2700]
    _, given = flows(DISCHARGE=1000, store=tuple(charged['store']))
    assert given['disPv'] == 250 and given['store'] == [650, 1950]
    # What the count does not know is never called PV, and the count never exceeds the battery.
    assert flows(DISCHARGE=1000, store=(100, 0))[1] | {'flows': 0} == {'flows': 0, 'load': 1000, 'disPv': 100, 'store': [0, 0], 'fits': True}
    assert sum(flows(IN=9000, CHARGE=9000, store=(3000, 3000))[1]['store']) == 10_000


def test_nothing_is_lost_or_invented():
    for sample in samples.SAMPLES:
        for at in range(0, 4 * 86400, 900):
            energy = samples.energy(sample, 1_790_000_000 // 900 * 900 + at)
            result = ledger.allocate(energy, (5000, 5000), 880, 1_000_000)
            f = result['flows']
            assert result['fits'] and min(f.values()) >= 0
            assert f['pvLoad'] + f['pvCharge'] + f['pvOut'] == energy['PV']
            assert f['gridLoad'] + f['gridCharge'] == energy['IN'] and f['pvOut'] + f['disOut'] == energy['OUT']
            assert f['pvLoad'] + f['disLoad'] + f['gridLoad'] == result['load']


def test_shares_add_up_to_the_last_watt_hour_and_change_at_midnight():
    assert dict(ledger.shared(100, [['a', 3333], ['b', 3333], ['c', 3334]])) == {'a': 33, 'b': 33, 'c': 34}
    first, second = ledger.start_of(date(2026, 12, 1)), ledger.start_of(date(2026, 12, 2))
    right = lambda start, *parties: json.loads(ledger.right_text('SL00000001', start, {'PV': {'basis': '协议', 'parties': [list(p) for p in parties]}}))
    rights = [right(second, ('a', 4000), ('b', 6000)), right(first, ('a', 10000))]
    day = {'PV': 1001, 'DISCHARGE': 0, 'load': 5}
    assert ledger.owned([(first - 86400, day), (first, day), (second, day)], rights) == {'PV': {'a': 1001 + 400, 'b': 601}}
    for parties in ([('a', 9999)], [('a', 5000), ('a', 5000)], [('a', 10001), ('b', -1)], []):
        with pytest.raises(LedgerError, match='SHARES'):
            right(first, *parties)
    with pytest.raises(LedgerError, match='START'):
        right(first + 900, ('a', 10000))


def made(days=2, start=date(2026, 12, 12), sample=samples.FACTORY, key=None, recent=None, until=None):
    begin = ledger.start_of(start)
    text = ledger.right_text(sample.code, begin, {'PV': {'basis': '协议', 'parties': [[ID, 10000]]}})
    key = key or Ed25519PrivateKey.generate()
    return key, text, list(samples.records(sample, key, right_of=lambda at: ledger.fingerprint(text), start=begin, end=until or begin + days * 86400,
                                           recent={} if recent is None else recent))


def proof(key, text, entries, day):
    entries = [e for e in entries if e.day == day]
    public = key.public_key().public_bytes_raw().hex()
    return {'format': 'yhc-power-ledger-day', 'version': 1, 'project': json.loads(entries[0].body)['project'], 'day': day.isoformat(), 'revision': 1,
            'root': ledger.root([e.fingerprint for e in entries]), 'rights': [text], 'keys': [{'id': ledger.key_id(public), 'algorithm': 'Ed25519', 'publicKey': public}],
            'records': [{'body': e.body, 'key': ledger.key_id(public), 'signature': e.signature} for e in entries]}


def test_records_are_a_signed_chain_and_an_estimate_is_corrected_the_next_day():
    key, _, entries = made()
    public = key.public_key().public_bytes_raw().hex()
    previous = ledger.START
    for number, entry in enumerate(entries, 1):
        body = json.loads(entry.body)
        assert (body['seq'], body['previous']) == (number, previous) and ledger.signed(public, entry.body, entry.signature)
        previous = entry.fingerprint
    assert not ledger.signed(public, entries[0].body.replace('"seq":1,', '"seq":2,'), entries[0].signature)
    corrections = [json.loads(e.body) for e in entries if e.replaces]
    assert len(corrections) == 2 and [c['grade'] for c in corrections] == ['B', 'B']
    bodies = [json.loads(e.body) for e in entries]
    valid = ledger.valid_only(bodies)
    assert len(valid) == 192 and all(a['to'] == b['from'] and all(a['meters'][r][1] == b['meters'][r][0] for r in a['meters']) for a, b in zip(valid, valid[1:]))
    total = ledger.sums(bodies)
    assert total['C'] == 0 and total['B'] == 2 and total['PV'] == valid[-1]['meters']['PV'][1] - valid[0]['meters']['PV'][0]


def test_records_added_later_are_the_same_as_records_written_at_once():
    begin = ledger.start_of(date(2026, 12, 12))
    key, _, whole = made(until=begin + 2 * 86400)
    recent, parts = {}, []
    # Stops right after the estimate, and once more just before the correction.
    for end in (begin + 10 * 3600 + 900, begin + 86400, begin + 2 * 86400):
        parts += made(key=key, recent=recent, until=end)[2]
    assert [e.body for e in parts] == [e.body for e in whole]


def test_refuses_periods_and_readings_that_cannot_be():
    key = Ed25519PrivateKey.generate()
    ok = dict(project='SL00000001', seq=1, start=0, end=900, readings={'PV': (1, 2)}, store=(0, 0), efficiency=900, capacity=0, right='0' * 64, previous=ledger.START)
    ledger.write(key, **ok)
    midnight = ledger.start_of(date(2026, 12, 2))
    for wrong in ({'end': 0}, {'end': 901}, {'start': midnight - 900, 'end': midnight + 900}, {'readings': {'PV': (2, 1)}}, {'readings': {}}, {'readings': {'X': (0, 1)}}):
        with pytest.raises(LedgerError):
            ledger.write(key, **{**ok, **wrong})
    assert json.loads(ledger.write(key, **{**ok, 'readings': {'PV': (0, 1), 'OUT': (0, 9)}}).body)['grade'] == 'C'


@pytest.mark.skipif(not shutil.which('node'), reason='needs Node')
def test_the_browser_check_agrees_and_finds_every_change(tmp_path):
    day = date(2026, 12, 12)
    key, text, entries = made()
    good = proof(key, text, entries, day)
    copy = lambda: json.loads(json.dumps(good))
    edited, missing, resigned, stranger, given = copy(), copy(), copy(), copy(), copy()
    edited['records'][40]['body'] = edited['records'][40]['body'].replace('"load":', '"load":1', 1)
    del missing['records'][40]
    body = json.loads(resigned['records'][40]['body'])
    body['flows']['pvLoad'] += 1000
    changed = ledger.text_of(body)
    resigned['records'][40] |= {'body': changed, 'signature': key.sign(ledger.SIGNED + changed.encode()).hex()}
    other = Ed25519PrivateKey.generate().public_key().public_bytes_raw().hex()
    stranger['keys'][0]['publicKey'] = other
    given['rights'] = [given['rights'][0].replace(ID, str(uuid4()))]
    file = tmp_path / 'proofs.json'
    file.write_text(json.dumps([good, edited, missing, resigned, stranger, given]), encoding='utf-8')
    script = f"import {{verifyDay}} from {json.dumps(MODULE.as_uri())};import fs from 'node:fs';const l=JSON.parse(fs.readFileSync({json.dumps(str(file))},'utf8'));" \
             "const r=[];for(const p of l)r.push((await verifyDay(p)).checks.filter(c=>c.ok!==true).map(c=>c.key));console.log(JSON.stringify(r))"
    done = subprocess.run(['node', '--input-type=module', '-e', script], capture_output=True, text=True, timeout=60)
    assert done.returncode == 0, done.stderr
    assert json.loads(done.stdout) == [[], ['signature', 'chain', 'flows', 'root'], ['chain', 'root'], ['chain', 'flows', 'root'], ['signature'], ['right']]


def month_days(length=30, **more):
    sums = {'IN': 2_000_100, 'greenLoad': 700_050, 'pvOut': 1_500_000, 'A': 96, 'B': 0, 'C': 0} | more
    return [(f'2026-11-{n:02d}', f'{n:064x}', dict(sums)) for n in range(1, length + 1)]


AVERAGE = carbon.factor_text('浙江省', 'AVERAGE', 497_400, **carbon.ANNOUNCED)


def test_carbon_is_electricity_times_a_fixed_factor_and_sold_certificates_are_taken_out():
    uses = [(carbon.SOLD, 15_000_000, 'A'), (carbon.USED, 10_000_000, 'B')]
    body = json.loads(carbon.month_text('SL00000001', '2026-11', 1, None, month_days(), AVERAGE, carbon.NATIONAL_MARKET, uses))
    assert body['grams'] == {'use': 60_003_000 * 497_400 // 10 ** 6, 'market': 50_003_000 * 609_600 // 10 ** 6, 'onSite': 21_001_500 * 497_400 // 10 ** 6, 'sold': 30_000_000 * 497_400 // 10 ** 6}
    assert carbon.green_fits({'pvOut': 15, 'IN': 10}, [(carbon.SOLD, 15, 'A')]) and not carbon.green_fits({'pvOut': 15, 'IN': 10}, [(carbon.SOLD, 8, 'A'), (carbon.SOLD, 8, 'B')])
    assert carbon.split(100, {'a': 1, 'b': 1, 'c': 1}) == {'a': 34, 'b': 33, 'c': 33} and carbon.split(5, {}) == {}
    first = ledger.start_of(date(2026, 11, 1))
    part = lambda *parties: {'basis': 'x', 'parties': [list(p) for p in parties]}
    rights = [{'from': first, 'energy': {'PV': part(('a', 6000), ('b', 4000)), 'LOAD': part(('c', 10000))}}]
    owners = carbon.owned([(first, month_days()[0][2])], rights, body['grams'])
    assert {(name, who) for name, who, _ in owners} == {('use', 'c'), ('market', 'c'), ('onSite', 'c'), ('sold', 'a'), ('sold', 'b')}
    assert all(sum(g for name, _, g in owners if name == key) == amount for key, amount in body['grams'].items())


def test_a_month_is_booked_only_when_it_is_complete_and_fits_the_bill():
    begin = lambda days: [(ledger.start_of(date.fromisoformat(day)), sums) for day, _, sums in days]
    after, fits = ledger.start_of(date(2026, 12, 1)), {'bought': {'fits': True}, 'sold': {'fits': True}}
    assert carbon.waits(begin(month_days()), after, fits, []) is None
    assert carbon.waits(begin(month_days(29)), after, fits, []) == carbon.waits(begin(month_days()[:9] + month_days()[10:]), after, fits, []) == 'GAPS'
    assert carbon.waits(begin(month_days(A=95)), after, fits, []) == 'GAPS'
    assert carbon.waits(begin(month_days(A=95, C=1)), after, fits, []) == 'ESTIMATES'
    assert carbon.waits(begin(month_days()), after, None, []) == 'BILL'
    assert carbon.waits(begin(month_days()), after, fits | {'sold': {'fits': False}}, []) == 'BILL_DIFFERS'
    assert carbon.waits(begin(month_days()), after, fits, [(carbon.USED, 10 ** 9, 'x')]) == 'GREEN'


@pytest.mark.skipif(not shutil.which('node'), reason='needs Node')
def test_the_browser_works_out_the_same_carbon_and_finds_every_change(tmp_path):
    uses = [(carbon.SOLD, 15_000_000, 'A'), (carbon.USED, 10_000_000, 'B')]
    text = carbon.month_text('SL00000001', '2026-11', 1, None, month_days(), AVERAGE, carbon.NATIONAL_MARKET, uses)
    good = {'format': 'yhc-carbon-month', 'version': 1, 'fingerprint': ledger.fingerprint(text), 'body': text, 'factors': [AVERAGE, carbon.NATIONAL_MARKET]}
    lighter = AVERAGE.replace('497400', '397400')
    more = text.replace('"sold":14922000', '"sold":24922000')
    assert more != text
    proofs = [good, good | {'body': more}, good | {'body': more, 'fingerprint': ledger.fingerprint(more)}, good | {'factors': [lighter, carbon.NATIONAL_MARKET]}]
    day = {'format': 'yhc-power-ledger-day', 'project': 'SL00000001', 'day': '2026-11-03'}
    file = tmp_path / 'proofs.json'
    file.write_text(json.dumps([proofs, [day | {'root': f'{3:064x}'}], [day | {'root': f'{4:064x}'}]]), encoding='utf-8')
    script = f"import {{verifyMonth,tonneOf}} from {json.dumps(MODULE.as_uri())};import fs from 'node:fs';const [l,d,e]=JSON.parse(fs.readFileSync({json.dumps(str(file))},'utf8'));" \
             "const bad=v=>v.checks.filter(c=>!c.ok).map(c=>c.key),b=JSON.parse(l[0].body),r=[];for(const p of l)r.push(bad(await verifyMonth(p,d)));r.push(bad(await verifyMonth(l[0],e)));" \
             "const t={};for(const k of ['use','onSite','sold']){let g=0,w=0,n=0;for(let x;x=tonneOf(b,497400,k,n+1);n++){g+=x.grams;w+=x.wh;if(x.days.reduce((s,y)=>s+y.wh,0)!==x.wh)throw Error(k)}t[k]=[n,g,w]}" \
             "console.log(JSON.stringify([r,t,tonneOf(b,497400,'use',0),tonneOf(b,497400,'use',1.5)]))"
    done = subprocess.run(['node', '--input-type=module', '-e', script], capture_output=True, text=True, timeout=60)
    assert done.returncode == 0, done.stderr
    found, tonnes, zero, half = json.loads(done.stdout)
    grams = json.loads(text)['grams']
    assert found == [[], ['root', 'amount'], ['amount'], ['factor'], ['days']] and zero is half is None
    # Every tonne exists once and all of them make up the whole month.
    assert tonnes == {'use': [30, grams['use'], 60_003_000], 'onSite': [11, grams['onSite'], 21_001_500], 'sold': [15, grams['sold'], 30_000_000]}


class Accounts:
    async def authenticate(self, request):
        if not request.headers.get('x-user'):
            raise AccountError('ACCOUNT_SESSION_REQUIRED', 401)
        return {'userId': request.headers['x-user']}


def client(repository, user=None, admin=False):
    app = FastAPI()
    if admin:
        @app.middleware('http')
        async def person(request, call_next):
            request.state.admin_person = Person('1', '负责人', owner=True)
            return await call_next(request)
    app.include_router(create_power_ledger_router(Accounts(), repository))
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test', headers={'x-user': user} if user else {})


def test_users_only_read_and_only_the_owner_registers():
    from starlette.requests import Request
    ask = lambda method, path: is_account_consumer_request(Request(
        {'type': 'http', 'method': method, 'path': path, 'headers': [], 'query_string': b'', 'server': ('test', 80), 'scheme': 'http'}))
    for tail in ('', f'/{ID}', f'/{ID}/days/2026-12-01', f'/{ID}/readings/PV/123'):
        assert ask('GET', PATH + tail) and not ask('POST', PATH + tail) and not ask('PUT', PATH + tail)
    assert not ask('GET', f'{PATH}/{ID}/rights') and not ask('GET', f'{PATH}/companies')
    staff = Person('2', '小赵', roles=('OPERATIONS',))
    assert refusal(staff, 'GET', ADMIN_PATH) is None and refusal(staff, 'POST', ADMIN_PATH) == 'ADMIN_OWNER_REQUIRED'
    assert refusal(Person('3', '小李', roles=('DATA',)), 'GET', ADMIN_PATH) == 'ADMIN_ROLE_REQUIRED'
    assert change('POST', f'{ADMIN_PATH}/{ID}/rights')[0] == '电碳台账'

    async def run():
        async with client(PowerLedgerRepository('')) as visitor:
            assert (await visitor.get(PATH)).status_code == (await visitor.get(ADMIN_PATH)).status_code == (await visitor.get(f'{ADMIN_PATH}/companies')).status_code == 401
    asyncio.run(run())


@pytest.mark.skipif(not os.environ.get('YHC_LEDGER_PG'), reason='owned scratch PostgreSQL with all migrations, opt-in')
def test_the_whole_way_through_the_database():
    """YHC_LEDGER_PG is the owner address of a scratch database without a ledger; the runtime role may sign in there."""
    async def run():
        import asyncpg
        url = os.environ['YHC_LEDGER_PG']
        runtime = url.replace(url.split('//')[1].split('@')[0], 'yhcpower_runtime')
        now = datetime(2026, 12, 20, 6, 7, tzinfo=timezone.utc)
        store = PowerLedgerRepository(runtime, clock=lambda: now.timestamp())
        owner = await asyncpg.connect(url)
        me, other = str(uuid4()), str(uuid4())
        for user in (me, other):
            await owner.execute("INSERT INTO product_user_account(user_id,login_name,display_name,status,activation_hash,activation_expires_at) "
                                "VALUES($1::uuid,$2,$3,'PENDING_ACTIVATION',$4,now())", user, 'u' + user[:8], '用户' + user[:4], user.replace('-', '') * 2)
        async with client(store, me) as user, client(store, other) as stranger, client(store, admin=True) as admin:
            # Two processes at once make the examples only once.
            both = await asyncio.gather(user.get(PATH), stranger.get(PATH))
            assert [r.status_code for r in both] == [200, 200]
            examples = (await user.get(PATH)).json()['items']
            assert [e['code'] for e in examples] == ['SL00000001', 'SL00000002'] and all(e['until'] == int(now.timestamp()) // 900 * 900 for e in examples)
            sample = f"{PATH}/{examples[0]['id']}"
            detail = (await user.get(sample)).json()
            assert [m['month'] for m in detail['months']] == ['2026-12', '2026-11'] and detail['months'][1]['bill']['bought']['fits']
            assert not detail['days'][0]['closed'] and detail['days'][1]['closed']
            assert 'private' not in json.dumps(detail)
            total = detail['months'][1]['sums']['PV']
            assert sum(p['wh'] for p in detail['months'][1]['parties'] if p['kind'] == 'PV') == total
            day = (await user.get(f'{sample}/days/2026-12-12')).json()
            assert len(day['records']) == 98 and day['root'] == ledger.root([ledger.fingerprint(r['body']) for r in day['records']])
            found = (await user.get(f"{sample}/readings/PV/{detail['meters'][0]['readingWh'] - 1}")).json()
            a, b = found['record']['meters']['PV']
            assert a <= detail['meters'][0]['readingWh'] - 1 < b and found['right']['energy']['PV']['parties'][0]['share'] == 10000
            assert (await user.get(f"{sample}/readings/PV/{detail['meters'][0]['readingWh']}")).json()['detail'] == 'POWER_READING_NOT_FOUND'
            # Later on the records go on where they stopped.
            store.clock = lambda: (now + timedelta(days=2)).timestamp()
            again = (await user.get(sample)).json()
            assert len(again['days']) == len(detail['days']) + 2 and again['months'][1]['sums'] == detail['months'][1]['sums']

            # Last month's carbon is booked once and names the day it was worked out from; this month is still open.
            open_, booked = (m['carbon'] for m in detail['months'])
            assert open_['state'] == 'OPEN' and open_['body'] is None and open_['grams']['use'] > 0
            body = json.loads(booked['body'])
            assert booked['state'] == 'BOOKED' and booked['revision'] == 1 and booked['fingerprint'] == ledger.fingerprint(booked['body'])
            assert body['grams']['use'] == detail['months'][1]['sums']['IN'] * 497_400 // 10 ** 6 and len(body['days']) == 30
            assert [ledger.fingerprint(f) for f in booked['factors']] == [body['average'], body['market']]
            assert again['months'][1]['carbon'] == booked and booked['green'][0]['kind'] == 'CERT_USED'
            first = (await user.get(f'{sample}/days/2026-11-01')).json()
            assert body['days'][0][1] == first['root']
            # Electricity that changes afterwards gives the month a second revision; the first one stays.
            await owner.execute("INSERT INTO power_day(project_id,day,revision,records,last_seq,root,sums) SELECT project_id,day,2,records,last_seq,$2,jsonb_set(sums,'{greenLoad}','1') "
                                "FROM power_day WHERE project_id=$1::uuid AND day='2026-11-05'", examples[0]['id'], 'a' * 64)
            await store._run(lambda c: store._book(c, examples[0]['id']), write=True)
            second = (await user.get(sample)).json()['months'][1]['carbon']
            assert second['revision'] == 2 and json.loads(second['body'])['replaces'] == booked['fingerprint'] and second['grams']['onSite'] < booked['grams']['onSite']
            await store._run(lambda c: store._book(c, examples[0]['id']), write=True)
            assert await owner.fetchval('SELECT count(*) FROM power_carbon_month WHERE project_id=$1::uuid', examples[0]['id']) == 2

            # Nothing written can be changed, not even by the owner of the tables.
            for change_ in ("UPDATE power_entry SET body='{}'", 'DELETE FROM power_reading', "UPDATE power_right SET body='{}'", 'TRUNCATE power_entry CASCADE',
                            "UPDATE power_carbon_month SET body='{}'", 'DELETE FROM power_carbon_factor'):
                with pytest.raises(asyncpg.RaiseError, match='POWER_LEDGER_IS_FIXED'):
                    await owner.execute(change_)

            # A real project: number, meters, who owns what.
            value = {'name': '甲厂屋顶', 'kind': 'CI', 'pvKw': 500, 'ownerId': me}
            real = (await admin.post(ADMIN_PATH, json=value)).json()['id']
            listed = (await user.get(PATH)).json()['items'][0]
            assert listed['id'] == real and listed['code'].startswith('YP') and listed['until'] is None and 'owner' not in listed
            assert (await admin.get(ADMIN_PATH)).json()['items'][0]['owner'] == '用户' + me[:4]
            assert (await stranger.get(f'{PATH}/{real}')).status_code == (await stranger.get(f'{PATH}/{real}/days/2026-12-12')).status_code == 404
            assert len((await stranger.get(PATH)).json()['items']) == 2
            code = ''.join(str(int(c, 16) % 10) for c in uuid4().hex)[:18]
            company = (await admin.post(f'{ADMIN_PATH}/companies', json={'name': '甲方公司', 'creditCode': code})).json()['id']
            assert (await admin.post(f'{ADMIN_PATH}/companies', json={'name': '乙方公司', 'creditCode': code})).json()['detail'] == 'COMPANY_EXISTS'
            unknown = [(await admin.post(f'{ADMIN_PATH}/companies', json={'name': n})).status_code for n in ('丙', '丁')]
            assert unknown == [200, 200]
            assert company in [c['id'] for c in (await admin.get(f'{ADMIN_PATH}/companies', params={'search': '甲方'})).json()['items']]
            assert (await admin.put(f'{ADMIN_PATH}/{real}/meters/PV', json={'name': '并网表', 'meterNo': 'A-0001', 'ratio': 80})).status_code == 200
            right = lambda start, share, who=company: {'start': start, 'energy': {'PV': {'basis': '协议', 'parties': [{'company': who, 'share': share}]}}}
            post = lambda body: admin.post(f'{ADMIN_PATH}/{real}/rights', json=body)
            assert (await post(right('2026-12-01', 9000))).json()['detail'] == 'POWER_RIGHT_SHARES_INVALID'
            assert (await post(right('2026-12-01', 10000, str(uuid4())))).status_code == 422
            assert (await post(right('2026-12-01', 10000))).status_code == 200
            assert (await post(right('2026-11-01', 10000))).json()['detail'] == 'POWER_RIGHT_TOO_EARLY'
            assert (await admin.put(f'{ADMIN_PATH}/{real}/bills/2026-11-01', json={'boughtKwh': 1.5, 'soldKwh': 0})).status_code == 200
            shown = (await user.get(f'{PATH}/{real}')).json()
            assert shown["months"] == [] and shown['rights'][0]['energy']['PV']['parties'][0]['name'] == '甲方公司' and shown['meters'][0]['readingWh'] is None
            # Certificates only for a finished month that has records, never more than there was, and each one once.
            green = lambda count, document='GEC-1', month='2026-11-01': admin.put(f'{ADMIN_PATH}/{real}/green/{month}', json={'items': [{'kind': 'CERT_SOLD', 'count': count, 'document': document}]})
            assert (await green(1)).json()['detail'] == 'POWER_GREEN_MONTH_OPEN'
            total = {'PV': 9_000_000, 'IN': 0, 'OUT': 9_000_000, 'load': 0, 'greenLoad': 0, 'pvOut': 9_000_000, 'A': 96, 'B': 0, 'C': 0}
            for day in range(1, 31):
                await owner.execute("INSERT INTO power_day(project_id,day,records,last_seq,root,sums) VALUES($1::uuid,$2,96,$3,$4,$5::jsonb)", real, date(2026, 11, day), day, f'{day:064x}', json.dumps(total))
            assert (await green(271)).json()['detail'] == 'POWER_GREEN_TOO_MUCH'
            assert (await green(1, '示例绿证 SL00000002-2026-11')).json()['detail'] == 'POWER_GREEN_USED_TWICE'
            assert (await green(70)).status_code == 200
            assert await owner.fetchval('SELECT count(*) FROM power_carbon_month WHERE project_id=$1::uuid', real) == 0
            # The province's published factor is the one of the shared list; without it nothing is booked.
            assert (await admin.put(f'{ADMIN_PATH}/{real}/bills/2026-11-01', json={'boughtKwh': 0, 'soldKwh': 270_000})).status_code == 200
            assert await owner.fetchval('SELECT count(*) FROM power_carbon_month WHERE project_id=$1::uuid', real) == 0
            someone, object_id, release = str(uuid4()), str(uuid4()), str(uuid4())
            async with owner.transaction():
                await owner.execute("SET LOCAL session_replication_role=replica")
                await owner.execute("INSERT INTO catalog_object VALUES($1::uuid,'PROVINCE_CARBON_REFERENCE','GLOBAL',NULL,now(),$2::uuid)", object_id, someone)
                await owner.execute("INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,published_at,published_by,schema_version) "
                                    "VALUES($1::uuid,$2::uuid,1,'PUBLISHED',now(),now(),$3::uuid,now(),$3::uuid,'2.0.0')", release, object_id, someone)
                await owner.execute("INSERT INTO province_carbon_reference(release_id,payload) VALUES($1::uuid,$2::jsonb)", release, json.dumps({
                    'countryCode': 'CN', 'regionObjectId': str(uuid4()), 'displayName': '江苏省', 'effectiveFromMonth': '2026-01', 'effectiveToMonthExclusive': None, 'emissionFactorKgCo2PerKwh': 0.5827,
                    'priceCnyPerTonne': None, 'factorSource': '公告', 'priceSource': None, 'factorUnit': 'kgCO2/kWh', 'priceUnit': 'CNY/tCO2', 'factorYear': 2023, 'priceSourceMode': 'RECORD_VALUE'}))
            assert (await admin.put(f'{ADMIN_PATH}/{real}', json=value | {'place': '江苏 苏州'})).status_code == 200
            made_ = json.loads(await owner.fetchval('SELECT body FROM power_carbon_month WHERE project_id=$1::uuid', real))
            assert made_['grams']['sold'] == 200 * 582_700 and made_['green'] == [['CERT_SOLD', 70_000_000, 'GEC-1']]

            # The examples stay as they are, and the ledger outlives an account.
            assert (await admin.put(f"{ADMIN_PATH}/{examples[0]['id']}", json=value)).json()['detail'] == 'POWER_LEDGER_SAMPLE_IS_FIXED'
            await owner.execute('DELETE FROM product_user_account WHERE user_id=ANY($1::uuid[])', [me, other])
            assert (await admin.get(f'{ADMIN_PATH}/{real}')).status_code == 200
        await owner.close()
    asyncio.run(run())
