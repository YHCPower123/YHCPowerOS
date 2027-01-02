from __future__ import annotations
from .database import connect as pooled_connect

from collections.abc import Awaitable, Callable
from functools import partial
import asyncio
import inspect
import logging
import os

import asyncpg
from fastapi import FastAPI, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, ValidationError

from .settings import Environment, Settings
from .consumption_billing import CONSUMPTION_PATH, PostgresBillingRepository, create_billing_router
from .catalog_access import AccessProvider, CatalogAccessGate
from .versioning import VersionResponse, load_version_response
from .catalog_runtime.models import CatalogRuntimeError
from .catalog_runtime.repository import CatalogRepository, PostgresCatalogRepository, UnavailableCatalogRepository
from .catalog_runtime.routes import catalog_request_validation_error_handler, catalog_runtime_error_handler, create_catalog_router
from .catalog_runtime.service import CatalogService
from .catalog_runtime.v22_review import V22TariffRevisionService, create_v22_tariff_revision_router
from .catalog_runtime.local_delete_auth import LocalCatalogDeleteGate
from .catalog_import.repository import (
    CatalogImportRepository,
    PostgresCatalogImportRepository,
    UnavailableCatalogImportRepository,
)
from .catalog_import.routes import create_catalog_import_router
from .catalog_import.residential import ResidentialImportService
from .catalog_import.residential_routes import create_residential_import_router
from .catalog_import.service import CatalogImportService
from .catalog_import.ui_snapshot import CatalogUiSnapshotCache
from .catalog_import.tariff_v5_decisions import V5TariffDecisionService, create_v5_tariff_decision_router
from .catalog_distribution.artifacts import ArtifactStore
from .catalog_distribution.cli import auto_build_loop
from .catalog_distribution.routes import RevisionProvider, create_distribution_router
from .request_guard import request_address


DatabaseProbe = Callable[[], Awaitable[None]]


class LiveResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: str
    service: str
    environment: Environment


class ReadyResponse(LiveResponse):
    database: str


async def probe_database(settings: Settings) -> None:
    if settings.database_url is None:
        raise RuntimeError("database is not configured")

    connection = await asyncpg.connect(
        settings.database_url.get_secret_value(),
        timeout=settings.database_connect_timeout_seconds,
    )
    try:
        await connection.fetchval("SELECT 1")
    finally:
        await connection.close()


def create_app(
    *,
    settings: Settings | None = None,
    database_probe: DatabaseProbe | None = None,
    catalog_repository: CatalogRepository | None = None,
    catalog_import_repository: CatalogImportRepository | None = None,
    catalog_ui_snapshot_cache: CatalogUiSnapshotCache | None = None,
    catalog_data_store: ArtifactStore | None = None,
    catalog_data_revision: RevisionProvider | None = None,
    catalog_access_provider: AccessProvider | None = None,
    catalog_access_test_mode: bool = False,
    acceptance_clock: Callable | None = None,
    weather_repository=None,
    weather_artifact_store=None,
    load_policy_repository=None,
    personal_load_repository=None,
    system_settings_repository=None,
    platform_contact_repository=None,
    home_info_repository=None,
    login_announcement_repository=None,
    download_settings_repository=None,
    update_notice_repository=None,
    voice=None,
    knowledge_repository=None,
    trial_provider=None,
    storage_threshold_repository=None,
    simulation_preview_defaults_repository=None,
    product_repository=None,
    account_service=None,
    web_scan_provider=None,
    web_mini_exchange=None,
    private_product_repository=None,
    private_scene_repository=None,
    scene_methods_repository=None,
    scene_preview_service=None,
    wind_parameters_repository=None,
    simulation_presets_repository=None,
    data_recognition_repository=None,
    financial_capability_repository=None,
    proposal_catalog_repository=None,
    calculation_rule_repository=None,
    publication_repository=None,
    data_import_service=None,
) -> FastAPI:
    resolved_settings = settings or Settings.from_environment()
    # Extra processes that only answer read requests leave the timed jobs to the main one.
    import os as _os
    background_tasks = _os.environ.get("YHCPOWER_BACKGROUND_TASKS", "1") != "0"
    from .knowledge.trial import TrialKnowledgeRights, TrialLogin, TrialRepository, TrialWebLogin, trial_scope
    trial = None
    scope = trial_scope(resolved_settings)
    if scope:
        if (knowledge_repository is not None or account_service is not None or catalog_access_test_mode
                or catalog_access_provider is not None or web_scan_provider is not None or web_mini_exchange is not None):
            raise ValueError("Trial must use the configured product repositories and authentication")
        trial = TrialRepository(resolved_settings.database_url.get_secret_value(), scope, trial_provider,
                                local=resolved_settings.environment == "dev")
        knowledge_repository = trial
    elif trial_provider is not None:
        raise ValueError("An isolated trial is required")
    resolved_probe = database_probe or partial(probe_database, resolved_settings)
    app = FastAPI(title="YHCPowerOS Platform API")
    from .database import close_pools

    @app.on_event("shutdown")
    async def close_database_connections() -> None:
        await close_pools()
    # Only the approved PV vertical slice is composed. Storage and its LOAD
    # replacement remain paused; enabling PV must not activate them implicitly.
    scene_calculation_enabled = False
    pv_preview_enabled = True
    from .acceptance.routes import create_acceptance_router
    from .acceptance.service import AcceptanceAccess, PREFIX
    from .identity_oem.account_routes import is_account_consumer_request
    local_wechat_demo = (resolved_settings.environment == 'dev'
                         and resolved_settings.acceptance_profile in ('local', 'local-knowledge')
                         and resolved_settings.database_url is not None)
    wechat_demo_enabled = local_wechat_demo or resolved_settings.staging_wechat_simulator
    if wechat_demo_enabled:
        from .identity_oem.wechat_demo_routes import demo_consumer
    from .identity_oem.account_repository import PostgresAccountRepository
    from .identity_oem.account_service import AccountService, UnavailableAccountService
    account_service = account_service if account_service is not None else (
        AccountService(PostgresAccountRepository(resolved_settings.database_url.get_secret_value()))
        if resolved_settings.database_url is not None else UnavailableAccountService())
    admin_access = None
    official = None
    funds_enabled = resolved_settings.environment == "dev" and os.environ.get("YHCPOWER_ENABLE_ACCOUNT_FUNDS") == "1"
    wechat_wallet_recharge_enabled = (
        resolved_settings.environment in ("staging", "production")
        and os.environ.get("YHCPOWER_ENABLE_WECHAT_WALLET_RECHARGE") == "1"
    )
    invite_root = None
    product_access = None
    from .admin_staff.policy import admin_path
    from .admin_staff.repository import PostgresStaffRepository
    from .admin_staff.routes import admit, create_admin_staff_router, recorded
    staff_repository = (PostgresStaffRepository(resolved_settings.database_url.get_secret_value())
                        if resolved_settings.database_url is not None else None)
    if staff_repository is not None:
        app.include_router(create_admin_staff_router(staff_repository))
    from .system_update import create_system_update_router
    app.include_router(create_system_update_router(os.environ.get("YHCPOWER_UPDATER_DIR")))
    from .client_programs import DesktopPackages, create_client_download_router, create_client_programs_router
    from .download_limits import DownloadLimits
    desktop_packages = DesktopPackages(os.environ.get("YHCPOWER_DESKTOP_DIR"))
    app.include_router(create_client_download_router(desktop_packages))
    from .site_config_routes import create_site_config_router, create_verification_router
    app.include_router(create_site_config_router())
    app.include_router(create_verification_router())
    if resolved_settings.database_url is not None:
        from .data_supply import include as include_data_supply
        include_data_supply(app, resolved_settings.database_url.get_secret_value())
        from .settlement import include as include_settlement
        include_settlement(app, resolved_settings.database_url.get_secret_value())
    from .publication.routes import create_publication_router
    from .publication.service import PostgresPublicationRepository, PublicationService
    if publication_repository is None and resolved_settings.database_url is not None:
        publication_repository = PostgresPublicationRepository(resolved_settings.database_url.get_secret_value())
    if publication_repository is not None:
        app.include_router(create_publication_router(PublicationService(publication_repository)))
    if hasattr(catalog_access_provider, "admin_person"):
        # An injected admin adapter names the person itself; roles and the log work as in production.
        admin_adapter = catalog_access_provider

        @app.middleware("http")
        async def adapter_admin_boundary(request, call_next):
            if admin_path(request.url.path) is None:
                return await call_next(request)
            try:
                admit(request, await admin_adapter.admin_person(request))
            except HTTPException as error:
                return JSONResponse(status_code=error.status_code, content={"detail": error.detail})
            return await recorded(request, call_next, staff_repository)
    if resolved_settings.staging_wechat_official or resolved_settings.product_wechat_official:
        from .identity_oem.aliyun_sms import AliyunSms
        from .identity_oem.staging_wechat_login import ORIGIN, PREFIX, StagingWechatLogin, StagingWechatLoginRepository
        from .identity_oem.wechat_identity import STAGING_WECHAT_CREDENTIALS_DIR, WechatIdentityClient, load_platform_admin_wechat
        from .identity_oem.staging_wechat_routes import create_staging_wechat_router
        credentials_dir = resolved_settings.wechat_login_credentials_dir or STAGING_WECHAT_CREDENTIALS_DIR
        mini_release = resolved_settings.environment == "production"
        mini_product = os.environ.get("YHCPOWER_PRODUCTION_MINI_PRODUCT" if mini_release else "YHCPOWER_STAGING_MINI_PRODUCT") == "1"
        if mini_product and (trial or not resolved_settings.product_wechat_official
                             or resolved_settings.product_web_origin is None
                             or not mini_release and resolved_settings.product_web_origin != ORIGIN):
            raise ValueError("Mini-program login requires the product login and its own workspace")
        # Until WeChat has approved the first released mini program, a new production site hands out codes for the
        # trial version: the owner and the trial members can sign in. Remove the setting on the day of the release.
        mini_version = "release" if mini_release and os.environ.get("YHCPOWER_MINI_TRIAL_CODES") != "1" else "trial"
        official = StagingWechatLogin(
            mini_product=mini_product, mini_release=mini_release,
            link_codes=mini_version == "release" and os.environ.get("YHCPOWER_LOGIN_LINK") == "1",
            repository=StagingWechatLoginRepository(resolved_settings.database_url.get_secret_value()),
            identity=WechatIdentityClient.from_staging_credentials(
                credentials_dir, mini_version=mini_version),
            sms=AliyunSms(directory=credentials_dir),
            origin=resolved_settings.wechat_login_origin or ORIGIN,
            admin_identity=(load_platform_admin_wechat(resolved_settings.platform_admin_wechat_file)
                            # A site that was set up without WeChat has no such file; its owner signs in with a password.
                            if resolved_settings.platform_admin_wechat_file and os.path.lexists(resolved_settings.platform_admin_wechat_file) else None),
        )
        # The admin site shares the address of the website, so its scans need paths of their own.
        shared_admin = (resolved_settings.platform_admin_origin is not None
                        and resolved_settings.platform_admin_origin == resolved_settings.wechat_login_origin)
        def promotion_guard(request):
            from .identity_oem.account_service import AccountError
            from .identity_oem.wechat_demo import DemoError
            try:
                account_service.throttle("product-invite:" + request_address(request))
            except AccountError as error:
                raise DemoError(error.status, error.code) from None

        if funds_enabled or resolved_settings.product_wechat_official:
            invite_root = official.origin + PREFIX + "/invite"
        app.include_router(create_staging_wechat_router(
            official, production=resolved_settings.environment == "production", separate_admin=shared_admin,
            promotion_guard=promotion_guard if invite_root else None,
        ))
        if shared_admin:
            app.include_router(create_staging_wechat_router(official, admin_only=True))
        if background_tasks and resolved_settings.product_wechat_official:
            from .site_identity import register_app_ids

            @app.on_event("startup")
            async def register_site_identity():
                try:
                    await register_app_ids(resolved_settings.database_url.get_secret_value())
                except (asyncpg.PostgresError, OSError, TimeoutError):
                    logging.getLogger(__name__).error("The WeChat app ids could not be registered; sign-in keeps the earlier ones")
        if resolved_settings.product_wechat_official:
            from .identity_oem.service_account_welcome import create_service_account_welcome_router
            app.include_router(create_service_account_welcome_router(
                credentials_dir, resolved_settings.database_url.get_secret_value(), resolved_settings.product_web_origin or official.origin))
            from .identity_oem.product_wechat_access import ProductWechatAccess
            if catalog_access_provider is not None or catalog_access_test_mode:
                raise ValueError('Product WeChat authentication requires the product catalog access provider')
            product_access = ProductWechatAccess(
                TrialLogin(official, account_service, trial) if trial else official,
                resolved_settings.environment, resolved_settings.product_web_origin or official.origin,
            )
            catalog_access_provider = product_access

            if resolved_settings.platform_admin_origin is not None:
                from .identity_oem.admin_password import AdminPassword
                from .identity_oem.platform_admin_access import PlatformAdminAccess
                admin_access = PlatformAdminAccess(account_service, official, resolved_settings.environment,
                                                  resolved_settings.platform_admin_origin, separate_mobile=shared_admin, staff=staff_repository,
                                                  password=AdminPassword(resolved_settings.database_url.get_secret_value(), os.environ.get("YHCPOWER_SETUP_CODE_FILE")))
                official.admin_staff = staff_repository.member
                app.include_router(admin_access.router())

                async def select_product_or_admin(request):
                    provider = admin_access if admin_access.claims(request) else product_access
                    return await provider(request)
                catalog_access_provider = select_product_or_admin

            @app.middleware("http")
            async def platform_admin_boundary(request, call_next):
                pathname = request.url.path
                path = pathname.split("/")
                public_admin_host = (
                    admin_access is not None and admin_access.origin.startswith("https://")
                    and request.headers.get("host") == admin_access.host
                )
                # Only the staging meter reader has a device principal. Serve the
                # projection directly, never creating or forwarding an admin session.
                if (public_admin_host and resolved_settings.environment == 'staging'
                        and request.method == 'GET' and pathname == '/api/v2/system/factory-meter-readings'
                        and hasattr(request.app.state, 'factory_readings')):
                    try:
                        return await request.app.state.factory_readings(request)
                    except HTTPException as error:
                        return JSONResponse(status_code=error.status_code, content={'detail': 'DEVICE_READ_DENIED'},
                                            headers={'Cache-Control':'no-store'})
                protected_admin_api = public_admin_host and pathname.startswith("/api/") and not (
                    pathname == "/api/v1/acceptance/entry" or pathname.startswith("/api/v2/admin-access/")
                )
                if not protected_admin_api and (path[:2] != ["", "api"] or len(path) < 4 or path[3] != "admin"):
                    return await call_next(request)
                try:
                    if admin_access is None:
                        raise HTTPException(404, "ADMIN_NOT_CONFIGURED")
                    await admin_access.authenticate(request)
                    response = await recorded(request, call_next, staff_repository)
                except HTTPException as error:
                    response = JSONResponse(status_code=error.status_code, content={"detail": error.detail})
                response.headers["Cache-Control"] = "no-store"
                return response

    def enforce_product_scope(request, *scope):
        if admin_access is None or not admin_access.claims(request):
            product_access.enforce_scope(request, *scope)
    local_product_access = None
    acceptance = None
    if resolved_settings.acceptance_profile is not None:
        if catalog_access_provider is not None or catalog_access_test_mode:
            raise ValueError('Acceptance cannot be combined with another authentication provider')
        kwargs = {'clock': acceptance_clock} if acceptance_clock is not None else {}
        acceptance = AcceptanceAccess(resolved_settings.acceptance_profile,
            resolved_settings.acceptance_registry_file, **kwargs)
        catalog_access_provider = acceptance
        if wechat_demo_enabled:
            from .acceptance.local_product import LocalProductAccess, REMEMBERED, RESUME
            local_product_access = LocalProductAccess(acceptance, resolved_settings.database_url.get_secret_value(),
                                                       allow_staging=resolved_settings.staging_wechat_simulator,
                                                       official=official)
            app.include_router(local_product_access.router())

        @app.middleware('http')
        async def acceptance_boundary(request, call_next):
            knowledge_cover = (request.method == 'GET' and (
                request.url.path.startswith('/knowledge-v2/assets/covers/')
                or request.url.path.startswith('/knowledge-v2/demos/')
                or request.url.path in ('/knowledge-v2/runtime/runtime.js','/knowledge-v2/runtime/runtime.css')))
            if not request.url.path.startswith('/api/') and not knowledge_cover:
                return await call_next(request)
            try:
                acceptance.network(request)
                account_request = (is_account_consumer_request(request, local_checkout=local_wechat_demo)
                                   or (wechat_demo_enabled and demo_consumer(request))
                                   or request.url.path == CONSUMPTION_PATH and request.method == 'GET'
                                   or local_product_access is not None and (
                                       (request.method, request.url.path) in (('POST', RESUME), ('GET', REMEMBERED))))
                if account_request:
                    origin=request.headers.get('origin')
                    if origin is not None and origin!=acceptance.profile.origin:
                        raise HTTPException(403,detail='ACCOUNT_ORIGIN_REJECTED')
                if knowledge_cover:
                    # The existing media route still decides public versus readable content.
                    # Bind a normal local product session exactly as for knowledge JSON.
                    if local_product_access is not None:
                        await local_product_access.bind_directory(request)
                elif not (account_request or request.url.path == PREFIX + '/entry' and request.method == 'GET'
                          or request.url.path == PREFIX + '/session' and request.method == 'POST'):
                    if local_product_access is not None:
                        await local_product_access.bind_directory(request)
                    acceptance.guard_path(request)
                response = await call_next(request)
            except HTTPException as error:
                response = JSONResponse(status_code=error.status_code, content={'detail': error.detail})
            verified = getattr(request.state, 'acceptance_verified', None)
            route = request.scope.get('route')
            acceptance.audit('REQUEST', verified[2] if verified else None, verified[1] if verified else None,
                             method=request.method, route=getattr(route, 'path', 'UNMATCHED'), status=response.status_code,
                             scopes=sorted(getattr(request.state, 'acceptance_scopes', set())))
            response.headers['Cache-Control'] = 'no-store'
            return response
    app.include_router(create_acceptance_router(acceptance, admin_access.entry if admin_access else None))
    local_delete_database_url = (resolved_settings.local_delete_database_url.get_secret_value()
                                 if resolved_settings.environment == "dev"
                                 and resolved_settings.local_delete_database_url is not None else None)
    if catalog_repository is None:
        catalog_repository = (
            PostgresCatalogRepository(resolved_settings.database_url.get_secret_value(), local_delete_database_url)
            if resolved_settings.database_url is not None
            else UnavailableCatalogRepository()
        )
    if catalog_import_repository is None:
        catalog_import_repository = (
            PostgresCatalogImportRepository(resolved_settings.database_url.get_secret_value())
            if resolved_settings.database_url is not None
            else UnavailableCatalogImportRepository()
        )
    resolved_snapshot_cache = catalog_ui_snapshot_cache or CatalogUiSnapshotCache()
    delete_gate = LocalCatalogDeleteGate(
        resolved_settings.environment, resolved_settings.local_delete_admin_secret_file)
    app.add_exception_handler(CatalogRuntimeError, catalog_runtime_error_handler)
    app.add_exception_handler(RequestValidationError, catalog_request_validation_error_handler)
    from .system_settings.content import PostgresContentRepository, create_content_router
    from .system_settings.downloads import SaveDownloadSettings
    from .system_settings.service_account_replies import SaveServiceAccountReplies
    if download_settings_repository is None:
        download_settings_repository = PostgresContentRepository(
            resolved_settings.database_url.get_secret_value() if resolved_settings.database_url is not None else None,
            'product_download_settings', 'DOWNLOAD_SETTINGS')
    from . import desktop_data
    own_database = resolved_settings.database_url
    app.include_router(create_client_programs_router(
        os.environ.get("YHCPOWER_UPDATER_DIR"), os.environ.get("YHCPOWER_DESKTOP_DIR"), resolved_settings.environment, download_settings_repository,
        background_tasks, os.environ.get("YHCPOWER_MINI_PROGRAM_DIR"),
        (lambda: desktop_data.holdings(own_database.get_secret_value())) if own_database is not None else None))
    web_demo = None
    web = None
    catalog_constraint = acceptance.enforce_scope if acceptance else enforce_product_scope if product_access else None
    if resolved_settings.product_web_origin is not None:
        from .identity_oem.product_web_login import WebLogin
        if resolved_settings.environment == "dev":
            from .identity_oem.wechat_demo import DemoRepository, WechatDemo
            web_demo = WechatDemo(DemoRepository(resolved_settings.database_url.get_secret_value()),
                                 account_service, resolved_settings.product_web_origin)
        login = web_scan_provider or web_demo or official
        if trial:
            login = TrialLogin(login, account_service, trial)
        web_class = TrialWebLogin if trial else WebLogin
        web = web_class(login, account_service,
                       resolved_settings.product_web_origin, simulate=web_demo is not None,
                       client_dir=resolved_settings.product_web_client_dir,
                       mini_exchange=web_mini_exchange or (official.identity.mini_program_identity if official else None),
                       mini_phone_exchange=(official.identity.mini_program_phone
                                            if official and resolved_settings.product_wechat_official else None))
        app.include_router(web.router())
        from .identity_oem.product_voice import TencentVoice, create_voice_router
        from .identity_oem.product_web_public import create_public_pages_router
        app.include_router(create_public_pages_router(web, download_settings_repository, resolved_settings.wechat_login_credentials_dir,
                                                      desktop_packages, DownloadLimits(desktop_packages.base) if desktop_packages.base else None))
        if voice is None and resolved_settings.voice_asr_credential_file is not None:
            voice = TencentVoice(resolved_settings.voice_asr_credential_file)
        if voice is not None:
            app.include_router(create_voice_router(web, voice))
        if (resolved_settings.environment == "staging" and official is not None
                and resolved_settings.product_wechat_official and not web_demo
                and resolved_settings.product_web_origin == official.origin):
            from .identity_oem.energy_alarm_resident import resident_router, Hub
            app.include_router(resident_router(resolved_settings.product_web_origin, official.identity, account_service,
                                                mini_owner=official.mini_owner if official.mini_product else None,
                                              mini_alarm_allowed=official.mini_alarm_allowed if official.mini_product else None,
                                              existing_collector=Hub() if official.mini_product else None))
        if web_demo is not None:
            @app.middleware("http")
            async def local_web_boundary(request, call_next):
                if not web.local_request_allowed(request):
                    return JSONResponse(status_code=404, content={"detail": "Not Found"})
                return await call_next(request)
        @app.middleware("http")
        async def h5_chat_identity(request, call_next):
            if request.url.path in ("/api/v2/ai/chat", "/api/v2/ai/site-recognize", "/api/v2/ai/site-render") and web.is_catalog_request(request):
                try:
                    await web.current_user(request)
                except HTTPException as error:
                    return JSONResponse(status_code=error.status_code, content={"detail": error.detail})
                request.state.web_billing_token = web.read_cookie(request, "__Host-yhcpower-web")
            return await call_next(request)

        existing_provider, existing_constraint = catalog_access_provider, catalog_constraint

        async def select_catalog_provider(request):
            if web.is_catalog_request(request):
                return await web.catalog_context(request)
            if existing_provider is None:
                raise HTTPException(503, "CATALOG_AUTH_NOT_CONFIGURED")
            context = existing_provider(request)
            return await context if inspect.isawaitable(context) else context

        def constrain_catalog(request, *scope):
            if not web.is_catalog_request(request) and existing_constraint is not None:
                existing_constraint(request, *scope)

        catalog_access_provider, catalog_constraint = select_catalog_provider, constrain_catalog
    temporary_relay = None
    if resolved_settings.cloud_project_dir is not None and resolved_settings.database_url is not None:
        from .cloud_project import CloudProjectRepository, create_cloud_project_router
        if os.getenv('YHCPOWER_TEMPORARY_PROJECTS') == '1':
            from .temporary_relay import TemporaryRelay
            temporary_relay=TemporaryRelay.configured(resolved_settings.database_url.get_secret_value(),
                sandbox=resolved_settings.environment=='dev' and os.getenv('YHCPOWER_TEMPORARY_SANDBOX')=='1',
                acceptance_users=[value for value in os.getenv('YHCPOWER_TEMPORARY_ACCEPTANCE_USERS','').split(',') if value])
        cloud_repository=CloudProjectRepository(resolved_settings.database_url.get_secret_value(),resolved_settings.cloud_project_dir,temporary_relay)
        app.include_router(create_cloud_project_router(account_service, cloud_repository, web))
    access_gate = CatalogAccessGate(catalog_access_provider, allow_test=(catalog_access_test_mode and resolved_settings.environment == "dev"),
                                   constraint=catalog_constraint)
    if temporary_relay is not None:
        from .temporary_relay_routes import create_temporary_router
        app.include_router(create_temporary_router(temporary_relay,account_service,access_gate,cloud_repository))
        if background_tasks:
            @app.on_event('startup')
            async def recover_temporary_notice_dispatches():
                await temporary_relay.recover_pending_dispatches()

            from . import temporary_purge
            if temporary_purge.enabled():
                purge_task: asyncio.Task | None = None

                @app.on_event("startup")
                async def start_temporary_purge():
                    nonlocal purge_task
                    purge_task = asyncio.create_task(temporary_purge.run(
                        resolved_settings.database_url.get_secret_value(), cloud_repository))

                @app.on_event("shutdown")
                async def stop_temporary_purge():
                    if purge_task is not None:
                        purge_task.cancel()
                        await asyncio.gather(purge_task, return_exceptions=True)
    from .proposal_catalog.repository import PostgresProposalCatalogRepository, UnavailableProposalCatalogRepository
    from .proposal_catalog.routes import create_proposal_catalog_router
    from .proposal_catalog.service import ProposalCatalogService
    if proposal_catalog_repository is None:
        proposal_catalog_repository = (
            PostgresProposalCatalogRepository(resolved_settings.database_url.get_secret_value())
            if resolved_settings.database_url is not None
            else UnavailableProposalCatalogRepository()
        )
    app.include_router(create_proposal_catalog_router(ProposalCatalogService(proposal_catalog_repository), access_gate))
    from .system_settings.repository import PostgresSystemSettingsRepository, UnavailableSystemSettingsRepository
    from .system_settings.service import SystemUpdateSettingsService
    from .system_settings.routes import create_system_settings_router
    system_settings_repository = system_settings_repository if system_settings_repository is not None else (
        PostgresSystemSettingsRepository(resolved_settings.database_url.get_secret_value())
        if resolved_settings.database_url is not None else UnavailableSystemSettingsRepository())
    system_settings_service=SystemUpdateSettingsService(system_settings_repository)
    app.include_router(create_system_settings_router(system_settings_service, access_gate))

    from .system_settings.repository import PostgresPlatformContactRepository, UnavailablePlatformContactRepository
    from .system_settings.service import PlatformContactSettingsService
    from .system_settings.routes import create_platform_contact_router
    if platform_contact_repository is None:
        platform_contact_repository = (
            PostgresPlatformContactRepository(resolved_settings.database_url.get_secret_value())
            if resolved_settings.database_url is not None
            else UnavailablePlatformContactRepository()
        )
    app.include_router(create_platform_contact_router(PlatformContactSettingsService(platform_contact_repository), access_gate))
    if resolved_settings.database_url is not None:
        from .site_brand import SiteBrandStore, create_site_brand_router
        site_brand = SiteBrandStore(resolved_settings.database_url.get_secret_value())
        app.include_router(create_site_brand_router(site_brand, access_gate))

        @app.on_event("startup")
        async def follow_site_brand() -> None:
            app.state.site_brand_follower = asyncio.create_task(site_brand.follow())

        @app.on_event("shutdown")
        async def leave_site_brand() -> None:
            app.state.site_brand_follower.cancel()
    from .system_settings.home_info import HomeInfoService, PostgresHomeInfoRepository, create_home_info_router
    if home_info_repository is None:
        home_info_repository = PostgresHomeInfoRepository(
            resolved_settings.database_url.get_secret_value() if resolved_settings.database_url is not None else None,
        )
    app.include_router(create_home_info_router(HomeInfoService(home_info_repository), access_gate))
    from .system_settings.map_source import create_map_source_router
    app.include_router(create_map_source_router(database_url=(
        resolved_settings.database_url.get_secret_value() if resolved_settings.database_url is not None else None)))
    app.include_router(create_content_router(
        '/api/v2/admin/system/download-channels', SaveDownloadSettings, download_settings_repository, access_gate))
    from .system_settings.update_notice import UpdateNoticeService, create_update_notice_router
    if update_notice_repository is None:
        update_notice_repository = PostgresContentRepository(
            resolved_settings.database_url.get_secret_value() if resolved_settings.database_url is not None else None,
            'update_notice', 'UPDATE_NOTICE')
    app.include_router(create_update_notice_router(
        UpdateNoticeService(update_notice_repository, download_settings_repository, desktop_packages), access_gate))
    app.include_router(create_content_router(
        '/api/v2/admin/system/service-account-replies', SaveServiceAccountReplies,
        PostgresContentRepository(
            resolved_settings.database_url.get_secret_value() if resolved_settings.database_url is not None else None,
            'service_account_replies', 'SERVICE_ACCOUNT_REPLIES'), access_gate))
    from .system_settings.login_announcement import (
        LoginAnnouncementService, PostgresLoginAnnouncementRepository, create_login_announcement_router,
    )
    if login_announcement_repository is None:
        login_announcement_repository = PostgresLoginAnnouncementRepository(
            resolved_settings.database_url.get_secret_value() if resolved_settings.database_url is not None else None,
        )
    app.include_router(create_login_announcement_router(LoginAnnouncementService(login_announcement_repository), access_gate))
    from .knowledge.repository import PostgresKnowledgeRepository
    from .knowledge.routes import create_knowledge_router
    from .knowledge.service import KnowledgeService
    from .knowledge.wechat_sync import WechatClient, WechatSync
    if knowledge_repository is None:
        knowledge_repository = PostgresKnowledgeRepository(
            resolved_settings.database_url.get_secret_value() if resolved_settings.database_url is not None else None,
        )
    wechat_client = (
        WechatClient(resolved_settings.wechat_app_id, resolved_settings.wechat_app_secret.get_secret_value())
        if resolved_settings.wechat_app_id and resolved_settings.wechat_app_secret else None
    )
    wechat_sync = WechatSync(knowledge_repository, wechat_client)
    knowledge = KnowledgeService(knowledge_repository)
    app.include_router(create_knowledge_router(knowledge, access_gate, wechat_sync))
    from .ai_models import create_ai_router
    billing = PostgresBillingRepository(
        resolved_settings.database_url.get_secret_value() if resolved_settings.database_url is not None else None,
        simulate_local=local_wechat_demo,
    )
    from .identity_oem.payment_settings import PaymentSettingsRepository, create_payment_settings_router
    from .identity_oem.alipay_web_pay import AlipayWebPay, AlipayPayError
    from .identity_oem.product_commerce import ALIPAY_NOTIFY_PATH, NOTIFY_PATH, ProductCommerce, create_commerce_router
    from .identity_oem.wechat_native_pay import WechatNativePay, WechatPayError
    from .commerce_wallet import LiveCommerceWallet
    payment_settings = PaymentSettingsRepository(billing.database_url)
    payment_provider = alipay_provider = None
    expected_origin = resolved_settings.product_web_origin
    if payment_config := os.environ.get("YHCPOWER_WECHAT_PAY_CONFIG_FILE"):
        try:
            configured_provider = WechatNativePay.from_file(payment_config)
            if expected_origin is not None and configured_provider.notify_url == expected_origin + NOTIFY_PATH:
                payment_provider = configured_provider
            else:
                logging.getLogger(__name__).error("WeChat Pay callback does not match this deployment")
        except WechatPayError:
            logging.getLogger(__name__).error("WeChat Pay private configuration is invalid")
    if alipay_config := os.environ.get("YHCPOWER_ALIPAY_PAY_CONFIG_FILE"):
        try:
            configured_alipay = AlipayWebPay.from_file(alipay_config, environment=resolved_settings.environment)
            if expected_origin is not None and configured_alipay.notify_url == expected_origin + ALIPAY_NOTIFY_PATH:
                alipay_provider = configured_alipay
            else:
                logging.getLogger(__name__).error("Alipay callback does not match this deployment")
        except AlipayPayError:
            logging.getLogger(__name__).error("Alipay private configuration is invalid")
    virtual_provider = None
    if (virtual_config := os.environ.get("YHCPOWER_WECHAT_VIRTUAL_PAY_CONFIG_FILE")) and official is not None and official.mini_product:
        from .identity_oem.wechat_virtual_pay import WechatVirtualPay
        try:
            virtual_provider = WechatVirtualPay.from_file(virtual_config, official.identity)
        except WechatPayError:
            logging.getLogger(__name__).error("WeChat virtual payment configuration is invalid")
    app.include_router(create_payment_settings_router(
        payment_settings, access_gate, lambda: payment_provider is not None or virtual_provider is not None, lambda: alipay_provider is not None,
    ))
    if (trial or payment_config or alipay_config or virtual_config or os.environ.get("YHCPOWER_LIVE_COMMERCE") == "1") and not billing.simulate_local and billing.database_url:
        billing.live_wallet = LiveCommerceWallet(billing, payment_settings)
    from .identity_oem.product_oem_brand import BrandSigner, PackageSigner, create_oem_brand_router
    oem_packages = oem_signer = None
    signing_key = os.environ.get("YHCPOWER_OEM_SIGNING_KEY_FILE")
    program_key = os.environ.get("YHCPOWER_OEM_PROGRAM_KEY_FILE")
    if signing_key and resolved_settings.environment in ("staging", "production"):
        try:
            oem_signer = BrandSigner(resolved_settings.environment, signing_key)
            if program_key or desktop_packages.base:
                oem_packages = PackageSigner(resolved_settings.environment, signing_key, program_key, desktop_packages.issued)
        except (OSError, TypeError, ValueError):
            logging.getLogger(__name__).error("OEM signing configuration is invalid")
    commerce = ProductCommerce(
        billing, payment_settings, payment_provider, alipay=alipay_provider,
        monthly_enabled=oem_packages is not None,
        funds_enabled=funds_enabled, invite_root=invite_root,
        wechat_wallet_recharge_enabled=wechat_wallet_recharge_enabled, project_packs=True, space_packs=True, virtual=virtual_provider,
    )
    if background_tasks:
        payment_tasks: list[asyncio.Task] = []

        @app.on_event("startup")
        async def start_payment_work():
            payment_tasks.append(asyncio.create_task(commerce.watch_gifts()))
            if virtual_provider is not None:
                payment_tasks.append(asyncio.create_task(commerce.watch_virtual_orders()))

        @app.on_event("shutdown")
        async def stop_payment_work():
            for task in payment_tasks:
                task.cancel()
            await asyncio.gather(*payment_tasks, return_exceptions=True)
    if getattr(app.state, "fee_bill_pay", None) is not None:   # Bills of the technical service fee are paid through the same merchant account.
        app.state.fee_bill_pay.provider = payment_provider
        commerce.other_orders = [app.state.fee_bill_settle]
    knowledge.commerce = TrialKnowledgeRights(trial, commerce) if trial else commerce
    app.include_router(create_commerce_router(commerce, account_service, access_gate, web_login=web))
    from .knowledge.delivery import KnowledgeDelivery, create_delivery_router
    from .knowledge.member_assets import MemberAssets
    delivery = KnowledgeDelivery(knowledge, knowledge.commerce, None if trial else MemberAssets.from_environment())
    app.include_router(create_delivery_router(delivery, account_service))
    app.include_router(create_oem_brand_router(billing, account_service, oem_packages, oem_signer))
    app.include_router(create_billing_router(billing, access_gate))
    from .calculation_rules.repository import PostgresCalculationRuleRepository, UnavailableCalculationRuleRepository
    calculation_rule_repository = calculation_rule_repository if calculation_rule_repository is not None else (
        PostgresCalculationRuleRepository(resolved_settings.database_url.get_secret_value())
        if resolved_settings.database_url is not None else UnavailableCalculationRuleRepository())
    models3d = None
    if resolved_settings.database_url is not None:
        from .models3d.repository import PostgresModelRepository
        from .models3d.routes import create_models3d_router
        from .models3d.service import Models3dService
        models3d = knowledge.models3d = Models3dService(
            calculation_rule_repository, PostgresModelRepository(resolved_settings.database_url.get_secret_value()))
        app.include_router(create_models3d_router(models3d, account_service, access_gate, web, commerce.oem_member))
    from .desktop_content import DesktopContent, create_desktop_content_router
    app.include_router(create_desktop_content_router(DesktopContent(knowledge, models3d), access_gate))
    from .assistant_flow.repository import assistant_flow_service, create_assistant_flow_router
    assistant_flows = assistant_flow_service(
        resolved_settings.database_url.get_secret_value() if resolved_settings.database_url is not None else None)
    app.include_router(create_assistant_flow_router(assistant_flows, access_gate))
    app.include_router(create_ai_router(resolved_settings, access_gate, knowledge, billing, trial=trial,
                                        visual_settings=models3d and models3d.visual, flows=assistant_flows))
    if background_tasks and wechat_client is not None and resolved_settings.database_url is not None:
        wechat_task: asyncio.Task | None = None

        @app.on_event("startup")
        async def start_wechat_sync():
            nonlocal wechat_task
            wechat_task = asyncio.create_task(wechat_sync.schedule())

        @app.on_event("shutdown")
        async def stop_wechat_sync():
            if wechat_task is not None:
                wechat_task.cancel()
                try:
                    await wechat_task
                except asyncio.CancelledError:
                    pass
    from .notifications.routes import create_message_router
    from .notifications.user_messages import WechatSender
    message_url = resolved_settings.database_url.get_secret_value() if resolved_settings.database_url is not None else None
    message_sender = WechatSender(official.identity) if official is not None and official.mini_product else None
    app.include_router(create_message_router(message_url, access_gate, message_sender))
    if background_tasks and message_url is not None:
        from .notifications.schedule import run as run_messages
        message_task: asyncio.Task | None = None

        @app.on_event("startup")
        async def start_messages():
            nonlocal message_task
            message_task = asyncio.create_task(run_messages(message_url, message_sender))

        @app.on_event("shutdown")
        async def stop_messages():
            if message_task is not None:
                message_task.cancel()
                await asyncio.gather(message_task, return_exceptions=True)
    if pv_preview_enabled:
        from .system_settings.repository import PostgresStorageThresholdRepository, UnavailableStorageThresholdRepository
        from .system_settings.service import StorageThresholdSettingsService
        from .system_settings.routes import create_storage_threshold_router
        storage_threshold_repository = storage_threshold_repository if storage_threshold_repository is not None else (
            PostgresStorageThresholdRepository(resolved_settings.database_url.get_secret_value())
            if resolved_settings.database_url is not None else UnavailableStorageThresholdRepository())
        app.include_router(create_storage_threshold_router(StorageThresholdSettingsService(storage_threshold_repository), access_gate))
        from .system_settings.repository import PostgresSimulationPreviewDefaultsRepository,UnavailableSimulationPreviewDefaultsRepository
        from .system_settings.service import SimulationPreviewDefaultsService
        from .system_settings.routes import create_simulation_preview_defaults_router
        simulation_preview_defaults_repository=simulation_preview_defaults_repository if simulation_preview_defaults_repository is not None else (
            PostgresSimulationPreviewDefaultsRepository(resolved_settings.database_url.get_secret_value())
            if resolved_settings.database_url is not None else UnavailableSimulationPreviewDefaultsRepository())
        app.include_router(create_simulation_preview_defaults_router(SimulationPreviewDefaultsService(simulation_preview_defaults_repository,manage_country_tax=True),access_gate))
    from .product_catalog.repository import PostgresProductRepository, UnavailableProductRepository
    from .product_catalog.service import ProductService
    from .product_catalog.routes import create_product_router
    product_repository = product_repository if product_repository is not None else (
        PostgresProductRepository(resolved_settings.database_url.get_secret_value())
        if resolved_settings.database_url is not None else UnavailableProductRepository())
    product_service=ProductService(product_repository)
    if pv_preview_enabled:
        from .scene_methods.repository import PostgresSceneMethodsRepository, UnavailableSceneMethodsRepository
        from .scene_methods.service import SceneMethodsService
        from .scene_methods.routes import create_scene_methods_router
        scene_methods_repository = scene_methods_repository if scene_methods_repository is not None else (
            PostgresSceneMethodsRepository(resolved_settings.database_url.get_secret_value())
            if resolved_settings.database_url is not None else UnavailableSceneMethodsRepository())
        scene_methods_service=SceneMethodsService(scene_methods_repository,product_repository)
    from .identity_oem.account_routes import create_account_router
    from .product_catalog.repository import PostgresPrivateProductRepository, UnavailablePrivateProductRepository
    from .product_catalog.private import PrivateProductService
    if product_access is not None:
        app.include_router(product_access.router(account_service))
    private_product_repository = private_product_repository if private_product_repository is not None else (
        PostgresPrivateProductRepository(resolved_settings.database_url.get_secret_value())
        if resolved_settings.database_url is not None else UnavailablePrivateProductRepository())
    from .product_catalog.repository import PostgresPrivateSceneRepository, UnavailablePrivateSceneRepository
    from .product_catalog.private_scene import PrivateSceneService
    private_scene_repository = private_scene_repository if private_scene_repository is not None else (
        PostgresPrivateSceneRepository(resolved_settings.database_url.get_secret_value())
        if resolved_settings.database_url is not None else UnavailablePrivateSceneRepository())
    private_scene_service=PrivateSceneService(private_scene_repository,product_repository,private_product_repository)
    product_service.private_scenes=private_scene_service
    app.include_router(create_product_router(product_service, access_gate))
    app.include_router(create_account_router(account_service,PrivateProductService(private_product_repository),access_gate,
                       private_scene_service))
    if resolved_settings.database_url is not None:
        from .customers.last_used import LastUsed
        from .customers.repository import CustomerRepository
        from .customers.routes import create_customer_router, create_enquiry_router
        customers = CustomerRepository(resolved_settings.database_url.get_secret_value())
        app.include_router(create_enquiry_router(account_service, customers, web))
        app.include_router(create_customer_router(customers))
        if isinstance(account_service, AccountService):
            account_service.on_use = LastUsed(resolved_settings.database_url.get_secret_value())
        from .energy_workspace import PostgresEnergyWorkspaceRepository, create_energy_workspace_router
        app.include_router(create_energy_workspace_router(account_service,
            PostgresEnergyWorkspaceRepository(resolved_settings.database_url.get_secret_value())))
        from .power_ledger.repository import PowerLedgerRepository
        from .power_ledger.routes import create_power_ledger_router
        app.include_router(create_power_ledger_router(account_service, PowerLedgerRepository(resolved_settings.database_url.get_secret_value())))
    if wechat_demo_enabled and acceptance is not None:
        from .identity_oem.wechat_demo import DemoRepository, WechatDemo
        from .identity_oem.wechat_demo_routes import create_demo_router
        database_url = resolved_settings.database_url.get_secret_value()
        app.include_router(create_demo_router(
            WechatDemo(DemoRepository(database_url), account_service, acceptance.profile.origin),
            account_service, access_gate, official=official))
    if web_demo is not None:
        from .identity_oem.wechat_demo_routes import create_demo_router
        app.include_router(create_demo_router(web_demo, account_service, access_gate))
    from .load_policy.repository import PostgresLoadPolicyRepository, UnavailableLoadPolicyRepository
    from .load_policy.service import LoadPolicyService
    from .load_policy.routes import create_load_policy_router
    load_policy_repository = load_policy_repository if load_policy_repository is not None else (
        PostgresLoadPolicyRepository(resolved_settings.database_url.get_secret_value())
        if resolved_settings.database_url is not None else UnavailableLoadPolicyRepository())
    load_policy_service=LoadPolicyService(load_policy_repository)
    if scene_calculation_enabled:
        from .load_policy.preview import FixedRuntimeLoadPolicyService
        from .scene_methods.professional_runtime import ProfessionalRuntime
        from pathlib import Path
        # Paused assembly retains its fixed, non-request-selected resource path.
        professional_runtime=ProfessionalRuntime(Path('/app/resources/scene-runtime'))
        load_policy_service=FixedRuntimeLoadPolicyService(load_policy_repository,professional_runtime)
    app.include_router(create_load_policy_router(load_policy_service, access_gate))
    from .calculation_rules.service import CalculationRuleService
    from .calculation_rules.routes import create_calculation_rule_router
    app.include_router(create_calculation_rule_router(
        CalculationRuleService(calculation_rule_repository, load_policy_service,
                               {"MODELS_3D": models3d.check_files} if models3d else None), access_gate))
    if resolved_settings.database_url is not None:
        from .account_access.guard import install_account_access
        from .account_access.routes import create_account_access_router
        from .account_access.service import AccountAccessService, PostgresEntitlements
        from .account_access.usage import PostgresProjectUsage
        database_url = resolved_settings.database_url.get_secret_value()
        from .project_hall.demo import DemoAccounts, create_project_hall_admin_router
        hall_accounts = DemoAccounts(database_url)
        account_access = AccountAccessService(calculation_rule_repository, PostgresEntitlements(database_url), opened=hall_accounts.modules)
        app.include_router(create_project_hall_admin_router(hall_accounts))
        from .project_hall.admin import create_hall_admin_router
        from .project_hall.routes import create_hall_router
        app.include_router(create_hall_router(database_url, account_service, web, hall_accounts))
        app.include_router(create_hall_admin_router(database_url))
        app.include_router(create_account_access_router(
            account_access, account_service, access_gate, web, PostgresProjectUsage(database_url)))
        install_account_access(app, account_access, account_service, web)
        from .teams.routes import create_team_admin_router, create_team_router
        app.include_router(create_team_router(database_url, account_service, web))
        if getattr(web, "mini_account", None) is not None:   # Inviting and joining from the mini program.
            from .teams.routes import create_team_mini_router
            app.include_router(create_team_mini_router(database_url, web.mini_account))
            from .build_records.routes import create_build_mini_router
            app.include_router(create_build_mini_router(database_url, web.mini_account))
        app.include_router(create_team_admin_router(database_url))
        from .teams.library import create_team_library_router
        app.include_router(create_team_library_router(database_url, account_service, web))
        from .projects.routes import create_project_router
        app.include_router(create_project_router(database_url, account_service, web))
        from .build_records.routes import create_build_admin_router, create_build_router
        app.include_router(create_build_router(database_url, account_service, web))
        app.include_router(create_build_admin_router(database_url))
        from .upkeep.routes import create_upkeep_router
        app.include_router(create_upkeep_router(database_url, account_service, web))
        from .post_review.routes import create_post_review_admin_router, create_post_review_router
        app.include_router(create_post_review_router(database_url, account_service, web))
        app.include_router(create_post_review_admin_router(database_url))
        from .power_ledger.certificates import create_certificate_router
        app.include_router(create_certificate_router(database_url, account_service, web))
        from .financing.routes import create_financing_admin_router, create_financing_router
        app.include_router(create_financing_router(database_url, account_service, web))
        app.include_router(create_financing_admin_router(database_url))
        from . import temporary_purge as purge_switch
        if background_tasks and purge_switch.enabled():
            from .build_records import clearing
            clearing_task: asyncio.Task | None = None

            @app.on_event("startup")
            async def start_build_clearing():
                nonlocal clearing_task
                clearing_task = asyncio.create_task(clearing.run(database_url))

            @app.on_event("shutdown")
            async def stop_build_clearing():
                if clearing_task is not None:
                    clearing_task.cancel()
                    await asyncio.gather(clearing_task, return_exceptions=True)
        from .energy_map.repository import EnergyMapRepository
        from .energy_map.routes import create_energy_map_admin_router, create_energy_map_router
        energy_map = EnergyMapRepository(database_url)
        app.include_router(create_energy_map_router(energy_map, account_access, account_service, web))
        app.include_router(create_energy_map_admin_router(energy_map))
    from .load_policy.personal_repository import PostgresPersonalRepository,UnavailablePersonalRepository
    from .load_policy.personal import PersonalConfigurationService
    from .load_policy.personal_routes import create_personal_router
    personal_load_repository=personal_load_repository if personal_load_repository is not None else (
        PostgresPersonalRepository(resolved_settings.database_url.get_secret_value()) if resolved_settings.database_url is not None else UnavailablePersonalRepository())
    app.include_router(create_personal_router(PersonalConfigurationService(personal_load_repository),access_gate))
    app.include_router(create_residential_import_router(ResidentialImportService(catalog_import_repository,catalog_repository),access_gate=access_gate))
    catalog_service = CatalogService(catalog_repository, resolved_snapshot_cache,
        CalculationRuleService(calculation_rule_repository).weather_seats)
    if resolved_settings.database_url is not None:
        # Before the catalog routes: they read the word after the type as a record.
        from .residential_book.routes import create_residential_book_router
        from .residential_book.service import PostgresBookStore, ResidentialBook
        app.include_router(create_residential_book_router(ResidentialBook(
            PostgresBookStore(resolved_settings.database_url.get_secret_value()), catalog_service), access_gate))
    app.include_router(create_catalog_router(catalog_service, delete_gate, access_gate=access_gate))
    if resolved_settings.database_url is not None:
        from .power_sale.prices import PublishedPrices
        from .power_sale.routes import create_power_sale_router
        app.include_router(create_power_sale_router(resolved_settings.database_url.get_secret_value(), account_service, web, PublishedPrices(catalog_service)))
    if data_import_service is None and resolved_settings.database_url is not None:
        from .data_import.month_range import areas_reader
        from .data_import.proxy_tariff import ProxyTariffMonth
        from .data_import.service import ImportService, PostgresBatchStore
        from .data_import.tou_plan import TouPlanMonth
        database_url = resolved_settings.database_url.get_secret_value()
        price_areas = areas_reader(database_url)
        from .data_import.province_reference import ProvinceCarbon, StorageRevenue
        from .data_import.mechanism_price import MechanismPrice
        data_import_service = ImportService(
            [ProxyTariffMonth(catalog_service, price_areas), TouPlanMonth(catalog_service, price_areas),
             ProvinceCarbon(catalog_service), StorageRevenue(catalog_service), MechanismPrice(catalog_service)],
            PostgresBatchStore(database_url))
    if data_import_service is not None:
        from .data_import.routes import create_data_import_router
        app.include_router(create_data_import_router(data_import_service))
        app.state.data_imports = data_import_service
    from .response_compression import CatalogCompression
    app.add_middleware(CatalogCompression)
    from .scene_methods.wind_repository import PostgresWindParametersRepository,UnavailableWindParametersRepository
    from .scene_methods.wind_parameters import WindParametersService
    from .scene_methods.wind_routes import create_wind_parameters_router
    wind_parameters_repository=wind_parameters_repository if wind_parameters_repository is not None else (
        PostgresWindParametersRepository(resolved_settings.database_url.get_secret_value())
        if resolved_settings.database_url is not None else UnavailableWindParametersRepository())
    wind_parameters_service=WindParametersService(wind_parameters_repository,products=product_service,catalog=catalog_service)
    app.include_router(create_wind_parameters_router(wind_parameters_service,access_gate))
    from .optimization_plugin.repository import PostgresOptimizationRepository, UnavailableOptimizationRepository
    from .optimization_plugin.service import OptimizationService
    from .optimization_plugin.routes import create_optimization_plugin_router
    optimization_repository = (PostgresOptimizationRepository(resolved_settings.database_url.get_secret_value())
        if resolved_settings.database_url is not None else UnavailableOptimizationRepository())
    app.include_router(create_optimization_plugin_router(OptimizationService(optimization_repository), access_gate))
    from .financial_capability.repository import PostgresFinancialRepository, UnavailableFinancialRepository
    from .financial_capability.service import FinancialService
    from .financial_capability.routes import create_financial_capability_router
    finance_repository = financial_capability_repository if financial_capability_repository is not None else (
        PostgresFinancialRepository(resolved_settings.database_url.get_secret_value())
        if resolved_settings.database_url is not None else UnavailableFinancialRepository())
    app.include_router(create_financial_capability_router(FinancialService(finance_repository), access_gate))
    from .data_recognition.repository import PostgresRecognitionRepository, UnavailableRecognitionRepository
    from .data_recognition.service import RecognitionService
    from .data_recognition.routes import create_data_recognition_router
    recognition_repository = data_recognition_repository if data_recognition_repository is not None else (
        PostgresRecognitionRepository(resolved_settings.database_url.get_secret_value())
        if resolved_settings.database_url is not None else UnavailableRecognitionRepository())
    app.include_router(create_data_recognition_router(RecognitionService(recognition_repository), access_gate))
    from .simulation_presets.repository import PostgresSimulationPresetsRepository,UnavailableSimulationPresetsRepository
    from .simulation_presets.service import SimulationPresetsService
    from .simulation_presets.routes import create_simulation_presets_router
    simulation_presets_repository=simulation_presets_repository if simulation_presets_repository is not None else (
        PostgresSimulationPresetsRepository(resolved_settings.database_url.get_secret_value())
        if resolved_settings.database_url is not None else UnavailableSimulationPresetsRepository())
    from .simulation_presets.suites import CoupledParameterSuitesService
    from .simulation_presets.suite_repository import InMemoryCoupledParameterSuitesRepository,PostgresCoupledParameterSuitesRepository
    from .simulation_presets.repository import InMemorySimulationPresetsRepository
    from .simulation_presets.models import SimulationPresetError
    class CoupledDefaultOwners:
        async def get(self,model,connection=None):
            if simulation_preview_defaults_repository is None:
                raise SimulationPresetError('COUPLED_SUITE_SOURCE_UNAVAILABLE',503)
            try:
                # Reuse the owner's transactional read port, not its internal
                # tables or a second defaults repository.
                return await simulation_preview_defaults_repository.read(connection,model) if connection is not None else await simulation_preview_defaults_repository.get(model)
            except Exception as error:
                raise SimulationPresetError('COUPLED_SUITE_SOURCE_UNAVAILABLE',503) from error
    suite_repository=(InMemoryCoupledParameterSuitesRepository(simulation_presets_repository)
        if isinstance(simulation_presets_repository,InMemorySimulationPresetsRepository)
        else PostgresCoupledParameterSuitesRepository(simulation_presets_repository))
    app.include_router(create_simulation_presets_router(SimulationPresetsService(simulation_presets_repository),access_gate,
        CoupledParameterSuitesService(suite_repository,CoupledDefaultOwners())))
    from .weather_resource.repository import PostgresWeatherRepository, UnavailableWeatherRepository
    from .weather_resource.artifacts import WeatherArtifactStore
    from .weather_resource.query_service import WeatherQueryService
    from .weather_resource.routes import create_weather_router
    weather_repository = weather_repository if weather_repository is not None else (
        PostgresWeatherRepository(resolved_settings.database_url.get_secret_value())
        if resolved_settings.database_url is not None else UnavailableWeatherRepository())
    from .weather_resource.object_delivery import WeatherObjectSource
    weather_objects = (WeatherObjectSource(resolved_settings.weather_object_manifest_path,
        resolved_settings.weather_object_manifest_sha256, resolved_settings.weather_object_origin,
        allow_loopback_http=resolved_settings.environment == "dev")
        if resolved_settings.weather_object_manifest_path is not None else None)
    weather_artifact_store = weather_artifact_store if weather_artifact_store is not None else (
        WeatherArtifactStore(resolved_settings.catalog_artifact_dir / "weather-resource" / "annual", object_source=weather_objects)
        if resolved_settings.catalog_artifact_dir is not None else None)
    weather_query_service=WeatherQueryService(weather_repository, weather_artifact_store, catalog_service)
    app.state.weather = weather_query_service
    app.include_router(create_weather_router(weather_query_service, access_gate=access_gate))
    from .weather_resource.reference_hours import WeatherReferenceHoursService
    from .weather_resource.reference_hours_routes import create_weather_reference_hours_router
    reference_hours_service = WeatherReferenceHoursService(weather_repository, catalog_service, weather_artifact_store,
        CalculationRuleService(calculation_rule_repository).weather_seats)
    app.state.weather_reference = reference_hours_service
    app.include_router(create_weather_reference_hours_router(reference_hours_service, access_gate,
        published_only=resolved_settings.acceptance_profile == 'staging'))
    if data_import_service is not None and resolved_settings.database_url is not None:
        from .data_import.pv_reference import PvReferenceHours, latest_year_reader
        data_import_service.register(PvReferenceHours(
            reference_hours_service, latest_year=latest_year_reader(resolved_settings.database_url.get_secret_value())))
    if pv_preview_enabled:
        if scene_preview_service is None:
            from pathlib import Path
            from .scene_methods.preview import ScenePreviewService
            from .scene_methods.professional_runtime import ProfessionalRuntime
            from .scene_methods.service import SceneMethodsError
            professional_runtime=ProfessionalRuntime(Path('/app/resources/scene-runtime'))
            try:
                professional_runtime.validate()
            except SceneMethodsError:
                # Missing or invalid packaging remains unavailable, not zero tiers.
                professional=None
            else:professional=professional_runtime
            scene_preview_service=ScenePreviewService(load_policy_service,weather_query_service,
                product_service,scene_methods_service,professional,catalog=catalog_service,wind_parameters=wind_parameters_service)
        app.include_router(create_scene_methods_router(scene_methods_service,access_gate,scene_preview_service))
    app.include_router(create_catalog_import_router(CatalogImportService(catalog_import_repository, catalog_repository, resolved_snapshot_cache), access_gate=access_gate))
    if catalog_data_revision is None and resolved_settings.database_url is not None:
        async def catalog_data_revision() -> int:
            connection = await pooled_connect(resolved_settings.database_url.get_secret_value())
            try:
                return await connection.fetchval(
                    "SELECT revision FROM public.catalog_formal_data_revision WHERE singleton=true")
            finally:
                await connection.close()
    artifact_store = catalog_data_store or (
        ArtifactStore(resolved_settings.catalog_artifact_dir)
        if resolved_settings.catalog_artifact_dir is not None else None
    )
    app.include_router(create_distribution_router(
        artifact_store, catalog_data_revision,
        access_gate=access_gate, settings_service=system_settings_service, billing=billing))
    if (background_tasks
            and resolved_settings.database_url is not None
            and resolved_settings.catalog_artifact_dir is not None):
        builder_stop = asyncio.Event()
        builder_task: asyncio.Task[None] | None = None

        @app.on_event("startup")
        async def start_catalog_builder() -> None:
            nonlocal builder_task
            builder_task = asyncio.create_task(auto_build_loop(
                resolved_settings.database_url.get_secret_value(),
                resolved_settings.catalog_artifact_dir, builder_stop))

        @app.on_event("shutdown")
        async def stop_catalog_builder() -> None:
            builder_stop.set()
            if builder_task is not None:
                await builder_task
    if resolved_settings.database_url is not None:
        app.include_router(create_v22_tariff_revision_router(
            V22TariffRevisionService.from_database_url(
                resolved_settings.database_url.get_secret_value(), local_delete_database_url),
            delete_gate, access_gate=access_gate,
        ))
        app.include_router(create_v5_tariff_decision_router(
            V5TariffDecisionService(resolved_settings.database_url.get_secret_value()), access_gate=access_gate
        ))

    @app.get("/health/live", response_model=LiveResponse)
    async def health_live() -> LiveResponse:
        return LiveResponse(
            status="ok",
            service="platform-api",
            environment=resolved_settings.environment,
        )

    @app.get(
        "/health/ready",
        response_model=ReadyResponse,
        responses={503: {"model": ReadyResponse}},
    )
    async def health_ready() -> ReadyResponse | JSONResponse:
        try:
            await resolved_probe()
        except Exception:
            return JSONResponse(
                status_code=503,
                content={
                    "status": "not_ready",
                    "service": "platform-api",
                    "environment": resolved_settings.environment,
                    "database": "unavailable",
                },
            )
        return ReadyResponse(
            status="ready",
            service="platform-api",
            environment=resolved_settings.environment,
            database="ready",
        )

    @app.get("/version", response_model=VersionResponse)
    async def version() -> VersionResponse:
        try:
            return load_version_response(
                resolved_settings.version_manifest_path,
                resolved_settings.environment,
            )
        except (OSError, UnicodeError, ValueError, ValidationError):
            raise HTTPException(
                status_code=503,
                detail="version manifest unavailable",
            ) from None

    if trial:
        trial.install(app, knowledge, account_service, web, product_access)
    if resolved_settings.environment == 'staging' and admin_access is not None:
        from pathlib import Path as _FleetPath
        if background_tasks and _FleetPath(__file__).with_name('energy_fleet').joinpath('reference.gz').is_file():
            from .energy_fleet.routes import attach as attach_energy_fleet
            attach_energy_fleet(app, access_gate)
    from .request_guard import RequestGuard
    from .site_brand import BrandedPages, filing_number
    app.add_middleware(BrandedPages, filing=filing_number())
    app.add_middleware(RequestGuard)
    return app
