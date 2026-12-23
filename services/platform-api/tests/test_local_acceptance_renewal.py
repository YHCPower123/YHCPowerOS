"""Same-subject/same-grant local renewal; fixtures contain no real credentials."""
from datetime import timedelta
import hashlib
import json
import os

import pytest

from yhcpower_platform.acceptance import issuer, runtime_registry
from yhcpower_platform.acceptance.policy import utc_now


@pytest.fixture
def old(tmp_path):
    directory = tmp_path / 'SYNTHETIC-old'
    issuer.issue_bundle(directory, subject_name='SYNTHETIC local renewal', synthetic=True,
                        now=utc_now()-timedelta(days=10))
    return directory / 'local/credential-registry.json'


def test_renewal_issues_only_local_and_keeps_all_existing_grants(old, tmp_path):
    target = tmp_path / 'renewed'
    result = issuer.renew_local_bundle(target, previous_registry=old, user_authorized=True)
    before = json.loads(old.read_bytes())
    after = json.loads((target/'local/credential-registry.json').read_bytes())
    assert result['credentialCount'] == 2
    assert not (target/'staging').exists()
    assert after['subject'] == before['subject']
    assert after['environment'] == 'local'
    for a, b in zip(before['credentials'], after['credentials']):
        assert a['secretHash'] != b['secretHash']
        assert {k:v for k,v in a.items() if k != 'secretHash'} == {k:v for k,v in b.items() if k != 'secretHash'}
    delivery = json.loads((target/'issued-credentials.json').read_bytes())
    assert len(delivery['credentials']) == 2
    assert {c['environment'] for c in delivery['credentials']} == {'local'}


def test_renewal_requires_authorization_and_refuses_staging_or_invalid_previous(old, tmp_path):
    with pytest.raises(ValueError):
        issuer.renew_local_bundle(tmp_path/'not-authorized', previous_registry=old)
    with pytest.raises(Exception):
        issuer.renew_local_bundle(tmp_path/'wrong-env', previous_registry=old.parent.parent/'staging/credential-registry.json', user_authorized=True)
    assert not (tmp_path/'not-authorized').exists()
    assert not (tmp_path/'wrong-env').exists()


def test_role_specific_grants_and_revoked_credential_stay_unchanged(old, tmp_path):
    data = json.loads(old.read_bytes())
    data['credentials'][0]['enabled'] = False
    data['credentials'][1]['featureCodes'].extend(['WEATHER_RESOURCE','LOAD_POLICY','PRODUCT_CATALOG'])
    old.write_text(json.dumps(data), encoding='utf-8')
    target = tmp_path/'asymmetric'
    issuer.renew_local_bundle(target, previous_registry=old, user_authorized=True)
    after = json.loads((target/'local/credential-registry.json').read_bytes())
    assert after['credentials'][0]['enabled'] is False
    assert 'WEATHER_RESOURCE' not in after['credentials'][0]['featureCodes']
    assert after['credentials'][1]['featureCodes'] == data['credentials'][1]['featureCodes']


def test_atomic_local_replacement_retains_original_and_rejects_any_grant_change(old, tmp_path, monkeypatch):
    target = tmp_path/'renewed'
    issuer.renew_local_bundle(target, previous_registry=old, user_authorized=True)
    raw = (target/'local/credential-registry.json').read_bytes()
    live = tmp_path/'runtime'; live.mkdir(); live.chmod(0o700)
    current = live/'credential-registry.json'; current.write_bytes(old.read_bytes()); current.chmod(0o600)
    digest = hashlib.sha256(current.read_bytes()).hexdigest()
    monkeypatch.setattr(os, 'chown', lambda *args: None, raising=False)
    bad = json.loads(raw); bad['credentials'][0]['featureCodes'].append('WEATHER_RESOURCE')
    with pytest.raises(ValueError): runtime_registry.replace_local(live, json.dumps(bad).encode(), digest)
    assert current.read_bytes() == old.read_bytes()
    runtime_registry.replace_local(live, raw, digest)
    assert current.read_bytes() == raw
    assert (live/('previous-'+digest+'.json')).read_bytes() == old.read_bytes()
    with pytest.raises(ValueError): runtime_registry.replace_local(live, raw, digest)


def test_all_writers_share_lock_and_rollback_refuses_foreign_bytes(old, tmp_path, monkeypatch):
    target = tmp_path/'renewed'
    issuer.renew_local_bundle(target, previous_registry=old, user_authorized=True)
    raw = (target/'local/credential-registry.json').read_bytes()
    live = tmp_path/'runtime'; live.mkdir(); live.chmod(0o700)
    current = live/'credential-registry.json'; current.write_bytes(old.read_bytes()); current.chmod(0o600)
    old_sha = hashlib.sha256(current.read_bytes()).hexdigest(); new_sha = hashlib.sha256(raw).hexdigest()
    monkeypatch.setattr(os, 'chown', lambda *args: None, raising=False)
    with issuer.registry_write_lock(current):
        with pytest.raises(FileExistsError): runtime_registry.replace_local(live, raw, old_sha)
        with pytest.raises(FileExistsError): issuer.revoke_credential(current, 'accept-20261003-local-admin')
    runtime_registry.replace_local(live, raw, old_sha)
    with pytest.raises(ValueError): runtime_registry.restore_local(live, old_sha, old_sha)
    runtime_registry.restore_local(live, new_sha, old_sha)
    assert current.read_bytes() == old.read_bytes()


@pytest.mark.skipif(os.name!='posix',reason='Actual Linux volume permission contract')
def test_original_restored_0755_directory_is_preserved_without_weakening_file(old,tmp_path,monkeypatch):
    target=tmp_path/'renewed';issuer.renew_local_bundle(target,previous_registry=old,user_authorized=True)
    live=tmp_path/'runtime';live.mkdir();live.chmod(0o755)
    current=live/'credential-registry.json';current.write_bytes(old.read_bytes());current.chmod(0o600)
    raw=(target/'local/credential-registry.json').read_bytes()
    monkeypatch.setattr(os,'chown',lambda *args:None)
    runtime_registry.replace_local(live,raw,hashlib.sha256(current.read_bytes()).hexdigest())
    assert live.stat().st_mode&0o777==0o755
    assert current.stat().st_mode&0o777==0o600


@pytest.mark.skipif(os.name!='posix',reason='Actual Linux durability contract')
def test_backup_is_durable_before_live_replace_and_sync_failure_preserves_live(old,tmp_path,monkeypatch):
    target=tmp_path/'renewed';issuer.renew_local_bundle(target,previous_registry=old,user_authorized=True)
    live=tmp_path/'runtime';live.mkdir();live.chmod(0o700)
    current=live/'credential-registry.json';current.write_bytes(old.read_bytes());current.chmod(0o600)
    raw=(target/'local/credential-registry.json').read_bytes();before=current.read_bytes();sha=hashlib.sha256(before).hexdigest()
    def fail_sync(directory):
        assert current.read_bytes()==before
        assert (directory/('previous-'+sha+'.json')).read_bytes()==before
        raise OSError('SYNTHETIC durable backup failure')
    monkeypatch.setattr(runtime_registry,'_sync_directory',fail_sync)
    with pytest.raises(OSError):runtime_registry.replace_local(live,raw,sha)
    assert current.read_bytes()==before


@pytest.mark.skipif(os.name!='posix',reason='Actual Linux retry/rollback contract')
def test_failed_rename_retries_with_exact_retained_backup_without_deleting_it(old,tmp_path,monkeypatch):
    target=tmp_path/'renewed';issuer.renew_local_bundle(target,previous_registry=old,user_authorized=True)
    live=tmp_path/'runtime';live.mkdir();live.chmod(0o700)
    current=live/'credential-registry.json';current.write_bytes(old.read_bytes());current.chmod(0o600)
    raw=(target/'local/credential-registry.json').read_bytes();before=current.read_bytes();sha=hashlib.sha256(before).hexdigest()
    original_replace=os.replace
    def fail(*args):raise OSError('SYNTHETIC rename failure')
    monkeypatch.setattr(os,'replace',fail)
    with pytest.raises(OSError):runtime_registry.replace_local(live,raw,sha)
    backup=live/('previous-'+sha+'.json');inode=backup.stat().st_ino
    monkeypatch.setattr(os,'replace',original_replace)
    runtime_registry.replace_local(live,raw,sha)
    assert current.read_bytes()==raw and backup.stat().st_ino==inode
    runtime_registry.restore_local(live,hashlib.sha256(raw).hexdigest(),sha)
    runtime_registry.replace_local(live,raw,sha)
    assert current.read_bytes()==raw and backup.stat().st_ino==inode


@pytest.mark.parametrize('bad', ['subject','enabled','operations','countryCodes','delivery','lifetime'])
def test_replacement_rejects_scope_identity_and_delivery_changes(old, tmp_path, monkeypatch, bad):
    target = tmp_path/'renewed'
    issuer.renew_local_bundle(target, previous_registry=old, user_authorized=True)
    raw = (target/'local/credential-registry.json').read_bytes(); data = json.loads(raw)
    if bad == 'subject': data['subject']['displayName'] = 'Other subject'
    elif bad == 'enabled': data['credentials'][0]['enabled'] = False
    elif bad == 'operations': data['credentials'][0]['operations'].append('DELETE')
    elif bad == 'countryCodes': data['credentials'][0]['countryCodes'] = ['CN']
    elif bad == 'lifetime': data['expiresAt'] = '2099-01-01T00:00:00Z'
    else: data = json.loads((target/'issued-credentials.json').read_bytes())
    live = tmp_path/'runtime'; live.mkdir(); live.chmod(0o700)
    current = live/'credential-registry.json'; current.write_bytes(old.read_bytes()); current.chmod(0o600)
    digest = hashlib.sha256(current.read_bytes()).hexdigest()
    monkeypatch.setattr(os, 'chown', lambda *args: None, raising=False)
    with pytest.raises(Exception): runtime_registry.replace_local(live, json.dumps(data).encode(), digest)
    assert current.read_bytes() == old.read_bytes()
