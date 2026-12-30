"""Typed product facts; missing facts never become zero or calculation defaults."""
from __future__ import annotations

from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StrictInt, model_validator


def _not_boolean(value):
    if isinstance(value, bool):
        raise ValueError("Boolean is not a product quantity")
    return value


Amount = Annotated[Decimal, BeforeValidator(_not_boolean), Field(ge=0, allow_inf_nan=False, max_digits=30, decimal_places=12)]
def _voltage_string(value):
    if type(value) is not str:
        raise ValueError('Voltage must be a decimal string')
    return value


Voltage = Annotated[Decimal, BeforeValidator(_voltage_string), Field(gt=0, allow_inf_nan=False, max_digits=30, decimal_places=12)]
SignedAmount = Annotated[Decimal, BeforeValidator(_not_boolean), Field(allow_inf_nan=False, max_digits=30, decimal_places=12)]
Category = Literal["PV_MODULE", "PV_INVERTER", "WIND", "STORAGE", "CHARGING", "DIESEL", "TRANSFORMER", "MATERIAL"]


class ProductValue(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProductPrice(ProductValue):
    currency: str = Field(default="CNY", pattern=r"^[A-Z]{3}$")
    unitPrice: Amount | None = None
    totalPrice: Amount | None = None
    basisQuantity: Amount | None = None
    basisUnit: str | None = Field(default=None, max_length=32)
    condition: str | None = Field(default=None, max_length=500)
    taxNote: str = Field(default="", max_length=2000)
    scopeNote: str = Field(default="", max_length=4000)
    quoteDate: str | None = Field(default=None, max_length=40)


class Dimensions(ProductValue):
    lengthMm: Amount | None = None
    widthMm: Amount | None = None
    heightMm: Amount | None = None
    depthMm: Amount | None = None
    text: str = Field(default="", max_length=1000)


class Weight(ProductValue):
    kg: Amount | None = None
    kgPerMeter: Amount | None = None
    text: str = Field(default="", max_length=1000)


class PowerCondition(ProductValue):
    powerKw: Amount
    condition: str = Field(min_length=1, max_length=500)


class PvModuleParameters(ProductValue):
    kind: Literal["PV_MODULE"] = "PV_MODULE"
    ratedPowerWp: Amount | None = None
    businessPowerWp: Amount | None = None
    vocV: Amount | None = None
    iscA: Amount | None = None
    vmpV: Amount | None = None
    impA: Amount | None = None
    efficiencyPercent: Amount | None = None
    gammaPmaxPercentPerC: SignedAmount | None = None
    betaVocPercentPerC: SignedAmount | None = None
    alphaIscPercentPerC: SignedAmount | None = None
    nmotC: SignedAmount | None = None
    maximumSystemVoltageV: Amount | None = None
    bifacialityPercent: Amount | None = None
    faceType: str | None = Field(default=None, max_length=300)
    encapsulation: str | None = Field(default=None, max_length=300)


class PvInverterParameters(ProductValue):
    kind: Literal["PV_INVERTER"] = "PV_INVERTER"
    businessPowerKw: Amount | None = None
    ratedPowerKw: Amount | None = None
    ratedPowerConditions: list[PowerCondition] = Field(default_factory=list, max_length=50)
    maximumActivePowerKw: Amount | None = None
    maximumApparentPowerKva: Amount | None = None
    role: Literal["GRID", "HYBRID", "OFFGRID"] | None = None
    phase: Literal["SINGLE", "THREE"] | None = None
    voltageAcV: Amount | None = None
    voltageAcOptionsV: list[Voltage] = Field(default_factory=list, max_length=50)
    voltageAcDefaultV: Voltage | None = None
    maximumVoltageDcV: Amount | None = None
    mpptMinimumV: Amount | None = None
    mpptMaximumV: Amount | None = None
    mpptCount: int | None = Field(default=None, ge=0, le=10000)
    maximumInputStringCount: StrictInt | None = Field(default=None, ge=0, le=10000)
    inputCountPerMppt: int | None = Field(default=None, ge=0, le=10000)
    maximumCurrentPerMpptA: Amount | None = None
    shortCircuitCurrentPerMpptA: Amount | None = None
    batteryMinimumV: Amount | None = None
    batteryMaximumV: Amount | None = None
    batteryChargePowerKw: Amount | None = None
    batteryDischargePowerKw: Amount | None = None
    backupRatedPowerKw: Amount | None = None
    maximumEfficiencyPercent: Amount | None = None
    bmsProtocols: list[str] = Field(default_factory=list, max_length=50)

    @model_validator(mode='after')
    def voltage_facts(self):
        options=self.voltageAcOptionsV
        if len(set(options))!=len(options):
            raise ValueError('PV_VOLTAGE_OPTIONS_DUPLICATE')
        if options and self.voltageAcV is not None and self.voltageAcV not in options:
            raise ValueError('PV_VOLTAGE_FACTS_CONFLICT')
        supported=options or ([self.voltageAcV] if self.voltageAcV is not None else [])
        if self.voltageAcDefaultV is not None and self.voltageAcDefaultV not in supported:
            raise ValueError('PV_VOLTAGE_DEFAULT_UNSUPPORTED')
        return self


class WindParameters(ProductValue):
    kind: Literal["WIND"] = "WIND"
    ratedPowerKw: Amount | None = None
    rotorDiameterM: Amount | None = None
    hubHeightM: Amount | None = None
    cutInSpeedMps: Amount | None = None
    ratedSpeedMps: Amount | None = None
    cutOutSpeedMps: Amount | None = None
    voltageOutputV: Amount | None = None
    powerCurveReference: str | None = Field(default=None, max_length=300)


class StorageParameters(ProductValue):
    kind: Literal["STORAGE"] = "STORAGE"
    # User-confirmed simulation parameters, not manufacturer test facts or an
    # instruction to apply degradation in the present calculation engines.
    simulationCycleLifeCount: StrictInt | None = Field(default=None, ge=0, le=10000)
    cyclesPerOnePercentSohLoss: StrictInt | None = Field(default=None, ge=0, le=10000)
    businessEnergyKwh: Amount | None = None
    ratedEnergyKwh: Amount | None = None
    ratedChargePowerKw: Amount | None = None
    ratedDischargePowerKw: Amount | None = None
    ratedOutputPowerKw: Amount | None = None
    continuousChargePowerKw: Amount | None = None
    continuousDischargePowerKw: Amount | None = None
    pcsRatedPowerKw: Amount | None = None
    usableEnergyKwh: Amount | None = None
    socMinimumPercent: Amount | None = None
    socMaximumPercent: Amount | None = None
    dodPercent: Amount | None = None
    chargeEfficiencyPercent: Amount | None = None
    dischargeEfficiencyPercent: Amount | None = None
    includesPcs: bool | None = None
    minimumVoltageV: Amount | None = None
    maximumVoltageV: Amount | None = None
    form: str | None = Field(default=None, max_length=300)
    bmsProtocols: list[str] = Field(default_factory=list, max_length=50)


class ChargingParameters(ProductValue):
    kind: Literal["CHARGING"] = "CHARGING"
    technology: Literal["AC", "DC"] | None = None
    ratedInputPowerKw: Amount | None = None
    ratedOutputPowerKw: Amount | None = None
    hostPowerKw: Amount | None = None
    perGunPowerKw: Amount | None = None
    connectorCount: int | None = Field(default=None, ge=0, le=10000)
    inputPhase: Literal["SINGLE", "THREE"] | None = None
    inputVoltageV: Amount | None = None
    outputMinimumV: Amount | None = None
    outputMaximumV: Amount | None = None
    maximumOutputCurrentA: Amount | None = None
    ratedEfficiencyPercent: Amount | None = None
    standbyPowerW: Amount | None = None
    powerAllocation: str | None = Field(default=None, max_length=1000)


class DieselParameters(ProductValue):
    kind: Literal["DIESEL"] = "DIESEL"
    businessPowerKw: Amount | None = None
    continuousPowerKw: Amount | None = None
    primePowerKw: Amount | None = None
    standbyPowerKw: Amount | None = None
    ratedApparentPowerKva: Amount | None = None
    frequencyHz: Amount | None = None
    outputVoltageV: Amount | None = None
    powerFactor: Amount | None = None
    ratedFuelLitersPerHour: Amount | None = None
    displacementLiters: Amount | None = None
    cylinderCount: int | None = Field(default=None, ge=0, le=10000)
    ratedSpeedRpm: Amount | None = None


class TransformerParameters(ProductValue):
    kind: Literal["TRANSFORMER"] = "TRANSFORMER"
    ratedCapacityKva: Amount | None = None
    role: Literal["STEP_UP", "STEP_DOWN"] | None = None
    highVoltageKv: Amount | None = None
    lowVoltageKv: Amount | None = None
    noLoadLossKw: Amount | None = None
    loadLossKw: Amount | None = None
    noLoadCurrentPercent: Amount | None = None
    shortCircuitImpedancePercent: Amount | None = None
    connectionGroup: str | None = Field(default=None, max_length=300)


class MaterialParameters(ProductValue):
    kind: Literal["MATERIAL"] = "MATERIAL"
    specification: str | None = Field(default=None, max_length=1000)
    material: str | None = Field(default=None, max_length=1000)
    ratedVoltageText: str | None = Field(default=None, max_length=1000)
    nominalSectionText: str | None = Field(default=None, max_length=1000)
    soilCurrentA: Amount | None = None
    airCurrentA: Amount | None = None
    resistanceOhmPerKm: Amount | None = None
    reactanceOhmPerKm: Amount | None = None
    outerDiameterMm: Amount | None = None


Parameters = Annotated[
    PvModuleParameters | PvInverterParameters | WindParameters | StorageParameters |
    ChargingParameters | DieselParameters | TransformerParameters | MaterialParameters,
    Field(discriminator="kind"),
]


class ProductDraft(ProductValue):
    name: str = Field(min_length=1, max_length=500)
    category: Category
    subcategory: str = Field(default="", max_length=100)
    brand: str = Field(default="", max_length=300)
    model: str = Field(default="", max_length=300)
    description: str = Field(default="", max_length=4000)
    dimensions: Dimensions = Field(default_factory=Dimensions)
    weight: Weight = Field(default_factory=Weight)
    parameters: Parameters
    price: ProductPrice = Field(default_factory=ProductPrice)

    @model_validator(mode="after")
    def matching_category(self):
        if self.parameters.kind != self.category:
            raise ValueError("Product category and technical parameters disagree")
        if not self.name.strip():
            raise ValueError("Product name is required")
        return self


class SceneProductReference(ProductValue):
    """Product identity only; configuration never owns a copy of product facts."""
    productId: str = Field(min_length=1, max_length=160)
    ownership: Literal["PLATFORM", "PERSONAL"]
    ownerUserId: str | None = Field(pattern=r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

    @model_validator(mode="after")
    def valid_identity(self):
        if not self.productId.strip():
            raise ValueError("Product identity is required")
        if (self.ownership == "PLATFORM") != (self.ownerUserId is None):
            raise ValueError("Product ownership and owner disagree")
        return self


class SceneConfigurationDraft(ProductValue):
    """Mutable matching selection against one existing taxonomy entry."""
    baseSceneId: str = Field(min_length=1, max_length=160)
    roles: dict[str, Annotated[list[SceneProductReference], Field(max_length=200)]] = Field(max_length=20)

    @model_validator(mode="after")
    def valid_references(self):
        if not self.baseSceneId.strip():
            raise ValueError("Base scene identity is required")
        for references in self.roles.values():
            keys = [(ref.ownership, ref.ownerUserId, ref.productId) for ref in references]
            if len(set(keys)) != len(keys):
                raise ValueError("Duplicate product reference")
        return self


class SceneAssociation(ProductValue):
    """An association with an imported business scene, never a model preset/release."""
    sceneId: str = Field(min_length=1, max_length=160)
    name: str = Field(min_length=1, max_length=500)
    modelCode: Literal["PV", "WIND", "STORAGE", "CHARGING", "DIESEL"]
    sourceVersion: str = Field(min_length=1, max_length=100)
    sourceSha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    pluginReleaseId: None = None  # No verified runtime binding exists in this slice.
    primaryClass: Literal["户用", "工商业", "集中式"] | None = None
    order: int | None = Field(default=None, ge=1, le=10000)
    manualOnlyProductIds: list[str] = Field(default_factory=list, max_length=200)
    roles: dict[str, list[str]] = Field(max_length=20)
    conditions: str = Field(default="", max_length=10000)

    @model_validator(mode="after")
    def valid_roles(self):
        allowed = {"PV_MODULE", "PV_INVERTER", "PV_INVERTER_1500_800", "PV_INVERTER_1600_1000",
                   "STORAGE", "WIND", "CHARGING", "DIESEL", "TRANSFORMER", "MATERIAL"}
        if not set(self.roles) <= allowed:
            raise ValueError("Unknown product role")
        for ids in self.roles.values():
            if len(ids) > 200 or len(set(ids)) != len(ids) or any(not identity.strip() or len(identity) > 160 for identity in ids):
                raise ValueError("Invalid or duplicate product reference")
        manual = self.manualOnlyProductIds
        if len(set(manual)) != len(manual) or any(not identity.strip() or len(identity)>160 for identity in manual):
            raise ValueError("Invalid manual product reference")
        if set(manual).intersection(identity for ids in self.roles.values() for identity in ids):
            raise ValueError("Manual-only products cannot be automatic candidates")
        return self


class SceneConfigurationReference(SceneAssociation):
    """Preserve the existing importer's lineage without extending old project DTOs."""
    taxonomyVersion: str | None = Field(default=None, min_length=1, max_length=100)
    taxonomySha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    taxonomyDocumentId: str | None = Field(default=None, max_length=160)
    mappingDocumentId: str | None = Field(default=None, max_length=160)
    taxonomyLine: StrictInt | None = Field(default=None, ge=1)
    mappingLine: StrictInt | None = Field(default=None, ge=1)
