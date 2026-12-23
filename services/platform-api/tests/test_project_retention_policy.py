"""Deterministic synthetic policy regressions; no network, wallets or real users."""
from datetime import datetime, timedelta, timezone
import pytest
from yhcpower_platform.project_retention import (
    deadline, validate_claim, recipient, notice_payload, dispatch_outcome, retry_allowed,
)

NOW=datetime(2026,11,30,15,59,tzinfo=timezone.utc)
OWNER='10000000-0000-4000-8000-000000000001'
PROJECT='20000000-0000-4000-8000-000000000001'
SHA='a'*64

def version():
    return dict(owner=OWNER,project=PROJECT,version='30000000-0000-4000-8000-000000000001',sha256=SHA,
                created_at=NOW-timedelta(days=13),expires_at=deadline(NOW-timedelta(days=13)),
                status='ACTIVE',visual_sha256=None)

def proof():
    v=version()
    return {key:v[key] for key in ('owner','project','version','sha256','visual_sha256')}|{'reopened_sha256':SHA}

def test_server_deadline_is_fixed_fifteen_days_and_never_naive():
    assert deadline(NOW)==NOW+timedelta(days=15)
    with pytest.raises(ValueError):deadline(NOW.replace(tzinfo=None))

def test_exact_saved_version_only_can_be_confirmed():
    v=version();p=proof();validate_claim(v,p,NOW)
    for key,value in [('owner','other'),('project','other'),('version','other'),('sha256','b'*64),('reopened_sha256','b'*64),('visual_sha256','b'*64)]:
        with pytest.raises(ValueError):validate_claim(v,{**p,key:value},NOW)
    with pytest.raises(ValueError):validate_claim({**v,'expires_at':NOW},p,NOW)
    with pytest.raises(ValueError):validate_claim({**v,'visual_sha256':'b'*64},p,NOW)

def test_recipient_never_uses_mini_openid_or_another_official_app():
    mini=dict(kind='MINI_PROGRAM',app_id='mini',openid='mini-only',verified=True,authorized=True)
    wrong=dict(kind='OFFICIAL_ACCOUNT',app_id='other',openid='other-id',verified=True,authorized=True)
    right=dict(kind='OFFICIAL_ACCOUNT',app_id='approved-service',openid='exact-id',verified=True,authorized=True)
    assert recipient([mini,wrong],'approved-service')=={'channel':'INAPP'}
    assert recipient([mini,wrong,right],'approved-service')=={'channel':'OFFICIAL_ACCOUNT','app_id':'approved-service','openid':'exact-id'}
    assert recipient([{**right,'verified':False}],'approved-service')=={'channel':'INAPP'}
    assert recipient([{**right,'authorized':False}],'approved-service')=={'channel':'INAPP'}

def test_notice_is_aggregate_private_and_beijing_clocked():
    a=version();b={**a,'project':'other','expires_at':a['expires_at']+timedelta(hours=2),'projectName':'DO_NOT_DISCLOSE'}
    result=notice_payload([a,b,{**a,'status':'ACKED'},{**a,'expires_at':NOW}],NOW)
    assert result['count']==2 and result['beijingDate']=='2026-11-30'
    assert 'DO_NOT_DISCLOSE' not in str(result) and 'projectName' not in result
    assert result['earliestDeadline'].endswith('+08:00')
    assert notice_payload([a],NOW+timedelta(minutes=2))['beijingDate']=='2026-12-01'

def test_unknown_after_acceptance_is_never_blindly_retried_across_midnight():
    assert dispatch_outcome(accepted=True,response_received=False)=='UNKNOWN'
    assert not retry_allowed('UNKNOWN',1)
    assert not retry_allowed('DISPATCHING',1)
    assert not retry_allowed('SENT',1)
    assert retry_allowed('FAILED_BEFORE_ACCEPTANCE',1)
    assert not retry_allowed('FAILED_BEFORE_ACCEPTANCE',3)
