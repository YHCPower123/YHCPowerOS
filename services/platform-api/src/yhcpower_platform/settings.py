from __future__ import annotations

import json
import os
import re
import stat
from pathlib import Path
from typing import Literal, Mapping

from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator


Environment = Literal["dev", "staging", "production"]
LOCAL_WECHAT_CREDENTIALS_FILE = Path("/run/yhcpower/knowledge-wechat/credentials.json")


def _local_wechat_credentials() -> tuple[str | None, str | None]:
    if os.name != "posix":
        return None, None
    try:
        fd = os.open(LOCAL_WECHAT_CREDENTIALS_FILE, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as handle:
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600:
                return None, None
            body = handle.read(1025)
        if len(body) <= 1024:
            payload = json.loads(body)
            if isinstance(payload, dict) and set(payload) == {"appId", "appSecret"}:
                app_id, secret = payload["appId"], payload["appSecret"]
                if (isinstance(app_id, str) and re.fullmatch(r"wx[0-9a-fA-F]{16}", app_id)
                        and isinstance(secret, str) and re.fullmatch(r"[0-9a-zA-Z]{32}", secret)):
                    return app_id, secret
    except (OSError, ValueError):
        pass
    return None, None


class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    environment: Environment
    version_manifest_path: Path
    database_url: SecretStr | None = None
    local_delete_admin_secret_file: Path | None = None
    local_delete_database_url: SecretStr | None = None
    catalog_artifact_dir: Path | None = None
    weather_object_manifest_path: Path | None = None
    weather_object_manifest_sha256: str | None = None
    weather_object_origin: str | None = None
    cloud_project_dir: Path | None = None
    acceptance_profile: Literal['local', 'staging', 'local-knowledge'] | None = None
    acceptance_registry_file: Path | None = None
    staging_wechat_simulator: bool = False
    staging_wechat_official: bool = False
    product_wechat_official: bool = False
    production_catalog_distribution: bool = False
    wechat_login_origin: str | None = None
    product_web_origin: str | None = None
    # Built browser edition of the desktop frontend. Without it the site keeps its embedded workspace page.
    product_web_client_dir: Path | None = None
    platform_admin_origin: str | None = None
    platform_admin_wechat_file: Path | None = None
    wechat_login_credentials_dir: Path | None = None
    voice_asr_credential_file: Path | None = None
    wechat_app_id: str | None = None
    wechat_app_secret: SecretStr | None = None
    database_connect_timeout_seconds: float = Field(default=2.0, gt=0)

    @model_validator(mode='after')
    def bounded_acceptance_profile(self):
        object_values = (self.weather_object_manifest_path, self.weather_object_manifest_sha256, self.weather_object_origin)
        if any(value is not None for value in object_values):
            if (not all(value is not None for value in object_values) or self.catalog_artifact_dir is None
                    or not self.weather_object_manifest_path.is_absolute()
                    or not re.fullmatch(r"[0-9a-f]{64}", self.weather_object_manifest_sha256)):
                raise ValueError("Weather object delivery requires an absolute manifest, SHA-256, origin and artifact cache")
            from .weather_resource.object_delivery import validate_origin
            validate_origin(self.weather_object_origin, allow_loopback_http=self.environment == "dev")
        if (self.acceptance_profile is None) != (self.acceptance_registry_file is None):
            raise ValueError('Acceptance profile and registry must be configured together')
        if self.acceptance_profile is not None:
            expected = 'dev' if self.acceptance_profile in ('local', 'local-knowledge') else 'staging'
            if self.environment != expected:
                raise ValueError('Acceptance profile forbidden in this environment')
        if self.staging_wechat_simulator and (
            self.environment != 'staging' or self.acceptance_profile != 'staging' or self.database_url is None
        ):
            raise ValueError('The staging WeChat simulator requires a staging acceptance database')
        if self.staging_wechat_official and not self.staging_wechat_simulator:
            raise ValueError('Official WeChat staging login requires a staging acceptance database')
        if self.product_wechat_official and (
            self.environment not in ('staging', 'production') or self.acceptance_profile is not None
            or self.database_url is None or not self.wechat_login_origin or self.wechat_login_credentials_dir is None
        ):
            raise ValueError('Product WeChat login requires an HTTPS origin, dedicated credential directory and database')
        if self.product_web_client_dir is not None and (
            self.product_web_origin is None or not self.product_web_client_dir.is_absolute()
            or not (self.product_web_client_dir / "index.html").is_file()
        ):
            raise ValueError("The web client needs a web origin and an absolute build directory with index.html")
        if self.product_web_origin is not None:
            local = re.fullmatch(r"https://localhost:([1-9][0-9]{3,4})", self.product_web_origin)
            local_web = (self.environment == "dev" and local is not None
                         and 1024 <= int(local[1]) <= 65535 and self.acceptance_profile is None)
            official_web = self.product_wechat_official and (
                self.environment == "production" and self.product_web_origin == "https://yhcpower.com"
                or self.environment == "staging" and self.product_web_origin == self.wechat_login_origin
                == "https://staging.example.com")
            if self.database_url is None or not (local_web or official_web):
                raise ValueError("Web login requires an isolated localhost HTTPS dev origin or the official website")
        if self.production_catalog_distribution and (
            self.environment != 'production' or not self.product_wechat_official
            or self.catalog_artifact_dir is None or not self.catalog_artifact_dir.is_absolute()
        ):
            raise ValueError('Production catalog distribution requires product login and an absolute artifact directory')
        if self.wechat_login_origin and not re.fullmatch(
            r'https://[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+',
            self.wechat_login_origin,
        ):
            raise ValueError('WeChat login origin must be an HTTPS hostname without a path or port')
        if self.wechat_login_credentials_dir is not None and not self.wechat_login_credentials_dir.is_absolute():
            raise ValueError('WeChat login credential directory must be absolute')
        if self.voice_asr_credential_file is not None and not self.voice_asr_credential_file.is_absolute():
            raise ValueError('The voice credential file must be absolute')
        if self.platform_admin_origin is not None or self.platform_admin_wechat_file is not None:
            origin = re.fullmatch(rf"http://admin-{self.environment}\.yhcpower\.localhost:([1-9][0-9]{{3,4}})",
                                  self.platform_admin_origin or "")
            admin_origin_allowed = (origin is not None and 1024 <= int(origin[1]) <= 65535
                                    or self.environment == "production"
                                    and self.platform_admin_origin == "https://admin.example.com"
                                    or self.environment == "staging"
                                    and self.platform_admin_origin == self.wechat_login_origin
                                    == "https://staging.example.com")
            if not (admin_origin_allowed and self.product_wechat_official
                    and self.platform_admin_wechat_file is not None and self.platform_admin_wechat_file.is_absolute()):
                raise ValueError("Platform Admin requires product mode, an approved origin and an absolute WeChat identity path")
        return self

    @classmethod
    def from_environment(cls, environment: Mapping[str, str] | None = None) -> "Settings":
        values = os.environ if environment is None else environment
        deployment_environment = values.get("YHCPOWER_ENVIRONMENT")
        manifest_path = values.get("YHCPOWER_VERSION_MANIFEST")
        if deployment_environment is None or manifest_path is None:
            raise RuntimeError("required platform API deployment configuration is missing")

        database_url = values.get("DATABASE_URL")
        timeout = values.get("YHCPOWER_DATABASE_CONNECT_TIMEOUT_SECONDS", "2.0")
        wechat_app_id = values.get("YHCPOWER_KNOWLEDGE_WECHAT_APP_ID")
        wechat_app_secret = values.get("YHCPOWER_KNOWLEDGE_WECHAT_APP_SECRET")
        if (deployment_environment == "dev" and values.get("YHCPOWER_ACCEPTANCE_PROFILE") == "local"
                and not wechat_app_id and not wechat_app_secret):
            wechat_app_id, wechat_app_secret = _local_wechat_credentials()
        return cls(
            environment=deployment_environment,
            version_manifest_path=Path(manifest_path),
            database_url=SecretStr(database_url) if database_url else None,
            local_delete_admin_secret_file=(Path(values["YHCPOWER_LOCAL_DELETE_ADMIN_SECRET_FILE"])
                                            if values.get("YHCPOWER_LOCAL_DELETE_ADMIN_SECRET_FILE") else None),
            local_delete_database_url=(SecretStr(values["YHCPOWER_LOCAL_DELETE_DATABASE_URL"])
                                       if values.get("YHCPOWER_LOCAL_DELETE_DATABASE_URL") else None),
            catalog_artifact_dir=(Path(values["YHCPOWER_CATALOG_ARTIFACT_DIR"])
                                  if values.get("YHCPOWER_CATALOG_ARTIFACT_DIR") else None),
            weather_object_manifest_path=(Path(values["YHCPOWER_WEATHER_OBJECT_MANIFEST"])
                                          if values.get("YHCPOWER_WEATHER_OBJECT_MANIFEST") else None),
            weather_object_manifest_sha256=values.get("YHCPOWER_WEATHER_OBJECT_MANIFEST_SHA256"),
            weather_object_origin=values.get("YHCPOWER_WEATHER_OBJECT_ORIGIN"),
            cloud_project_dir=(Path(values["YHCPOWER_CLOUD_PROJECT_DIR"])
                               if values.get("YHCPOWER_CLOUD_PROJECT_DIR") else None),
            acceptance_profile=values.get('YHCPOWER_ACCEPTANCE_PROFILE'),
            staging_wechat_simulator=values.get('YHCPOWER_STAGING_WECHAT_SIMULATOR', 'false'),
            staging_wechat_official=values.get('YHCPOWER_STAGING_WECHAT_OFFICIAL', 'false'),
            product_wechat_official=values.get('YHCPOWER_PRODUCT_WECHAT_OFFICIAL', 'false'),
            production_catalog_distribution=values.get('YHCPOWER_PRODUCTION_CATALOG_DISTRIBUTION', 'false'),
            acceptance_registry_file=(Path(values['YHCPOWER_ACCEPTANCE_REGISTRY_FILE'])
                                      if values.get('YHCPOWER_ACCEPTANCE_REGISTRY_FILE') else None),
            wechat_login_origin=values.get('YHCPOWER_WECHAT_LOGIN_ORIGIN'),
            product_web_origin=values.get('YHCPOWER_PRODUCT_WEB_ORIGIN'),
            product_web_client_dir=(Path(values['YHCPOWER_PRODUCT_WEB_CLIENT_DIR'])
                                    if values.get('YHCPOWER_PRODUCT_WEB_CLIENT_DIR') else None),
            platform_admin_origin=values.get('YHCPOWER_PLATFORM_ADMIN_ORIGIN'),
            platform_admin_wechat_file=(Path(values['YHCPOWER_PLATFORM_ADMIN_WECHAT_FILE'])
                                        if values.get('YHCPOWER_PLATFORM_ADMIN_WECHAT_FILE') else None),
            wechat_login_credentials_dir=values.get('YHCPOWER_WECHAT_LOGIN_CREDENTIALS_DIR'),
            voice_asr_credential_file=(Path(values['YHCPOWER_VOICE_ASR_CREDENTIAL_FILE'])
                                       if values.get('YHCPOWER_VOICE_ASR_CREDENTIAL_FILE') else None),
            wechat_app_id=wechat_app_id,
            wechat_app_secret=SecretStr(wechat_app_secret) if wechat_app_secret else None,
            database_connect_timeout_seconds=timeout,
        )
