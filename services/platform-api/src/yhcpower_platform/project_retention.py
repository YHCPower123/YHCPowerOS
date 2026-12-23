"""Temporary relay policy. Server-owned records; no sender or deletion side effects."""
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import re

BJT=ZoneInfo('Asia/Shanghai')
SHA=re.compile(r'[a-f0-9]{64}')

def aware(value):
    if not isinstance(value,datetime) or value.tzinfo is None or value.utcoffset() is None:
        raise ValueError('TEMPORARY_SERVER_CLOCK_REQUIRED')
    return value.astimezone(timezone.utc)

def deadline(created_at,days=15):
    return aware(created_at)+timedelta(days=days)

def validate_claim(version,proof,now):
    if version['status'] not in ('ACTIVE','ACKED') or aware(now)>=aware(version['expires_at']):
        raise ValueError('TEMPORARY_VERSION_NOT_CLAIMABLE')
    for key in ('owner','project','version','sha256','visual_sha256'):
        if proof.get(key)!=version.get(key):raise ValueError('TEMPORARY_SAVED_VERSION_CHANGED')
    if not SHA.fullmatch(proof.get('reopened_sha256','')) or proof['reopened_sha256']!=version['sha256']:
        raise ValueError('TEMPORARY_REOPEN_VERIFICATION_REQUIRED')

def recipient(bindings,sending_app_id):
    matches=[row for row in bindings if sending_app_id and row.get('kind')=='OFFICIAL_ACCOUNT'
        and row.get('app_id')==sending_app_id and row.get('verified') is True
        and row.get('authorized') is True and row.get('openid')]
    # Conflicting bindings require operator resolution; never guess an identity.
    if len(matches)!=1:return {'channel':'INAPP'}
    return {'channel':'OFFICIAL_ACCOUNT','app_id':sending_app_id,'openid':matches[0]['openid']}

def notice_payload(versions,now,*,days_before=3):
    now=aware(now)
    if type(days_before) is not int or not 1<=days_before<=7:raise ValueError('TEMPORARY_MESSAGE_RULE_INVALID')
    active=[row for row in versions if row['status']=='ACTIVE' and now<aware(row['expires_at'])<=now+timedelta(days=days_before)]
    if not active:return None
    return {'count':len(active),'earliestDeadline':min(aware(row['expires_at']) for row in active).astimezone(BJT).isoformat(),
        'beijingDate':now.astimezone(BJT).date().isoformat(),'saveInstruction':'桌面端 → 项目库 → 领取并保存到本机'}

def dispatch_outcome(*,accepted,response_received):
    if not response_received:return 'UNKNOWN'
    return 'SENT' if accepted is True else 'FAILED_BEFORE_ACCEPTANCE' if accepted is False else 'UNKNOWN'

def retry_allowed(state,attempts):
    return state=='FAILED_BEFORE_ACCEPTANCE' and type(attempts) is int and 0<attempts<3
