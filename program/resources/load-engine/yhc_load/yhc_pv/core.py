"""Explicit POA -> equipment/loss -> first-year pure calculation seam.

No POA rule, climate mapping, product selection, published defaults or release
identity is inferred here. Recalculate every actual equipment configuration.
Confirmed PV V1 sections 8-12: separate I²R, inverter clipping, efficiency
including conversion, then a single first-year LID on base generation.
"""
from dataclasses import dataclass
from fractions import Fraction as F


@dataclass(frozen=True)
class PvInverter:
    rated_ac_kw: F
    maximum_ac_kw: F | None


@dataclass(frozen=True)
class PvDcBranch:
    # Caller-provided power allocation, never an invented equal branch split.
    ideal_power_share: F
    operating_voltage_v: F
    equivalent_resistance_ohm: F


@dataclass(frozen=True)
class PvEquivalentDcLine:
    # Preview-only equivalent circuit inputs, never real port assignments.
    modules_per_string: int
    module_vmp_v: F
    one_way_length_m: F
    resistance_ohm_per_km: F


@dataclass(frozen=True)
class PvAcLine:
    configuration: str
    # SINGLE_PHASE: circuit voltage and whole equivalent circuit resistance.
    # THREE_PHASE_BALANCED: line-to-line voltage, resistance of EACH phase.
    voltage_v: F
    power_factor: F
    equivalent_resistance_ohm: F


@dataclass(frozen=True)
class PvChainHour:
    ideal_dc_kwh: F
    dc_branch_current_a: tuple[F, ...]
    dc_line_loss_kwh: F
    dc_line_out_kwh: F
    system_loss_kwh: F
    ac_raw_kwh: F
    clipping_loss_kwh: F
    clipped_ac_kwh: F
    ac_current_squared_a2: F
    ac_line_loss_kwh: F
    base_net_kwh: F
    lid_loss_kwh: F
    first_year_generation_kwh: F


@dataclass(frozen=True)
class PvFirstYear:
    requested_ac_capacity_kw: F
    inverter_count: int
    clipping_limit_kw: F
    hours: tuple[PvChainHour, ...]
    annual_first_year_generation_kwh: F


def _number(value, *, positive=False, ratio=False):
    if type(value) is not F or value < 0 or (positive and value == 0) or (ratio and value > 1):
        raise ValueError('PV_EXPLICIT_INPUT_INVALID')
    return value


def equivalent_dc_strings(*, module_count, modules_per_string, module_vmp_v,
        one_way_length_m, resistance_ohm_per_km):
    """Capacity-preview equivalent strings; NOT an actual MPPT wiring design.

    Identical modules receive the same hourly irradiance. Each equivalent
    series circuit has the selected cable and explicit length; aggregate
    identical full strings mathematically only. The real remainder is its
    own equivalent voltage/power share, never padded or assigned to a port.
    Actual connection feasibility is outside this approved preview model.
    """
    if (type(module_count) is not int or module_count<=0 or
            type(modules_per_string) is not int or modules_per_string<=0):
        raise ValueError('PV_STRING_INPUT_INVALID')
    vmp=_number(module_vmp_v,positive=True)
    length=_number(one_way_length_m);resistance=_number(resistance_ohm_per_km)
    full,remainder=divmod(module_count,modules_per_string)
    circuit_resistance=2*length*resistance/1000
    branches=[]
    if full:
        branches.append(PvDcBranch(F(full*modules_per_string,module_count),
            modules_per_string*vmp,circuit_resistance/full))
    if remainder:
        branches.append(PvDcBranch(F(remainder,module_count),
            remainder*vmp,circuit_resistance))
    return tuple(branches)


@dataclass(frozen=True)
class _PreparedPvRequest:
    irradiance: tuple[F, ...]
    efficiency: F
    lid: F
    ratio: F
    rated: F
    maximum: F
    ac_current_squared_factor: F
    ac_loss_coefficient: F
    load: tuple[F, ...] | None


@dataclass(frozen=True)
class PvAccumulation:
    inverter_count: int
    annual_first_year_generation_kwh: F
    onsite_generation_kwh: F


def prepare_pv_request(*, poa_kwh_per_m2,
        reference_irradiance_kw_per_m2, system_efficiency, first_year_lid,
        dc_ac_ratio, inverter, ac_line, load_kwh=None):
    """Validated immutable facts belonging to one request, never a global cache."""
    reference=_number(reference_irradiance_kw_per_m2,positive=True)
    efficiency=_number(system_efficiency,positive=True,ratio=True)
    lid=_number(first_year_lid,ratio=True)
    ratio=_number(dc_ac_ratio,positive=True)
    if type(inverter) is not PvInverter or type(ac_line) is not PvAcLine:
        raise ValueError('PV_EQUIPMENT_REQUIRED')
    rated=_number(inverter.rated_ac_kw,positive=True)
    maximum=rated if inverter.maximum_ac_kw is None else _number(inverter.maximum_ac_kw,positive=True)
    voltage=_number(ac_line.voltage_v,positive=True)
    pf=_number(ac_line.power_factor,positive=True,ratio=True)
    resistance=_number(ac_line.equivalent_resistance_ohm)
    if ac_line.configuration not in ('SINGLE_PHASE','THREE_PHASE_BALANCED'):
        raise ValueError('PV_AC_CONFIGURATION_INVALID')
    if type(poa_kwh_per_m2) is not tuple or len(poa_kwh_per_m2)!=8760:
        raise ValueError('PV_HOURLY_INPUT_INVALID')
    for poa in poa_kwh_per_m2:
        _number(poa)
    if load_kwh is not None and (type(load_kwh) is not tuple or len(load_kwh)!=8760
            or any(type(v) is not F or v<0 for v in load_kwh)):
        raise ValueError('PV_HOURLY_INPUT_INVALID')
    phases=3 if ac_line.configuration=='THREE_PHASE_BALANCED' else 1
    current_squared_factor=F(1000000)/(phases*voltage**2*pf**2)
    return _PreparedPvRequest(tuple(poa/reference for poa in poa_kwh_per_m2),
        efficiency,lid,ratio,rated,maximum,current_squared_factor,
        current_squared_factor*(phases*resistance/1000),load_kwh)


def _calculate_prepared(*, installed_capacity_kw, prepared, dc_branches, details):
    capacity=_number(installed_capacity_kw,positive=True)
    if type(prepared) is not _PreparedPvRequest:
        raise ValueError('PV_EXPLICIT_INPUT_INVALID')
    if type(dc_branches) is not tuple or not dc_branches or any(type(b) is not PvDcBranch for b in dc_branches):
        raise ValueError('PV_DC_BRANCH_INPUT_REQUIRED')
    for branch in dc_branches:
        _number(branch.ideal_power_share,ratio=True)
        _number(branch.operating_voltage_v,positive=True)
        _number(branch.equivalent_resistance_ohm)
    if sum((b.ideal_power_share for b in dc_branches),F(0)) != 1:
        raise ValueError('PV_DC_BRANCH_DISTRIBUTION_INVALID')
    requested=capacity/prepared.ratio
    units=requested/prepared.rated
    count=(units.numerator+units.denominator-1)//units.denominator
    clipping_limit=count*prepared.maximum
    # Candidate-dependent shares and actual remainder still rebuilt each time.
    factors=tuple((b.ideal_power_share,b.ideal_power_share*1000/b.operating_voltage_v,
        (b.ideal_power_share*1000/b.operating_voltage_v)**2*b.equivalent_resistance_ohm/1000)
        for b in dc_branches)
    dc_loss_coefficient=sum((loss_factor for _,_,loss_factor in factors),F(0))
    # For nonnegative ideal, ideal²*k > ideal*share iff ideal > share/k
    # when k>0. Zero-share/zero-R has k=0, so contributes no bound or loss.
    loss_bounds=tuple(share/loss_factor for share,_,loss_factor in factors if loss_factor>0)
    dc_ideal_limit=min(loss_bounds) if loss_bounds else None
    hours=[]
    total=F(0);onsite=F(0)
    zero=F(0)
    zero_hour=PvChainHour(zero,(zero,)*len(dc_branches),*(zero,)*11) if details else None
    for index,irradiance in enumerate(prepared.irradiance):
        if irradiance==0:
            # Exact zero across this same chain; keep all 8760 formal entries.
            if details: hours.append(zero_hour)
            continue
        ideal=capacity*irradiance
        ideal_squared=ideal*ideal
        if dc_ideal_limit is not None and ideal>dc_ideal_limit:
            raise ValueError('PV_LINE_LOSS_EXCEEDS_INPUT')
        dc_loss=ideal_squared*dc_loss_coefficient
        dc_out=ideal-dc_loss
        ac_raw=dc_out*prepared.efficiency;system_loss=dc_out-ac_raw
        clipped=min(ac_raw,clipping_limit);clip_loss=ac_raw-clipped
        # For three-phase balanced P=sqrt(3)*Vll*I*pf. Keep exact I²:
        # 3*I²*R/1000, not a rounded sqrt(3) current or a constant loss ratio.
        clipped_squared=clipped*clipped
        ac_loss=clipped_squared*prepared.ac_loss_coefficient
        if ac_loss>clipped:
            raise ValueError('PV_LINE_LOSS_EXCEEDS_INPUT')
        net=clipped-ac_loss;lid_loss=net*prepared.lid;first=net-lid_loss
        if ideal != dc_loss+system_loss+clip_loss+ac_loss+lid_loss+first:
            raise ValueError('PV_CHAIN_CONSERVATION_BROKEN')
        total+=first
        if prepared.load is not None:
            onsite+=min(prepared.load[index],first)
        if details:
            currents=tuple(ideal*current_factor for _,current_factor,_ in factors)
            current_squared=clipped_squared*prepared.ac_current_squared_factor
            hours.append(PvChainHour(ideal,currents,dc_loss,dc_out,system_loss,ac_raw,clip_loss,
                clipped,current_squared,ac_loss,net,lid_loss,first))
    return PvFirstYear(requested,count,clipping_limit,tuple(hours),total),onsite


def calculate_pv_accumulated(*, installed_capacity_kw, prepared, dc_branches):
    if type(prepared) is not _PreparedPvRequest or prepared.load is None:
        raise ValueError('PV_HOURLY_INPUT_INVALID')
    result,onsite=_calculate_prepared(installed_capacity_kw=installed_capacity_kw,
        prepared=prepared,dc_branches=dc_branches,details=False)
    return PvAccumulation(result.inverter_count,result.annual_first_year_generation_kwh,onsite)


def calculate_pv_first_year(*, installed_capacity_kw, poa_kwh_per_m2,
        reference_irradiance_kw_per_m2, system_efficiency, first_year_lid,
        dc_ac_ratio, inverter, dc_branches, ac_line):
    _number(installed_capacity_kw,positive=True)
    prepared=prepare_pv_request(poa_kwh_per_m2=poa_kwh_per_m2,
        reference_irradiance_kw_per_m2=reference_irradiance_kw_per_m2,
        system_efficiency=system_efficiency,first_year_lid=first_year_lid,
        dc_ac_ratio=dc_ac_ratio,inverter=inverter,ac_line=ac_line)
    result,_=_calculate_prepared(installed_capacity_kw=installed_capacity_kw,
        prepared=prepared,dc_branches=dc_branches,details=True)
    return result
