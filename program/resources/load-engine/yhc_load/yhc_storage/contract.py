"""Internal pure input types; not a publication or dispatch admission claim."""
from dataclasses import dataclass
from fractions import Fraction
from typing import Any

class StorageInputError(ValueError):
    pass

@dataclass(frozen=True)
class StorageIntegerConfiguration:
    count: int
    nominal_energy_kwh: Fraction
    charge_power_kw: Fraction
    discharge_power_kw: Fraction
    status: str
    physical: 'PhysicalReplay | None'
    price_value: 'ReplayPriceValue | None'
    power_satisfied: bool | None
    cycle_satisfied: bool | None

def source_type_code(source_type: str) -> int:
    """ESS-LIFECYCLE-NUMERIC-01 section 10.2; not alphabetical ordering."""
    if source_type == "GRID":
        return 1
    if source_type == "WIND":
        return 2
    if source_type == "PV":
        return 3
    raise StorageInputError("PATH_TYPE_INVALID")


def strict_object(raw: Any, names: tuple[str, ...], code: str) -> dict:
    if type(raw) is not dict or set(raw) != set(names):
        raise StorageInputError(code)
    return raw

def identity(value: Any, code: str) -> str:
    if type(value) is not str or not value.strip() or value != value.strip():
        raise StorageInputError(code)
    return value

@dataclass(frozen=True)
class NumericContract:
    contract_id: str
    version: int
    input_scale: int
    max_integer_digits: int
    max_fraction_digits: int
    checked_integer_bits: int
    max_candidate_evaluations: int
    max_solver_iterations_per_candidate: int
    max_energy_lots: int
    max_overlapping_reserve_windows: int

    def __post_init__(self):
        identity(self.contract_id, "NUMERIC_CONTRACT_INVALID")
        fields = (self.version, self.max_integer_digits, self.max_fraction_digits,
                  self.checked_integer_bits, self.max_candidate_evaluations,
                  self.max_solver_iterations_per_candidate, self.max_energy_lots,
                  self.max_overlapping_reserve_windows)
        if any(type(v) is not int or v <= 0 for v in fields):
            raise StorageInputError("NUMERIC_CONTRACT_INVALID")
        if type(self.input_scale) is not int or self.input_scale != 4:
            raise StorageInputError("NUMERIC_CONTRACT_INVALID")

_NUMERIC_FIELDS = ("contractId", "version", "inputScale", "maxIntegerDigits", "maxFractionDigits",
                   "checkedIntegerBits", "maxCandidateEvaluations", "maxSolverIterationsPerCandidate",
                   "maxEnergyLots", "maxOverlappingReserveWindows")

def parse_numeric_contract(raw: Any) -> NumericContract:
    v = strict_object(raw, _NUMERIC_FIELDS, "NUMERIC_CONTRACT_INVALID")
    return NumericContract(*(v[k] for k in _NUMERIC_FIELDS))

@dataclass(frozen=True)
class DecimalClaim:
    raw: str
    exact: Fraction
    internal: Fraction
    internal_text: str

@dataclass(frozen=True)
class ProductFacts:
    product_id: str
    configuration_version: str
    rated_energy_kwh: DecimalClaim
    rated_charge_power_kw: DecimalClaim
    rated_discharge_power_kw: DecimalClaim

def parse_product(raw: Any, limits: NumericContract) -> ProductFacts:
    from .numeric import business_energy_claim, decimal_claim
    v = strict_object(raw, ("productId", "configurationVersion", "ratedEnergyKwh",
                           "ratedChargePowerKw", "ratedDischargePowerKw"), "STORAGE_PRODUCT_INPUT_INVALID")
    if any(v[k] is None for k in ("ratedEnergyKwh", "ratedChargePowerKw", "ratedDischargePowerKw")):
        raise StorageInputError("STORAGE_PRODUCT_FACT_MISSING")
    energy = business_energy_claim(v["ratedEnergyKwh"], limits)
    if energy.internal <= 0:
        raise StorageInputError("STORAGE_PRODUCT_ENERGY_INVALID")
    return ProductFacts(identity(v["productId"], "STORAGE_PRODUCT_INPUT_INVALID"),
                        identity(v["configurationVersion"], "STORAGE_PRODUCT_INPUT_INVALID"),
                        energy, decimal_claim(v["ratedChargePowerKw"], limits),
                        decimal_claim(v["ratedDischargePowerKw"], limits))

@dataclass(frozen=True)
class CapacityPolicy:
    policy_id: str
    version: int
    lower_bound_kwh: Fraction
    upper_bound_kwh: Fraction
    quantum_kwh: Fraction
    lower_source: str
    upper_source: str
    upper_margin_policy: str
    lower_claim: DecimalClaim
    upper_claim: DecimalClaim
    quantum_claim: DecimalClaim

@dataclass(frozen=True)
class StoragePhysics:
    parameter_snapshot_id: str
    min_soc: DecimalClaim
    max_soc: DecimalClaim
    charge_efficiency: DecimalClaim
    discharge_efficiency: DecimalClaim
    soh: DecimalClaim
    auxiliary_battery_loss_kwh: tuple[DecimalClaim, ...]

@dataclass(frozen=True)
class FormalStoragePhysics(StoragePhysics):
    # Separate type: legacy seven-tier input/hash shape stays unchanged.
    initial_soc: DecimalClaim


def parse_formal_physics(raw: Any, initial_soc: Any, limits: NumericContract) -> FormalStoragePhysics:
    from .numeric import decimal_claim
    base = parse_physics(raw, limits)
    initial = decimal_claim(initial_soc, limits)
    if not base.min_soc.exact <= initial.exact <= base.max_soc.exact:
        raise StorageInputError('STORAGE_PHYSICS_INVALID')
    return FormalStoragePhysics(**vars(base), initial_soc=initial)

def parse_physics(raw: Any, limits: NumericContract) -> StoragePhysics:
    from .numeric import decimal_claim
    code = "STORAGE_PHYSICS_INVALID"
    v = strict_object(raw, ("parameterSnapshotId", "minSoc", "maxSoc", "chargeEfficiency",
                           "dischargeEfficiency", "soh", "auxiliaryBatteryLossKwh"), code)
    minimum, maximum, charge, discharge, soh = (
        decimal_claim(v[k], limits) for k in ("minSoc", "maxSoc", "chargeEfficiency", "dischargeEfficiency", "soh"))
    if (not 0 <= minimum.exact <= maximum.exact <= 1 or not 0 <= soh.exact <= 1
            or not 0 <= minimum.internal <= maximum.internal <= 1 or not 0 <= soh.internal <= 1):
        raise StorageInputError(code)
    if (not 0 < charge.exact <= 1 or not 0 < discharge.exact <= 1
            or not 0 < charge.internal <= 1 or not 0 < discharge.internal <= 1):
        raise StorageInputError(code)
    losses = v["auxiliaryBatteryLossKwh"]
    if type(losses) is not list or len(losses) != 8760:
        raise StorageInputError(code)
    return StoragePhysics(identity(v["parameterSnapshotId"], code), minimum, maximum, charge, discharge, soh,
                          tuple(decimal_claim(x, limits) for x in losses))

def parse_capacity_policy(raw: Any, limits: NumericContract) -> CapacityPolicy:
    from .numeric import business_energy_claim
    v = strict_object(raw, ("policyId", "version", "lowerBoundKwh", "upperBoundKwh", "quantumKwh",
                           "lowerSource", "upperSource", "upperMarginPolicy"), "CAPACITY_POLICY_INVALID")
    if type(v["version"]) is not int or v["version"] <= 0:
        raise StorageInputError("CAPACITY_POLICY_INVALID")
    settings = (v[k] for k in ("lowerBoundKwh", "upperBoundKwh", "quantumKwh"))
    claims = []
    for raw_value in settings:
        if type(raw_value) is str and "." in raw_value and len(raw_value.rsplit(".", 1)[1]) > 2:
            raise StorageInputError("CAPACITY_POLICY_INVALID_PRECISION")
        claims.append(business_energy_claim(raw_value, limits))
    claims = tuple(claims)
    bounds = tuple(claim.internal for claim in claims)
    if (claims[0].exact <= 0 or claims[1].exact < claims[0].exact or claims[2].exact <= 0
            or bounds[0] <= 0 or bounds[1] < bounds[0] or bounds[2] <= 0):
        raise StorageInputError("CAPACITY_POLICY_INVALID")
    return CapacityPolicy(identity(v["policyId"], "CAPACITY_POLICY_INVALID"), v["version"], *bounds,
                          *(identity(v[k], "CAPACITY_POLICY_INVALID")
                            for k in ("lowerSource", "upperSource", "upperMarginPolicy")), *claims)

@dataclass(frozen=True)
class SourceSeries:
    source_type: str
    source_snapshot_id: str
    owner_id: str
    path_type: str
    available_ac_kwh: tuple[DecimalClaim, ...]
    price_cny_per_kwh: tuple[DecimalClaim, ...]

@dataclass(frozen=True)
class OpportunityFacts:
    country_code: str
    business_year: int | None
    hour_indices: tuple[int, ...]
    upstream_fingerprint: str
    module_order: str
    dispatch_objective: str
    source_allocation: str
    load_kwh: tuple[DecimalClaim, ...]
    grid_charge_headroom_kwh: tuple[DecimalClaim, ...]
    load_delivered_space_kwh: tuple[DecimalClaim, ...]
    avoided_purchase_price_cny_per_kwh: tuple[DecimalClaim, ...]
    sources: tuple[SourceSeries, ...]
    period: tuple[str,str] | None = None
    timestamps: tuple[str,...] | None = None

def parse_opportunity(raw: Any, limits: NumericContract) -> OpportunityFacts:
    from .numeric import business_energy_claim, decimal_claim
    code = "OPPORTUNITY_INPUT_INVALID"
    names = ("countryCode", "businessYear", "hourIndices", "upstreamFingerprint", "moduleOrder",
             "dispatchObjective", "sourceAllocation", "loadKwh", "gridChargeHeadroomKwh",
             "loadDeliveredSpaceKwh", "avoidedPurchasePriceCnyPerKwh", "sources")
    rolling=type(raw) is dict and ("period" in raw or "timestamps" in raw)
    if rolling:
        names=tuple(name for name in names if name!="businessYear")+("period","timestamps")
    v = strict_object(raw, names, code)
    if v["countryCode"] not in ("CN", "VN"):
        raise StorageInputError(code)
    period=timestamps=None
    if rolling:
        from datetime import datetime,timedelta
        import re
        p=strict_object(v['period'],('start','endExclusive'),code)
        if any(type(p[k]) is not str or not re.fullmatch(r'(?!0000)\d{4}-(0[1-9]|1[0-2])-01',p[k])
               for k in ('start','endExclusive')):
            raise StorageInputError(code)
        start=datetime.fromisoformat(p['start']);end=datetime.fromisoformat(p['endExclusive'])
        if (end.year-start.year)*12+end.month-start.month!=12:
            raise StorageInputError(code)
        stamps=v['timestamps']
        if type(stamps) is not list or len(stamps)!=8760:
            raise StorageInputError(code)
        # Naive Gregorian business calendar arithmetic, no timezone conversion.
        # Never infer rolling dates from hour indices or a single businessYear.
        expected=[];current=start
        while current<end:
            if (current.month,current.day)!=(2,29):
                expected.append(current.isoformat(timespec='seconds'))
            current+=timedelta(hours=1)
        if len(expected)!=8760 or any(type(stamp) is not str or stamp!=want for stamp,want in zip(stamps,expected)):
            raise StorageInputError(code)
        period=(p['start'],p['endExclusive']);timestamps=tuple(stamps)
    elif type(v["businessYear"]) is not int or not 1 <= v["businessYear"] <= 9999:
        raise StorageInputError(code)
    axis = v["hourIndices"]
    if type(axis) is not list or len(axis) != 8760 or any(type(h) is not int or h != i for i, h in enumerate(axis)):
        raise StorageInputError(code)
    if v["moduleOrder"] not in ("RENEWABLES_BEFORE_STORAGE", "STORAGE_BEFORE_RENEWABLES"):
        raise StorageInputError(code)
    if v["dispatchObjective"] not in ("RENEWABLE_ABSORPTION_FIRST", "TOU_ARBITRAGE_FIRST"):
        raise StorageInputError(code)
    if v["sourceAllocation"] not in ("WIND_FIRST", "PV_FIRST", "BALANCED_50_50_TRANSFER"):
        raise StorageInputError(code)
    # Invocation-local successful claims, isolated by the exact numeric rule.
    # DecimalClaim is immutable; raw spelling and original validation stay intact.
    claims={}
    def claim(value,signed):
        parser=decimal_claim if signed else business_energy_claim
        if type(value)is not str:
            return parser(value,limits,**({'signed':True} if signed else {}))
        key=(signed,value)
        if key not in claims:claims[key]=parser(value,limits,**({'signed':True} if signed else {}))
        return claims[key]
    def series(values, signed=False, already=None):
        if type(values) is not list or len(values) != 8760:
            raise StorageInputError(code)
        # Only an identical list already validated in this invocation, under
        # the same numeric rule. No value cache or reuse across requests.
        if already is not None and values is already[0]:
            return already[1]
        return tuple(claim(x,signed) for x in values)
    rows = v["sources"]
    if type(rows) is not list or not 1 <= len(rows) <= 3:
        raise StorageInputError(code)
    sources, seen, source_arrays = [], set(), []
    for raw_source in rows:
        s = strict_object(raw_source, ("sourceType", "sourceSnapshotId", "ownerId", "pathType",
                                       "availableAcKwh", "priceCnyPerKwh"), code)
        kind = s["sourceType"]
        if type(kind) is not str or kind not in ("GRID", "WIND", "PV") or kind in seen:
            raise StorageInputError(code)
        seen.add(kind)
        path = "GRID_TOU_ARBITRAGE" if kind == "GRID" else "RENEWABLE_ABSORPTION_DRIVEN"
        if s["pathType"] != path:
            raise StorageInputError(code)
        sources.append(SourceSeries(kind, identity(s["sourceSnapshotId"], code), identity(s["ownerId"], code),
                                    path, series(s["availableAcKwh"]), series(s["priceCnyPerKwh"], True)))
        source_arrays.append((s, sources[-1]))
    if v["moduleOrder"] == "STORAGE_BEFORE_RENEWABLES" and (
            seen != {"GRID"} or v["dispatchObjective"] != "TOU_ARBITRAGE_FIRST"):
        raise StorageInputError(code)
    sources.sort(key=lambda s: s.source_type.encode("utf-8"))  # not a business priority
    def source_series(values, signed=False):
        for raw_source, source in source_arrays:
            raw_values=raw_source['priceCnyPerKwh' if signed else 'availableAcKwh']
            if values is raw_values:
                return series(values,signed,(raw_values,source.price_cny_per_kwh if signed else source.available_ac_kwh))
        return series(values,signed)
    fingerprint=identity(v['upstreamFingerprint'], code)
    load=source_series(v['loadKwh'])
    headroom=source_series(v['gridChargeHeadroomKwh'])
    space=series(v['loadDeliveredSpaceKwh'],already=(v['loadKwh'],load))
    prices=source_series(v['avoidedPurchasePriceCnyPerKwh'],True)
    return OpportunityFacts(v["countryCode"], None if rolling else v["businessYear"], tuple(axis), fingerprint,
                            v["moduleOrder"], v["dispatchObjective"], v["sourceAllocation"],
                            load, headroom, space, prices,
                            tuple(sources),period,timestamps)

@dataclass(frozen=True)
class CandidateAction:
    source_ac_charge_kwh: tuple[tuple[str, DecimalClaim], ...]
    battery_discharge_kwh: DecimalClaim


@dataclass(frozen=True)
class DerivedCandidateAction:
    """Exact computed energy, not a user DecimalClaim or rounded input."""
    source_ac_charge_kwh: tuple[tuple[str, Fraction], ...]
    battery_discharge_kwh: Fraction


@dataclass(frozen=True)
class PreparedDailyOpportunities:
    """One request-local immutable preprocessing value, not candidate state."""
    opportunity_graph_sha256: str
    physics: 'StoragePhysics'
    minimum_spread: Fraction | None
    grid_pairs: tuple[tuple[tuple[int, int, Fraction, Fraction], ...], ...]
    renewable_requests: tuple[DerivedCandidateAction, ...]


@dataclass(frozen=True)
class PlannedHour:
    hour: int
    mode: str
    planned_power_kw: Fraction


@dataclass(frozen=True)
class DailyDispatchResult:
    planned_hours: tuple[PlannedHour, ...]
    physical: 'PhysicalReplay'
    price_value: 'ReplayPriceValue'
    inventory: 'AnnualInventoryReport'


def parse_candidate_actions(raw: Any, sources: tuple[SourceSeries, ...], limits: NumericContract):
    from .numeric import decimal_claim
    code = "CANDIDATE_ACTION_INVALID"
    if type(raw) is not list or len(raw) != 8760:
        raise StorageInputError(code)
    known = {source.source_type for source in sources}
    actions = []
    for row in raw:
        v = strict_object(row, ("sourceAcChargeKwh", "batteryDischargeKwh"), code)
        charges = v["sourceAcChargeKwh"]
        if type(charges) is not dict or any(type(k) is not str or k not in known for k in charges):
            raise StorageInputError(code)
        actions.append(CandidateAction(tuple((k, decimal_claim(charges[k], limits))
            for k in sorted(charges, key=lambda k: k.encode("utf-8"))),
            decimal_claim(v["batteryDischargeKwh"], limits)))
    return tuple(actions)


@dataclass(frozen=True)
class EnergyLot:
    lot_id: str
    charge_hour: int
    fifo_batch_id: str
    source_type: str
    source_snapshot_id: str
    owner_id: str
    path_type: str
    source_price_cny_per_kwh: Fraction
    source_ac_charge_kwh: Fraction
    battery_stored_kwh: Fraction
    charge_loss_kwh: Fraction


@dataclass(frozen=True)
class ConsumptionEvent:
    event_sequence: int
    hour: int
    kind: str
    lot_id: str
    source_type: str
    previous_event_sha256: str | None
    expected_ledger_head_sha256: str
    expected_inventory_before_kwh: Fraction
    consumed_energy_kwh: Fraction
    inventory_after_kwh: Fraction
    load_delivered_kwh: Fraction
    discharge_loss_kwh: Fraction
    event_sha256: str


@dataclass(frozen=True)
class ReplayHour:
    hour: int
    source_ac_charge_kwh: Fraction
    battery_stored_kwh: Fraction
    battery_discharge_kwh: Fraction
    load_delivered_kwh: Fraction
    auxiliary_loss_kwh: Fraction
    discharge_loss_kwh: Fraction
    usable_inventory_after_kwh: Fraction
    absolute_inventory_after_kwh: Fraction


@dataclass(frozen=True)
class PhysicalReplay:
    initial_absolute_battery_kwh: Fraction
    hours: tuple[ReplayHour, ...]
    lots: tuple[EnergyLot, ...]
    events: tuple[ConsumptionEvent, ...]
    remaining_inventory: tuple[tuple[str, Fraction], ...]
    charge_loss_kwh: Fraction
    auxiliary_loss_kwh: Fraction
    battery_discharge_kwh: Fraction
    daily_cycles: Fraction
    opportunity_graph_sha256: str
    ledger_head_sha256: str
    replay_sha256: str


@dataclass(frozen=True)
class ReserveGridInterval:
    lower_kwh: Fraction
    upper_kwh: Fraction
    lower_binding_index: int | None
    upper_binding_index: int | None
    timeline_sha256: str


@dataclass(frozen=True)
class LotPriceValue:
    lot_id: str
    source_type: str
    source_snapshot_id: str
    owner_id: str
    source_charge_cost_cny: Fraction
    avoided_purchase_value_cny: Fraction
    net_price_value_cny: Fraction
    auxiliary_loss_kwh: Fraction
    battery_discharge_kwh: Fraction
    remaining_inventory_kwh: Fraction


@dataclass(frozen=True)
class ReplayPriceValue:
    lots: tuple[LotPriceValue, ...]
    source_charge_cost_cny: Fraction
    avoided_purchase_value_cny: Fraction
    net_price_value_cny: Fraction
    physical_replay_sha256: str
    price_value_sha256: str


@dataclass(frozen=True)
class AnnualInventoryReport:
    initial_battery_kwh: Fraction
    final_battery_kwh: Fraction
    inventory_change_kwh: Fraction
    remaining_source_battery_kwh: tuple[tuple[str, Fraction], ...]
    avoided_purchase_value_cny: Fraction
    net_price_value_cny: Fraction


@dataclass(frozen=True)
class DischargePathValue:
    lot_id: str
    event_sequence: int
    charge_hour: int
    discharge_hour: int
    source_ac_attributed_kwh: Fraction
    source_cost_cny: Fraction
    auxiliary_attributed_kwh: Fraction
    load_delivered_kwh: Fraction
    avoided_purchase_value_cny: Fraction
    net_saving_per_source_kwh: Fraction
    eligible: bool
    reason_code: str | None


@dataclass(frozen=True)
class InventoryCostAttribution:
    lot_id: str
    source_ac_attributed_kwh: Fraction
    source_cost_cny: Fraction
    auxiliary_attributed_kwh: Fraction


@dataclass(frozen=True)
class ReplayPathQualification:
    paths: tuple[DischargePathValue, ...]
    remaining: tuple[InventoryCostAttribution, ...]
    physical_replay_sha256: str
    price_value_sha256: str
    qualification_sha256: str

    @property
    def all_paths_eligible(self):
        return all(path.eligible for path in self.paths)


@dataclass(frozen=True)
class ValueDispatchReplay:
    """Joint value-search result, NOT full sizing/source-allocation admission.

    This component cannot construct SUCCESS CandidateResult until the same
    calculation also validates actual source allocation and the declared
    parameter/publication bindings. No additional provider or stored identity.
    """
    physical: PhysicalReplay
    price_value: ReplayPriceValue
    path_qualification: ReplayPathQualification
    primary_value: Fraction
    proposals_rejected: int


@dataclass(frozen=True)
class CandidateResult:
    """Sole Internal candidate result; SUCCESS is owned by the full dispatcher.

    Physical helpers do not construct this. Test-only complete fixtures may do
    so for aggregation tests, never for runtime admission. Powers/cycles are
    derived from the selected facts and physical replay, not parallel values.
    """
    nominal_energy_kwh: Fraction
    product: ProductFacts
    status: str
    reason_codes: tuple[str, ...]
    calculation_input_sha256: str
    dispatch_policy_id: str
    dispatch_policy_version: int
    engine_version: str
    physical: PhysicalReplay | None
    price_value: ReplayPriceValue | None


@dataclass(frozen=True)
class StorageTierResult:
    tier_index: int
    cycle_target: Fraction
    status: str
    candidate: CandidateResult | None


@dataclass(frozen=True)
class StorageTierResultSet:
    domain_sha256: str
    calculation_input_sha256: str
    candidates: tuple[CandidateResult, ...]
    max_daily_cycles: Fraction
    top_cycle_target: Fraction
    tiers: tuple[StorageTierResult, ...]
    result_sha256: str


def calculate_preview(raw: Any) -> dict:
    """Fixed read-only professional preview, complete explicit domain only.

    Input references identify selected values; none is a plugin publication.
    Integer products run the same physical rule at their actual capacities,
    independently of the equivalent sizing candidates. Identical actual
    hardware within this one request reuses that same immutable replay only.
    """
    from .dispatch import annual_inventory_report, dispatch_daily_candidate, prepare_daily_opportunities
    from .numeric import (business_energy_text, candidate_power, decimal_claim, round_half_up,
                          checked_divide, checked_integer, checked_multiply)
    from .opportunity import build_opportunity
    from .tiers import calculate_daily_tiers, calculate_percentage_tiers
    code='STORAGE_PREVIEW_INPUT_INVALID'
    value=strict_object(raw,('schemaVersion','operation','loadAlgorithmVersion','numeric',
        'product','physics','capacityPolicy','minimumSpread','opportunity'),code)
    if type(value['schemaVersion']) is not int or value['schemaVersion']!=1 \
            or value['operation']!='STORAGE_SCENE_PREVIEW' or value['loadAlgorithmVersion']!='5.0.0':
        raise StorageInputError(code)
    limits=parse_numeric_contract(value['numeric'])
    product=parse_product(value['product'],limits)
    physics=parse_physics(value['physics'],limits)
    graph=build_opportunity(parse_opportunity(value['opportunity'],limits),limits)
    if graph.period is None or graph.timestamps is None:raise StorageInputError(code)
    spread=None if value['minimumSpread'] is None else decimal_claim(value['minimumSpread'],limits).internal
    # Null replaces the original default policy with approved percentage sizing.
    # Explicit existing domains keep their exact contract; no second UI policy.
    derived=value['capacityPolicy'] is None
    prepared=prepare_daily_opportunities(physics,graph,spread,limits) if derived else None
    seed=calculate_percentage_tiers(product,physics,graph,spread,limits,prepared=prepared) if derived else \
        calculate_daily_tiers(product,physics,graph,parse_capacity_policy(value['capacityPolicy'],limits),spread,limits)
    exact_candidates={candidate.nominal_energy_kwh:candidate for candidate in seed.candidates}
    energy=lambda n:business_energy_text(n,limits)
    number=lambda n:round_half_up(n,4,limits).rstrip('0').rstrip('.')
    hardware={}
    rows=[]
    for tier in seed.tiers:
        candidate=tier.candidate
        row=dict(tierIndex=tier.tier_index,cycleTarget=number(tier.cycle_target),status=tier.status,
            capacityKwh=None,chargePowerKw=None,dischargePowerKw=None,dailyCycles=None,
            batteryDischargeKwh=None,remainingBatteryKwh=None,inventoryChangeKwh=None,
            netPriceValueCny=None,equivalentCount=None,integerConfigurations=[])
        if candidate is not None:
            nominal=candidate.nominal_energy_kwh
            powers=candidate_power(nominal,product,limits,derived_capacity=derived)
            inventory=annual_inventory_report(candidate.physical,candidate.price_value,limits)
            units=checked_divide(nominal,product.rated_energy_kwh.internal,limits)
            row.update(capacityKwh=energy(nominal),chargePowerKw=number(powers.charge_kw),
                dischargePowerKw=number(powers.discharge_kw),dailyCycles=number(candidate.physical.daily_cycles),
                batteryDischargeKwh=energy(candidate.physical.battery_discharge_kwh),
                remainingBatteryKwh=energy(inventory.inventory_change_kwh),
                inventoryChangeKwh=energy(inventory.inventory_change_kwh),
                netPriceValueCny=energy(candidate.price_value.net_price_value_cny),equivalentCount=number(units))
            counts=tuple(dict.fromkeys((checked_integer(units.numerator//units.denominator,limits),
                checked_integer(-(-units.numerator//units.denominator),limits))))
            if any(count>9007199254740991 for count in counts):
                raise StorageInputError('STORAGE_INTEGER_CONFIGURATION_RESOURCE_LIMIT')
            for count in counts:
                actual_capacity=checked_multiply(product.rated_energy_kwh.internal,Fraction(count),limits)
                if count==0:
                    actual=dict(count=0,capacityKwh='0',chargePowerKw='0',dischargePowerKw='0',
                        status='NOT_CONFIGURED',dailyCycles=None,batteryDischargeKwh=None,
                        powerSatisfied=None,cycleSatisfied=None)
                else:
                    if count not in hardware:
                        # Only a truly identical E/product/physics/opportunity in
                        # this same request may reuse the already actual replay.
                        hardware[count]=exact_candidates.get(actual_capacity) or \
                            dispatch_daily_candidate(product,physics,graph,actual_capacity,spread,limits,prepared=prepared)
                    actual_replay=hardware[count]
                    actual_power=candidate_power(actual_capacity,product,limits)
                    actual=dict(count=count,capacityKwh=energy(actual_capacity),
                        chargePowerKw=number(actual_power.charge_kw),dischargePowerKw=number(actual_power.discharge_kw),
                        status='SUCCESS',dailyCycles=number(actual_replay.physical.daily_cycles),
                        batteryDischargeKwh=energy(actual_replay.physical.battery_discharge_kwh),
                        powerSatisfied=all(hour.source_ac_charge_kwh<=actual_power.charge_kw
                            and hour.load_delivered_kwh<=actual_power.discharge_kw for hour in actual_replay.physical.hours),
                        cycleSatisfied=actual_replay.physical.daily_cycles>=tier.cycle_target)
                row['integerConfigurations'].append(actual)
        rows.append(row)
    return dict(schemaVersion=1,operation='STORAGE_SCENE_PREVIEW',methodVersion='DAILY_PRICE_PREPLAN_V1',
        loadAlgorithmVersion='5.0.0',period=dict(start=graph.period[0],endExclusive=graph.period[1]),
        candidateCount=len(seed.candidates),maximumDailyCycles=number(seed.max_daily_cycles),
        resultSha256=seed.result_sha256,tiers=rows)
