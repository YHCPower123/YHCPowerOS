from uuid import UUID

from .models import PlatformContactSettings, UpdateSettings, StorageThresholdSettings


class SystemUpdateSettingsService:
    def __init__(self, repository):
        self.repository = repository

    async def get(self):
        return await self.repository.get()

    async def save(self, settings, expected_revision, trusted_actor):
        value = UpdateSettings.model_validate(settings).model_dump(mode='json')
        return await self.repository.save(value, expected_revision, UUID(trusted_actor))


class StorageThresholdSettingsService:
    def __init__(self, repository):
        self.repository = repository

    async def get(self):
        return await self.repository.get()

    async def save(self, settings, expected_revision, trusted_actor):
        value = StorageThresholdSettings.model_validate(settings).model_dump(mode='json')
        return await self.repository.save(value, expected_revision, UUID(trusted_actor))

class SimulationPreviewDefaultsService:
    def __init__(self,repository,manage_country_tax=False):self.repository=repository;self.manage_country_tax=manage_country_tax

    @staticmethod
    def model(model):
        if model not in ('PV','STORAGE','WIND','CHARGING','DIESEL'):
            from .models import SystemSettingsError
            raise SystemSettingsError('SIMULATION_DEFAULTS_MODEL_INVALID',422)

    async def get(self,model):
        self.model(model)
        return await self.repository.get(model)

    async def save(self,model,body,trusted_actor):
        from .models import SaveSimulationPreviewDefaults,PvPreviewDefaults,StoragePreviewDefaults,WindPreviewDefaults,ChargingPreviewDefaults,DieselPreviewDefaults,SystemSettingsError
        self.model(model);value=SaveSimulationPreviewDefaults.model_validate(body)
        if (model=='STORAGE')!=(value.threshold is not None):
            raise SystemSettingsError('SIMULATION_DEFAULTS_THRESHOLD_REQUIRED',422)
        parsed={'PV':PvPreviewDefaults,'STORAGE':StoragePreviewDefaults,'WIND':WindPreviewDefaults,'CHARGING':ChargingPreviewDefaults,'DIESEL':DieselPreviewDefaults}[model].model_validate(value.defaults)
        defaults=parsed.model_dump(mode='json',exclude_unset=True)
        if self.manage_country_tax:
            old=await self.repository.get(model)
            for kind,profile in (defaults.get('economicProfiles') or {}).items():
                tax=profile.get('taxParameters') or {}
                previous=(old.get('defaults',{}).get('economicProfiles') or {}).get(kind,{})
                if 'tiers' in tax and tax['tiers']!=(previous.get('taxParameters') or {}).get('tiers'):
                    raise SystemSettingsError('TAX_RULE_OWNED_BY_FINANCE',422)
        if model in ('CHARGING','DIESEL'):
            import json
            envelope={'modelCode':model,'revision':9007199254740991,'defaults':defaults,'threshold':None}
            limit = 65_536 if model == 'CHARGING' else 16_384
            if len(json.dumps(envelope,ensure_ascii=False,separators=(',',':')).encode()) > limit:
                raise SystemSettingsError('SIMULATION_DEFAULTS_PAYLOAD_TOO_LARGE',422)
        return await self.repository.save(model,defaults,value.expectedRevision,
            value.threshold.model_dump(mode='json') if value.threshold else None,UUID(trusted_actor))


class PlatformContactSettingsService:
    def __init__(self, repository):
        self.repository = repository

    async def get(self):
        return await self.repository.get()

    async def get_wechat_support(self):
        import qrcode

        url = await self.repository.get_wechat_support_url()
        if url is None:
            return {'url': None, 'qrModules': None}
        qr = qrcode.QRCode(box_size=1, border=4)
        qr.add_data(url)
        return {'url': url, 'qrModules': [
            ''.join('1' if cell else '0' for cell in row) for row in qr.get_matrix()
        ]}

    async def save(self, settings, expected_revision, trusted_actor):
        value = PlatformContactSettings.model_validate(settings).model_dump(mode='json', exclude_unset=True)
        return await self.repository.save(value, expected_revision, UUID(trusted_actor))
