"""Capacity-independent upstream graph, never candidate state or a sizing result."""
from dataclasses import asdict, dataclass, fields
from .contract import DecimalClaim, NumericContract, OpportunityFacts, SourceSeries, StorageInputError
from .numeric import canonical_hash, checked, checked_add, _plain_identity_tree

@dataclass(frozen=True)
class OpportunityGraph:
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
    graph_sha256: str
    period: tuple[str,str] | None = None
    timestamps: tuple[str,...] | None = None

def build_opportunity(facts: OpportunityFacts, limits: NumericContract) -> OpportunityGraph:
    # Fixed whitelist: no whole request/product/physical-policy hash in graph identity.
    values = (facts.country_code, facts.business_year, facts.hour_indices, facts.upstream_fingerprint,
              facts.module_order, facts.dispatch_objective, facts.source_allocation, facts.load_kwh,
              facts.grid_charge_headroom_kwh, facts.load_delivered_space_kwh,
              facts.avoided_purchase_price_cny_per_kwh, facts.sources)
    identity=({field.name:getattr(facts,field.name) for field in fields(facts)}
              if type(facts) is OpportunityFacts and _plain_identity_tree(facts) else asdict(facts))
    if facts.period is None:
        # Old calendar-year inputs retain their exact prior graph identity.
        # A rolling consumer must provide the complete explicit dates instead.
        del identity['period'];del identity['timestamps']
    return OpportunityGraph(*values,canonical_hash(identity,limits),facts.period,facts.timestamps)


def raw_arbitrage_eligible(charge_price, discharge_price, minimum_spread, limits):
    """D1 daily trigger only. Actual efficiencies/value belong to physical replay."""
    if minimum_spread is None:
        raise StorageInputError("GRID_SPREAD_POLICY_MISSING")
    checked(charge_price, limits); checked(discharge_price, limits); checked(minimum_spread, limits)
    return checked_add(discharge_price, -charge_price, limits) >= minimum_spread


@dataclass(frozen=True)
class DailyPriceOrder:
    charge_hours: tuple[int, ...]
    discharge_hours: tuple[int, ...]


def daily_price_order(graph, day, limits):
    """Stable daily order, upstream facts only; never a capacity-specific schedule."""
    if type(graph) is not OpportunityGraph or type(day) is not int or not 0 <= day < 365:
        raise StorageInputError("DAILY_PLAN_INPUT_INVALID")
    grid = next((source for source in graph.sources if source.source_type == "GRID"), None)
    if grid is None:
        return DailyPriceOrder((), ())
    hours = tuple(range(day*24, (day+1)*24))
    charge = tuple(hour for hour in hours if grid.available_ac_kwh[hour].internal > 0
                   and graph.grid_charge_headroom_kwh[hour].internal > 0)
    discharge = tuple(hour for hour in hours if graph.load_delivered_space_kwh[hour].internal > 0)
    return DailyPriceOrder(tuple(sorted(charge, key=lambda h: grid.price_cny_per_kwh[h].internal)),
        tuple(sorted(discharge, key=lambda h: -graph.avoided_purchase_price_cny_per_kwh[h].internal)))


def daily_grid_pairs(graph, minimum_spread, limits):
    """Original stable daily pairs and upstream AC bounds, independent of E/P."""
    grid = next((source for source in graph.sources if source.source_type == 'GRID'), None)
    if grid is not None and any(value.internal > 0 for value in grid.available_ac_kwh):
        if minimum_spread is None:
            raise StorageInputError('GRID_SPREAD_POLICY_MISSING')
        checked(minimum_spread, limits)
    days = []
    for day in range(365):
        order = daily_price_order(graph, day, limits)
        occupied = set(); pairs = []
        for charge_hour in order.charge_hours:
            if charge_hour in occupied:
                continue
            discharge_hour = next((hour for hour in order.discharge_hours
                if hour != charge_hour and hour not in occupied), None)
            if discharge_hour is None:
                break
            if not raw_arbitrage_eligible(grid.price_cny_per_kwh[charge_hour].internal,
                    graph.avoided_purchase_price_cny_per_kwh[discharge_hour].internal,
                    minimum_spread, limits):
                break
            occupied.update((charge_hour, discharge_hour))
            pairs.append((charge_hour, discharge_hour,
                min(grid.available_ac_kwh[charge_hour].internal, graph.grid_charge_headroom_kwh[charge_hour].internal),
                graph.load_delivered_space_kwh[discharge_hour].internal))
        days.append(tuple(pairs))
    return tuple(days)


# Window recognition from the supplied REGIONAL_PRICE_WINDOWS_V1 package.
# This is a separate price-only budget input; old daily dispatch stays above.
REGIONAL_COUNTING_POLICY = 'REGIONAL_PRICE_WINDOWS_V1'


@dataclass(frozen=True)
class RegionalWindowPair:
    charge_start: int
    charge_end_exclusive: int
    discharge_start: int
    discharge_end_exclusive: int
    charge_price: 'Fraction'
    minimum_discharge_price: 'Fraction'


def regional_price_windows(prices, minimum_spread, limits):
    """Causal low-then-high windows, closing discharge at a price fall.

    Reuse earliest equal-low ties; disjoint lows are not a contiguous charge
    window. No year wrap, capacity, efficiency or load enters price counting.
    """
    if type(prices) is not tuple or not prices:
        raise StorageInputError('STORAGE_REGIONAL_PRICE_REQUIRED')
    if minimum_spread is None:
        raise StorageInputError('GRID_SPREAD_POLICY_MISSING')
    checked(minimum_spread, limits)
    if minimum_spread < 0:
        raise StorageInputError('GRID_SPREAD_POLICY_INVALID')
    for price in prices:
        checked(price, limits)
    pairs = []
    low = prices[0]
    charge_start, charge_end, discharge_start = 0, 1, None
    def finish(end):
        pairs.append(RegionalWindowPair(charge_start, charge_end, discharge_start,
                                       end, low, prices[discharge_start]))
    for hour, price in enumerate(prices[1:], 1):
        if discharge_start is not None:
            if price >= prices[hour - 1]:
                continue
            finish(hour)
            low = price
            charge_start, charge_end, discharge_start = hour, hour + 1, None
        elif price < low:
            low = price
            charge_start, charge_end = hour, hour + 1
        elif price == low:
            if hour == charge_end:
                charge_end = hour + 1
        elif raw_arbitrage_eligible(low, price, minimum_spread, limits):
            discharge_start = hour
    if discharge_start is not None:
        finish(len(prices))
    return tuple(pairs)


@dataclass(frozen=True)
class RegionalTheory:
    daily_cycles: 'Fraction'
    effective_days: int
    price_input_sha256: str
    price_kind: str
    source_identity: str
    pairs: tuple


def derive_regional_theory(raw, period, timestamps, minimum_spread, limits):
    """Price-only count/365 on the caller's validated 8760 business axis."""
    from fractions import Fraction
    from .contract import strict_object, identity
    from .numeric import decimal_claim, checked_divide, checked_integer
    code = 'STORAGE_REGIONAL_PRICE_REQUIRED'
    value = strict_object(raw, ('kind', 'sourceIdentity', 'priceCnyPerKwh'), code)
    if value['kind'] not in ('TARIFF', 'SPOT'):
        raise StorageInputError(code)
    source = identity(value['sourceIdentity'], code)
    if type(timestamps) is not tuple or len(timestamps) != 8760 or type(period) is not tuple or len(period) != 2:
        raise StorageInputError(code)
    prices = value['priceCnyPerKwh']
    if type(prices) is not list or len(prices) != 8760 or any(price is None for price in prices):
        raise StorageInputError(code)
    claims = tuple(decimal_claim(price, limits, signed=True) for price in prices)
    pairs = regional_price_windows(tuple(price.internal for price in claims), minimum_spread, limits)
    days = 365
    daily = checked_divide(Fraction(checked_integer(len(pairs), limits)), Fraction(days), limits)
    digest = canonical_hash((REGIONAL_COUNTING_POLICY, value['kind'], source, period,
                             timestamps, claims, minimum_spread), limits)
    return RegionalTheory(daily, days, digest, value['kind'], source, pairs)
