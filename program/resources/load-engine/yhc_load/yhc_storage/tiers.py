"""Complete-domain aggregation ONLY, not dispatch, admission or runtime fallback."""
from fractions import Fraction as F
from .contract import (CandidateResult, PhysicalReplay, ReplayPriceValue, StorageInputError,
                       StorageTierResult, StorageTierResultSet, identity)
from .numeric import (CapacityDomain, capacity_domain, canonical_hash, checked, checked_add,
                      checked_divide, checked_integer, checked_multiply, candidate_power)


def monthly_power_matching_start(product, monthly_daily_opportunities, limits):
    """Approved start estimate only; never an annual physical/cycle result.

    Twelve explicit rows: mean source-AC charge, load-AC discharge, charge
    hours, discharge hours. Missing values never become idle/zero months.
    Each side is averaged independently before selecting the smaller mean.
    """
    code = 'MONTHLY_OPPORTUNITY_INPUT_INVALID'
    if type(monthly_daily_opportunities) is not tuple or len(monthly_daily_opportunities) != 12:
        raise StorageInputError(code)
    total_charge = total_discharge = F(0)
    for row in monthly_daily_opportunities:
        if type(row) is not tuple or len(row) != 4:
            raise StorageInputError(code)
        for value in row:
            if type(value) is not F or value < 0:
                raise StorageInputError(code)
            checked(value, limits)
        charge, discharge, charge_hours, discharge_hours = row
        units = []
        for energy, duration, power in ((charge, charge_hours, product.rated_charge_power_kw.internal),
                (discharge, discharge_hours, product.rated_discharge_power_kw.internal)):
            if not duration and energy:
                raise StorageInputError(code)
            if not energy:
                units.append(F(0))
            else:
                if power <= 0:
                    raise StorageInputError('MONTHLY_OPPORTUNITY_PRODUCT_POWER_UNAVAILABLE')
                units.append(checked_divide(energy, checked_multiply(duration, power, limits), limits))
        total_charge = checked_add(total_charge, units[0], limits)
        total_discharge = checked_add(total_discharge, units[1], limits)
    return min(checked_divide(total_charge, F(12), limits),
               checked_divide(total_discharge, F(12), limits))


def monthly_cycle_targets(monthly_daily_cycles, limits):
    """Twelve already-determined month means -> fixed targets, not a counter.

    This function does not guess opportunity cycles from hourly action counts.
    The real producer must supply the confirmed partial-cycle definition.
    """
    code = 'MONTHLY_CYCLE_INPUT_INVALID'
    if type(monthly_daily_cycles) is not tuple or len(monthly_daily_cycles) != 12:
        raise StorageInputError(code)
    total = F(0)
    for value in monthly_daily_cycles:
        if type(value) is not F or value < 0:
            raise StorageInputError(code)
        total = checked_add(total, value, limits)
    top = checked_multiply(checked_divide(total, F(12), limits), F(19, 20), limits)
    return tuple(checked_add(top, -F(index, 10), limits) for index in range(7))


def _percentage_coarse_positions(start_units, limits):
    """Both sides of N0 by fixed N0/10, including N0; zero is excluded."""
    checked(start_units, limits)
    if start_units <= 0:
        raise StorageInputError('STORAGE_SEARCH_START_NOT_POSITIVE')
    return tuple(checked_multiply(start_units, F(index, 10), limits) for index in range(1, 21))


def _percentage_interval_positions(lower_units, upper_units, limits):
    """Nine new interior positions; exact endpoints are already evaluated."""
    checked(lower_units, limits); checked(upper_units, limits)
    if lower_units <= 0 or upper_units <= lower_units:
        raise StorageInputError('STORAGE_SEARCH_INTERVAL_INVALID')
    width = checked_add(upper_units, -lower_units, limits)
    if width <= F(1, 100):
        return ()
    step = checked_divide(width, F(10), limits)
    return tuple(checked_add(lower_units, checked_multiply(step, F(index), limits), limits)
                 for index in range(1, 10))


def monthly_reference_cycles(timestamps, battery_discharge, reference_capacity, limits):
    """Actual reference replay only; calendar-month means are equally weighted."""
    code='MONTHLY_REFERENCE_INPUT_INVALID'
    checked(reference_capacity,limits)
    if reference_capacity<=0 or len(timestamps)!=8760 or len(battery_discharge)!=8760:
        raise StorageInputError(code)
    from datetime import datetime
    months={}
    for stamp,energy in zip(timestamps,battery_discharge):
        if type(stamp) is not str or len(stamp)!=19 or type(energy) is not F or energy<0:
            raise StorageInputError(code)
        try:datetime.fromisoformat(stamp)
        except ValueError as error:raise StorageInputError(code) from error
        total,days=months.setdefault(stamp[:7],(F(0),set()))
        days.add(stamp[:10]);months[stamp[:7]]=(checked_add(total,energy,limits),days)
    if len(months)!=12 or sum(len(days) for _,days in months.values())!=365:
        raise StorageInputError(code)
    return tuple(checked_divide(checked_divide(total,reference_capacity,limits),F(len(days)),limits)
        for total,days in months.values())


def monthly_daily_opportunities(physics,graph,prepared,limits):
    """Raw AC opportunity estimate, not qualified energy or an actual cycle.

    Existing daily pairs and renewable proposals keep their direction priority;
    only the actual replay applies capacity, power, SOC, costs and qualification.
    Months with real zero opportunity remain zero, never a missing substitute.
    """
    from .contract import PreparedDailyOpportunities
    if (type(prepared) is not PreparedDailyOpportunities or graph.timestamps is None
            or prepared.opportunity_graph_sha256!=graph.graph_sha256 or prepared.physics!=physics):
        raise StorageInputError('DAILY_OPPORTUNITY_CONTEXT_MISMATCH')
    grid={}
    for pairs in prepared.grid_pairs:
        for charge_hour,discharge_hour,charge_bound,discharge_bound in pairs:
            grid[charge_hour]=(charge_bound,F(0))
            grid[discharge_hour]=(F(0),discharge_bound)
    renewable=any(source.source_type in ('WIND','PV') and
        any(value.internal>0 for value in source.available_ac_kwh) for source in graph.sources)
    months={}
    for hour,stamp in enumerate(graph.timestamps):
        request=prepared.renewable_requests[hour]
        charge=F(0)
        if renewable:
            for _,amount in request.source_ac_charge_kwh:charge=checked_add(charge,amount,limits)
        ren=(charge,checked_multiply(request.battery_discharge_kwh,
            physics.discharge_efficiency.internal,limits) if renewable else F(0))
        gr=grid.get(hour,(F(0),F(0)))
        primary,secondary=(ren,gr) if graph.dispatch_objective=='RENEWABLE_ABSORPTION_FIRST' else (gr,ren)
        if primary[0] or (not primary[1] and secondary[0]):
            ac_charge=checked_add(primary[0],secondary[0],limits);ac_discharge=F(0)
        else:
            ac_charge=F(0);ac_discharge=min(graph.load_delivered_space_kwh[hour].internal,
                checked_add(primary[1],secondary[1],limits))
        totals,days=months.setdefault(stamp[:7],([F(0)]*4,set()))
        days.add(stamp[:10])
        for index,amount in enumerate((ac_charge,ac_discharge,F(bool(ac_charge)),F(bool(ac_discharge)))):
            totals[index]=checked_add(totals[index],amount,limits)
    if len(months)!=12 or sum(len(days) for _,days in months.values())!=365:
        raise StorageInputError('MONTHLY_OPPORTUNITY_INPUT_INVALID')
    return tuple(tuple(checked_divide(value,F(len(days)),limits) for value in totals)
        for totals,days in months.values())


def calculate_percentage_tiers(product,physics,graph,minimum_spread,limits,*,prepared=None):
    """Approved request-local sampled sizing; not a global-domain optimum.

    The N0 reference and every unique search capacity use the unchanged actual
    annual dispatcher. No interpolation replaces physical/value evidence.
    """
    from .dispatch import dispatch_daily_candidate,prepare_daily_opportunities
    if prepared is None:prepared=prepare_daily_opportunities(physics,graph,minimum_spread,limits)
    start=monthly_power_matching_start(product,monthly_daily_opportunities(physics,graph,prepared,limits),limits)
    if start<=0:raise StorageInputError('STORAGE_NO_POSITIVE_CAPACITY_DOMAIN')
    policy='MONTHLY_REFERENCE_PERCENTAGE_LOCALIZATION_V1'
    input_hash=canonical_hash((product,physics,graph.graph_sha256,minimum_spread,policy,start),limits)
    cache={}
    def evaluate(units):
        capacity=checked_multiply(units,product.rated_energy_kwh.internal,limits)
        if capacity not in cache:
            if len(cache)>=limits.max_candidate_evaluations:
                raise StorageInputError('CAPACITY_DOMAIN_RESOURCE_LIMIT')
            result=dispatch_daily_candidate(product,physics,graph,capacity,minimum_spread,limits,
                derived_capacity=True,prepared=prepared)
            cache[capacity]=CandidateResult(capacity,product,'SUCCESS',(),input_hash,
                'DAILY_PRICE_PREPLAN',1,'STORAGE_DAILY_V1',result.physical,result.price_value)
        return cache[capacity]
    reference=evaluate(start)
    targets=monthly_cycle_targets(monthly_reference_cycles(graph.timestamps,
        tuple(hour.battery_discharge_kwh for hour in reference.physical.hours),
        reference.nominal_energy_kwh,limits),limits)
    if any(target>0 for target in targets) and limits.max_candidate_evaluations<20:
        raise StorageInputError('CAPACITY_DOMAIN_RESOURCE_LIMIT')
    located,_=_locate_percentage_targets(start,targets,lambda units:evaluate(units).physical.daily_cycles,limits)
    rows=tuple(StorageTierResult(index,target,status,evaluate(units) if units is not None else None)
        for index,(target,(status,units)) in enumerate(zip(targets,located)))
    candidates=tuple(cache[capacity] for capacity in sorted(cache))
    maximum=max(row.physical.daily_cycles for row in candidates)
    domain_hash=canonical_hash((policy,start,targets,tuple(row.nominal_energy_kwh for row in candidates)),limits)
    digest=canonical_hash((domain_hash,input_hash,
        tuple((row.nominal_energy_kwh,row.physical.replay_sha256,row.price_value.price_value_sha256)
            for row in candidates),maximum,targets,
        tuple((row.tier_index,row.status,row.candidate.nominal_energy_kwh if row.candidate else None)
            for row in rows)),limits)
    return StorageTierResultSet(domain_hash,input_hash,candidates,maximum,targets[0],rows,digest)


def _locate_percentage_targets(start_units,targets,evaluate_cycles,limits):
    """Localize every observed crossing; never assert unobserved global optima."""
    samples={}
    for target in targets:checked(target,limits)
    def evaluate(units):
        if units not in samples:
            if len(samples)>=limits.max_candidate_evaluations:
                raise StorageInputError('CAPACITY_DOMAIN_RESOURCE_LIMIT')
            value=evaluate_cycles(units)
            checked(value,limits)
            if value<0:raise StorageInputError('NUMERIC_INVARIANT_BROKEN')
            samples[units]=value
        return samples[units]
    if not any(target>0 for target in targets):
        return tuple(('NOT_APPLICABLE',None) for _ in targets),samples
    positions=_percentage_coarse_positions(start_units,limits)
    for units in positions:evaluate(units)
    pending=[]
    for index,target in enumerate(targets):
        if target<=0 or evaluate(positions[-1])>=target:continue
        pending.extend((index,lower,upper) for lower,upper in zip(positions,positions[1:])
            if (evaluate(lower)>=target)!=(evaluate(upper)>=target))
    cursor=0
    while cursor<len(pending):
        index,lower,upper=pending[cursor];cursor+=1
        interior=_percentage_interval_positions(lower,upper,limits)
        if not interior:continue
        children=(lower,)+interior+(upper,)
        for units in interior:evaluate(units)
        target=targets[index]
        pending.extend((index,a,b) for a,b in zip(children,children[1:])
            if (evaluate(a)>=target)!=(evaluate(b)>=target))
    rows=[]
    for target in targets:
        if target<=0:rows.append(('NOT_APPLICABLE',None));continue
        if evaluate(positions[-1])>=target:
            rows.append(('TARGET_NOT_BRACKETED',None));continue
        eligible=tuple(units for units,value in samples.items() if value>=target)
        rows.append(('SUCCESS',max(eligible)) if eligible else ('TARGET_NOT_REACHABLE',None))
    return tuple(rows),samples


def annual_capacity_policy(physics, graph, limits):
    """Approved finite *sizing* grid, not equipment or hourly quantization.

    Initial usable inventory is zero. Ignore losses, chronology and price
    admission for a conservative annual upper bound, never a dispatch result.
    Only GRID availability is capped by GRID headroom; actual dispatch enforces
    equipment and shared-source limits. No absent source or price is invented.
    This Internal rule identity is not a catalog/plugin publication identity.
    """
    from .contract import parse_capacity_policy
    stored=F(0);delivered=F(0)
    for hour in range(8760):
        available=F(0)
        for source in graph.sources:
            energy=source.available_ac_kwh[hour].internal
            if source.source_type=='GRID':
                energy=min(energy,graph.grid_charge_headroom_kwh[hour].internal)
            available=checked_add(available,energy,limits)
        stored=checked_add(stored,checked_multiply(available,physics.charge_efficiency.internal,limits),limits)
        delivered=checked_add(delivered,graph.load_delivered_space_kwh[hour].internal,limits)
    q=min(stored,checked_divide(delivered,physics.discharge_efficiency.internal,limits))
    bound=checked_divide(q,F(73,2),limits)
    upper=checked_integer(bound.numerator//bound.denominator,limits)
    if upper<1:raise StorageInputError('STORAGE_NO_POSITIVE_CAPACITY_DOMAIN')
    return parse_capacity_policy(dict(policyId='ANNUAL_OPPORTUNITY_Q_OVER_36_5',version=1,
        lowerBoundKwh='1',upperBoundKwh=str(upper),quantumKwh='1',
        lowerSource='POSITIVE_INTEGER_KWH',upperSource='ACTUAL_ANNUAL_OPPORTUNITY',
        upperMarginPolicy='CONSERVATIVE_ENERGY_BOUND_NO_MARGIN'),limits)

def evaluate_adjacent_configurations(product, physics, graph, target_capacity, cycle_target, minimum_spread, limits):
    """Actual floor/ceil hardware, each independently executed by the same rule.

    No interpolation of Seed cycles, borrowed power rating or product-model
    special cases. Zero floor means not configured, never a zero-energy replay.
    """
    from .contract import StorageIntegerConfiguration
    from .dispatch import dispatch_daily_candidate
    checked(target_capacity, limits); checked(cycle_target, limits)
    if target_capacity <= 0 or cycle_target <= 0:
        raise StorageInputError('STORAGE_INTEGER_CONFIGURATION_INVALID')
    units = checked_divide(target_capacity, product.rated_energy_kwh.internal, limits)
    floor = checked_integer(units.numerator//units.denominator, limits)
    ceil = checked_integer(-(-units.numerator//units.denominator), limits)
    rows=[]
    for count in dict.fromkeys((floor,ceil)):
        capacity=checked_multiply(F(count),product.rated_energy_kwh.internal,limits)
        if count==0:
            rows.append(StorageIntegerConfiguration(count,capacity,F(0),F(0),'NOT_CONFIGURED',None,None,None,None))
            continue
        powers=candidate_power(capacity,product,limits)
        result=dispatch_daily_candidate(product,physics,graph,capacity,minimum_spread,limits)
        power_satisfied=all(hour.source_ac_charge_kwh<=powers.charge_kw
            and hour.load_delivered_kwh<=powers.discharge_kw for hour in result.physical.hours)
        rows.append(StorageIntegerConfiguration(count,capacity,powers.charge_kw,powers.discharge_kw,'SUCCESS',
            result.physical,result.price_value,power_satisfied,result.physical.daily_cycles>=cycle_target))
    return tuple(rows)


def calculate_daily_tiers(product, physics, graph, capacity_policy, minimum_spread, limits):
    """Complete explicit capacity domain under the one fixed daily strategy."""
    from .dispatch import dispatch_daily_candidate
    domain = capacity_domain(capacity_policy, limits)
    input_hash = canonical_hash((product, physics, graph.graph_sha256, capacity_policy,
                                 minimum_spread, "DAILY_PRICE_PREPLAN_V1"), limits)
    candidates = []
    for capacity in domain.candidates:
        result = dispatch_daily_candidate(product, physics, graph, capacity, minimum_spread, limits)
        candidates.append(CandidateResult(capacity, product, "SUCCESS", (), input_hash,
            "DAILY_PRICE_PREPLAN", 1, "STORAGE_DAILY_V1", result.physical, result.price_value))
    return aggregate_seven_tiers(domain, tuple(candidates), input_hash, limits)


def aggregate_seven_tiers(domain, candidates, calculation_input_sha256, limits):
    code = "SEED_CANDIDATE_SET_INVALID"
    identity(calculation_input_sha256, code)
    if (type(domain) is not CapacityDomain or type(candidates) is not tuple
            or domain != capacity_domain(domain.policy, limits)
            or len(candidates) != len(domain.candidates)):
        raise StorageInputError(code)
    successful, common = [], None
    for capacity, candidate in zip(domain.candidates, candidates):
        if (type(candidate) is not CandidateResult or candidate.nominal_energy_kwh != capacity
                or candidate.calculation_input_sha256 != calculation_input_sha256
                or candidate.status not in ("SUCCESS", "PHYSICALLY_INFEASIBLE", "BLOCKING_FAILURE")
                or type(candidate.reason_codes) is not tuple
                or any(type(reason) is not str or not reason for reason in candidate.reason_codes)):
            raise StorageInputError(code)
        context = (candidate.product, candidate.dispatch_policy_id,
                   candidate.dispatch_policy_version, candidate.engine_version)
        if common is None:
            common = context
        if (context != common or type(candidate.dispatch_policy_version) is not int
                or candidate.dispatch_policy_version <= 0):
            raise StorageInputError(code)
        identity(candidate.dispatch_policy_id, code); identity(candidate.engine_version, code)
        if candidate.status == "BLOCKING_FAILURE":
            if not candidate.reason_codes:
                raise StorageInputError(code)
            raise StorageInputError("SEED_BLOCKING_FAILURE:" + ",".join(candidate.reason_codes))
        if candidate.status == "PHYSICALLY_INFEASIBLE":
            # Only the complete solver's physical-constraint conclusion. A
            # rejected timeline/witness or any missing/failed execution is not
            # this classification. No heuristic exclusion from the Seed.
            if (candidate.reason_codes != ("FULL_PHYSICAL_CONSTRAINTS_INFEASIBLE",)
                    or candidate.physical is not None or candidate.price_value is not None):
                raise StorageInputError(code)
            continue
        physical, prices = candidate.physical, candidate.price_value
        if (candidate.reason_codes or type(physical) is not PhysicalReplay
                or type(prices) is not ReplayPriceValue or len(physical.hours) != 8760
                or prices.physical_replay_sha256 != physical.replay_sha256):
            raise StorageInputError(code)
        total = F(0)
        for hour, row in enumerate(physical.hours):
            if row.hour != hour or row.battery_discharge_kwh < 0:
                raise StorageInputError(code)
            total = checked_add(total, row.battery_discharge_kwh, limits)
        cycle = checked_divide(checked_divide(total, capacity, limits), F(365), limits)
        if total != physical.battery_discharge_kwh or cycle != physical.daily_cycles:
            raise StorageInputError(code)
        successful.append(candidate)
    if not successful:
        raise StorageInputError("SEED_NO_FEASIBLE_CANDIDATE")
    # Existing confirmed monotonicity contract: never reorder or repair cycles.
    for previous, current in zip(successful, successful[1:]):
        if current.physical.daily_cycles > previous.physical.daily_cycles:
            raise StorageInputError("NON_MONOTONIC_CAPACITY_CYCLE_RESPONSE")
    maximum = max(candidate.physical.daily_cycles for candidate in successful)
    scaled = checked_multiply(maximum, F(10), limits)
    top = checked(F(checked_integer(scaled.numerator // scaled.denominator, limits), 10), limits)
    tiers = []
    for index in range(7):
        target = checked_add(top, -F(index, 10), limits)
        if target <= 0:
            row = StorageTierResult(index, target, "NOT_APPLICABLE", None)
        else:
            eligible = [candidate for candidate in successful if candidate.physical.daily_cycles >= target]
            row = StorageTierResult(index, target, "SUCCESS" if eligible else "TARGET_NOT_REACHABLE",
                max(eligible, key=lambda candidate: candidate.nominal_energy_kwh) if eligible else None)
        tiers.append(row)
    # Reference existing immutable replay/price hashes, not a second full ledger
    # or repeated annual serialization for every UI query.
    digest = canonical_hash((domain.domain_sha256, calculation_input_sha256,
        tuple((candidate.nominal_energy_kwh, candidate.status, candidate.reason_codes,
               candidate.product, candidate.dispatch_policy_id, candidate.dispatch_policy_version,
               candidate.engine_version, candidate.physical.replay_sha256 if candidate.physical else None,
               candidate.price_value.price_value_sha256 if candidate.price_value else None)
              for candidate in candidates), maximum, top,
        tuple((row.tier_index, row.cycle_target, row.status,
               row.candidate.nominal_energy_kwh if row.candidate else None) for row in tiers)), limits)
    return StorageTierResultSet(domain.domain_sha256, calculation_input_sha256, candidates,
        maximum, top, tuple(tiers), digest)
