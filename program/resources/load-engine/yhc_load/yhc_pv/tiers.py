"""Exact hourly PV sizing, shared by preview consumers, with no generator.

Consumes q; never synthesizes it, changes its loss chain, or borrows a climate
year. Five ratios use pre-curtailment available generation as denominator.
Area and transformer rows stay independent; no project adoption priority.
"""
from fractions import Fraction as F
from .contract import PvTier


def _continuous_consumption_capacities(load_kwh, unit_generation, total, targets):
    """Inverse of the same exact hourly min formula, not a capacity search.

    On each L/q segment, onsite=A+C*B. Equal breakpoints are consumed
    together, including zero-load daylight hours. A flat segment at a target
    is resolved at its right edge, so the largest legal capacity is retained.
    """
    if total==0:return (None,)*len(targets)
    zero=F(0)
    boundaries=sorted((load/unit,load,unit) for load,unit in zip(load_kwh,unit_generation) if unit)
    clipped,remaining=zero,total
    capacities=[None]*len(targets)
    for index,(boundary,load,unit) in enumerate(boundaries):
        clipped+=load;remaining-=unit
        next_boundary=boundaries[index+1][0] if index+1<len(boundaries) else None
        if next_boundary==boundary:continue
        for position,target in enumerate(targets):
            if capacities[position] is not None:continue
            denominator=target*total-remaining
            if denominator<=0:continue
            capacity=clipped/denominator
            if capacity>=boundary and (next_boundary is None or capacity<=next_boundary):
                capacities[position]=capacity
        if all(capacity is not None for capacity in capacities):break
    return tuple(capacities)


def calculate_total_efficiency_tiers(*, load_kwh, poa_kwh_per_m2,
        reference_irradiance_kw_per_m2, total_efficiency_ratio, module_power_kw,
        module_area_m2, area_utilization, projection_factor, available_area_m2,
        transformer_limit_kw, capacity_quantum_kw):
    """Exact piecewise tier-only inverse. Never substitutes formal PV physics.

    Sort the hourly supply/demand breakpoints once, invert five targets, floor
    to the existing grid and check only each point and its next quantum.
    Full 8760 alignment and final forward calculation remain unchanged.
    """
    def valid(v, positive=False):return type(v) is F and (v>0 if positive else v>=0)
    if (any(type(a) is not tuple or len(a)!=8760 or any(not valid(v) for v in a)
            for a in (load_kwh,poa_kwh_per_m2))
        or any(not valid(v,True) for v in (reference_irradiance_kw_per_m2,
            total_efficiency_ratio,module_power_kw,module_area_m2,area_utilization,
            projection_factor,capacity_quantum_kw))
        or total_efficiency_ratio>1 or area_utilization>1
        or any(not valid(v) for v in (available_area_m2,transformer_limit_kw))
        or (capacity_quantum_kw/module_power_kw).denominator!=1):
        raise ValueError('PV_TIER_INPUT_INVALID')
    zero=F(0)
    q=tuple(poa/reference_irradiance_kw_per_m2*total_efficiency_ratio if poa else zero for poa in poa_kwh_per_m2)
    total=sum(q,zero)
    count=available_area_m2*area_utilization//(module_area_m2*projection_factor)
    area_capacity=count*module_power_kw
    targets=tuple(F(percent,100) for percent in (90,80,70,60,50))
    capacities=_continuous_consumption_capacities(load_kwh,q,total,targets)
    def ratio(capacity):
        if capacity==0 or total==0:return None
        onsite=zero
        for load,unit in zip(load_kwh,q):
            if unit:onsite+=min(load,capacity*unit)
        return onsite/(capacity*total)
    def actual(kind,target,capacity):
        modules=capacity//module_power_kw;installed=modules*module_power_kw
        status='SUCCESS' if modules else 'NO_MODULE_FITS'
        return PvTier(kind,status,target,capacity,modules,installed,ratio(installed))
    rows=[]
    for target,continuous_capacity in zip(targets,capacities):
        kind='CONSUMPTION_'+str(int(target*100))
        if total==0:
            rows.append(PvTier(kind,'GENERATION_RESOURCE_EMPTY',target,None,None,None,None));continue
        if continuous_capacity is None:raise ValueError('PV_TIER_ANALYTIC_BOUNDARY_MISMATCH')
        low=continuous_capacity//capacity_quantum_kw
        # Two finite exact checks, never an outward/binary capacity search.
        if ((low and ratio(low*capacity_quantum_kw)<target)
                or ratio((low+1)*capacity_quantum_kw)>=target):
            raise ValueError('PV_TIER_ANALYTIC_BOUNDARY_MISMATCH')
        rows.append(actual(kind,target,low*capacity_quantum_kw) if low else
            PvTier(kind,'TARGET_NOT_REACHABLE',target,None,None,None,None))
    rows.extend((actual('TRANSFORMER',None,transformer_limit_kw),actual('AREA',None,area_capacity)))
    generation=tuple(None if row.installed_capacity_kw is None else
        tuple(row.installed_capacity_kw*unit if unit and row.installed_capacity_kw else zero for unit in q) for row in rows)
    return tuple(rows),generation

def calculate_pv_tiers(*, load_kwh, unit_generation_kwh_per_kw, module_power_kw,
        module_area_m2, area_utilization, projection_factor, available_area_m2,
        transformer_limit_kw, capacity_quantum_kw, maximum_capacity_kw):
    code = 'PV_TIER_INPUT_INVALID'
    def valid(value, positive=False):
        return type(value) is F and (value > 0 if positive else value >= 0)
    if (any(type(values) is not tuple or len(values) != 8760 or any(not valid(v) for v in values)
            for values in (load_kwh, unit_generation_kwh_per_kw))
        or any(not valid(v, True) for v in (module_power_kw, module_area_m2,
            area_utilization, projection_factor, capacity_quantum_kw, maximum_capacity_kw))
        or area_utilization > 1 or not valid(available_area_m2) or not valid(transformer_limit_kw)):
        raise ValueError(code)
    active = tuple((load, q) for load, q in zip(load_kwh, unit_generation_kwh_per_kw) if q > 0)
    unit_total = sum((q for _, q in active), F(0))
    def ratio(capacity):
        if capacity == 0 or unit_total == 0:
            return None
        onsite = sum((min(load, capacity*q) for load, q in active), F(0))
        return onsite/(capacity*unit_total)
    def actual(kind, target, capacity):
        count = capacity // module_power_kw
        installed = count*module_power_kw
        return PvTier(kind, 'SUCCESS' if count else 'NO_MODULE_FITS', target,
            capacity, count, installed, ratio(installed))
    tiers = []
    maximum_step = maximum_capacity_kw // capacity_quantum_kw
    for percent in (90, 80, 70, 60, 50):
        kind, target = 'CONSUMPTION_'+str(percent), F(percent, 100)
        if unit_total == 0:
            tiers.append(PvTier(kind, 'GENERATION_RESOURCE_EMPTY', target, None, None, None, None))
            continue
        # Nonnegative load/q make this ratio nonincreasing in C. The quantum
        # and upper bound are explicit caller parameters, never local defaults.
        low, high = 0, maximum_step
        while low < high:
            middle = (low+high+1)//2
            if ratio(middle*capacity_quantum_kw) >= target:
                low = middle
            else:
                high = middle-1
        if low == 0:
            tiers.append(PvTier(kind, 'TARGET_NOT_REACHABLE', target, None, None, None, None))
        else:
            tiers.append(actual(kind, target, low*capacity_quantum_kw))
    tiers.append(actual('TRANSFORMER', None, transformer_limit_kw))
    area_count = available_area_m2*area_utilization // (module_area_m2*projection_factor)
    tiers.append(actual('AREA', None, area_count*module_power_kw))
    return tuple(tiers)


def calculate_pv_equipment_tiers(*, load_kwh, poa_kwh_per_m2,
        reference_irradiance_kw_per_m2, system_efficiency, first_year_lid,
        dc_ac_ratio, inverter, dc_branches, ac_line, module_power_kw,
        module_area_m2, area_utilization, projection_factor, available_area_m2,
        transformer_limit_kw, capacity_quantum_kw, maximum_capacity_kw,
        dc_equivalent=None):
    """Seven rows from the explicit actual equipment/loss chain, not scaled q.

    Integer inverter jumps and I²R can break consumption monotonicity. Visit
    the complete explicit finite quantum domain within the whole-module area
    cap. No binary-search assumption or loss approximation. Transformer remains
    an independent reference; being larger than the roof does not clip it.
    """
    from .core import prepare_pv_request, calculate_pv_accumulated, equivalent_dc_strings, PvEquivalentDcLine
    def valid(value, positive=False):
        return type(value) is F and (value > 0 if positive else value >= 0)
    if (type(load_kwh) is not tuple or len(load_kwh)!=8760 or any(not valid(v) for v in load_kwh)
            or any(not valid(v,True) for v in (module_power_kw,module_area_m2,
                area_utilization,projection_factor,capacity_quantum_kw))
            or area_utilization>1 or not valid(maximum_capacity_kw)
            or not valid(available_area_m2) or not valid(transformer_limit_kw)):
        raise ValueError('PV_TIER_INPUT_INVALID')
    if dc_equivalent is not None:
        if (type(dc_equivalent) is not PvEquivalentDcLine or dc_branches is not None
                or (capacity_quantum_kw/module_power_kw).denominator!=1):
            raise ValueError('PV_EQUIVALENT_DOMAIN_INVALID')
    prepared=prepare_pv_request(poa_kwh_per_m2=poa_kwh_per_m2,
        reference_irradiance_kw_per_m2=reference_irradiance_kw_per_m2,
        system_efficiency=system_efficiency,first_year_lid=first_year_lid,
        dc_ac_ratio=dc_ac_ratio,inverter=inverter,ac_line=ac_line,load_kwh=load_kwh)
    ratios={}
    def ratio(capacity):
        if capacity==0:
            return None
        if capacity not in ratios:
            branches=dc_branches
            if dc_equivalent is not None:
                count=capacity/module_power_kw
                if count.denominator!=1:
                    raise ValueError('PV_EQUIVALENT_DOMAIN_INVALID')
                branches=equivalent_dc_strings(module_count=count.numerator,
                    modules_per_string=dc_equivalent.modules_per_string,
                    module_vmp_v=dc_equivalent.module_vmp_v,
                    one_way_length_m=dc_equivalent.one_way_length_m,
                    resistance_ohm_per_km=dc_equivalent.resistance_ohm_per_km)
            result=calculate_pv_accumulated(installed_capacity_kw=capacity,prepared=prepared,dc_branches=branches)
            total=result.annual_first_year_generation_kwh
            onsite=result.onsite_generation_kwh
            ratios[capacity]=onsite/total if total else None
        return ratios[capacity]
    # Validate the complete explicit professional inputs even for empty POA or
    # a quantum larger than the search bound. No missing physics becomes zero.
    ratio(module_power_kw)
    targets=tuple(F(percent,100) for percent in (90,80,70,60,50))
    capacities=[None]*5
    resource_empty=not any(poa_kwh_per_m2)
    area_count=available_area_m2*area_utilization//(module_area_m2*projection_factor)
    area_capacity=area_count*module_power_kw
    maximum_step=min(maximum_capacity_kw,area_capacity)//capacity_quantum_kw
    if not resource_empty:
        for step in range(1,maximum_step+1):
            capacity=step*capacity_quantum_kw
            consumption=ratio(capacity)
            if consumption is not None:
                for index,target in enumerate(targets):
                    if consumption>=target:
                        capacities[index]=capacity
    def actual(kind,target,capacity):
        count=capacity//module_power_kw
        installed=count*module_power_kw
        status='SUCCESS' if count else 'NO_MODULE_FITS'
        if count and target is not None and capacity==maximum_step*capacity_quantum_kw:
            status='AREA_LIMIT_REACHED' if capacity==area_capacity else 'SIMULATION_LIMIT_REACHED'
        return PvTier(kind,status,target,
            capacity,count,installed,ratio(installed))
    tiers=[]
    for percent,target,capacity in zip((90,80,70,60,50),targets,capacities):
        kind='CONSUMPTION_'+str(percent)
        if area_count==0:
            tiers.append(actual(kind,target,F(0)))
        elif capacity is None:
            tiers.append(PvTier(kind,'GENERATION_RESOURCE_EMPTY' if resource_empty else
                'TARGET_NOT_REACHABLE',target,None,None,None,None))
        else:
            tiers.append(actual(kind,target,capacity))
    tiers.append(actual('TRANSFORMER',None,transformer_limit_kw))
    tiers.append(actual('AREA',None,area_capacity))
    return tuple(tiers)
