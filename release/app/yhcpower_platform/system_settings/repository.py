from ..database import connect as pooled_connect
import asyncio
from copy import deepcopy
import json

import asyncpg

from .models import SystemSettingsError


class UnavailableSystemSettingsRepository:
    async def get(self):
        raise SystemSettingsError('SYSTEM_SETTINGS_STORAGE_UNAVAILABLE', 503)

    async def save(self, value, expected_revision, actor):
        raise SystemSettingsError('SYSTEM_SETTINGS_STORAGE_UNAVAILABLE', 503)


class InMemorySystemSettingsRepository:
    """Explicit test dependency, never a runtime fallback or client default."""
    def __init__(self):
        self.value = {'revision': 1, 'startupDelayMinutes': 10,
            'checkMode': 'EVERY_STARTUP', 'intervalDays': None}
        self.lock = asyncio.Lock()

    async def get(self):
        return deepcopy(self.value)

    async def save(self, value, expected_revision, actor):
        async with self.lock:
            if self.value['revision'] != expected_revision:
                raise SystemSettingsError('SETTINGS_REVISION_CONFLICT', 409)
            self.value = {**deepcopy(value), 'revision': expected_revision + 1}
            return deepcopy(self.value)


class PostgresSystemSettingsRepository:
    def __init__(self, database_url):
        self.database_url = database_url

    @staticmethod
    def view(row):
        if row is None:
            raise SystemSettingsError('SYSTEM_SETTINGS_STORAGE_UNAVAILABLE', 503)
        return {'revision': row['revision'], 'startupDelayMinutes': row['startup_delay_minutes'],
            'checkMode': row['check_mode'], 'intervalDays': row['interval_days']}

    async def get(self):
        connection = await pooled_connect(self.database_url)
        try:
            return self.view(await connection.fetchrow('SELECT revision,startup_delay_minutes,check_mode,interval_days '
                'FROM system_update_settings WHERE singleton=TRUE'))
        finally:
            await connection.close()


    async def save(self, value, expected_revision, actor):
        connection = await pooled_connect(self.database_url)
        try:
            row = await connection.fetchrow('UPDATE system_update_settings SET startup_delay_minutes=$1, '
                'check_mode=$2,interval_days=$3,revision=revision+1,updated_by=$4::uuid,updated_at=now() '
                'WHERE singleton=TRUE AND revision=$5 RETURNING revision,startup_delay_minutes,check_mode,interval_days',
                value['startupDelayMinutes'], value['checkMode'], value['intervalDays'], actor, expected_revision)
            if row is None:
                raise SystemSettingsError('SETTINGS_REVISION_CONFLICT', 409)
            return self.view(row)
        finally:
            await connection.close()


class UnavailableStorageThresholdRepository:
    async def get(self):
        raise SystemSettingsError('STORAGE_THRESHOLD_SETTINGS_UNAVAILABLE', 503)

    async def save(self, value, expected_revision, actor):
        raise SystemSettingsError('STORAGE_THRESHOLD_SETTINGS_UNAVAILABLE', 503)


class InMemoryStorageThresholdRepository:
    """Explicit test storage only; production default lives in its owned singleton."""
    def __init__(self):
        self.value = {'revision': 1, 'defaultRatio': '0.6'}
        self.lock = asyncio.Lock()

    async def get(self):
        return deepcopy(self.value)

    async def save(self, value, expected_revision, actor):
        async with self.lock:
            if self.value['revision'] != expected_revision:
                raise SystemSettingsError('SETTINGS_REVISION_CONFLICT', 409)
            self.value = {**deepcopy(value), 'revision': expected_revision+1}
            return deepcopy(self.value)


class PostgresStorageThresholdRepository:
    def __init__(self, database_url):
        self.database_url = database_url

    @staticmethod
    def view(row):
        if row is None:
            raise SystemSettingsError('STORAGE_THRESHOLD_SETTINGS_UNAVAILABLE', 503)
        ratio = format(row['default_ratio'], 'f')
        if '.' in ratio:
            ratio = ratio.rstrip('0').rstrip('.')
        return {'revision': row['revision'], 'defaultRatio': ratio if ratio != '-0' else '0'}

    async def get(self):
        connection = await pooled_connect(self.database_url)
        try:
            return self.view(await connection.fetchrow('SELECT revision,default_ratio '
                'FROM storage_threshold_settings WHERE singleton=TRUE'))
        finally:
            await connection.close()


    async def save(self, value, expected_revision, actor):
        from decimal import Decimal
        connection = await pooled_connect(self.database_url)
        try:
            row = await connection.fetchrow('UPDATE storage_threshold_settings SET default_ratio=$1, '
                'revision=revision+1,updated_by=$2::uuid,updated_at=now() '
                'WHERE singleton=TRUE AND revision=$3 RETURNING revision,default_ratio',
                Decimal(value['defaultRatio']), actor, expected_revision)
            if row is None:
                raise SystemSettingsError('SETTINGS_REVISION_CONFLICT', 409)
            return self.view(row)
        finally:
            await connection.close()


class UnavailableSimulationPreviewDefaultsRepository:
    async def get(self,*args):raise SystemSettingsError('SIMULATION_DEFAULTS_UNAVAILABLE',503)
    save=get

class InMemorySimulationPreviewDefaultsRepository:
    """Explicit test dependency sharing the single threshold owner."""
    def __init__(self,threshold):self.threshold,self.rows=threshold,{}
    async def get(self,model):
        return {'modelCode':model,**deepcopy(self.rows.get(model,{'revision':0,'defaults':{}})),
            'threshold':await self.threshold.get() if model=='STORAGE' else None}
    async def save(self,model,defaults,expected,threshold,actor):
        async with self.threshold.lock:
            old=self.rows.get(model,{'revision':0})
            if old['revision']!=expected or threshold and self.threshold.value['revision']!=threshold['expectedRevision']:
                raise SystemSettingsError('SIMULATION_DEFAULTS_REVISION_CONFLICT',409)
            self.rows[model]={'revision':expected+1,'defaults':deepcopy(defaults)}
            if threshold:self.threshold.value={'revision':threshold['expectedRevision']+1,'defaultRatio':threshold['defaultRatio']}
        return await self.get(model)

class PostgresSimulationPreviewDefaultsRepository:
    def __init__(self,url):self.url=url
    async def read(self,connection,model):
        row=await connection.fetchrow('SELECT p.revision,p.defaults,t.revision AS threshold_revision,t.default_ratio '
            'FROM (SELECT $1::text AS model) wanted LEFT JOIN simulation_preview_defaults p ON p.model_code=wanted.model '
            'LEFT JOIN storage_threshold_settings t ON wanted.model=\'STORAGE\' AND t.singleton=TRUE',model)
        if model=='STORAGE' and row['threshold_revision'] is None:raise SystemSettingsError('STORAGE_THRESHOLD_SETTINGS_UNAVAILABLE',503)
        return {'modelCode':model,'revision':row['revision'] or 0,'defaults':json.loads(row['defaults']) if isinstance(row['defaults'],str) else row['defaults'] or {},
            'threshold':PostgresStorageThresholdRepository.view({'revision':row['threshold_revision'],'default_ratio':row['default_ratio']}) if model=='STORAGE' else None}
    async def get(self,model):
        connection=await pooled_connect(self.url)
        try:return await self.read(connection,model)
        finally:await connection.close()
    async def save(self,model,defaults,expected,threshold,actor):
        from decimal import Decimal
        connection=await pooled_connect(self.url)
        try:
            async with connection.transaction():
                await connection.execute('SELECT pg_advisory_xact_lock(hashtext($1))','simulation-preview-defaults:'+model)
                row=await connection.fetchrow('SELECT revision FROM simulation_preview_defaults WHERE model_code=$1 FOR UPDATE',model)
                if (row['revision'] if row else 0)!=expected:raise SystemSettingsError('SIMULATION_DEFAULTS_REVISION_CONFLICT',409)
                if threshold:
                    changed=await connection.fetchrow('UPDATE storage_threshold_settings SET default_ratio=$1,revision=revision+1,updated_by=$2::uuid,updated_at=now() WHERE singleton=TRUE AND revision=$3 RETURNING revision',Decimal(threshold['defaultRatio']),actor,threshold['expectedRevision'])
                    if changed is None:raise SystemSettingsError('SIMULATION_DEFAULTS_REVISION_CONFLICT',409)
                await connection.execute('INSERT INTO simulation_preview_defaults(model_code,revision,defaults,updated_by) VALUES($1,$2,$3::jsonb,$4::uuid) ON CONFLICT(model_code) DO UPDATE SET revision=excluded.revision,defaults=excluded.defaults,updated_by=excluded.updated_by,updated_at=now()',model,expected+1,json.dumps(defaults),actor)
                result=await self.read(connection,model)
            return result
        finally:await connection.close()


class UnavailablePlatformContactRepository:
    async def get(self, *args):
        raise SystemSettingsError('PLATFORM_CONTACT_STORAGE_UNAVAILABLE', 503)

    save = get
    get_wechat_support_url = get


class PostgresPlatformContactRepository:
    def __init__(self, database_url):
        self.database_url = database_url

    async def _row(self, query, *params):
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=10)
            return await connection.fetchrow(query, *params)
        except (asyncpg.PostgresError, OSError, TimeoutError) as error:
            raise SystemSettingsError('PLATFORM_CONTACT_STORAGE_UNAVAILABLE', 503) from error
        finally:
            if connection is not None:
                await connection.close()

    @staticmethod
    def _view(row):
        return {
            'revision': row['revision'], 'phone': row['phone'],
            'groupQrCode': row['group_qr_code'], 'customerServiceQrCode': row['customer_service_qr_code'],
            'officialAccountQrCode': row['official_account_qr_code'], 'miniProgramQrCode': row['mini_program_qr_code'],
            'wechatCustomerServiceUrl': row['wechat_customer_service_url'],
        }

    async def get(self):
        row = await self._row(
            'SELECT revision,phone,group_qr_code,customer_service_qr_code, '
            'official_account_qr_code,mini_program_qr_code,wechat_customer_service_url '
            'FROM public.platform_contact_settings '
            'WHERE singleton=TRUE',
        )
        if row is None:
            raise SystemSettingsError('PLATFORM_CONTACT_STORAGE_UNAVAILABLE', 503)
        return self._view(row)

    async def get_wechat_support_url(self):
        row = await self._row('SELECT wechat_customer_service_url FROM public.platform_contact_settings WHERE singleton=TRUE')
        if row is None:
            raise SystemSettingsError('PLATFORM_CONTACT_STORAGE_UNAVAILABLE', 503)
        return row['wechat_customer_service_url']

    async def save(self, value, expected_revision, actor):
        row = await self._row(
            """
            UPDATE public.platform_contact_settings SET phone=$1, group_qr_code=$2, customer_service_qr_code=$3,
                wechat_customer_service_url=CASE WHEN $6 THEN $7 ELSE wechat_customer_service_url END,
                official_account_qr_code=CASE WHEN $8 THEN $9 ELSE official_account_qr_code END,
                mini_program_qr_code=CASE WHEN $10 THEN $11 ELSE mini_program_qr_code END,
                revision=revision+1, updated_by=$4, updated_at=now()
            WHERE singleton=TRUE AND revision=$5
            RETURNING revision,phone,group_qr_code,customer_service_qr_code,
                official_account_qr_code,mini_program_qr_code,wechat_customer_service_url
            """,
            value['phone'], value['groupQrCode'], value['customerServiceQrCode'], actor, expected_revision,
            'wechatCustomerServiceUrl' in value, value.get('wechatCustomerServiceUrl'),
            'officialAccountQrCode' in value, value.get('officialAccountQrCode'),
            'miniProgramQrCode' in value, value.get('miniProgramQrCode'),
        )
        if row is None:
            raise SystemSettingsError('PLATFORM_CONTACT_REVISION_CONFLICT', 409)
        return self._view(row)
