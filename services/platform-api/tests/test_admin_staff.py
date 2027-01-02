"""Business staff prepare drafts; only the owner puts anything into effect."""
from datetime import datetime, timedelta, timezone

import pytest

from yhcpower_platform.admin_staff.health import read_backup
from yhcpower_platform.admin_staff.policy import Person, change, refusal

OWNER = Person('1', '负责人', owner=True)
RULES = Person('2', '小王', roles=('RULES',))
A = '/api/v2/admin/'


@pytest.mark.parametrize('method,path', [
    ('GET', 'load-policy'), ('PUT', 'calculation-rules/GRID_CAPACITY/draft'), ('POST', 'calculation-rules/GRID_CAPACITY/restore'),
    ('PUT', 'load-policy/draft'), ('POST', 'load-policy/preview'), ('PUT', 'system/financial-capabilities/CN'),
    ('POST', 'system/financial-capabilities/CN/validate'), ('GET', 'product-scenes'), ('GET', 'me'), ('GET', 'overview')])
def test_staff_may_read_try_out_and_save_drafts_of_their_part(method, path):
    assert refusal(RULES, method, A + path) is None


@pytest.mark.parametrize('method,path', [
    ('POST', 'calculation-rules/GRID_CAPACITY/publish'), ('POST', 'load-policy/publish'), ('POST', 'load-policy/stop'),
    ('PUT', 'system/simulation-preview-defaults/PV'), ('GET', 'staff'), ('GET', 'operation-logs'),
    ('PUT', 'system/update-settings'), ('GET', 'something-new'), ('POST', 'something-new')])
def test_what_takes_effect_and_anything_unlisted_stays_with_the_owner(method, path):
    assert refusal(RULES, method, A + path) == 'ADMIN_OWNER_REQUIRED'
    assert refusal(OWNER, method, A + path) is None


def test_other_parts_stay_closed():
    assert refusal(RULES, 'PUT', A + 'products/p1') == 'ADMIN_ROLE_REQUIRED'
    assert refusal(RULES, 'GET', A + 'product-accounts') == 'ADMIN_ROLE_REQUIRED'
    assert refusal(RULES, 'POST', '/api/v2/account/anything') == 'ADMIN_OWNER_REQUIRED'
    assert refusal(RULES, 'GET', '/api/v2/catalog/geo-grid/options') is None


def test_home_page_totals_follow_the_roles():
    operations = Person('4', '小赵', roles=('OPERATIONS',))
    assert refusal(operations, 'GET', A + 'business-summary') is None
    assert refusal(RULES, 'GET', A + 'business-summary') == 'ADMIN_ROLE_REQUIRED'
    assert refusal(operations, 'GET', A + 'system-health') == 'ADMIN_OWNER_REQUIRED'


def test_a_backup_counts_as_good_only_while_it_is_fresh(tmp_path):
    now = datetime.now(timezone.utc)
    assert read_backup(None, now) is None
    assert read_backup(str(tmp_path), now) == {'ready': False, 'lastAt': None, 'offsite': None}
    (tmp_path / 'LAST_OK').write_text('')
    assert read_backup(str(tmp_path), now)['ready'] is True
    assert read_backup(str(tmp_path), now + timedelta(hours=27))['ready'] is False
    (tmp_path / 'FAILED').write_text('')
    assert read_backup(str(tmp_path), now)['ready'] is False


def test_spreading_a_draft_over_months_is_not_publishing():
    data = Person('3', '小李', roles=('DATA',))
    draft = A + 'catalog/proxy-tariffs/month-range/drafts'
    assert refusal(data, 'POST', draft) is None and refusal(data, 'DELETE', draft + '/g1') is None
    assert refusal(data, 'POST', draft + '/g1/publication/preview') is None
    for method, path in (('POST', draft + '/g1/publish'), ('DELETE', A + 'catalog/proxy-tariffs/month-range'),
                         ('POST', A + 'catalog/proxy-tariffs/month-range/stop')):
        assert refusal(data, method, path) == 'ADMIN_OWNER_REQUIRED'


def test_the_log_names_the_change_in_plain_words():
    assert change('PUT', A + 'load-policy/draft')[:2] == ('排班与负荷', '保存草稿')
    assert change('PUT', A + 'system/assistant-flows/ASSISTANT_FLOWS')[:2] == ('AI 办事流程', '保存草稿')
    assert change('POST', A + 'catalog/proxy-tariffs/month-range/drafts/g1/publish')[:2] == ('代理购电价', '发布')
    assert change('DELETE', A + 'catalog/tou-plans/month-range/drafts/g1')[:2] == ('分时时段', '撤回草稿')
    assert change('PUT', A + 'system/payment')[:2] == ('套餐与收费', '修改')
    assert change('POST', A + 'load-policy/preview') is None and change('GET', A + 'staff') is None
