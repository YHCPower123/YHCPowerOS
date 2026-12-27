"""Following up registered users: enquiries, customers, deals, reminders and who may see and change what."""
import asyncio
from datetime import date, datetime, timedelta, timezone
from io import BytesIO
import json
import os
from uuid import uuid4

import httpx
from openpyxl import load_workbook
from pydantic import ValidationError
import pytest
from fastapi import FastAPI

from yhcpower_platform.admin_staff.policy import Person, change, refusal
from yhcpower_platform.admin_staff.routes import admit
from yhcpower_platform.customers import models
from yhcpower_platform.customers.last_used import LastUsed
from yhcpower_platform.customers.repository import CustomerRepository, masked
from yhcpower_platform.customers.routes import ADMIN_PATH, PATH, create_customer_router, create_enquiry_router
from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request
from yhcpower_platform.identity_oem.account_service import AccountError, AccountService
from yhcpower_platform.identity_oem.product_web_login import WEB_ROUTES
from yhcpower_platform.notifications import work_notices

ID = str(uuid4())
STAFF = Person(str(uuid4()), '小李', roles=('CUSTOMERS',))
ONE = f'{ADMIN_PATH}/{ID}'


def test_colleagues_do_the_daily_work_and_the_owner_decides():
    for method, path in (('GET', ADMIN_PATH), ('GET', f'{ADMIN_PATH}/today'), ('GET', ONE), ('POST', ADMIN_PATH), ('PUT', ONE), ('POST', f'{ONE}/claim'),
                         ('POST', f'{ONE}/notes'), ('POST', f'{ONE}/deals'), ('PUT', f'{ONE}/deals/{ID}'), ('POST', f'{ONE}/phone'),
                         ('POST', f'{ONE}/dismiss'), ('POST', f'{ONE}/message')):
        assert refusal(STAFF, method, path) is None, (method, path)
        assert refusal(Person('2', '数据', roles=('DATA', 'OPERATIONS')), method, path) == 'ADMIN_ROLE_REQUIRED'
    for method, path in (('PUT', f'{ONE}/assign'), ('POST', f'{ONE}/merge'), ('POST', f'{ADMIN_PATH}/export'), ('PUT', f'{ADMIN_PATH}/settings'), ('DELETE', ONE)):
        assert refusal(STAFF, method, path) == 'ADMIN_OWNER_REQUIRED', (method, path)
    # Balances, withdrawals, payment settings and account data stay closed.
    for path in ('product-accounts', 'account-management/withdrawals', 'system/payment', 'business-summary', 'cloud-projects', 'user-messages'):
        assert refusal(STAFF, 'GET', '/api/v2/admin/' + path) == 'ADMIN_ROLE_REQUIRED'


def test_log_names_what_was_done():
    named = lambda method, path: change(method, path)[:2]
    assert named('POST', f'{ONE}/phone') == ('客户管理', '查看电话')
    assert named('POST', f'{ADMIN_PATH}/export') == ('客户管理', '导出客户')
    assert named('PUT', f'{ONE}/assign') == ('客户管理', '分配客户')
    assert change('GET', ONE) is None


def test_only_the_dialled_number_is_kept():
    enquiry = models.Enquiry(key=ID, name=' 王工 ', phone='138-0000 1234', wants='OEM')
    assert (enquiry.name, enquiry.phone) == ('王工', '13800001234')
    for wrong in ({'phone': ''}, {'phone': '微信同号'}, {'name': ' '}, {'wants': 'X'}, {'userId': ID}):
        with pytest.raises(ValidationError) as error:
            models.Enquiry(**{'key': ID, 'name': '王工', 'phone': '13800001234', 'wants': 'OEM', **wrong})
        assert '王工' not in str(error.value) and '微信同号' not in str(error.value)
    assert masked('13800001234') == '138****1234' and masked('') == '' and masked('12345') == '****'
    for empty in ({}, {'name': None}, {'tags': ['a', 'a']}):
        with pytest.raises(ValidationError):
            models.CustomerChange(**empty)
    assert models.CustomerChange(nextContactOn=None).model_fields_set == {'nextContactOn'}


def test_enquiry_needs_a_sign_in_and_knows_where_it_came_from():
    sent = []

    class Store:
        async def enquire(self, *args):
            sent.append(args[:2])

    class Accounts:
        async def authenticate(self, request):
            if request.headers.get('authorization') != 'Bearer one':
                raise AccountError('ACCOUNT_SESSION_REQUIRED', 401)
            return {'userId': 'one'}

    class Web:
        async def current_user(self, request):
            return {'userId': 'two'}

    async def run():
        body = {'key': ID, 'name': '王工', 'phone': '13800001234', 'wants': 'OEM'}
        app = FastAPI()
        app.include_router(create_enquiry_router(Accounts(), Store(), Web()))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            assert (await client.post(PATH, json=body, headers={'authorization': 'Bearer one'})).json() == {'received': True}
            assert (await client.post(PATH, json=body)).status_code == 200
            assert (await client.post(PATH, json=body, headers={'authorization': 'Bearer x'})).status_code == 401
            assert (await client.post(PATH, json={**body, 'phone': 'x'})).status_code == 422
    asyncio.run(run())
    assert sent == [('one', 'desktop'), ('two', 'web')]
    assert ('POST', PATH) in WEB_ROUTES
    request = lambda method: type('R', (), {'method': method, 'url': type('U', (), {'path': PATH})})
    assert is_account_consumer_request(request('POST')) and not is_account_consumer_request(request('GET'))


def test_daily_summary_counts_customers():
    business = {'days': [], 'users': {'total': 1, 'month': 1}, 'payments': {'monthFen': 0, 'monthOrders': 0}, 'withdrawals': {'waiting': 0, 'waitingFen': 0}}
    machine = {'disk': {'ready': True}, 'backup': None}
    assert '待处理：要跟进的客户 3 位；未发布的草稿 2 份' in work_notices.daily_text(business, machine, 2, date(2026, 12, 27), 3)


def test_unreachable_database_does_not_stop_a_sign_in(monkeypatch):
    class Repository:
        async def session(self, digest):
            return {'userId': ID}

    async def run():
        service = AccountService(Repository())
        service.on_use = LastUsed('postgresql://nobody@127.0.0.1:1/none')
        assert (await service.authenticate_token('a' * 43))['userId'] == ID
        assert (await service.authenticate_token('a' * 43))['userId'] == ID
    asyncio.run(run())


@pytest.mark.skipif(not os.environ.get('YHC_CUSTOMERS_PG'), reason='owned PostgreSQL with all migrations, opt-in')
def test_postgres_whole_way(monkeypatch):
    """From the enquiry to the won deal, with the rights of the running program."""
    async def run():
        import asyncpg
        url = os.environ['YHC_CUSTOMERS_PG']
        runtime = url.replace('postgres@', 'yhcpower_runtime@', 1)
        db = await asyncpg.connect(url)
        users = {name: str(uuid4()) for name in ('buyer', 'quiet', 'li', 'wang', 'boss')}
        mark = users['buyer'][:8]
        for name, user in users.items():
            await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,status,activation_hash,activation_expires_at) "
                             "VALUES($1::uuid,$2,$3,'PENDING_ACTIVATION',$4,now())", user, f'{name}{mark}', f'{name}{mark}', user.replace('-', '') * 2)
        for name in ('li', 'wang'):
            await db.execute("INSERT INTO admin_staff(user_id,display_name,roles,created_by) VALUES($1::uuid,$2,'{CUSTOMERS}',$3::uuid)", users[name], name, users['boss'])
        before = await db.fetchrow('SELECT * FROM customer_settings')
        await db.execute("UPDATE customer_settings SET collected_at='-infinity'")
        await db.execute("UPDATE admin_notice_settings SET webhook='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=00000000-0000-0000-0000-000000000000',enabled=true,kinds='{}',enquiries=true,started_at=now(),collected_at=now()")
        await db.execute("INSERT INTO energy_workspace(user_id,content) VALUES($1::uuid,$2::jsonb)", users['buyer'],
                         '{"parks":[],"companies":[{"name":"a"},{"name":"b","mode":"operations"},{"name":"c","mode":"operations","hidden":true}]}')
        store = CustomerRepository(runtime)
        people = {'boss': Person(users['boss'], '负责人', owner=True), 'li': Person(users['li'], 'li', roles=('CUSTOMERS',)), 'wang': Person(users['wang'], 'wang', roles=('CUSTOMERS',))}
        app = FastAPI()

        @app.middleware('http')
        async def admitted(request, call_next):
            from fastapi import HTTPException
            from fastapi.responses import JSONResponse
            try:
                admit(request, people[request.headers['x-who']])
            except HTTPException as error:
                return JSONResponse(status_code=error.status_code, content={'detail': error.detail})
            return await call_next(request)
        app.include_router(create_customer_router(store))
        client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test')

        async def ask(who, method, path='', body=None, status=200):
            answer = await client.request(method, ADMIN_PATH + path, json=body, headers={'x-who': who})
            assert answer.status_code == status, (path, answer.status_code, answer.text)
            return answer.json() if answer.headers['content-type'] == 'application/json' else answer.content
        try:
            enquiry = models.Enquiry(key=uuid4(), name='王工', phone='13800001234', wants='OEM', region='江苏苏州', detail='想开通 OEM')
            for _ in range(2):  # Sent twice, kept once.
                await store.enquire(users['buyer'], 'web', enquiry)
            with pytest.raises(models.CustomerError, match='REFUSED'):
                await store.enquire(users['quiet'], 'web', enquiry)
            today = await ask('li', 'GET', '/today')
            first = next(item for item in today['items'] if item['name'] == '王工')
            assert today['items'][0]['id'] == first['id'] and first['reminders'][0]['kind'] == 'ENQUIRY' and first['phone'] == '138****1234'
            one = f"/{first['id']}"
            # Not taken yet: visible, but nothing may be written and the phone stays covered.
            assert (await ask('li', 'POST', f'{one}/phone', status=409))['detail'] == 'CUSTOMER_NOT_TAKEN'
            assert (await ask('li', 'POST', f'{one}/claim'))['ownerName'] == 'li'
            assert (await ask('wang', 'POST', f'{one}/claim', status=409))['detail'] == 'CUSTOMER_TAKEN'
            await ask('wang', 'GET', one, status=404)
            await ask('wang', 'PUT', one, {'name': 'x'}, 404)
            assert (await ask('li', 'POST', f'{one}/phone'))['phone'] == '13800001234'
            tomorrow = (datetime.now(timezone(timedelta(hours=8))).date() + timedelta(days=1)).isoformat()
            detail = await ask('li', 'POST', f'{one}/notes', {'way': 'PHONE', 'content': '下周再谈', 'nextContactOn': tomorrow})
            assert detail['notes'][0]['content'] == '下周再谈' and detail['reminders'] == [] and detail['usage']['projects'] == 0
            assert (detail['usage']['companies'], detail['usage']['operations']) == (2, 1)
            assert all(item['id'] != first['id'] for item in (await ask('li', 'GET', '/today'))['items'])
            await ask('li', 'PUT', one, {'nextContactOn': date.today().isoformat(), 'tags': ['重点客户']})
            assert next(item for item in (await ask('li', 'GET', '/today'))['items'] if item['id'] == first['id'])['due']
            deal = detail['deals'][0]
            path = f"{one}/deals/{deal['id']}"
            change_ = {'wants': 'OEM', 'amountFen': 98000, 'stage': 'LOST'}
            await ask('li', 'PUT', path, change_, 422)  # Lost needs a reason.
            await ask('li', 'PUT', path, {**change_, 'stage': 'NOWHERE'}, 422)
            assert (await ask('li', 'PUT', path, {**change_, 'stage': 'QUOTED'}))['deals'][0]['closedAt'] is None
            deals = await ask('li', 'GET', '/deals?stage=OPEN')
            assert deals['stages']['QUOTED']['amountFen'] >= 98000 and any(item['customer']['id'] == first['id'] for item in deals['items'])
            assert (await ask('li', 'GET', '/deals?owner=ME&stage=QUOTED'))['total'] == 1
            # A second enquiry for the same wish becomes a note, not another deal.
            await store.enquire(users['buyer'], 'desktop', enquiry.model_copy(update={'key': uuid4()}))
            assert len((await ask('li', 'GET', one))['deals']) == 1
            for _ in range(3):
                await store.enquire(users['buyer'], 'web', enquiry.model_copy(update={'key': uuid4()}))
            with pytest.raises(models.CustomerError, match='LIMIT'):
                await store.enquire(users['buyer'], 'web', enquiry.model_copy(update={'key': uuid4()}))
            # A message reaches only somebody who has opened the mini program.
            assert (await ask('li', 'POST', f'{one}/message', {'key': str(uuid4()), 'title': '报价', 'detail': '已发'}, 409))['detail'] == 'CUSTOMER_NOT_REACHABLE'

            by_hand = await ask('li', 'POST', '', {'name': '=1+1', 'company': f'{mark}厂', 'phone': '021 5555 6666', 'source': 'EXHIBITION'})
            assert by_hand['ownerName'] == 'li' and not by_hand['registered']
            await ask('wang', 'POST', '', {'name': '另一位', 'phone': '02155556666', 'source': 'PHONE'}, 409)
            for text, found in ((f'{mark}厂', 1), ('6666', 1), (f'{mark}%', 0)):
                assert (await client.get(ADMIN_PATH, params={'search': text, 'owner': 'ME'}, headers={'x-who': 'li'})).json()['total'] == found, text
            for query in ('stage=QUOTED', 'tag=重点客户', 'region=江苏苏州', 'tier=REGISTERED'):
                assert (await ask('li', 'GET', f'?owner=ME&{query}'))['total'] == 1, query
            assert (await ask('li', 'GET', '?owner=ME&tier=NONE'))['total'] == 1
            await ask('li', 'POST', '/export', {}, 403)
            rows = list(load_workbook(BytesIO(await ask('boss', 'POST', '/export', {'search': f'{mark}厂'}))).active.values)
            assert rows[1][0] == '=1+1' and rows[1][3] == '02155556666' and len(rows) == 2
            sheet = load_workbook(BytesIO(await ask('boss', 'POST', '/export', {'search': f'{mark}厂'}))).active
            assert sheet['A2'].data_type == 's'
            await ask('li', 'PUT', f"/{by_hand['id']}/assign", {'ownerId': users['wang']}, 403)
            assert (await ask('boss', 'PUT', f"/{by_hand['id']}/assign", {'ownerId': users['wang']}))['ownerName'] == 'wang'
            await ask('boss', 'PUT', f"/{by_hand['id']}/assign", {'ownerId': users['quiet']}, 422)
            merged = await ask('boss', 'POST', f"/{by_hand['id']}/merge", {'into': first['id']})
            assert merged['ownerName'] == 'li' and merged['company'] == f'{mark}厂' and any('合并' in note['content'] for note in merged['notes'])
            await ask('boss', 'GET', f"/{by_hand['id']}", status=404)
            await ask('boss', 'POST', f"{one}/merge", {'into': first['id']}, 422)

            options = await ask('boss', 'GET', '/options')
            saved = {'expectedRevision': options['revision'], 'content': options['content']}
            fewer = json.loads(json.dumps(saved))
            fewer['content']['steps'] = fewer['content']['steps'][:2]
            assert (await ask('boss', 'PUT', '/settings', fewer, 409))['detail'] == 'CUSTOMER_STEP_IN_USE'
            saved['content']['assignTo'] = users['wang']
            await ask('boss', 'PUT', '/settings', saved)
            assert (await ask('boss', 'PUT', '/settings', saved, 409))['detail'] == 'CUSTOMER_SETTINGS_CHANGED'
            await store.enquire(users['quiet'], 'web', enquiry.model_copy(update={'key': uuid4(), 'phone': '13900000000', 'name': '赵工'}))
            quiet = next(item for item in (await ask('wang', 'GET', '/today'))['items'] if item['name'] == '赵工')
            assert quiet['mine']
            gone = await ask('wang', 'PUT', f"/{quiet['id']}", {'doNotContact': True})
            assert gone['reminders'] == [] and all(item['id'] != quiet['id'] for item in (await ask('wang', 'GET', '/today'))['items'])
            # Colleagues themselves are not customers.
            assert (await client.get(ADMIN_PATH, params={'search': f'wang{mark}'}, headers={'x-who': 'boss'})).json()['total'] == 0

            # Reminders: an unpaid order, and one that settles itself after payment.
            await db.execute("UPDATE customer_settings SET collected_at='-infinity',started_at=now()-interval '2 days'")
            limited = await asyncpg.connect(runtime)
            try:
                await LastUsed(runtime)(users['buyer'])
                order = lambda state, paid, sku: db.fetchval(
                    "INSERT INTO product_payment_order(order_id,user_id,sku,kind,amount_fen,points,state,transaction_id,created_at,expires_at,paid_at) "
                    "VALUES(gen_random_uuid(),$1::uuid,$2,'PERSONAL_MONTHLY',9800,0,$3,$4,now()-interval '3 hours',now()-interval '1 hour',$5) RETURNING order_id",
                    users['buyer'], sku, state, f'{mark}{sku}' if paid else None, paid)
                await order('CLOSED', None, 'a')
                assert await limited.fetchval('SELECT customer_collect()') is True
                kinds = lambda: db.fetch("SELECT kind,detail FROM customer_reminder JOIN customer USING(customer_id) WHERE user_id=$1::uuid AND done_at IS NULL "
                                         "AND kind<>'ENQUIRY' ORDER BY kind", users['buyer'])
                assert [tuple(row) for row in await kinds()] == [('UNPAID', 'PERSONAL_MONTHLY:9800')]
                paid = await order('FULFILLED', datetime.now(timezone.utc) + timedelta(seconds=1), 'b')
                await db.execute("INSERT INTO product_oem_entitlement VALUES(gen_random_uuid(),$1::uuid,'PERSONAL_MONTHLY',$2,now()-interval '27 days',now()+interval '3 days')", users['buyer'], paid)
                await db.execute("UPDATE product_account_last_used SET day=day-31 WHERE user_id=$1::uuid", users['buyer'])
                await db.execute("UPDATE customer_settings SET collected_at='-infinity'")
                assert await limited.fetchval('SELECT customer_collect()') is True
                assert [row['kind'] for row in await kinds()] == ['EXPIRING', 'INACTIVE']
                assert (await ask('li', 'GET', one))['tier'] == 'OEM' and len((await ask('li', 'GET', one))['orders']) == 2
                await LastUsed(runtime)(users['buyer'])
                await db.execute("UPDATE customer_settings SET collected_at='-infinity'")
                await limited.fetchval('SELECT customer_collect()')
                assert [row['kind'] for row in await kinds()] == ['EXPIRING']
                await db.execute('INSERT INTO product_mini_member(open_id,user_id) VALUES($1,$2::uuid)', 'open-' + mark, users['buyer'])
                sent = {'key': str(uuid4()), 'title': '报价', 'detail': '报价已发给您'}
                assert (await ask('li', 'POST', f'{one}/message', sent))['notes'][0]['way'] == 'MESSAGE'
                assert await db.fetchval('SELECT detail FROM user_message WHERE user_id=$1::uuid', users['buyer']) == '报价已发给您'
                assert await db.fetchval('SELECT day FROM product_account_last_used WHERE user_id=$1::uuid', users['buyer']) is not None
                assert await limited.fetchval('SELECT customer_collect()') is False
                with pytest.raises(asyncpg.InsufficientPrivilegeError):
                    await limited.execute('DELETE FROM customer')
                async with limited.transaction():
                    await work_notices.collect(limited, datetime(2026, 12, 27, 3, tzinfo=timezone(timedelta(hours=8))), {'disk': {'ready': True}, 'backup': None})
                notice = await db.fetchval("SELECT content FROM admin_notice WHERE kind='ENQUIRY' ORDER BY notice_id DESC LIMIT 1")
                assert '有新咨询 6 条' in notice and '王工' not in notice and '138' not in notice
                assert isinstance(await work_notices.daily_content(limited), str)
            finally:
                await limited.close()
        finally:
            await client.aclose()
            await db.execute("DELETE FROM admin_notice WHERE kind='ENQUIRY'")
            await db.execute("UPDATE admin_notice_settings SET enabled=false")
            await db.execute('UPDATE customer_settings SET content=$1::jsonb,started_at=$2', before['content'], before['started_at'])
            await db.execute('DELETE FROM customer c USING customer m WHERE c.merged_into=m.customer_id AND m.user_id=ANY($1::uuid[])', list(users.values()))
            await db.execute('DELETE FROM customer WHERE user_id=ANY($1::uuid[]) OR owner_id=ANY($1::uuid[])', list(users.values()))
            for table, column in (('user_message', 'user_id'), ('product_mini_member', 'user_id'), ('product_oem_entitlement', 'administrator_id'), ('product_payment_order', 'user_id')):
                await db.execute(f'DELETE FROM {table} WHERE {column}=ANY($1::uuid[])', list(users.values()))
            await db.execute('DELETE FROM admin_staff WHERE user_id=ANY($1::uuid[])', list(users.values()))
            await db.execute('DELETE FROM product_user_account WHERE user_id=ANY($1::uuid[])', list(users.values()))
            await db.close()
    asyncio.run(run())
