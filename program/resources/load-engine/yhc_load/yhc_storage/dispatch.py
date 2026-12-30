"""Exact candidate physical replay. This is not schedule optimization or admission."""
from fractions import Fraction as F
from .contract import (AnnualInventoryReport, CandidateAction, DerivedCandidateAction, DailyDispatchResult,
                        PlannedHour, PreparedDailyOpportunities, ConsumptionEvent, DischargePathValue, EnergyLot, InventoryCostAttribution,
                       LotPriceValue, PhysicalReplay, ReplayHour, ReplayPathQualification,
                       ReplayPriceValue, ReserveGridInterval,
                       StorageInputError, identity, source_type_code)
from .numeric import (allocate_fixed, candidate_power, canonical_hash, checked, checked_add, checked_divide,
                      checked_integer, checked_multiply, daily_cycles, decimal_claim, initial_inventory, round_half_up)


def path_value_eligible(source_type, source_price, avoided_price, charge_efficiency,
                        discharge_efficiency, grid_minimum_spread, limits):
    """Candidate path prerequisite per source AC kWh, not a dispatch optimizer.

    Caller must also prove duration, power, inventory, auxiliary losses and load space.
    Independent efficiencies are used once; no additional roundtrip multiplication.
    """
    if source_type not in ("GRID", "WIND", "PV"):
        raise StorageInputError("PATH_TYPE_INVALID")
    for value in (source_price, avoided_price, charge_efficiency, discharge_efficiency):
        checked(value, limits)
    if not 0 < charge_efficiency <= 1 or not 0 < discharge_efficiency <= 1:
        raise StorageInputError("STORAGE_PHYSICS_INVALID")
    adjusted_value = checked_multiply(checked_multiply(avoided_price, charge_efficiency, limits),
                                      discharge_efficiency, limits)
    spread = checked_add(adjusted_value, -source_price, limits)
    if source_type != "GRID":
        return spread > 0
    if grid_minimum_spread is None:
        raise StorageInputError("GRID_SPREAD_POLICY_MISSING")
    checked(grid_minimum_spread, limits)
    if grid_minimum_spread < 0:
        raise StorageInputError("GRID_SPREAD_POLICY_INVALID")
    # Same or higher-price replenishment does not create a valid cycle at a zero threshold.
    return spread > grid_minimum_spread


def allocate_renewables(shared, wind_cap, pv_cap, allocation, wind_snapshot_id, pv_snapshot_id, limits):
    """Caps are already qualified facts; this function does not qualify raw generation."""
    for value in (shared, wind_cap, pv_cap):
        checked(value, limits)
        if value < 0:
            raise StorageInputError("BALANCED_ALLOCATION_INVARIANT_BROKEN")
    if allocation == "WIND_FIRST":
        wind = min(shared, wind_cap)
        return wind, min(checked_add(shared, -wind, limits), pv_cap)
    if allocation == "PV_FIRST":
        pv = min(shared, pv_cap)
        return min(checked_add(shared, -pv, limits), wind_cap), pv
    if allocation != "BALANCED_50_50_TRANSFER":
        raise StorageInputError("BALANCED_ALLOCATION_INVARIANT_BROKEN")
    wind_snapshot_id = identity(wind_snapshot_id, "BALANCED_ALLOCATION_INVARIANT_BROKEN")
    pv_snapshot_id = identity(pv_snapshot_id, "BALANCED_ALLOCATION_INVARIANT_BROKEN")
    ordered = sorted(((wind_snapshot_id, "WIND"), (pv_snapshot_id, "PV")),
                     key=lambda pair: (pair[0].encode("utf-8"), source_type_code(pair[1])))
    shares = dict(allocate_fixed(shared, [(str(i), F(1)) for i in range(2)], limits))
    initial = {kind: shares[str(i)] for i, (_, kind) in enumerate(ordered)}
    wind, pv = min(initial["WIND"], wind_cap), min(initial["PV"], pv_cap)
    # Each side transfers its unused original share once; no cycling transfer pool.
    wind_gain = min(checked_add(initial["PV"], -pv, limits), checked_add(wind_cap, -wind, limits))
    pv_gain = min(checked_add(initial["WIND"], -wind, limits), checked_add(pv_cap, -pv, limits))
    return checked_add(wind, wind_gain, limits), checked_add(pv, pv_gain, limits)


def joint_reserve_grid_interval(usable_capacity, initial_usable, renewable_battery,
                               qualified_discharge_battery, auxiliary_battery, limits):
    """SOC inequalities for ONE explicit joint timeline and an earlier grid charge.

    This does not choose/qualify future actions, maximize renewable absorption, or
    replace the candidate solver. Caller supplies each actual time-index once,
    not independently summed window totals; auxiliary loss is separately explicit.
    A rejected witness does not prove the candidate capacity physically infeasible.
    """
    checked(usable_capacity, limits); checked(initial_usable, limits)
    vectors = (renewable_battery, qualified_discharge_battery, auxiliary_battery)
    if (usable_capacity < 0 or not 0 <= initial_usable <= usable_capacity
            or any(type(v) is not tuple for v in vectors)
            or not 1 <= len(renewable_battery) <= 8760
            or any(len(v) != len(renewable_battery) for v in vectors)):
        raise StorageInputError("RESERVE_TIMELINE_INVALID")
    lower, upper = F(0), checked_add(usable_capacity, -initial_usable, limits)
    lower_index = upper_index = None
    net = F(0)
    for i, (r, d, auxiliary) in enumerate(zip(*vectors)):
        for value in (r, d, auxiliary):
            checked(value, limits)
            if value < 0:
                raise StorageInputError("RESERVE_TIMELINE_INVALID")
        if r > 0 and d > 0:
            raise StorageInputError("RESERVE_TIMELINE_INVALID")
        # Replay consumes time-start auxiliary energy before this hour's actions.
        # An end-of-hour-only bound would let new energy fund an earlier loss.
        net = checked_add(net, -auxiliary, limits)
        for change in (F(0), checked_add(r, -d, limits)):
            net = checked_add(net, change, limits)
            inventory_without_grid = checked_add(initial_usable, net, limits)
            required = -inventory_without_grid
            allowed = checked_add(usable_capacity, -inventory_without_grid, limits)
            if required > lower:
                lower, lower_index = required, i
            if allowed < upper:
                upper, upper_index = allowed, i
    if upper < lower:
        raise StorageInputError("RESERVE_TIMELINE_INFEASIBLE")
    digest = canonical_hash([usable_capacity, initial_usable, *vectors], limits)
    return ReserveGridInterval(lower, upper, lower_index, upper_index, digest)


def solve_physical_candidate(product, physics, graph, capacity, solver_policy, decision_quantum, limits,
                             *, solver_session=None):
    """Full-axis PHYSICAL proposal + exact replay, NOT admitted path/Reserve sizing.

    Price admission, source-allocation objectives and qualified Reserve must be
    added by the actual dispatcher. Never expose this helper as a seven-tier
    provider. Decision quantum is an explicit execution policy, NOT inferred
    from energy display precision. No grid-only fallback or daily SOC resets.
    """
    from .highs import solve_integer_candidate
    model, sources, source_indices, discharge_indices = _physical_candidate_model(
        product, physics, graph, capacity, solver_policy, decision_quantum, limits)
    witness = solve_integer_candidate(model, solver_policy, limits, session=solver_session)
    return replay_candidate(product, physics, graph, capacity,
        _witness_actions(witness, sources, source_indices, discharge_indices, decision_quantum, limits), limits)


def _physical_candidate_model(product, physics, graph, capacity, solver_policy, decision_quantum, limits):
    from .highs import IntegerCandidateModel, SolverPolicy
    if type(solver_policy) is not SolverPolicy:
        raise StorageInputError("SOLVER_POLICY_INVALID")
    checked(decision_quantum, limits)
    if (decision_quantum <= 0
            or checked_multiply(decision_quantum, F(10000), limits).denominator != 1):
        raise StorageInputError("SOLVER_DECISION_QUANTUM_INVALID")
    sources = tuple(sorted(graph.sources, key=lambda s: source_type_code(s.source_type)))
    if len(graph.hour_indices) != 8760 or len(physics.auxiliary_battery_loss_kwh) != 8760:
        raise StorageInputError("CANDIDATE_ACTION_INVALID")
    # Structural counts are exact and known before constructing the annual
    # matrix. Resource budgets bound allocation itself, not only DLL admission.
    column_count = checked_integer(8760 * (len(sources) + 3), limits)
    row_count = checked_integer(8760 * 4, limits)
    if column_count > solver_policy.max_columns or row_count > solver_policy.max_rows:
        raise StorageInputError("SOLVER_RESOURCE_LIMIT")
    powers = candidate_power(capacity, product, limits)
    initial = initial_inventory(capacity, physics, limits)
    eta = physics.charge_efficiency.internal
    stored_quantum = checked_multiply(decision_quantum, eta, limits)
    # One exact integer representation for solver SOC constraints, not a second
    # rounded ledger. Every original rational row is rechecked by the adapter.
    # LCM of the ACTUAL rational state increments/bound is a lossless unit
    # change. Multiplying arbitrary decimal scales produced huge coefficients
    # (e.g. 1,900,000 instead of19) without adding any physical resolution.
    # Action quantum/efficiencies/aux/capacity and all feasible actions stay
    # identical. SOC native markings may be continuous ONLY after an integral
    # recurrence proof; the returned state is reconstructed from exact actions.
    # No tolerance, rounding, action/mode relaxation or pruning.
    from math import gcd
    scale = 1
    for value in (stored_quantum, decision_quantum, initial.usable_capacity_kwh,
                  *(loss.internal for loss in physics.auxiliary_battery_loss_kwh)):
        scale = checked_integer((scale//gcd(scale, value.denominator))*value.denominator, limits)
    stored_units = checked_multiply(stored_quantum, F(scale), limits)
    discharged_units = checked_multiply(decision_quantum, F(scale), limits)
    band = checked_multiply(initial.usable_capacity_kwh, F(scale), limits)
    charge_cap = checked_divide(powers.charge_kw, decision_quantum, limits)
    costs, bounds, rows, source_indices, discharge_indices = [], [], [], [], []
    prior_soc, nonzero_count = None, 0
    derived_states = []

    def column(lo, hi, cost=F(0)):
        index = len(costs)
        costs.append(cost); bounds.append((lo, hi))
        return index

    def row(lo, hi, coefficients):
        nonlocal nonzero_count
        nonzero_count = checked_integer(nonzero_count + sum(coef != 0 for _, coef in coefficients), limits)
        if nonzero_count > solver_policy.max_nonzeros:
            raise StorageInputError("SOLVER_RESOURCE_LIMIT")
        rows.append((lo, hi, coefficients))

    for hour in range(8760):
        charge_indices = []
        for source in sources:
            available = source.available_ac_kwh[hour].internal
            if source.source_type == "GRID":
                available = min(available, graph.grid_charge_headroom_kwh[hour].internal)
            charge_indices.append(column(F(0), checked_divide(available, decision_quantum, limits)))
        discharge_cap = checked_divide(
            checked_divide(min(powers.discharge_kw, graph.load_delivered_space_kwh[hour].internal),
                physics.discharge_efficiency.internal, limits), decision_quantum, limits)
        discharge = column(F(0), discharge_cap, F(1))
        mode = column(F(0), F(1))
        soc = column(F(0), band)
        auxiliary = checked_multiply(physics.auxiliary_battery_loss_kwh[hour].internal, F(scale), limits)
        charge_row = tuple((i, F(1)) for i in charge_indices) + ((mode, -charge_cap),)
        row(None, F(0), charge_row)
        row(None, discharge_cap, ((discharge, F(1)), (mode, discharge_cap)))
        row(auxiliary, None, () if prior_soc is None else ((prior_soc, F(1)),))
        balance = ((soc, F(1)), (discharge, discharged_units))
        balance += tuple((i, -stored_units) for i in charge_indices)
        if prior_soc is not None:
            balance += ((prior_soc, F(-1)),)
        row(-auxiliary, -auxiliary, balance)
        derived_states.append((soc, len(rows)-1))
        source_indices.append(tuple(charge_indices)); discharge_indices.append(discharge)
        prior_soc = soc
    return IntegerCandidateModel(tuple(costs), tuple(bounds), tuple(rows), True,
        tuple(derived_states)), sources, tuple(source_indices), tuple(discharge_indices)


def _witness_actions(witness, sources, source_indices, discharge_indices, decision_quantum, limits):
    actions = []

    def derived_claim(value):
        # The explicit quantum was checked against the existing internal action
        # representation. This conversion is exact, not per-step energy rounding.
        text = round_half_up(value, 4, limits)
        claim = decimal_claim(text, limits)
        if claim.internal != value:
            raise StorageInputError("SOLVER_NUMERIC_DRIFT")
        return claim

    for hour in range(8760):
        charges = tuple((source.source_type, derived_claim(checked_multiply(
            witness.values[index], decision_quantum, limits)))
            for source, index in zip(sources, source_indices[hour]) if witness.values[index] > 0)
        discharged = checked_multiply(witness.values[discharge_indices[hour]], decision_quantum, limits)
        actions.append(CandidateAction(charges, derived_claim(discharged)))
    return tuple(actions)


def solve_value_dispatch(product, physics, graph, capacity, solver_policy, decision_quantum,
                         grid_minimum_spread, lookahead_hours, terminal_policy, limits):
    """Actual full-year dual-goal/path search; not yet the complete sizing entry.

    Every proposal is replayed on the one exact Lot/FIFO chain. An invalid
    proposal excludes ONLY its complete discrete action vector, then re-solves
    both primary and secondary objectives. No removal of a lot, arbitrary
    source ban or capacity infeasibility classification. Total time, iteration
    and growing matrix budgets stop the entire search without an incumbent.
    Renewable-first's shared annual SOC/physical constraints reserve capacity
    jointly for actual qualified future actions, not sum/max window estimates.
    Source-allocation admission and rule publication remain separate required
    consumers before this component can become a SUCCESS CandidateResult.

    RETURN_INITIAL is an explicit caller/test policy, not a production default.
    """
    import time
    from .contract import ValueDispatchReplay
    from .highs import IntegerCandidateModel, IntegerSolverSession, solve_integer_candidate
    if terminal_policy != "RETURN_INITIAL":
        raise StorageInputError("TERMINAL_SOC_POLICY_MISSING_OR_UNSUPPORTED")
    if type(lookahead_hours) is not int or not 1 <= lookahead_hours <= 8760:
        raise StorageInputError("DISPATCH_LOOKAHEAD_POLICY_INVALID")
    if grid_minimum_spread is not None:
        if type(grid_minimum_spread) is not tuple or len(grid_minimum_spread) != 8760:
            raise StorageInputError("GRID_SPREAD_POLICY_INVALID")
        for value in grid_minimum_spread:
            checked(value, limits)
            if value < 0:
                raise StorageInputError("GRID_SPREAD_POLICY_INVALID")
    started = time.monotonic_ns()
    model, sources, source_indices, discharge_indices = _physical_candidate_model(
        product, physics, graph, capacity, solver_policy, decision_quantum, limits)
    costs, bounds, rows = [F(0)]*len(model.costs), list(model.bounds), list(model.rows)
    # The model's last column is year-end usable inventory above the confirmed
    # initial minimum. Nothing is borrowed from INITIAL_INVENTORY.
    rows.append((F(0), F(0), ((len(costs)-1, F(1)),)))
    secondary = [F(0)]*len(costs)
    for hour in range(8760):
        for source, index in zip(sources, source_indices[hour]):
            if graph.dispatch_objective == "RENEWABLE_ABSORPTION_FIRST":
                if source.source_type != "GRID":
                    costs[index] = checked_multiply(decision_quantum, physics.charge_efficiency.internal, limits)
            else:
                costs[index] = -checked_multiply(decision_quantum, source.price_cny_per_kwh[hour].internal, limits)
        discharge = discharge_indices[hour]
        secondary[discharge] = decision_quantum
        if graph.dispatch_objective == "TOU_ARBITRAGE_FIRST":
            costs[discharge] = checked_multiply(checked_multiply(decision_quantum,
                physics.discharge_efficiency.internal, limits), graph.avoided_purchase_price_cny_per_kwh[hour].internal, limits)
    action_indices = tuple(index for hour in range(8760)
        for index in (*source_indices[hour], discharge_indices[hour]) if bounds[index][1] >= 1)
    nonzeros = sum(coefficient != 0 for _, _, terms in rows for _, coefficient in terms)

    def budget(extra_columns=0, extra_rows=0, extra_nonzeros=0):
        if (len(costs)+extra_columns > solver_policy.max_columns
                or len(rows)+extra_rows > solver_policy.max_rows
                or nonzeros+extra_nonzeros > solver_policy.max_nonzeros):
            raise StorageInputError("SOLVER_RESOURCE_LIMIT")
        remaining = checked_add(solver_policy.time_limit_seconds,
            -F(time.monotonic_ns()-started, 1000000000), limits)
        if remaining <= 0:
            raise StorageInputError("SOLVER_TOTAL_TIME_LIMIT")
        return remaining

    def solve(coefficients, extra=()):
        extra_nz = sum(coef != 0 for _, _, terms in extra for _, coef in terms)
        remaining = budget(extra_rows=len(extra), extra_nonzeros=extra_nz)
        return solve_integer_candidate(IntegerCandidateModel(tuple(coefficients), tuple(bounds),
            tuple(rows)+tuple(extra), True, model.derived_integer_columns), solver_policy, limits, session=session,
            time_limit_seconds=remaining)

    with IntegerSolverSession(solver_policy, limits) as session:
        for attempt in range(limits.max_solver_iterations_per_candidate):
            primary = solve(costs)
            goal_row = tuple((i, coef) for i, coef in enumerate(costs) if coef != 0)
            lock = ((primary.exact_objective, primary.exact_objective, goal_row),) if goal_row else ()
            witness = solve(secondary, lock)
            actions = _witness_actions(witness, sources, source_indices, discharge_indices, decision_quantum, limits)
            physical = replay_candidate(product, physics, graph, capacity, actions, limits)
            prices = replay_price_value(physical, graph, limits)
            actual_primary = prices.net_price_value_cny if graph.dispatch_objective == "TOU_ARBITRAGE_FIRST" else F(0)
            if graph.dispatch_objective == "RENEWABLE_ABSORPTION_FIRST":
                for lot in physical.lots:
                    if lot.source_type != "GRID":
                        actual_primary = checked_add(actual_primary, lot.battery_stored_kwh, limits)
            if (actual_primary != primary.exact_objective
                    or physical.battery_discharge_kwh != witness.exact_objective
                    or physical.hours[-1].usable_inventory_after_kwh != 0):
                raise StorageInputError("SOLVER_OBJECTIVE_REPLAY_MISMATCH")
            try:
                paths = qualify_replay_paths(physical, prices, graph, grid_minimum_spread, lookahead_hours, limits)
                accepted = paths.all_paths_eligible
            except StorageInputError as exc:
                if str(exc) != "PATH_HAS_NO_ACTUAL_DELIVERY":
                    raise
                accepted = False
            budget()
            if accepted:
                return ValueDispatchReplay(physical, prices, paths, actual_primary, attempt)
            # Integer disjunction excludes exactly x == rejected action vector:
            # some x_i <= v_i-1 OR x_i >= v_i+1. Fixed/derived SOC and idle
            # binaries are not included; all original action values are. Bounds
            # provide tight explicit M, never a fabricated business bound.
            alternatives = []
            for index in action_indices:
                value = witness.values[index]
                lo, hi = bounds[index]
                floor_hi = F(hi.numerator//hi.denominator)
                if value > lo:
                    alternatives.append((index, value, floor_hi-lo+1, -1))
                if value < floor_hi:
                    alternatives.append((index, value, floor_hi-lo+1, 1))
            budget(len(alternatives), len(alternatives)+1, len(alternatives)*3)
            disjunction = []
            for index, value, big, direction in alternatives:
                checked(big, limits)
                binary = len(costs)
                costs.append(F(0)); secondary.append(F(0)); bounds.append((F(0), F(1)))
                disjunction.append((binary, F(1)))
                if direction == -1:
                    rows.append((None, checked_add(value-1, big, limits), ((index, F(1)), (binary, big))))
                else:
                    rows.append((checked_add(value+1, -big, limits), None, ((index, F(1)), (binary, -big))))
            rows.append((F(1), None, tuple(disjunction)))
            nonzeros += len(alternatives)*3
    raise StorageInputError("DISPATCH_QUALIFICATION_ITERATION_LIMIT")


def _daily_request(action,sources,limits):
    if type(action) is not DerivedCandidateAction or type(action.source_ac_charge_kwh) is not tuple:
        raise StorageInputError('CANDIDATE_ACTION_INVALID')
    charges={}
    for kind,value in action.source_ac_charge_kwh:
        if kind not in sources or kind in charges or type(value) is not F:
            raise StorageInputError('CANDIDATE_ACTION_INVALID')
        checked(value,limits)
        if value<0:raise StorageInputError('CANDIDATE_ACTION_INVALID')
        charges[kind]=value
    discharge=action.battery_discharge_kwh
    if type(discharge) is not F:raise StorageInputError('CANDIDATE_ACTION_INVALID')
    checked(discharge,limits)
    if discharge<0:raise StorageInputError('CANDIDATE_ACTION_INVALID')
    if discharge and any(charges.values()):raise StorageInputError('SIMULTANEOUS_ACTION_INVALID')
    if charges.get('GRID',F(0)) and any(charges.get(k,F(0)) for k in ('WIND','PV')):
        raise StorageInputError('DAILY_REQUEST_PRIORITY_INVALID')
    return charges,discharge


def allocate_renewable_supply(shared,wind_cap,pv_cap,allocation,limits):
    """Public exact D1 step for a qualified shared bus request, not a planner."""
    for value in (shared,wind_cap,pv_cap):
        if type(value) is not F:raise StorageInputError('DAILY_PLAN_INPUT_INVALID')
        checked(value,limits)
        if value<0:raise StorageInputError('DAILY_PLAN_INPUT_INVALID')
    if allocation not in ('WIND_FIRST','PV_FIRST','BALANCED'):raise StorageInputError('BALANCED_ALLOCATION_INVARIANT_BROKEN')
    return _daily_renewable_allocation(shared,{'WIND':wind_cap,'PV':pv_cap},
        'BALANCED_50_50_TRANSFER' if allocation=='BALANCED' else allocation,limits)

def _daily_renewable_allocation(shared,caps,allocation,limits):
    """Exact same-slot D1 source allocation, before result display rounding."""
    wind_cap,pv_cap=caps.get('WIND',F(0)),caps.get('PV',F(0))
    if allocation=='WIND_FIRST':
        wind=min(shared,wind_cap);pv=min(shared-wind,pv_cap)
    elif allocation=='PV_FIRST':
        pv=min(shared,pv_cap);wind=min(shared-pv,wind_cap)
    elif allocation=='BALANCED_50_50_TRANSFER':
        half=checked_divide(shared,F(2),limits)
        wind,pv=min(half,wind_cap),min(half,pv_cap)
        wind_gain=min(half-pv,wind_cap-wind);pv_gain=min(half-wind,pv_cap-pv)
        wind,pv=checked_add(wind,wind_gain,limits),checked_add(pv,pv_gain,limits)
    else:
        raise StorageInputError('BALANCED_ALLOCATION_INVARIANT_BROKEN')
    return {'WIND':wind,'PV':pv}


def _execute_priority_hour(physics,graph,usable_capacity,powers,inventory,hour,primary,secondary,limits,*,price_priority=None,discharge_bound=None):
    """D1 primary actual -> secondary remaining space/power, one hourly state.

    Requests are already selected/qualified by the daily planner. This helper
    neither selects future value paths nor supplies a missing Reserve plan.
    Sub-display physical energy stays exact; four-place allocation belongs only
    to legacy result projection, not continuous primary/secondary execution.
    """
    sources={source.source_type:source for source in graph.sources}
    if type(hour) is not int or not 0<=hour<8760:
        raise StorageInputError('DAILY_PLAN_INPUT_INVALID')
    for value in (usable_capacity,inventory):
        checked(value,limits)
    if not 0<=inventory<=usable_capacity:
        raise StorageInputError('SOC_BOUNDARY_VIOLATION')
    requests=(_daily_request(primary,sources,limits),_daily_request(secondary,sources,limits))
    auxiliary=physics.auxiliary_battery_loss_kwh[hour].internal
    if auxiliary>inventory:raise StorageInputError('SOC_BOUNDARY_VIOLATION')
    inventory=checked_add(inventory,-auxiliary,limits)
    actual={};discharged=F(0);charged=F(0)
    eta_c=physics.charge_efficiency.internal;eta_d=physics.discharge_efficiency.internal
    if price_priority is not None:requests=price_priority.ordered_charge_requests(hour,requests)
    for charges,discharge in requests:
        if any(charges.values()) and discharged==0:
            caps={kind:min(value,checked_add(sources[kind].available_ac_kwh[hour].internal,
                -actual.get(kind,F(0)),limits)) for kind,value in charges.items()}
            if price_priority is not None:caps={kind:min(value,price_priority.charge_limit(hour,inventory,kind)) for kind,value in caps.items()}
            if 'GRID' in caps:caps['GRID']=min(caps['GRID'],checked_add(
                graph.grid_charge_headroom_kwh[hour].internal,-actual.get('GRID',F(0)),limits))
            shared=min(sum(caps.values(),F(0)),checked_add(powers.charge_kw,-charged,limits),
                checked_divide(checked_add(usable_capacity,-inventory,limits),eta_c,limits))
            if price_priority is not None:
                shared=min(shared,max((price_priority.charge_limit(hour,inventory,kind) for kind,value in caps.items() if value),default=F(0)))
            checked(shared,limits)
            if caps.get('GRID',F(0)):
                taken={'GRID':shared}
            else:
                taken=_daily_renewable_allocation(shared,caps,graph.source_allocation,limits)
            for kind,value in taken.items():
                if value:actual[kind]=checked_add(actual.get(kind,F(0)),value,limits)
            charged=checked_add(charged,shared,limits)
            inventory=checked_add(inventory,checked_multiply(shared,eta_c,limits),limits)
        elif discharge and charged==0:
            delivered=checked_multiply(discharged,eta_d,limits)
            amount=min(discharge,inventory,checked_divide(checked_add(powers.discharge_kw,-delivered,limits),eta_d,limits),
                checked_divide(checked_add(graph.load_delivered_space_kwh[hour].internal,-delivered,limits),eta_d,limits))
            if discharge_bound is not None:amount=min(amount,max(F(0),discharge_bound-discharged))
            discharged=checked_add(discharged,amount,limits);inventory=checked_add(inventory,-amount,limits)
    return DerivedCandidateAction(tuple(sorted(actual.items(),key=lambda row:source_type_code(row[0]))),discharged),inventory


def _qualified_future_inventory_upper(physics,graph,usable_capacity,powers,primary,secondary,limits):
    """Backward SOC inequalities of one explicit, qualified joint timeline.

    Only the actual primary renewable amount is protected. Discharge space is
    taken from the already-qualified requests and actual power/load limits, never
    invented to free space. Max(0, inventory - allowed discharge) describes the
    forward partial action exactly. No 24/72-hour window or independent sums.
    This is a physical envelope, not value qualification. A mixed producer may
    use an explicit provisional path, but must replay and qualify the complete
    actual joint result before admitting it. No envelope is a successful result.
    """
    renewable=[];discharge=[];sources={source.source_type:source for source in graph.sources}
    eta_c=physics.charge_efficiency.internal;eta_d=physics.discharge_efficiency.internal
    for hour in range(8760):
        charges,primary_discharge=_daily_request(primary[hour],sources,limits)
        _,secondary_discharge=_daily_request(secondary[hour],sources,limits)
        # Requests are already qualified actual paths. Replaying renewables
        # alone here would incorrectly reject auxiliary funded by the earlier
        # GRID lot, or clip renewable amounts using a different joint state.
        ac=min(sum((min(value,sources[kind].available_ac_kwh[hour].internal)
            for kind,value in charges.items() if kind in ('WIND','PV')),F(0)),powers.charge_kw,
            checked_divide(usable_capacity,eta_c,limits))
        r=checked_multiply(ac,eta_c,limits)
        requested=checked_add(primary_discharge,secondary_discharge,limits)
        d=F(0) if r else min(requested,checked_divide(powers.discharge_kw,eta_d,limits),
            checked_divide(graph.load_delivered_space_kwh[hour].internal,eta_d,limits))
        renewable.append(r);discharge.append(d)
    upper=[usable_capacity]*8761
    for hour in range(8759,-1,-1):
        auxiliary=physics.auxiliary_battery_loss_kwh[hour].internal
        # Auxiliary precedes this hour's action. It is not purchased a second
        # time or allowed to be supplied by a later action.
        bound=checked_add(upper[hour+1],auxiliary,limits)
        bound=checked_add(bound,-renewable[hour] if renewable[hour] else discharge[hour],limits)
        upper[hour]=min(usable_capacity,bound)
        if upper[hour]<auxiliary:raise StorageInputError('RESERVE_TIMELINE_INFEASIBLE')
    return tuple(upper)


def execute_daily_request_plan(product,physics,graph,capacity,primary,secondary,limits,*,derived_capacity=False):
    """Execute an explicit qualified request plan, one continuous 8760 state.

    Producing qualified renewable/value/Reserve requests is the planner's job;
    this physical consumer does not turn arbitrary raw generation into a valid
    business opportunity. All actual sources enter the same existing FIFO and
    cost ledger. No day reset, inferred threshold or year-end balancing action.
    """
    if (type(primary) is not tuple or type(secondary) is not tuple
            or len(primary)!=8760 or len(secondary)!=8760
            or any(type(request) is not DerivedCandidateAction for vector in (primary,secondary) for request in vector)):
        raise StorageInputError('DAILY_PLAN_INPUT_INVALID')
    initial=initial_inventory(capacity,physics,limits,derived_capacity=derived_capacity)
    powers=candidate_power(capacity,product,limits,derived_capacity=derived_capacity)
    inventory=initial.usable_battery_kwh
    reserve=None
    if graph.dispatch_objective=='RENEWABLE_ABSORPTION_FIRST' and any(
        kind in ('WIND','PV') and value>0 for request in primary for kind,value in request.source_ac_charge_kwh):
        reserve=_qualified_future_inventory_upper(physics,graph,initial.usable_capacity_kwh,powers,
            primary,secondary,limits)
    return _execute_daily_requests(product,physics,graph,capacity,primary,secondary,limits,reserve,
        derived_capacity=derived_capacity)[0]


def _execute_daily_requests(product,physics,graph,capacity,primary,secondary,limits,reserve,*,derived_capacity=False):
    """One physical/FIFO chain for proposals and qualified actual requests."""
    initial=initial_inventory(capacity,physics,limits,derived_capacity=derived_capacity)
    powers=candidate_power(capacity,product,limits,derived_capacity=derived_capacity)
    inventory=initial.usable_battery_kwh
    actions=[];plans=[]
    for hour in range(8760):
        extra=secondary[hour]
        if reserve is not None and any(kind=='GRID' and value>0 for kind,value in extra.source_ac_charge_kwh):
            _,after_primary=_execute_priority_hour(physics,graph,initial.usable_capacity_kwh,powers,inventory,hour,
                primary[hour],DerivedCandidateAction((),F(0)),limits)
            allowed=checked_divide(max(F(0),checked_add(reserve[hour+1],-after_primary,limits)),
                physics.charge_efficiency.internal,limits)
            extra=DerivedCandidateAction(tuple((kind,min(value,allowed) if kind=='GRID' else value)
                for kind,value in extra.source_ac_charge_kwh),extra.battery_discharge_kwh)
        action,inventory=_execute_priority_hour(physics,graph,initial.usable_capacity_kwh,powers,inventory,hour,
            primary[hour],extra,limits)
        actions.append(action)
        charge=sum((value for _,value in action.source_ac_charge_kwh),F(0))
        delivered=checked_multiply(action.battery_discharge_kwh,physics.discharge_efficiency.internal,limits)
        plans.append(PlannedHour(hour,'CHARGE' if charge else 'DISCHARGE' if delivered else 'IDLE',charge or delivered))
    physical=replay_candidate(product,physics,graph,capacity,tuple(actions),limits,derived_capacity=derived_capacity)
    prices=replay_price_value(physical,graph,limits)
    return DailyDispatchResult(tuple(plans),physical,prices,annual_inventory_report(physical,prices,limits)),tuple(actions)


def _daily_renewable_requests(physics,graph,limits):
    """Explicit D1 surplus/deficit proposals, not admitted value paths."""
    renewables=tuple(source for source in graph.sources if source.source_type in ('WIND','PV'))
    requests=[]
    for hour in range(8760):
        charges=tuple((source.source_type,source.available_ac_kwh[hour].internal)
            for source in renewables if source.available_ac_kwh[hour].internal>0)
        discharge=F(0) if charges else checked_divide(graph.load_delivered_space_kwh[hour].internal,
            physics.discharge_efficiency.internal,limits)
        requests.append(DerivedCandidateAction(charges,discharge))
    return requests


def _bound_overlapping_renewable_requests(physics,graph,usable_capacity,powers,requests,grid,limits):
    """Reduce only capacity-conflicting proposals in original chronological order.

    Occupied renewable space is a capacity bound, NOT actual battery inventory
    or a qualified physical witness. Earlier GRID can fund auxiliary before
    any renewable charge; its original requests are retained for the subsequent
    full Reserve/physical/FIFO/value replay. No auxiliary shortfall is supplied
    here, and this helper cannot return an admitted result. Intervening original
    discharge and auxiliary release occupied space rather than being ignored.
    """
    sources={source.source_type:source for source in graph.sources}
    eta_c=physics.charge_efficiency.internal;eta_d=physics.discharge_efficiency.internal
    occupied=F(0);bounded=list(requests)
    for hour in range(8760):
        auxiliary=physics.auxiliary_battery_loss_kwh[hour].internal
        occupied=max(F(0),checked_add(occupied,-auxiliary,limits))
        charges,primary_discharge=_daily_request(requests[hour],sources,limits)
        _,secondary_discharge=_daily_request(grid[hour],sources,limits)
        caps={kind:min(value,sources[kind].available_ac_kwh[hour].internal)
              for kind,value in charges.items() if kind in ('WIND','PV')}
        requested=min(sum(caps.values(),F(0)),powers.charge_kw)
        allowed=min(requested,checked_divide(checked_add(usable_capacity,-occupied,limits),eta_c,limits))
        if allowed<requested:
            taken=_daily_renewable_allocation(allowed,caps,graph.source_allocation,limits)
            bounded[hour]=DerivedCandidateAction(tuple((kind,value) for kind,value in
                sorted(taken.items(),key=lambda row:source_type_code(row[0])) if value),primary_discharge)
        if allowed:
            occupied=checked_add(occupied,checked_multiply(allowed,eta_c,limits),limits)
        else:
            discharge=min(checked_add(primary_discharge,secondary_discharge,limits),occupied,
                checked_divide(powers.discharge_kw,eta_d,limits),
                checked_divide(graph.load_delivered_space_kwh[hour].internal,eta_d,limits))
            occupied=checked_add(occupied,-discharge,limits)
    return bounded


def qualified_daily_renewable_requests(product,physics,graph,capacity,limits,*,derived_capacity=False,prepared=None):
    """D1 surplus/deficit proposal -> actual full-axis FIFO/value qualification.

    No global action optimization or imposed terminal action. Invalid actual
    renewable shares are removed from the original charge slot, then the entire
    continuous timeline is rebuilt. Only a complete newly replayed qualification
    can be returned. The existing bounded engineering iteration guard never
    converts exhaustion into a zero/successful or physically-infeasible result.
    """
    idle=(DerivedCandidateAction((),F(0)),)*8760
    requests=list(prepared.renewable_requests) if prepared is not None else _daily_renewable_requests(physics,graph,limits)
    for _ in range(limits.max_solver_iterations_per_candidate):
        result,actual=_execute_daily_requests(product,physics,graph,capacity,tuple(requests),idle,limits,None,
            derived_capacity=derived_capacity)
        reductions=daily_renewable_path_reductions(result.physical,result.price_value,graph,limits)
        if not reductions:return actual,result
        for hour,kind,amount in reductions:
            charges=dict(requests[hour].source_ac_charge_kwh)
            actual_ac=dict(actual[hour].source_ac_charge_kwh).get(kind,F(0))
            remaining=checked_add(min(charges.get(kind,F(0)),actual_ac),-amount,limits)
            if remaining<0:raise StorageInputError('NUMERIC_INVARIANT_BROKEN')
            if remaining:charges[kind]=remaining
            else:charges.pop(kind,None)
            discharge=F(0) if charges else checked_divide(graph.load_delivered_space_kwh[hour].internal,
                physics.discharge_efficiency.internal,limits)
            requests[hour]=DerivedCandidateAction(tuple(sorted(charges.items(),key=lambda row:source_type_code(row[0]))),discharge)
    raise StorageInputError('DAILY_RENEWABLE_QUALIFICATION_INCOMPLETE')


def prepare_daily_opportunities(physics,graph,minimum_spread,limits):
    from .opportunity import daily_grid_pairs
    return PreparedDailyOpportunities(graph.graph_sha256,physics,minimum_spread,
        daily_grid_pairs(graph,minimum_spread,limits),tuple(_daily_renewable_requests(physics,graph,limits)))


def _daily_grid_requests(product, physics, graph, capacity, minimum_spread, limits,*,derived_capacity=False,prepared=None):
    """Original stable D1 raw-price pairs; no renewable or net-spread gate."""
    from .opportunity import daily_grid_pairs
    pairs = prepared.grid_pairs if prepared is not None else daily_grid_pairs(graph,minimum_spread,limits)
    powers = candidate_power(capacity, product, limits,derived_capacity=derived_capacity)
    plans, primary_requests = [], []
    for day in range(365):
        requests = {}
        for charge_hour,discharge_hour,charge_bound,discharge_bound in pairs[day]:
            requests[charge_hour] = ('CHARGE',min(powers.charge_kw,charge_bound))
            requests[discharge_hour] = ('DISCHARGE',min(powers.discharge_kw,discharge_bound))
        for hour in range(day*24, (day+1)*24):
            mode, power = requests.get(hour, ("IDLE", F(0)))
            plans.append(PlannedHour(hour, mode, power))
            primary_requests.append(DerivedCandidateAction((('GRID',power),) if mode=='CHARGE' else (),
                checked_divide(power,physics.discharge_efficiency.internal,limits) if mode=='DISCHARGE' else F(0))
            )
    return tuple(plans),tuple(primary_requests)


def dispatch_daily_physical(product, physics, graph, capacity, minimum_spread, limits, *, grid_export_limit_kw=None, allow_price_arbitrage=True):
    """Grid-only formal simulation reusing the daily planner and physical step.

    Energy FIFO tracks repeatable charge/discharge without cost accounting.
    Initial usable inventory has no invented source or repeatable charge.
    """
    from collections import deque
    if grid_export_limit_kw is not None:
        # Explicit GRID destination. Keep customer load untouched: this is the
        # permitted grid-side export boundary used by the same physical step.
        from dataclasses import replace
        from .contract import DecimalClaim
        if type(grid_export_limit_kw) is not F or grid_export_limit_kw < 0:
            raise StorageInputError('STORAGE_FORMAL_RESOURCE_INVALID')
        def bound(headroom):
            value=min(grid_export_limit_kw,headroom.internal)
            return DecimalClaim(str(value),value,value,str(value))
        graph=replace(graph,load_delivered_space_kwh=tuple(bound(h) for h in graph.grid_charge_headroom_kwh))
    if any(source.source_type != 'GRID' for source in graph.sources):
        raise StorageInputError('STORAGE_FORMAL_GRID_ONLY')
    initial = initial_inventory(capacity, physics, limits)
    powers = candidate_power(capacity, product, limits)
    from .opportunity import regional_price_windows
    grid = next(source for source in graph.sources if source.source_type == 'GRID')
    windows = regional_price_windows(tuple(row.internal for row in grid.price_cny_per_kwh), minimum_spread, limits) if allow_price_arbitrage else ()
    requests = [DerivedCandidateAction((), F(0)) for _ in range(8760)]
    for window in windows:
        for hour in range(window.charge_start, window.charge_end_exclusive):
            requests[hour] = DerivedCandidateAction((('GRID', powers.charge_kw),), F(0))
        for hour in range(window.discharge_start, window.discharge_end_exclusive):
            requests[hour] = DerivedCandidateAction((), powers.discharge_kw / physics.discharge_efficiency.internal)
    priority=PricePriority(tuple(q.internal for q in graph.avoided_purchase_price_cny_per_kwh),
        tuple(q.internal for q in graph.load_delivered_space_kwh),powers.discharge_kw,
        physics.charge_efficiency.internal,physics.discharge_efficiency.internal,minimum_spread,
        tuple(q.internal for q in physics.auxiliary_battery_loss_kwh))
    inventory = initial.usable_battery_kwh
    floor = initial.absolute_battery_kwh - inventory
    lots = deque([[-1, inventory]]) if inventory else deque()
    repeat_charge, repeat_discharge = [F(0)] * 8760, [F(0)] * 8760
    hours = []
    idle = DerivedCandidateAction((), F(0))
    eta_c, eta_d = physics.charge_efficiency.internal, physics.discharge_efficiency.internal

    def consume(amount, hour, repeatable):
        remaining = amount
        while remaining:
            if not lots:
                raise StorageInputError('FIFO_LEDGER_INVARIANT_BROKEN')
            source_hour, balance = lots[0]
            taken = min(remaining, balance)
            if repeatable and source_hour >= 0:
                repeat_charge[source_hour] += taken / eta_c
                repeat_discharge[hour] += taken
            lots[0][1] -= taken
            remaining -= taken
            if not lots[0][1]:
                lots.popleft()

    for hour, request in enumerate(requests):
        before = inventory
        bound=priority.discharge_limit(hour,inventory-physics.auxiliary_battery_loss_kwh[hour].internal,
            (('GRID' if charge_hour>=0 else 'INITIAL_STORAGE',charge_hour,balance) for charge_hour,balance in lots),
            physics.auxiliary_battery_loss_kwh[hour].internal)
        action, inventory = _execute_priority_hour(physics, graph, initial.usable_capacity_kwh,
            powers, inventory, hour, request, idle, limits,price_priority=priority,discharge_bound=bound)
        auxiliary = physics.auxiliary_battery_loss_kwh[hour].internal
        consume(auxiliary, hour, False)
        charged = sum((value for _, value in action.source_ac_charge_kwh), F(0))
        stored = checked_multiply(charged, eta_c, limits)
        if stored:
            lots.append([hour, stored])
        discharged = action.battery_discharge_kwh
        consume(discharged, hour, True)
        if inventory != before + stored - discharged - auxiliary:
            raise StorageInputError('NUMERIC_INVARIANT_BROKEN')
        hours.append(dict(gridChargeKwh=charged, storedKwh=stored,
            batteryDischargeKwh=discharged, loadDischargeKwh=discharged * eta_d,
            auxiliaryKwh=auxiliary, batteryKwh=floor + inventory))
    return dict(hours=hours, initialBatteryKwh=initial.absolute_battery_kwh,
        finalBatteryKwh=floor + inventory, repeatableChargeByHour=repeat_charge,
        repeatableDischargeByHour=repeat_discharge)


def dispatch_daily_candidate(product,physics,graph,capacity,minimum_spread,limits,*,derived_capacity=False,prepared=None):
    """D1 daily proposals, qualified renewable paths and one joint actual replay.

    Each capacity gets its own continuous physical/FIFO state. Priority does not
    create another source ledger, global action optimizer or terminal balancing.
    Engineering exhaustion returns incomplete, never a partial successful Seed.
    """
    if prepared is not None and (type(prepared) is not PreparedDailyOpportunities
            or prepared.opportunity_graph_sha256!=graph.graph_sha256
            or prepared.physics!=physics or prepared.minimum_spread!=minimum_spread):
        raise StorageInputError('DAILY_OPPORTUNITY_CONTEXT_MISMATCH')
    plans,grid=_daily_grid_requests(product,physics,graph,capacity,minimum_spread,limits,
        derived_capacity=derived_capacity,prepared=prepared)
    if not any(source.source_type!='GRID' and any(value.internal>0 for value in source.available_ac_kwh)
               for source in graph.sources):
        result=execute_daily_request_plan(product,physics,graph,capacity,grid,
            (DerivedCandidateAction((),F(0)),)*8760,limits,derived_capacity=derived_capacity)
        return DailyDispatchResult(plans,result.physical,result.price_value,result.inventory)
    if not any(request.source_ac_charge_kwh or request.battery_discharge_kwh for request in grid):
        return qualified_daily_renewable_requests(product,physics,graph,capacity,limits,
            derived_capacity=derived_capacity,prepared=prepared)[1]
    # Qualify the real mixed timeline, not a renewable-only prefix which cannot
    # contain the earlier GRID inventory paying auxiliary. The envelope only
    # protects a provisional request; admission requires the actual FIFO/value
    # replay below. Neither future energy nor an auxiliary purchase is invented.
    requests=list(prepared.renewable_requests) if prepared is not None else _daily_renewable_requests(physics,graph,limits)
    initial=initial_inventory(capacity,physics,limits,derived_capacity=derived_capacity)
    powers=candidate_power(capacity,product,limits,derived_capacity=derived_capacity)
    for _ in range(limits.max_solver_iterations_per_candidate):
        primary,secondary=(tuple(requests),grid) if graph.dispatch_objective=='RENEWABLE_ABSORPTION_FIRST' else (grid,tuple(requests))
        reserve=None
        if graph.dispatch_objective=='RENEWABLE_ABSORPTION_FIRST':
            try:
                reserve=_qualified_future_inventory_upper(physics,graph,initial.usable_capacity_kwh,powers,
                    primary,secondary,limits)
            except StorageInputError as error:
                if str(error)!='RESERVE_TIMELINE_INFEASIBLE':raise
                # Raw overlapping availability is not a capacity requirement.
                # Bound only the conflicting later requests; a renewable-only
                # witness would incorrectly drop the earlier real GRID lot
                # funding auxiliary. Admission still requires the entire
                # original joint Reserve/FIFO/value replay below.
                bounded=_bound_overlapping_renewable_requests(physics,graph,initial.usable_capacity_kwh,
                    powers,requests,grid,limits)
                primary=tuple(bounded)
                try:
                    reserve=_qualified_future_inventory_upper(physics,graph,initial.usable_capacity_kwh,
                        powers,primary,secondary,limits)
                except StorageInputError as bounded_error:
                    if str(bounded_error)!='RESERVE_TIMELINE_INFEASIBLE':raise
                    raise StorageInputError('DAILY_RENEWABLE_QUALIFICATION_INCOMPLETE') from bounded_error
                # Capacity clipping is temporary, unlike an actual value-path
                # rejection. Retain later original requests so the next full
                # replay can use space released when an earlier path is removed.
        result,_=_execute_daily_requests(product,physics,graph,capacity,primary,secondary,limits,reserve,
            derived_capacity=derived_capacity)
        reductions=daily_renewable_path_reductions(result.physical,result.price_value,graph,limits)
        if not reductions:return result
        amounts={(lot.charge_hour,lot.source_type):lot.source_ac_charge_kwh for lot in result.physical.lots
            if lot.source_type in ('WIND','PV')}
        for hour,kind,bad in reductions:
            charges=dict(requests[hour].source_ac_charge_kwh)
            remaining=checked_add(min(charges.get(kind,F(0)),amounts[(hour,kind)]),-bad,limits)
            if remaining<0:raise StorageInputError('NUMERIC_INVARIANT_BROKEN')
            if remaining:charges[kind]=remaining
            else:charges.pop(kind,None)
            requests[hour]=DerivedCandidateAction(tuple(sorted(charges.items(),key=lambda row:source_type_code(row[0]))),
                F(0) if charges else checked_divide(graph.load_delivered_space_kwh[hour].internal,
                    physics.discharge_efficiency.internal,limits))
    raise StorageInputError('DAILY_RENEWABLE_QUALIFICATION_INCOMPLETE')


def _action_amount(value, limits):
    value = value if type(value) is F else value.internal
    checked(value, limits)
    if value < 0:
        raise StorageInputError("CANDIDATE_ACTION_INVALID")
    return value


def replay_candidate(product, physics, graph, capacity, actions, limits,*,derived_capacity=False):
    from itertools import groupby
    if type(actions) is not tuple or len(actions) != 8760:
        raise StorageInputError("CANDIDATE_ACTION_INVALID")
    initial = initial_inventory(capacity, physics, limits,derived_capacity=derived_capacity)
    powers = candidate_power(capacity, product, limits,derived_capacity=derived_capacity)
    sources = {source.source_type: source for source in graph.sources}
    lots, lot_by_id, inventory, events, hours = [], {}, {}, [], []
    inventory_total = F(0)
    stored_total = discharged_total = auxiliary_total = charge_loss_total = F(0)
    head = canonical_hash({"capacity": capacity, "product": product, "physics": physics,
                           "opportunity": graph.graph_sha256}, limits)

    def total_inventory():
        return inventory_total

    def consume(amount, hour, kind):
        nonlocal head, inventory_total
        checked(amount, limits)
        if amount < 0:
            raise StorageInputError("FIFO_LEDGER_INVARIANT_BROKEN")
        if amount == 0:
            return
        if amount > total_inventory():
            raise StorageInputError("FIFO_LEDGER_INVARIANT_BROKEN")
        # Inventory is the sole advancing exact state, holding live balances
        # only. Immutable original lots and events retain zero-balance history.
        # Do not re-sum thousands of exhausted lots at every annual time step.
        available = [lot_by_id[lot_id] for lot_id in inventory]
        # Lots enter in chronological hour order; removals retain that order.
        # Snapshot the live sequence so consumption cannot mutate its iterator.
        # Build only FIFO batches actually needed. Auxiliary still allocates
        # across every live lot, with the original exact proportional rule.
        batches = ([available] if kind == "AUXILIARY_LOSS" else
                   (list(batch) for _, batch in groupby(available, key=lambda lot: lot.charge_hour)))
        remaining = amount
        for batch in batches:
            weight_sum = F(0)
            for lot in batch:
                weight_sum = checked_add(weight_sum, inventory[lot.lot_id], limits)
            consumed = min(remaining, weight_sum)
            if consumed == weight_sum:
                allocation = {lot.lot_id: inventory[lot.lot_id] for lot in batch}
            else:
                # Single exact source-event chain. Four-place allocations are
                # result projections only; feeding them back can overconsume a
                # fractional-efficiency lot even when the joint action is valid.
                allocation = {lot.lot_id: checked_divide(
                    checked_multiply(consumed, inventory[lot.lot_id], limits),
                    weight_sum, limits) for lot in batch}
            allocated_total = F(0)
            for value in allocation.values():
                allocated_total = checked_add(allocated_total, value, limits)
            if allocated_total != consumed:
                raise StorageInputError("NUMERIC_INVARIANT_BROKEN")
            for lot in sorted(batch, key=lambda lot: (source_type_code(lot.source_type),
                    lot.source_snapshot_id.encode("utf-8"), lot.lot_id.encode("utf-8"))):
                taken = allocation[lot.lot_id]
                if taken == 0:
                    continue
                before = inventory[lot.lot_id]
                if taken < 0 or taken > before:
                    raise StorageInputError("FIFO_LEDGER_INVARIANT_BROKEN")
                after = checked_add(before, -taken, limits)
                delivered = checked_multiply(taken, physics.discharge_efficiency.internal, limits) if kind == "DISCHARGE" else F(0)
                loss = checked_add(taken, -delivered, limits) if kind == "DISCHARGE" else F(0)
                previous_event = events[-1].event_sha256 if events else None
                payload = (len(events) + 1, hour, kind, lot.lot_id, lot.source_type,
                           previous_event, head, before, taken, after, delivered, loss)
                event_sha = canonical_hash(payload, limits)
                events.append(ConsumptionEvent(*payload, event_sha))
                if after == 0:
                    del inventory[lot.lot_id]
                else:
                    inventory[lot.lot_id] = after
                head = event_sha
            remaining = checked_add(remaining, -consumed, limits)
            if remaining == 0:
                break
        if remaining != 0:
            raise StorageInputError("FIFO_LEDGER_INVARIANT_BROKEN")
        # The original observable inventory advances after a complete consume,
        # not after each proportional source event. Intermediate source shares
        # can have larger denominators than the complete physical consumption.
        inventory_total = checked_add(inventory_total, -amount, limits)

    for hour, action in enumerate(actions):
        if type(action) not in (CandidateAction, DerivedCandidateAction):
            raise StorageInputError("CANDIDATE_ACTION_INVALID")
        auxiliary = physics.auxiliary_battery_loss_kwh[hour].internal
        consume(auxiliary, hour, "AUXILIARY_LOSS")
        auxiliary_total = checked_add(auxiliary_total, auxiliary, limits)
        discharge = _action_amount(action.battery_discharge_kwh, limits)
        charge_ac = F(0)
        for kind, claim in action.source_ac_charge_kwh:
            if kind not in sources:
                raise StorageInputError("CANDIDATE_ACTION_INVALID")
            ac = _action_amount(claim, limits)
            if ac > sources[kind].available_ac_kwh[hour].internal:
                raise StorageInputError("SOURCE_BOUNDARY_VIOLATION")
            if kind == "GRID" and ac > graph.grid_charge_headroom_kwh[hour].internal:
                raise StorageInputError("GRID_BOUNDARY_VIOLATION")
            charge_ac = checked_add(charge_ac, ac, limits)
        if charge_ac > 0 and discharge > 0:
            raise StorageInputError("SIMULTANEOUS_ACTION_INVALID")
        delivered = checked_multiply(discharge, physics.discharge_efficiency.internal, limits)
        if charge_ac > powers.charge_kw or delivered > powers.discharge_kw:
            raise StorageInputError("POWER_BOUNDARY_VIOLATION")
        if delivered > graph.load_delivered_space_kwh[hour].internal:
            raise StorageInputError("LOAD_BOUNDARY_VIOLATION")
        stored = F(0)
        for kind, claim in action.source_ac_charge_kwh:
            ac = _action_amount(claim, limits)
            if ac == 0:
                continue
            if len(lots) >= limits.max_energy_lots:
                raise StorageInputError("ENERGY_LOT_RESOURCE_LIMIT")
            source = sources[kind]
            energy = checked_multiply(ac, physics.charge_efficiency.internal, limits)
            loss = checked_add(ac, -energy, limits)
            lot_id = canonical_hash([hour, kind, source.source_snapshot_id, source.owner_id], limits)
            lot = EnergyLot(lot_id, hour, str(hour), kind, source.source_snapshot_id, source.owner_id,
                source.path_type, source.price_cny_per_kwh[hour].internal, ac, energy, loss)
            lots.append(lot)
            lot_by_id[lot_id] = lot
            inventory[lot_id] = energy
            inventory_total = checked_add(inventory_total, energy, limits)
            head = canonical_hash({"previousHead": head, "lot": lot}, limits)
            stored = checked_add(stored, energy, limits)
            charge_loss_total = checked_add(charge_loss_total, loss, limits)
        if total_inventory() > initial.usable_capacity_kwh:
            raise StorageInputError("SOC_BOUNDARY_VIOLATION")
        consume(discharge, hour, "DISCHARGE")
        discharged_total = checked_add(discharged_total, discharge, limits)
        stored_total = checked_add(stored_total, stored, limits)
        usable = total_inventory()
        if usable != checked_add(checked_add(stored_total, -discharged_total, limits), -auxiliary_total, limits):
            raise StorageInputError("FIFO_LEDGER_INVARIANT_BROKEN")
        hours.append(ReplayHour(hour, charge_ac, stored, discharge, delivered, auxiliary,
            checked_add(discharge, -delivered, limits), usable,
            checked_add(initial.absolute_battery_kwh, usable, limits)))
    final_inventory = F(0)
    for balance in inventory.values():
        final_inventory = checked_add(final_inventory, balance, limits)
    if final_inventory != inventory_total:
        raise StorageInputError("FIFO_LEDGER_INVARIANT_BROKEN")
    values = (initial.absolute_battery_kwh, tuple(hours), tuple(lots), tuple(events),
              tuple(sorted((lot.lot_id, inventory.get(lot.lot_id, F(0))) for lot in lots)),
              charge_loss_total, auxiliary_total, discharged_total,
              daily_cycles(tuple(h.battery_discharge_kwh for h in hours), capacity, limits),
              graph.graph_sha256, head)
    return PhysicalReplay(*values, canonical_hash(values, limits))


def replay_price_value(replay, graph, limits):
    """Actual §9/§10 price accounting only; NOT path qualification or a goal.

    Charge cost is incurred once at each original source AC lot. Auxiliary
    losses reduce the actual delivery and are already funded by that charge;
    never add another purchase cost. No year-end proportional source fiction.
    """
    if (type(replay) is not PhysicalReplay or replay.opportunity_graph_sha256 != graph.graph_sha256
            or len(replay.hours) != 8760):
        raise StorageInputError("REPLAY_INPUT_MISMATCH")
    avoided, auxiliary, discharged = {}, {}, {}
    for lot in replay.lots:
        avoided[lot.lot_id] = auxiliary[lot.lot_id] = discharged[lot.lot_id] = F(0)
    for event in replay.events:
        if event.lot_id not in avoided:
            raise StorageInputError("FIFO_LEDGER_INVARIANT_BROKEN")
        if event.kind == "DISCHARGE":
            benefit = checked_multiply(event.load_delivered_kwh,
                graph.avoided_purchase_price_cny_per_kwh[event.hour].internal, limits)
            avoided[event.lot_id] = checked_add(avoided[event.lot_id], benefit, limits)
            discharged[event.lot_id] = checked_add(discharged[event.lot_id], event.consumed_energy_kwh, limits)
        elif event.kind == "AUXILIARY_LOSS":
            auxiliary[event.lot_id] = checked_add(auxiliary[event.lot_id], event.consumed_energy_kwh, limits)
        else:
            raise StorageInputError("FIFO_LEDGER_INVARIANT_BROKEN")
    remaining = dict(replay.remaining_inventory)
    rows, total_cost, total_benefit = [], F(0), F(0)
    for lot in sorted(replay.lots, key=lambda lot: (lot.charge_hour, source_type_code(lot.source_type),
            lot.source_snapshot_id.encode("utf-8"), lot.lot_id.encode("utf-8"))):
        cost = checked_multiply(lot.source_ac_charge_kwh, lot.source_price_cny_per_kwh, limits)
        benefit = avoided[lot.lot_id]
        if checked_add(checked_add(auxiliary[lot.lot_id], discharged[lot.lot_id], limits),
                remaining[lot.lot_id], limits) != lot.battery_stored_kwh:
            raise StorageInputError("FIFO_LEDGER_INVARIANT_BROKEN")
        rows.append(LotPriceValue(lot.lot_id, lot.source_type, lot.source_snapshot_id, lot.owner_id,
            cost, benefit, checked_add(benefit, -cost, limits), auxiliary[lot.lot_id],
            discharged[lot.lot_id], remaining[lot.lot_id]))
        total_cost = checked_add(total_cost, cost, limits)
        total_benefit = checked_add(total_benefit, benefit, limits)
    values = (tuple(rows), total_cost, total_benefit, checked_add(total_benefit, -total_cost, limits),
              replay.replay_sha256)
    return ReplayPriceValue(*values, canonical_hash(values, limits))


def annual_inventory_report(replay, prices, limits):
    """Natural close: expose inventory, without changing actions or valuing unsold stock."""
    if (type(replay) is not PhysicalReplay or type(prices) is not ReplayPriceValue
            or len(replay.hours) != 8760 or prices.physical_replay_sha256 != replay.replay_sha256):
        raise StorageInputError("REPLAY_INPUT_MISMATCH")
    final = checked(replay.hours[-1].absolute_inventory_after_kwh, limits)
    initial = checked(replay.initial_absolute_battery_kwh, limits)
    return AnnualInventoryReport(initial, final, checked_add(final, -initial, limits),
        tuple((lot_id, balance) for lot_id, balance in replay.remaining_inventory if balance != 0),
        prices.avoided_purchase_value_cny, prices.net_price_value_cny)


def daily_renewable_path_reductions(replay,prices,graph,limits):
    """Exact AC reductions for unqualified WIND/PV actual FIFO paths.

    D1 GRID admission remains its daily raw-price trigger; it is deliberately
    not run through the historical net-spread gate. Renewable useful delivery
    must cover its original source-AC cost, including the real auxiliary share.
    Unspent stock is not an achieved benefit, even at a negative source price.
    The caller must rebuild/replay reduced requests before admitting a result;
    this function does not edit lots or repair an existing physical result.
    """
    if (type(replay) is not PhysicalReplay or type(prices) is not ReplayPriceValue
            or prices.physical_replay_sha256!=replay.replay_sha256
            or replay.opportunity_graph_sha256!=graph.graph_sha256):
        raise StorageInputError('REPLAY_INPUT_MISMATCH')
    summaries={row.lot_id:row for row in prices.lots}
    lots={lot.lot_id:lot for lot in replay.lots if lot.source_type in ('WIND','PV')}
    events={lot_id:[] for lot_id in lots}
    for event in replay.events:
        if event.kind=='DISCHARGE' and event.lot_id in events:events[event.lot_id].append(event)
    reductions=[]
    for lot_id,lot in lots.items():
        if lot_id not in summaries:raise StorageInputError('REPLAY_INPUT_MISMATCH')
        summary=summaries[lot_id]
        useful=checked_add(summary.battery_discharge_kwh,summary.remaining_inventory_kwh,limits)
        if not events[lot_id] or useful<=0:
            bad=lot.source_ac_charge_kwh
        else:
            bad=F(0)
            for event in events[lot_id]:
                share=checked_divide(event.consumed_energy_kwh,useful,limits)
                source_ac=checked_multiply(lot.source_ac_charge_kwh,share,limits)
                source_cost=checked_multiply(source_ac,lot.source_price_cny_per_kwh,limits)
                benefit=checked_multiply(event.load_delivered_kwh,
                    graph.avoided_purchase_price_cny_per_kwh[event.hour].internal,limits)
                if event.hour<=lot.charge_hour or benefit<=source_cost:
                    bad=checked_add(bad,source_ac,limits)
        if bad>lot.source_ac_charge_kwh:raise StorageInputError('NUMERIC_INVARIANT_BROKEN')
        if bad:reductions.append((lot.charge_hour,lot.source_type,bad))
    return tuple(sorted(reductions,key=lambda row:(row[0],source_type_code(row[1]))))


def qualify_replay_paths(replay, prices, graph, grid_minimum_spread, lookahead_hours, limits):
    """Actual per-lot path check, not an optimizer or Reserve certificate.

    Within the SAME original Lot distribute its source AC and auxiliary share
    by actual battery-side useful energy (discharge plus unspent inventory).
    Preserve unspent inventory's cost and auxiliary share; only its corresponding
    consumed share enters a partial discharge path. Summation preserves the whole
    original source cost exactly; never push it all onto one partial discharge,
    buy auxiliary energy twice, or allocate costs by annual source proportions.
    This does not choose a terminal policy or value remaining inventory as a
    benefit. The actual dispatcher must enforce its declared terminal boundary.
    """
    if (type(replay) is not PhysicalReplay or type(prices) is not ReplayPriceValue
            or prices.physical_replay_sha256 != replay.replay_sha256
            or replay.opportunity_graph_sha256 != graph.graph_sha256):
        raise StorageInputError("REPLAY_INPUT_MISMATCH")
    if type(lookahead_hours) is not int or not 1 <= lookahead_hours <= 8760:
        raise StorageInputError("DISPATCH_LOOKAHEAD_POLICY_INVALID")
    checked_integer(lookahead_hours, limits)
    # ESS7-GOLD-019: absence affects an actual GRID path, not the whole
    # opportunity graph or renewable paths. A supplied malformed policy is
    # still an input error; do not silently replace it with zero.
    if grid_minimum_spread is not None:
        if type(grid_minimum_spread) is not tuple or len(grid_minimum_spread) != 8760:
            raise StorageInputError("GRID_SPREAD_POLICY_INVALID")
        for threshold in grid_minimum_spread:
            checked(threshold, limits)
            if threshold < 0:
                raise StorageInputError("GRID_SPREAD_POLICY_INVALID")
    summaries = {row.lot_id: row for row in prices.lots}
    lots = {lot.lot_id: lot for lot in replay.lots}
    costs = {lot_id: F(0) for lot_id in lots}
    attributed_ac = {lot_id: F(0) for lot_id in lots}
    attributed_aux = {lot_id: F(0) for lot_id in lots}
    paths, remaining = [], []
    for lot_id, lot in lots.items():
        if lot_id not in summaries:
            raise StorageInputError("REPLAY_INPUT_MISMATCH")
        summary = summaries[lot_id]
        useful = checked_add(summary.battery_discharge_kwh, summary.remaining_inventory_kwh, limits)
        if useful <= 0:
            raise StorageInputError("PATH_HAS_NO_ACTUAL_DELIVERY")
        if summary.remaining_inventory_kwh > 0:
            share = checked_divide(summary.remaining_inventory_kwh, useful, limits)
            source_ac = checked_multiply(lot.source_ac_charge_kwh, share, limits)
            source_cost = checked_multiply(source_ac, lot.source_price_cny_per_kwh, limits)
            auxiliary = checked_multiply(summary.auxiliary_loss_kwh, share, limits)
            remaining.append(InventoryCostAttribution(lot_id, source_ac, source_cost, auxiliary))
            attributed_ac[lot_id], costs[lot_id], attributed_aux[lot_id] = source_ac, source_cost, auxiliary
    for event in replay.events:
        if event.kind != "DISCHARGE":
            continue
        lot, summary = lots[event.lot_id], summaries[event.lot_id]
        useful = checked_add(summary.battery_discharge_kwh, summary.remaining_inventory_kwh, limits)
        share = checked_divide(event.consumed_energy_kwh, useful, limits)
        source_ac = checked_multiply(lot.source_ac_charge_kwh, share, limits)
        source_cost = checked_multiply(source_ac, lot.source_price_cny_per_kwh, limits)
        auxiliary = checked_multiply(summary.auxiliary_loss_kwh, share, limits)
        benefit = checked_multiply(event.load_delivered_kwh,
            graph.avoided_purchase_price_cny_per_kwh[event.hour].internal, limits)
        net_unit = checked_divide(checked_add(benefit, -source_cost, limits), source_ac, limits)
        reason = None
        if not 0 < event.hour - lot.charge_hour <= lookahead_hours:
            reason = "LOOKAHEAD_WINDOW_VIOLATION"
        elif net_unit <= 0:
            reason = "NON_POSITIVE_PATH_VALUE"
        elif lot.source_type == "GRID":
            if grid_minimum_spread is None:
                reason = "GRID_SPREAD_POLICY_MISSING"
            elif net_unit <= grid_minimum_spread[lot.charge_hour]:
                reason = "GRID_SPREAD_BELOW_THRESHOLD"
        paths.append(DischargePathValue(lot.lot_id, event.event_sequence, lot.charge_hour, event.hour,
            source_ac, source_cost, auxiliary, event.load_delivered_kwh, benefit,
            net_unit, reason is None, reason))
        costs[lot.lot_id] = checked_add(costs[lot.lot_id], source_cost, limits)
        attributed_ac[lot.lot_id] = checked_add(attributed_ac[lot.lot_id], source_ac, limits)
        attributed_aux[lot.lot_id] = checked_add(attributed_aux[lot.lot_id], auxiliary, limits)
    for lot_id, lot in lots.items():
        if (costs[lot_id] != summaries[lot_id].source_charge_cost_cny
                or attributed_ac[lot_id] != lot.source_ac_charge_kwh
                or attributed_aux[lot_id] != summaries[lot_id].auxiliary_loss_kwh):
            raise StorageInputError("NUMERIC_INVARIANT_BROKEN")
    values = (tuple(paths), tuple(remaining), replay.replay_sha256, prices.price_value_sha256)
    return ReplayPathQualification(*values, canonical_hash((values, grid_minimum_spread, lookahead_hours), limits))


# Shared current dispatch reservation, within the existing bound storage runtime.
from bisect import bisect_right
POLICY='PRICE_PRIORITY_V2'

class PricePriority:
 def __init__(self,prices,space,power,eta_c,eta_d,minimum_spread,auxiliary,*,renewable=None,charge_power=None,capacity=None,renewable_first=False,policy=POLICY,renewable_prices=None,renewable_available=None):
  n=len(prices)
  if not n or len(space)!=n or len(auxiliary)!=n or any(type(x)is not F for x in (*prices,*space,*auxiliary,power,eta_c,eta_d,minimum_spread)) or min(*space,*auxiliary,power,minimum_spread)<0 or not 0<eta_c<=1 or not 0<eta_d<=1:
   raise ValueError('STORAGE_PRICE_PRIORITY_INVALID')
  if policy not in ('PRICE_PRIORITY_V1',POLICY,'PRICE_PRIORITY_V3'):raise ValueError('STORAGE_PRICE_PRIORITY_INVALID')
  if renewable_prices is not None and (policy!='PRICE_PRIORITY_V3' or type(renewable_prices)is not dict or not renewable_prices or any(k not in ('PV','WIND') or type(v)is not F for k,v in renewable_prices.items())):raise ValueError('STORAGE_PRICE_PRIORITY_INVALID')
  if policy=='PRICE_PRIORITY_V3' and not renewable_prices:raise ValueError('STORAGE_PRICE_PRIORITY_INVALID')
  if renewable_available is not None and (not renewable_prices or type(renewable_available)is not dict or set(renewable_available)!=set(renewable_prices) or any(len(v)!=n or any(type(q)is not F or q<0 for q in v) for v in renewable_available.values())):raise StorageInputError('STORAGE_PRICE_PRIORITY_INVALID')
  self.source_prices=renewable_prices or {};self.source_targets={}
  self.source_available=renewable_available;self.renewable_first=renewable_first
  self.intraday=policy!= 'PRICE_PRIORITY_V1'
  self.prices=prices;self.eta_c=eta_c;self.eta_d=eta_d;self.spread=minimum_spread
  self.reserve=[F(0)]*n;self.grid=[F(0)]*n;self.renewable=[F(0)]*n
  energy=[min(q,power)/eta_d for q in space];prefix=[F(0)];aux=[F(0)]
  for e,a in zip(energy,auxiliary):prefix.append(prefix[-1]+e);aux.append(aux[-1]+a)
  if renewable is not None and (len(renewable)!=n or charge_power is None or capacity is None or min(*renewable,charge_power,capacity)<0):raise ValueError('STORAGE_PRICE_PRIORITY_INVALID')
  start=0;eff=eta_c*eta_d
  # Keep room for the next cheaper source: never buy expensive renewable
  # stock merely because a distant month has a higher peak. A low-cost
  # source can still bridge the midday price fall to the next useful peak.
  stop=[min(n,(h//24+1)*24) for h in range(n)];stack=[]
  for h in range(n-1,-1,-1):
   if h==n-1 or (h+1)%24==0:stack=[]
   while stack and prices[stack[-1]]>=prices[h]:stack.pop()
   if stack:stop[h]=stack[-1]
   stack.append(h)
  levels=sorted(set(q*eff for q in prices));tree=[F(0)]*(len(levels)+1)
  queries=[[] for _ in range(n+1)];targets=[F(0)]*n;total=F(0)
  for h in range(n):queries[h+1].append((h,-1));queries[stop[h]].append((h,1))
  for t in range(n+1):
   if t:
    j=bisect_right(levels,prices[t-1]*eff)
    while j<len(tree):tree[j]+=energy[t-1];j+=j&-j
    total+=energy[t-1]
   for h,sign in queries[t]:
    j=bisect_right(levels,prices[h]);lower=F(0)
    while j:lower+=tree[j];j-=j&-j
    targets[h]+=sign*(total-lower)
  for h,target in enumerate(targets):self.renewable[h]=target+(aux[stop[h]]-aux[h+1] if target else F(0))
  if self.source_prices:
   # Actual renewable acquisition cost owns a same-day demand envelope.
   # A fall in the retail tariff is not a cheaper renewable source.
   for source,cost in self.source_prices.items():
    target=[F(0)]*n
    for day in range(0,n,24):
     need=F(0)
     for h in range(min(n,day+24)-1,day-1,-1):
      target[h]=need
      demand=energy[h] if prices[h]-cost>=minimum_spread and prices[h]*eff-cost>0 else F(0)
      need+=demand+(auxiliary[h] if need or demand else F(0))
    self.source_targets[source]=target
   self.renewable=[max(t[h] for t in self.source_targets.values()) for h in range(n)]
  if self.intraday:
   self._intraday_budgets(energy,auxiliary,renewable,charge_power,capacity,renewable_first)
   if self.source_available is not None and not renewable_first:
    self._cheaper_source_budgets(energy,auxiliary,charge_power,capacity)
   return
  while start<n:
   end=start+1;day_end=min(n,(start//24+1)*24)
   while end<day_end and prices[end]>=prices[end-1]:end+=1
   values=[];indices=[]
   for h in range(start,end):
    if not values or values[-1]!=prices[h]:values.append(prices[h]);indices.append(h)
   # Price is already monotone; binary searches avoid O(8760**2) on flat years.
   adjusted=[q*eff for q in values]
   for h in range(start,end):
    later_aux=aux[end]-aux[h+1]
    k=bisect_right(values,prices[h]);j=indices[k] if k<len(indices) else end
    self.reserve[h]=prefix[end]-prefix[j]+later_aux
    for threshold,dest in ((minimum_spread,self.grid),):
     k=bisect_right(adjusted,prices[h]+threshold);j=max(h+1,indices[k]) if k<len(indices) else end
     dest[h]=prefix[end]-prefix[j]+(later_aux if j<end else F(0))
   if renewable_first and renewable is not None and any(renewable[start:end]):
    # Backward capacity envelope reserves room for forecast renewable surplus.
    # It is a bound for GRID preparation, never another physical replay.
    for price in values:
     need=F(0);higher=F(0)
     for h in range(end-1,start-1,-1):
      if prices[h]==price:self.grid[h]=need;self.reserve[h]=higher
      supply=min(renewable[h],charge_power)*eta_c if self.renewable[h] else F(0)
      demand=energy[h] if prices[h]*eff-price>minimum_spread else F(0)
      high_demand=energy[h] if prices[h]>price else F(0)
      need=max(F(0),min(capacity,need+demand+(auxiliary[h] if need or demand else 0))-supply)
      higher=max(F(0),min(capacity,higher+high_demand+(auxiliary[h] if higher or high_demand else 0))-supply)
   start=end

 def _intraday_budgets(self,energy,auxiliary,renewable,charge_power,capacity,renewable_first):
  # Each price owns its horizon: a small or phantom peak cannot justify
  # selling flat-price stock and buying it back at the same flat price.
  prices=self.prices;eff=self.eta_c*self.eta_d;n=len(prices)
  for start in range(0,n,24):
   end=min(n,start+24)
   for price in sorted(set(prices[start:end])):
    need=F(0);higher=F(0);qualified=False
    for h in range(end-1,start-1,-1):
     if prices[h]<price:need=F(0);qualified=False
     if prices[h]<price and price-prices[h]>=self.spread and price*eff-prices[h]>0:higher=F(0)
     if prices[h]==price:
      self.grid[h]=need if qualified else F(0);self.reserve[h]=higher
     demand=energy[h] if prices[h]-price>=self.spread and prices[h]*eff-price>0 else F(0)
     high=energy[h] if prices[h]>price else F(0)
     qualified=qualified or bool(demand)
     if renewable_first and renewable is not None:
      supply=min(renewable[h],charge_power)*self.eta_c if self.renewable[h] else F(0)
      need=max(F(0),min(capacity,need+demand+(auxiliary[h] if need or demand else 0))-supply)
      higher=max(F(0),min(capacity,higher+high+(auxiliary[h] if higher or high else 0))-supply)
     else:
      need+=demand+auxiliary[h];higher+=high+auxiliary[h]

 def _cheaper_source_budgets(self,energy,auxiliary,charge_power,capacity):
  # Reserve only real same-day cheaper supply, bounded by charging power/SOC.
  # Morning deficits remain before later supply; discharge reservation is unchanged.
  prices=self.prices;eff=self.eta_c*self.eta_d
  for start in range(0,len(prices),24):
   end=min(len(prices),start+24)
   for price in sorted(set(prices[start:end])):
    need=F(0);qualified=False
    for h in range(end-1,start-1,-1):
     if prices[h]<price:need=F(0);qualified=False
     if prices[h]==price:self.grid[h]=need if qualified else F(0)
     demand=energy[h] if prices[h]-price>=self.spread and prices[h]*eff-price>0 else F(0)
     qualified=qualified or bool(demand)
     supply=min(sum((values[h] for source,values in self.source_available.items() if self.source_prices[source]<=price and self.source_targets[source][h]),F(0)),charge_power)*self.eta_c
     need=max(F(0),min(capacity,need+demand+(auxiliary[h] if need or demand else F(0)))-supply)

 def ordered_charge_requests(self,h,requests):
  if self.renewable_first or not self.source_prices or not all(any(c.values()) and not d for c,d in requests):return requests
  # Only competing charge proposals are reordered, never a discharge decision.
  groups={}
  for charges,_ in requests:
   for source,value in charges.items():
    cost=self.prices[h] if source=='GRID' else self.source_prices.get(source)
    if cost is None:raise StorageInputError('STORAGE_PRICE_PRIORITY_INVALID')
    groups.setdefault(cost,{})[source]=value
  ordered=[]
  for cost,charges in sorted(groups.items()):
   renewable={s:q for s,q in charges.items() if s!='GRID'}
   if renewable:ordered.append((renewable,F(0)))
   if 'GRID' in charges:ordered.append(({'GRID':charges['GRID']},F(0)))
  return ordered

 def charge_limit(self,h,inventory,source):
  target=self.grid[h] if source=='GRID' else self.source_targets[source][h] if source in self.source_targets else F(0) if self.source_prices else self.renewable[h]
  return max(F(0),target-inventory)/self.eta_c

 def eligible(self,h,source,charge_hour):
  if source=='INITIAL_STORAGE':return True
  if source not in ('GRID','PV','WIND') or not 0<=charge_hour<h:return False
  cost=self.source_prices.get(source,self.prices[charge_hour])
  value=self.prices[h]*self.eta_c*self.eta_d-cost
  if self.source_prices and source in ('PV','WIND'):return source in self.source_prices and value>0 and self.prices[h]-cost>=self.spread
  if self.intraday:return value>0 and (source!='GRID' or self.prices[h]-self.prices[charge_hour]>=self.spread)
  return value>(self.spread if source=='GRID' else 0)

 def discharge_limit(self,h,inventory,lots,auxiliary=F(0)):
  # Skip auxiliary consumption first; same-charge-hour sources are proportional.
  lots=list(lots);i=0;allowed=F(0);skip=auxiliary
  while i<len(lots):
   hour=lots[i][1];batch=[]
   while i<len(lots) and lots[i][1]==hour:batch.append(lots[i]);i+=1
   total=sum((q for _,_,q in batch),F(0));taken=min(skip,total);skip-=taken
   remaining=total-taken
   if not remaining:continue
   if any(q and not self.eligible(h,source,when) for source,when,q in batch):break
   allowed+=remaining
  return min(allowed,max(F(0),inventory-self.reserve[h]))
