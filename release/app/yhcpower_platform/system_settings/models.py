import base64
import binascii
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from .economic_defaults import ModelEconomicDefaults


class SystemSettingsError(Exception):
    def __init__(self, code: str, status: int):
        super().__init__(code)
        self.code, self.status = code, status


class UpdateSettings(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    startupDelayMinutes: int = Field(ge=0)
    checkMode: Literal['EVERY_STARTUP', 'INTERVAL_DAYS']
    intervalDays: int | None

    @model_validator(mode='after')
    def check_interval(self):
        if self.checkMode == 'INTERVAL_DAYS':
            if self.intervalDays is None or self.intervalDays < 1:
                raise ValueError('intervalDays must be positive for INTERVAL_DAYS')
        elif self.intervalDays is not None:
            raise ValueError('intervalDays must be null for EVERY_STARTUP')
        return self


class SaveSettings(UpdateSettings):
    expectedRevision: int = Field(ge=1)


class StorageThresholdSettings(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    defaultRatio: str = Field(max_length=160, pattern=r'^-?(?:0|[1-9][0-9]*)(?:\.[0-9]{1,4})?$')


class SaveStorageThresholdSettings(StorageThresholdSettings):
    expectedRevision: int = Field(ge=1)

# Preview presets, never product data or professional model rules.
from typing import Annotated
PreviewDecimal = Annotated[str, Field(strict=True, max_length=160, pattern=r'^[0-9]{1,30}(?:\.[0-9]{1,24})?$')]

class PreviewValues(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)

class EquipmentPreviewOverride(PreviewValues):
    mode: Literal['PRODUCT','PREVIEW_OVERRIDE']
    value: PreviewDecimal | None = None

    @model_validator(mode='after')
    def mode_value(self):
        if self.mode == 'PRODUCT' and 'value' in self.model_fields_set:
            raise ValueError('product mode must not copy a product value')
        if self.mode == 'PREVIEW_OVERRIDE' and 'value' not in self.model_fields_set:
            raise ValueError('override needs a value or clear')
        return self

class EquipmentPreviewDefaults(PreviewValues):
    ratedEnergyKwh: EquipmentPreviewOverride | None = None
    ratedChargePowerKw: EquipmentPreviewOverride | None = None
    ratedDischargePowerKw: EquipmentPreviewOverride | None = None

class PvPreviewDefaults(ModelEconomicDefaults):
    householdVoltageV: Literal['110','220','380'] | None = None
    roof: Literal['FLAT','SLOPED','COLOR_STEEL'] | None = None
    availableAreaM2: PreviewDecimal | None = None
    ratedCapacityKva: PreviewDecimal | None = None
    safetyRatio: PreviewDecimal | None = None
    areaUtilizationRatio: PreviewDecimal | None = None
    projectionFactor: PreviewDecimal | None = None
    totalEfficiencyRatio: PreviewDecimal | None = None
    installationMode: Literal['CUSTOM','FLAT','BALANCED','ROOF'] | None = None
    tiltDeg: PreviewDecimal | None = None
    azimuthDeg: PreviewDecimal | None = None
    groundAlbedo: PreviewDecimal | None = None
    modulesPerString: Annotated[str,Field(strict=True,pattern=r'^[1-9][0-9]{0,29}$')] | None = None
    dcLengthM: PreviewDecimal | None = None
    acLengthM: PreviewDecimal | None = None
    powerFactor: PreviewDecimal | None = None

    @model_validator(mode='after')
    def ranges(self):
        from decimal import Decimal
        for field in self.model_fields_set:
            value=getattr(self,field)
            if value is None or field in ('roof','installationMode','economicProfiles'):continue
            n=Decimal(value)
            if field in ('safetyRatio','areaUtilizationRatio','totalEfficiencyRatio','powerFactor') and not 0<n<=1:
                raise ValueError(field+' outside ratio range')
            if field=='groundAlbedo' and n>1 or field=='tiltDeg' and n>180 or field=='azimuthDeg' and n>360:
                raise ValueError(field+' outside range')
            if field in ('availableAreaM2','ratedCapacityKva','projectionFactor') and n<=0:
                raise ValueError(field+' must be positive')
        return self

class StoragePreviewDefaults(ModelEconomicDefaults):
    chargingStrategy: Literal['AUTO','RENEWABLE_FIRST','ARBITRAGE_FIRST','VPP_FIRST'] | None = None
    operatingYears: Annotated[str,Field(strict=True,pattern=r'^[1-9][0-9]{0,3}$')] | None = None
    replacementMode: Literal['SOH_THRESHOLD','CUMULATIVE_EFC'] | None = None
    sohThreshold: PreviewDecimal | None = None
    confidenceRatio: PreviewDecimal | None = None
    ratedCapacityKva: PreviewDecimal | None = None
    safetyRatio: PreviewDecimal | None = None
    minSoc: PreviewDecimal | None = None
    maxSoc: PreviewDecimal | None = None
    initialSoc: PreviewDecimal | None = None
    soh: PreviewDecimal | None = None
    chargeEfficiency: PreviewDecimal | None = None
    dischargeEfficiency: PreviewDecimal | None = None
    dischargeLoadReserveKw: PreviewDecimal | None = None
    minimumSpreadMode: Literal['REFERENCE_RATIO','EXPLICIT_AMOUNT'] | None = None
    minimumSpreadCnyPerKwh: PreviewDecimal | None = None
    equipmentOverrides: EquipmentPreviewDefaults | None = None

    @model_validator(mode='after')
    def ranges(self):
        from decimal import Decimal
        for field in ('safetyRatio','minSoc','maxSoc','initialSoc','soh','chargeEfficiency','dischargeEfficiency','sohThreshold','confidenceRatio'):
            value=getattr(self,field)
            if value is not None and (Decimal(value)>1 or field in ('safetyRatio','soh','chargeEfficiency','dischargeEfficiency','sohThreshold') and Decimal(value)<=0):
                raise ValueError(field+' outside ratio range')
        if self.ratedCapacityKva is not None and Decimal(self.ratedCapacityKva)<=0:
            raise ValueError('ratedCapacityKva must be positive')
        if self.minimumSpreadMode=='REFERENCE_RATIO' and self.minimumSpreadCnyPerKwh is not None:
            raise ValueError('regional derived money is not a uniform default')
        if 'minimumSpreadCnyPerKwh' in self.model_fields_set and self.minimumSpreadMode!='EXPLICIT_AMOUNT':
            raise ValueError('explicit money requires explicit amount mode')
        if self.minimumSpreadMode=='EXPLICIT_AMOUNT' and 'minimumSpreadCnyPerKwh' not in self.model_fields_set:
            raise ValueError('explicit amount or clear required')
        if self.minSoc is not None and self.maxSoc is not None and Decimal(self.minSoc)>=Decimal(self.maxSoc):
            raise ValueError('minSoc must be below maxSoc')
        return self

class PreviewThresholdSave(StorageThresholdSettings):
    expectedRevision: int = Field(ge=1,strict=True)

class WindFormalDefaults(PreviewValues):
    generationUtilizationRatio: PreviewDecimal | None = None
    operatingYears: Annotated[str,Field(strict=True,pattern=r'^[1-9][0-9]{0,3}$')] | None = None
    annualDegradationRatio: PreviewDecimal | None = None
    confidenceRatio: PreviewDecimal | None = None

    @model_validator(mode='after')
    def ranges(self):
        from decimal import Decimal
        for key in ('generationUtilizationRatio','annualDegradationRatio','confidenceRatio'):
            value=getattr(self,key)
            if value is None:continue
            number=Decimal(value)
            if number>1 or key=='generationUtilizationRatio' and number<=0 or key=='annualDegradationRatio' and number>=1:
                raise ValueError(key+' outside ratio range')
        return self


class WindPreviewDefaults(ModelEconomicDefaults):
    ratedCapacityKva: PreviewDecimal | None = None
    safetyRatio: PreviewDecimal | None = None
    generationUtilizationRatio: PreviewDecimal | None = None
    formalProfiles: dict[Literal['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'],WindFormalDefaults] | None = None

    @model_validator(mode='after')
    def ranges(self):
        from decimal import Decimal
        for field in self.model_fields_set:
            value=getattr(self,field)
            if value is None or field in ('formalProfiles','economicProfiles'):continue
            number=Decimal(value)
            if number<=0 or field!='ratedCapacityKva' and number>1:
                raise ValueError(field+' outside range')
        return self

class ChargingSceneDefaults(PreviewValues):
    source: Annotated[str, Field(max_length=1000)] | None = None
    kind: Literal['SUPER', 'FAST', 'SLOW'] | None = None
    count: Annotated[int, Field(ge=0, le=9007199254740991)] | None = None
    ratedPowerKw: PreviewDecimal | None = None
    powerSide: Literal['GRID', 'BATTERY'] | None = None
    areaPerEquipmentM2: PreviewDecimal | None = None
    averageDailySessions: PreviewDecimal | None = None
    averageDailySessionsPerPile: PreviewDecimal | None = None
    averageRequestedEnergyKwhPerSession: PreviewDecimal | None = None
    weekdayDemandWeights: list[PreviewDecimal] | None = None
    weekendDemandWeights: list[PreviewDecimal] | None = None
    weekdayAvailability: list[PreviewDecimal] | None = None
    weekendAvailability: list[PreviewDecimal] | None = None

    @model_validator(mode='after')
    def curves(self):
        from decimal import Decimal, localcontext
        if self.ratedPowerKw is not None and Decimal(self.ratedPowerKw) == 0:
            raise ValueError('ratedPowerKw must be positive')
        with localcontext() as ctx:
            ctx.prec = 80
            for key in ('weekdayDemandWeights', 'weekendDemandWeights', 'weekdayAvailability', 'weekendAvailability'):
                values = getattr(self, key)
                if values is None:
                    continue
                if len(values) != 24 or any(Decimal(v) > 1 for v in values):
                    raise ValueError(key + ' requires 24 ratios in [0,1]')
                if key.endswith('Weights') and sum(map(Decimal, values)) != 1:
                    raise ValueError(key + ' must sum to one')
        return self


class ChargingEquipmentDefaults(PreviewValues):
    source: Annotated[str, Field(max_length=1000)] | None = None
    equivalentEfficiency: PreviewDecimal | None = None
    effectivePowerRatio: PreviewDecimal | None = None
    availability: PreviewDecimal | None = None

    @model_validator(mode='after')
    def ratios(self):
        from decimal import Decimal
        for key in ('equivalentEfficiency', 'effectivePowerRatio', 'availability'):
            value = getattr(self, key)
            if value is not None and (Decimal(value) > 1 or key == 'equivalentEfficiency' and Decimal(value) <= 0):
                raise ValueError(key + ' outside ratio range')
        return self


class ChargingPreviewDefaults(ModelEconomicDefaults):
    strategy: Literal['IMMEDIATE', 'LOW_PRICE_FIRST', 'PEAK_SHAVING'] | None = None
    auxiliaryEnabled: bool | None = None
    auxiliaryPowerKw: PreviewDecimal | None = None
    importLimitKw: PreviewDecimal | None = None
    connectionSource: Annotated[str, Field(max_length=1000)] | None = None
    sceneProfiles: dict[Annotated[str, Field(min_length=1, max_length=160)], ChargingSceneDefaults] | None = None
    equipmentProfiles: dict[Literal['SUPER', 'FAST', 'SLOW'], ChargingEquipmentDefaults] | None = None


class DieselEquipmentDefaults(PreviewValues):
    configurationVersion: Annotated[str,Field(min_length=1,max_length=160)] | None = None
    source: Annotated[str,Field(max_length=1000)] | None = None
    ratedPowerKw: PreviewDecimal | None = None
    minStableLoadRatio: PreviewDecimal | None = None
    maxOutputRatio: PreviewDecimal | None = None
    capacityDerateFactor: PreviewDecimal | None = None
    availabilityFactor: PreviewDecimal | None = None
    reserveRatio: PreviewDecimal | None = None
    fuelSlopeLPerKwh: PreviewDecimal | None = None
    fuelInterceptLPerHourPerOnlineUnit: PreviewDecimal | None = None
    startupFuelLPerStart: PreviewDecimal | None = None

    @model_validator(mode='after')
    def ranges(self):
        from decimal import Decimal
        if self.ratedPowerKw is not None and Decimal(self.ratedPowerKw) == 0:
            raise ValueError('ratedPowerKw must be positive')
        for key in ('minStableLoadRatio','maxOutputRatio','capacityDerateFactor','availabilityFactor','reserveRatio','fuelSlopeLPerKwh'):
            value=getattr(self,key)
            if value is None: continue
            n=Decimal(value)
            if key!='fuelSlopeLPerKwh' and n>1 or key in ('minStableLoadRatio','maxOutputRatio','fuelSlopeLPerKwh') and n<=0:
                raise ValueError(key+' outside range')
        if self.minStableLoadRatio is not None and self.maxOutputRatio is not None and Decimal(self.minStableLoadRatio)>Decimal(self.maxOutputRatio):
            raise ValueError('minimum must not exceed maximum')
        return self

class DieselSceneDefaults(PreviewValues):
    source: Annotated[str,Field(max_length=1000)] | None = None
    noOutageAssumption: bool | None = None
    criticalLoadRatio: PreviewDecimal | None = None
    peakShavingLimitKw: PreviewDecimal | None = None
    initialOnlineUnits: Annotated[int,Field(strict=True,ge=0,le=9007199254740991)] | None = None

    @model_validator(mode='after')
    def ranges(self):
        from decimal import Decimal
        if self.criticalLoadRatio is not None and Decimal(self.criticalLoadRatio)>1: raise ValueError('criticalLoadRatio outside range')
        return self

class DieselPreviewDefaults(ModelEconomicDefaults):
    strategy: Literal['EMERGENCY_BACKUP','PEAK_SHAVING'] | None = None
    fuelSupplyMode: Literal['CONTINUOUS'] | None = None
    equipmentProfiles: dict[Annotated[str,Field(min_length=1,max_length=160)],DieselEquipmentDefaults] | None = None
    sceneProfiles: dict[Annotated[str,Field(min_length=1,max_length=160)],DieselSceneDefaults] | None = None

class SaveSimulationPreviewDefaults(PreviewValues):
    expectedRevision: int = Field(ge=0,le=9007199254740990,strict=True)
    defaults: dict
    threshold: PreviewThresholdSave | None = None


PLATFORM_CONTACT_IMAGE_BYTES = 512 * 1024
PLATFORM_CONTACT_IMAGE_URL_LENGTH = 4 * ((PLATFORM_CONTACT_IMAGE_BYTES + 2) // 3) + len('data:image/jpeg;base64,')
_PLATFORM_CONTACT_IMAGE_URL = re.compile(r'data:image/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})')
_WECHAT_CONTACT_QUERY = r'(?:id|enc_scene|encScene|scene_param)=[A-Za-z0-9_.~%+=-]+'
_WECHAT_CONTACT_URL = re.compile(
    rf'https://work\.weixin\.qq\.com/(?:kfid|kf)/[A-Za-z0-9_-]+(?:\?{_WECHAT_CONTACT_QUERY}(?:&{_WECHAT_CONTACT_QUERY})*)?'
)
_JPEG_FRAME_MARKERS = frozenset({0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF})


def _contact_image_size(mime: str, image: bytes) -> tuple[int, int]:
    if mime == 'png':
        if (len(image) >= 45 and image.startswith(b'\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR')
                and image.endswith(b'\x00\x00\x00\x00IEND\xaeB\x60\x82') and b'IDAT' in image):
            return int.from_bytes(image[16:20], 'big'), int.from_bytes(image[20:24], 'big')
        return 0, 0
    if not (image.startswith(b'\xff\xd8\xff') and image.endswith(b'\xff\xd9') and b'\xff\xda' in image):
        return 0, 0
    offset = 2
    while offset + 4 <= len(image) and image[offset] == 0xff:
        while offset < len(image) and image[offset] == 0xff:
            offset += 1
        if offset + 3 > len(image):
            break
        marker = image[offset]
        offset += 1
        size = int.from_bytes(image[offset:offset + 2], 'big')
        if size < 2 or offset + size > len(image) or marker in (0xD9, 0xDA):
            break
        if marker in _JPEG_FRAME_MARKERS and size >= 8:
            return int.from_bytes(image[offset + 5:offset + 7], 'big'), int.from_bytes(image[offset + 3:offset + 5], 'big')
        offset += size
    return 0, 0


class PlatformContactSettings(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    phone: str = Field(max_length=80)
    groupQrCode: str | None = Field(max_length=PLATFORM_CONTACT_IMAGE_URL_LENGTH)
    customerServiceQrCode: str | None = Field(max_length=PLATFORM_CONTACT_IMAGE_URL_LENGTH)
    officialAccountQrCode: str | None = Field(default=None, max_length=PLATFORM_CONTACT_IMAGE_URL_LENGTH)
    miniProgramQrCode: str | None = Field(default=None, max_length=PLATFORM_CONTACT_IMAGE_URL_LENGTH)
    wechatCustomerServiceUrl: str | None = Field(default=None, max_length=512)

    @field_validator('wechatCustomerServiceUrl')
    @classmethod
    def validate_wechat_contact_url(cls, value):
        if value is not None and not _WECHAT_CONTACT_URL.fullmatch(value):
            raise ValueError('Expected a public Enterprise WeChat customer service link')
        return value

    @field_validator('phone')
    @classmethod
    def validate_phone(cls, value):
        if value and not value.isprintable():
            raise ValueError('Phone must contain printable characters')
        return value.strip()

    @field_validator('groupQrCode', 'customerServiceQrCode', 'officialAccountQrCode', 'miniProgramQrCode')
    @classmethod
    def validate_contact_image(cls, value):
        if value is None:
            return value
        match = _PLATFORM_CONTACT_IMAGE_URL.fullmatch(value)
        if match:
            mime, payload = match.groups()
            try:
                image = base64.b64decode(payload, validate=True)
            except binascii.Error:
                image = b''
            if len(image) <= PLATFORM_CONTACT_IMAGE_BYTES and all(
                    1 <= dimension <= 4096 for dimension in _contact_image_size(mime, image)):
                return value
        raise ValueError('Expected a PNG/JPEG up to 512 KiB and 4096 pixels per side')


class SavePlatformContactSettings(PlatformContactSettings):
    expectedRevision: int = Field(ge=1, lt=9007199254740991)
