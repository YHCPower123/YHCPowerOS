"""Device types and brand templates: what ships, what the admin may save and what users receive."""
import asyncio
from copy import deepcopy
import json
from pathlib import Path

import pytest

from yhcpower_platform.calculation_rules.models import CalculationRuleError
from yhcpower_platform.calculation_rules.repository import InMemoryCalculationRuleRepository
from yhcpower_platform.calculation_rules.service import CalculationRuleService
from yhcpower_platform.device_templates.models import defaults
from test_calculation_rules import client

KEY = 'DEVICE_TEMPLATES'
MIGRATIONS = Path(__file__).parents[3] / 'database/postgres/migrations'


def test_the_migration_publishes_what_ships():
    text = (MIGRATIONS / '000177_device_templates.up.sql').read_text('utf-8')
    assert json.loads(text.split('$rule$')[1]) == defaults()
    checked = CalculationRuleService.validate(KEY, defaults())
    assert {item['type'] for item in checked['templates'] if item['id'].startswith('general-')} == {row['id'] for row in checked['types']}


@pytest.mark.parametrize('change,reason', [
    (lambda c: c['templates'][0]['points'][1].update(address=c['templates'][0]['points'][0]['address'] + 1), '寄存器地址重叠'),
    (lambda c: c['templates'][0]['points'][0].update(code='unknown'), '设备类型里没有的读数'),
    (lambda c: c['templates'][0]['points'][0].update(scale=0), '倍率不能为 0'),
    (lambda c: c['templates'].append(deepcopy(c['templates'][0])), '设备模板不能重复'),
    (lambda c: c['templates'][0]['points'][5].update(order='CDAB'), '字节序'),
])
def test_unusable_templates_are_refused_in_plain_words(change, reason):
    content = defaults()
    change(content)
    with pytest.raises(CalculationRuleError) as found:
        CalculationRuleService.validate(KEY, content)
    assert reason in found.value.code


def test_users_receive_published_templates_without_the_hidden_ones():
    async def run():
        async with client(InMemoryCalculationRuleRepository()) as api:
            path = '/api/v2/catalog/device-templates'
            first = (await api.get(path)).json()
            assert first['revision'] == 0 and len(first['templates']) == len(defaults()['templates'])
            content = defaults()
            content['templates'][0]['hidden'] = True
            admin = f'/api/v2/admin/calculation-rules/{KEY}'
            state = (await api.get(admin)).json()
            saved = (await api.put(admin + '/draft', json={'expectedRevision': state['revision'], 'content': content})).json()
            assert (await api.get(path)).json() == first
            await api.post(admin + '/publish', json={'expectedRevision': saved['revision'], 'note': ''})
            now = (await api.get(path)).json()
            assert now['revision'] == 1
            assert content['templates'][0]['id'] not in {item['id'] for item in now['templates']}
            denied = await api.put(admin + '/draft', json={'expectedRevision': 2, 'content': content}, headers={'x-test-admin': '0'})
            assert denied.status_code == 403
    asyncio.run(run())
