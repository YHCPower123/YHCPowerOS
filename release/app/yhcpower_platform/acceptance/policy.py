"""Internal fixed profiles shared by issuer, adapter and deployment verification."""
from dataclasses import dataclass
from datetime import datetime, timezone
from types import MappingProxyType
from ..catalog_access import WEATHER_FEATURE_CODE, LOAD_FEATURE_CODE, PRODUCT_FEATURE_CODE

MODE = 'LOOPBACK_ACCEPTANCE'
COOKIE = '__Host-yhcpower-session'
COUNTRIES = ('CN', 'VN')
FEATURES = ('GEO_GRID', 'TOU_PERIOD', 'PROXY_TARIFF', 'RETAIL_TOU_TARIFF')
OPERATIONS = {'ADMIN': ('READ', 'MAINTAIN'), 'DESKTOP': ('READ', 'MANIFEST', 'CHUNK')}


@dataclass(frozen=True)
class Profile:
    environment: str
    platform_environment: str
    origin: str
    proxy_peer: str
    api_address: str
    subnet: str
    namespace: str | None = None

    @property
    def key(self) -> str:
        return self.namespace or self.environment

    @property
    def cookie_name(self) -> str:
        return '__Host-yhcpower-knowledge-local-session' if self.key == 'local-knowledge' else COOKIE

    @property
    def registry_volume(self) -> str:
        return 'yhcpower-knowledge-local-registry' if self.key == 'local-knowledge' else f'yhcpower-acceptance-{self.key}-registry'

    def client_id(self, purpose: str) -> str:
        return f'{purpose.lower()}-{self.key}-acceptance'

    def credential_id(self, purpose: str) -> str:
        # Stable public identifiers, NOT credential material or an issuance date.
        return f'accept-20261003-{self.key}-{purpose.lower()}'


PROFILES = MappingProxyType({
    'local': Profile('local', 'dev', 'http://127.0.0.1:18205', '172.30.182.2', '172.30.182.3', '172.30.182.0/28'),
    'staging': Profile('staging', 'staging', 'http://localhost:18302', '172.30.183.2', '172.30.183.3', '172.30.183.0/28'),
    'local-knowledge': Profile('local', 'dev', 'http://127.0.0.1:18458', '172.30.184.2', '172.30.184.3', '172.30.184.0/28', 'local-knowledge'),
})


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def stamp(value: datetime) -> str:
    if value.tzinfo is None:
        raise ValueError('Timezone-aware issuance time required')
    return value.astimezone(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def parse_stamp(value: str) -> datetime:
    if not isinstance(value, str) or not value.endswith('Z'):
        raise ValueError('UTC timestamp required')
    return datetime.fromisoformat(value.replace('Z', '+00:00'))


def registry_features_allowed(environment: str, purpose: str, feature_codes) -> bool:
    """Original defaults stay unchanged; LOAD_POLICY requires explicit opt-in.

    LOAD_POLICY supports GLOBAL READ/MAINTAIN in both fixed profiles.
    WEATHER_RESOURCE is an explicit opt-in; staging permits READ only.
    """
    profiles = [list(FEATURES)]
    if purpose in ("ADMIN", "DESKTOP"):
        profiles.append([*FEATURES, LOAD_FEATURE_CODE])
        if environment in ("local", "staging"):
            profiles.extend(([*FEATURES, WEATHER_FEATURE_CODE], [*FEATURES, WEATHER_FEATURE_CODE, LOAD_FEATURE_CODE]))
        # Additive, explicit opt-in; existing issued profiles are not invalidated.
        profiles += [[*profile, "REALTIME_TARIFF"] for profile in profiles]
        profiles += [[*profile, PRODUCT_FEATURE_CODE] for profile in profiles]
    return feature_codes in profiles
