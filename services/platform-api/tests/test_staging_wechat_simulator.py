from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from yhcpower_platform.acceptance.local_product import LocalProductAccess, RESUME
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings


@pytest.mark.parametrize('enabled', [False, True])
def test_staging_simulator_routes_require_explicit_opt_in(enabled, tmp_path):
    settings = Settings(
        environment='staging',
        acceptance_profile='staging',
        acceptance_registry_file=tmp_path / 'registry.json',
        version_manifest_path=tmp_path / 'version.json',
        database_url='postgresql://fixture@127.0.0.1/fixture',
        staging_wechat_simulator=enabled,
    )
    paths = set(create_app(settings=settings).openapi()['paths'])
    assert (RESUME in paths) is enabled
    assert ('/api/v2/account/wechat-demo/start' in paths) is enabled


@pytest.mark.parametrize('environment,profile,database', [
    ('production', None, 'postgresql://fixture@127.0.0.1/fixture'),
    ('dev', 'local', 'postgresql://fixture@127.0.0.1/fixture'),
    ('staging', 'staging', None),
])
def test_staging_simulator_cannot_be_enabled_outside_staging(environment, profile, database, tmp_path):
    with pytest.raises(ValidationError, match='staging WeChat simulator'):
        Settings(
            environment=environment,
            acceptance_profile=profile,
            acceptance_registry_file=tmp_path / 'registry.json' if profile else None,
            version_manifest_path=tmp_path / 'version.json',
            database_url=database,
            staging_wechat_simulator=True,
        )


def test_simulator_receipt_uses_the_current_acceptance_profile():
    staging = SimpleNamespace(profile=SimpleNamespace(environment='staging'))
    local = SimpleNamespace(profile=SimpleNamespace(environment='local'))
    with pytest.raises(ValueError, match='enabled acceptance profile'):
        LocalProductAccess(staging, 'fixture')
    assert LocalProductAccess(staging, 'fixture', allow_staging=True).credential == 'staging-wechat-desktop-session'
    assert LocalProductAccess(local, 'fixture').credential == 'local-wechat-desktop-session'
