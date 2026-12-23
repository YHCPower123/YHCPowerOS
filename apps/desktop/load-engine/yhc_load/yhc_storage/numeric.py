"""Exact arithmetic on explicit policies; no solver/default capacity domain."""
from dataclasses import asdict, dataclass, fields, is_dataclass
from fractions import Fraction
from contextlib import contextmanager
from contextvars import ContextVar
from functools import lru_cache
from hashlib import sha256
import json
import re
from .contract import CapacityPolicy, DecimalClaim, NumericContract, OpportunityFacts, ProductFacts, SourceSeries, StorageInputError, StoragePhysics

def checked(value: Fraction, limits: NumericContract) -> Fraction:
    if type(value) is not Fraction:
        raise StorageInputError("NUMERIC_VALUE_INVALID")
    # The largest integer decides; bit_length already ignores the sign.
    bits = limits.checked_integer_bits
    if value._numerator.bit_length() > bits or value._denominator.bit_length() > bits:
        raise StorageInputError("NUMERIC_OVERFLOW")
    return value

def checked_integer(value: int, limits: NumericContract) -> int:
    if type(value) is not int or value.bit_length() > limits.checked_integer_bits:
        raise StorageInputError("NUMERIC_OVERFLOW")
    return value

def checked_add(a: Fraction, b: Fraction, limits: NumericContract) -> Fraction:
    checked(a, limits); checked(b, limits)
    num = checked_integer(checked_integer(a.numerator * b.denominator, limits)
                          + checked_integer(b.numerator * a.denominator, limits), limits)
    den = checked_integer(a.denominator * b.denominator, limits)
    return checked(Fraction(num, den), limits)

def checked_multiply(a: Fraction, b: Fraction, limits: NumericContract) -> Fraction:
    checked(a, limits); checked(b, limits)
    return checked(Fraction(checked_integer(a.numerator * b.numerator, limits),
                            checked_integer(a.denominator * b.denominator, limits)), limits)

def checked_divide(a: Fraction, b: Fraction, limits: NumericContract) -> Fraction:
    checked(a, limits); checked(b, limits)
    if b == 0:
        raise StorageInputError("NUMERIC_DIVISION_BY_ZERO")
    return checked(Fraction(checked_integer(a.numerator * b.denominator, limits),
                            checked_integer(a.denominator * b.numerator, limits)), limits)

def _round_units(value: Fraction, scale: int, limits: NumericContract) -> tuple[int, int]:
    checked(value, limits)
    if type(scale) is not int or not 0 <= scale <= 4:
        raise StorageInputError("NUMERIC_SCALE_INVALID")
    factor = checked_integer(10 ** scale, limits)
    magnitude = checked_integer(abs(value.numerator) * factor, limits)
    units, remainder = divmod(magnitude, value.denominator)
    if checked_integer(2 * remainder, limits) >= value.denominator:
        units = checked_integer(units + 1, limits)
    return (-units if value < 0 and units else units), factor

def _integer_text(value: int) -> str:
    # No process-global Python integer-string limit changes, even with a large explicit contract.
    if value == 0:
        return "0"
    if type(value) is int and -1000000000 < value < 1000000000:
        return str(value)
    chunks = []
    magnitude = abs(value)
    while magnitude:
        magnitude, remainder = divmod(magnitude, 1000000000)
        chunks.append(remainder)
    body = str(chunks[-1]) + "".join(str(x).zfill(9) for x in reversed(chunks[:-1]))
    return ("-" if value < 0 else "") + body

def round_half_up(value: Fraction, scale: int, limits: NumericContract) -> str:
    units, factor = _round_units(value, scale, limits)
    return _units_text(units, factor, scale)


def _units_text(units: int, factor: int, scale: int) -> str:
    """Format an already checked rounding result without rounding it again."""
    whole, tail = divmod(abs(units), factor)
    return ("-" if units < 0 else "") + _integer_text(whole) + ("." + str(tail).zfill(scale) if scale else "")

def _decimal_exact(raw, limits: NumericContract, *, signed: bool = False) -> Fraction:
    if type(raw) is not str:
        raise StorageInputError("NUMERIC_LEXICAL_INVALID")
    m = re.fullmatch(r"(-?)([0-9]+)(?:\.([0-9]+))?", raw)
    if not m:
        raise StorageInputError("NUMERIC_LEXICAL_INVALID")
    if len(m[2]) > limits.max_integer_digits or len(m[3] or "") > limits.max_fraction_digits:
        raise StorageInputError("NUMERIC_LEXICAL_INVALID")
    digits = m[2] + (m[3] or "")
    scale = len(m[3] or "")
    if len(digits) <= 640:
        # All prefixes are nonnegative and monotone: the final bound is
        # exactly equivalent to checking every prefix. 640 is below Python's
        # minimum configurable integer-string limit; large inputs keep the
        # original early-overflow path without changing process limits.
        numerator = checked_integer(int(digits), limits)
        denominator = checked_integer(10 ** scale, limits)
    else:
        numerator = 0
        for digit in digits:
            numerator = checked_integer(numerator * 10 + ord(digit) - 48, limits)
        denominator = 1
        for _ in range(scale):
            denominator = checked_integer(denominator * 10, limits)
    exact = checked(Fraction(-numerator if m[1] else numerator, denominator), limits)
    if not signed and exact < 0:
        raise StorageInputError("NUMERIC_LEXICAL_INVALID")
    return exact


_preparation_claims = ContextVar('storage_preparation_claims', default=None)


@contextmanager
def preparation_claim_scope():
    """Success-only immutable claims, owned by one preparation and released on exit."""
    token = _preparation_claims.set({})
    try:
        yield
    finally:
        _preparation_claims.reset(token)


def decimal_claim(raw, limits: NumericContract, *, signed: bool = False) -> DecimalClaim:
    cache = _preparation_claims.get()
    key = ('decimal', raw, signed, limits) if cache is not None and type(raw) is str and type(signed) is bool and type(limits) is NumericContract else None
    if key is not None and key in cache:
        return cache[key]
    claim = (_signed_claim if signed else _unsigned_claim)(raw, limits) if type(raw) is str and type(signed) is bool and type(limits) is NumericContract else _new_decimal_claim(raw, limits, signed)
    if key is not None:
        cache[key] = claim
    return claim


def _new_decimal_claim(raw, limits: NumericContract, signed: bool) -> DecimalClaim:
    exact = _decimal_exact(raw, limits, signed=signed)
    units, factor = _round_units(exact, limits.input_scale, limits)
    return DecimalClaim(raw, exact, checked(Fraction(units, factor), limits),
                        _units_text(units, factor, limits.input_scale))


_signed_claim = lru_cache(maxsize=65536)(lambda raw, limits: _new_decimal_claim(raw, limits, True))
_unsigned_claim = lru_cache(maxsize=65536)(lambda raw, limits: _new_decimal_claim(raw, limits, False))


def business_energy_claim(raw, limits: NumericContract) -> DecimalClaim:
    """New scene energy input only: directly normalize raw once to two places.

    Not used for derived hourly actions, auxiliary loss, physical inventories,
    old lifecycle state or existing project/catalog records.
    """
    cache = _preparation_claims.get()
    key = ('energy', raw, False, limits) if cache is not None and type(raw) is str and type(limits) is NumericContract else None
    if key is not None and key in cache:
        return cache[key]
    claim = _energy_claim(raw, limits) if type(raw) is str and type(limits) is NumericContract else _new_energy_claim(raw, limits)
    if key is not None:
        cache[key] = claim
    return claim


def _new_energy_claim(raw, limits: NumericContract) -> DecimalClaim:
    exact = _decimal_exact(raw, limits)
    units, factor = _round_units(exact, 2, limits)
    return DecimalClaim(raw, exact, checked(Fraction(units, factor), limits),
                        _units_text(units, factor, 2))


# Hourly loads recur in every edit of one project. A claim is immutable and
# depends only on its spelling and numeric rule; failures are never kept.
_energy_claim = lru_cache(maxsize=65536)(_new_energy_claim)


def business_energy_text(value: Fraction, limits: NumericContract) -> str:
    """Named business energy exit, not a state fed into next-hour feasibility."""
    return round_half_up(value, 2, limits).rstrip("0").rstrip(".")


def _capacity_precision(capacity_kwh: Fraction, limits: NumericContract):
    if checked_multiply(capacity_kwh, Fraction(100), limits).denominator != 1:
        raise StorageInputError("CAPACITY_VALUE_PRECISION_INVALID")

@dataclass(frozen=True)
class CandidatePower:
    charge_kw: Fraction
    discharge_kw: Fraction

@dataclass(frozen=True)
class InitialInventory:
    absolute_battery_kwh: Fraction
    usable_battery_kwh: Fraction
    usable_capacity_kwh: Fraction

def initial_inventory(capacity_kwh: Fraction, physics: StoragePhysics, limits: NumericContract, *, derived_capacity=False) -> InitialInventory:
    checked(capacity_kwh, limits)
    if type(derived_capacity) is not bool:
        raise StorageInputError('NUMERIC_VALUE_INVALID')
    if not derived_capacity:
        _capacity_precision(capacity_kwh, limits)
    if capacity_kwh <= 0:
        raise StorageInputError("STORAGE_PRODUCT_ENERGY_INVALID")
    effective = checked_multiply(capacity_kwh, physics.soh.internal, limits)
    initial_soc = getattr(physics, 'initial_soc', physics.min_soc).internal
    if not physics.min_soc.internal <= initial_soc <= physics.max_soc.internal:
        raise StorageInputError('STORAGE_PHYSICS_INVALID')
    initial = checked_multiply(effective, initial_soc, limits)
    initial_usable = checked_multiply(effective, initial_soc - physics.min_soc.internal, limits)
    usable_band = checked_add(physics.max_soc.internal, -physics.min_soc.internal, limits)
    return InitialInventory(initial, initial_usable, checked_multiply(effective, usable_band, limits))

def candidate_power(capacity_kwh: Fraction, product: ProductFacts, limits: NumericContract, *, derived_capacity=False) -> CandidatePower:
    checked(capacity_kwh, limits)
    if type(derived_capacity) is not bool:
        raise StorageInputError('NUMERIC_VALUE_INVALID')
    if not derived_capacity:
        _capacity_precision(capacity_kwh, limits)
    if capacity_kwh <= 0 or product.rated_energy_kwh.internal <= 0:
        raise StorageInputError("STORAGE_PRODUCT_ENERGY_INVALID")
    ratio = checked_divide(capacity_kwh, product.rated_energy_kwh.internal, limits)
    return CandidatePower(checked_multiply(ratio, product.rated_charge_power_kw.internal, limits),
                          checked_multiply(ratio, product.rated_discharge_power_kw.internal, limits))

def allocate_fixed(total: Fraction, weights: list[tuple[str, Fraction]], limits: NumericContract):
    checked(total, limits)
    factor = checked_integer(10000, limits)  # confirmed internal scale, not a search quantum
    units = checked_multiply(total, Fraction(factor), limits)
    if total < 0 or units.denominator != 1 or not weights:
        raise StorageInputError("NUMERIC_INVARIANT_BROKEN")
    if len(weights) > limits.max_energy_lots:
        raise StorageInputError("ENERGY_LOT_RESOURCE_LIMIT")
    keys = [key for key, _ in weights]
    if any(type(k) is not str or not k for k in keys) or len(set(keys)) != len(keys):
        raise StorageInputError("NUMERIC_INVARIANT_BROKEN")
    ordered = sorted(weights, key=lambda pair: pair[0].encode("utf-8"))
    weight_sum = Fraction(0)
    for _, weight in ordered:
        checked(weight, limits)
        if weight < 0:
            raise StorageInputError("NUMERIC_INVARIANT_BROKEN")
        weight_sum = checked_add(weight_sum, weight, limits)
    if total == 0:
        return tuple((key, Fraction(0)) for key, _ in ordered)
    if weight_sum == 0:
        raise StorageInputError("NUMERIC_INVARIANT_BROKEN")
    ideals = [(key, checked_divide(checked_multiply(units, w, limits), weight_sum, limits)) for key, w in ordered]
    allocated = {key: ideal.numerator // ideal.denominator for key, ideal in ideals}
    remainder = units.numerator - sum(allocated.values())
    ranked = sorted(ideals, key=lambda p: (-(p[1] - allocated[p[0]]), p[0].encode("utf-8")))
    for key, _ in ranked[:remainder]:
        allocated[key] = checked_integer(allocated[key] + 1, limits)
    result = tuple((key, checked(Fraction(allocated[key], factor), limits)) for key, _ in ordered)
    if sum(v for _, v in result) != total:
        raise StorageInputError("NUMERIC_INVARIANT_BROKEN")
    return result

def _plain_identity_tree(value):
    """Only exact immutable parser types may bypass asdict's copy protocols."""
    kind=type(value)
    if value is None or kind in (str,bool,int,Fraction):
        return True
    if kind is DecimalClaim:
        return (type(value.raw) is str and type(value.exact) is Fraction
                and type(value.internal) is Fraction and type(value.internal_text) is str)
    if kind is tuple:
        return all(_plain_identity_tree(item) for item in value)
    if kind in (SourceSeries,OpportunityFacts):
        return all(_plain_identity_tree(getattr(value,field.name)) for field in fields(value))
    return False


def canonical_hash(value, limits: NumericContract) -> str:
    def rational(v):
        checked(v, limits)
        return {"$rational": [_integer_text(v.numerator), _integer_text(v.denominator)]}
    def normalize(v):
        if type(v) is Fraction:
            return rational(v)
        if type(v) is DecimalClaim and _plain_identity_tree(v):
            return dict(raw=v.raw,exact=rational(v.exact),internal=rational(v.internal),internal_text=v.internal_text)
        if type(v) in (SourceSeries,OpportunityFacts) and _plain_identity_tree(v):
            # Same field names, guards and JSON encoding; no mutable copy or cache.
            return {field.name:normalize(getattr(v,field.name)) for field in fields(v)}
        if is_dataclass(v) and not isinstance(v, type):
            return normalize(asdict(v))
        if v is None or type(v) in (str, bool):
            return v
        if type(v) is int:
            return checked_integer(v, limits)
        if type(v) in (tuple, list):
            return [normalize(x) for x in v]
        if type(v) is dict and all(type(k) is str for k in v):
            if "$rational" in v:
                raise StorageInputError("CANONICAL_VALUE_INVALID")
            return {k: normalize(x) for k, x in v.items()}
        raise StorageInputError("CANONICAL_VALUE_INVALID")
    normalized = normalize(value)
    try:
        encoded = json.dumps(normalized, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    except ValueError as exc:
        # Contract arithmetic limits do not override the interpreter's encoding limit.
        raise StorageInputError("CANONICAL_VALUE_INVALID") from exc
    return sha256(encoded).hexdigest()

@dataclass(frozen=True)
class CapacityDomain:
    policy: CapacityPolicy
    candidates: tuple[Fraction, ...]
    domain_sha256: str

def capacity_domain(policy: CapacityPolicy, limits: NumericContract) -> CapacityDomain:
    lower, upper, quantum = policy.lower_bound_kwh, policy.upper_bound_kwh, policy.quantum_kwh
    checked(lower, limits); checked(upper, limits); checked(quantum, limits)
    for value in (lower, upper, quantum):
        if checked_multiply(value, Fraction(100), limits).denominator != 1:
            raise StorageInputError("CAPACITY_POLICY_INVALID_PRECISION")
    if lower <= 0 or upper < lower or quantum <= 0:
        raise StorageInputError("CAPACITY_POLICY_INVALID")
    width = checked_divide(checked_add(upper, -lower, limits), quantum, limits)
    count = checked_integer(width.numerator // width.denominator + 1, limits)
    if count > limits.max_candidate_evaluations:
        raise StorageInputError("CAPACITY_DOMAIN_RESOURCE_LIMIT")
    values = tuple(checked_add(lower, checked_multiply(Fraction(k), quantum, limits), limits) for k in range(count))
    return CapacityDomain(policy, values, canonical_hash({"policy": policy, "candidates": values}, limits))

def daily_cycles(battery_discharge_kwh: tuple[Fraction, ...], capacity_kwh: Fraction, limits: NumericContract) -> Fraction:
    checked(capacity_kwh, limits)
    if capacity_kwh <= 0:
        raise StorageInputError("STORAGE_PRODUCT_ENERGY_INVALID")
    total = Fraction(0)
    for value in battery_discharge_kwh:
        checked(value, limits)
        if value < 0:
            raise StorageInputError("NUMERIC_VALUE_INVALID")
        total = checked_add(total, value, limits)
    return checked_divide(checked_divide(total, capacity_kwh, limits), Fraction(365), limits)
