"""Deterministic monthly-energy target plugin for F0 minimum-input simulation."""

from __future__ import annotations

import hashlib
import json
import re
from uuid import UUID
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, ROUND_DOWN, localcontext
from typing import Iterable


PLUGIN_ID = "CALC-ENERGY-SIM-01"
PLUGIN_VERSION = "1.0.0"
DEFAULT_PROFILE_ID = "NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1"
OVERRIDE_PROFILE_ID = "PROJECT_MONTHLY_PROFILE_OVERRIDE_V1"
DEFAULT_MONTHLY_RATIOS_PERCENT = tuple(
    Decimal(value) for value in ("85", "70", "95", "100", "105", "110", "115", "115", "110", "100", "95", "100")
)
NINE_PLACES = Decimal("0.000000001")
PERIOD_PATTERN = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")
ALLOWED_MODES = frozenset({"ANNUAL_ENERGY", "MONTHLY_ENERGY", "MONTHLY_BILL"})


class EnergySimulationPluginError(ValueError):
    """Raised when monthly-energy targets cannot be generated safely."""


@dataclass(frozen=True, slots=True)
class EnergySimulationTarget:
    period: str
    calendar_month: int
    ratio_percent: Decimal
    energy_kwh: Decimal


@dataclass(frozen=True, slots=True)
class EnergySimulationResult:
    plugin_id: str
    plugin_version: str
    profile_id: str
    profile_source: str
    monthly_ratios_percent: tuple[Decimal, ...]
    targets: tuple[EnergySimulationTarget, ...]
    input_sha256: str
    output_sha256: str

    def identity(self) -> dict[str, object]:
        return {
            "pluginId": self.plugin_id,
            "pluginVersion": self.plugin_version,
            "profileId": self.profile_id,
            "profileSource": self.profile_source,
            "monthlyRatiosPercent": [str(value) for value in self.monthly_ratios_percent],
            "inputSha256": self.input_sha256,
            "outputSha256": self.output_sha256,
        }

    def as_payload(self) -> dict[str, object]:
        return {
            **self.identity(),
            "targets": [
                {
                    "period": target.period,
                    "calendarMonth": target.calendar_month,
                    "ratioPercent": str(target.ratio_percent),
                    "energyKwh": str(target.energy_kwh),
                }
                for target in self.targets
            ],
        }


def _canonical(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def _digest(value: object) -> str:
    return hashlib.sha256(_canonical(value)).hexdigest()


def _positive_decimal(value: object, field: str) -> Decimal:
    try:
        parsed = value if isinstance(value, Decimal) else Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError) as error:
        raise EnergySimulationPluginError(f"{field} must be a decimal") from error
    if not parsed.is_finite() or parsed <= 0:
        raise EnergySimulationPluginError(f"{field} must be positive")
    return parsed


def _next_period(period: str) -> str:
    year = int(period[:4])
    month = int(period[5:7])
    return f"{year + (1 if month == 12 else 0):04d}-{1 if month == 12 else month + 1:02d}"


def _periods(values: Iterable[str]) -> tuple[str, ...]:
    periods = tuple(values)
    if len(periods) != 12 or any(PERIOD_PATTERN.fullmatch(value) is None for value in periods):
        raise EnergySimulationPluginError("periods must contain exactly 12 valid YYYY-MM values")
    if any(periods[index + 1] != _next_period(periods[index]) for index in range(11)):
        raise EnergySimulationPluginError("periods must be twelve consecutive calendar months")
    return periods


def _profile(
    monthly_ratios_percent: Iterable[Decimal] | None,
) -> tuple[tuple[Decimal, ...], str, str]:
    if monthly_ratios_percent is None:
        raise EnergySimulationPluginError('MONTHLY_RATIOS_REQUIRED')
    ratios = tuple(
        _positive_decimal(value, "monthly ratio") for value in monthly_ratios_percent
    )
    if len(ratios) != 12:
        raise EnergySimulationPluginError("monthly ratios must contain exactly 12 values")
    return ratios, OVERRIDE_PROFILE_ID, "USER_OVERRIDE"


def simulate_monthly_energy_targets(
    *,
    mode: str,
    periods: Iterable[str],
    annual_energy_kwh: Decimal | None = None,
    anchor_period: str | None = None,
    anchor_energy_kwh: Decimal | None = None,
    monthly_ratios_percent: Iterable[Decimal] | None = None,
    fixed_monthly_energy: dict[str, Decimal] | None = None,
    minimum_monthly_energy: dict[str, Decimal] | None = None,
) -> EnergySimulationResult:
    """Generate auditable 12-month targets without changing the hourly load shape."""

    if mode not in ALLOWED_MODES:
        raise EnergySimulationPluginError("input mode is unsupported")
    ordered_periods = _periods(periods)
    ratios, profile_id, profile_source = _profile(monthly_ratios_percent)
    calendar_ratios = tuple(ratios[int(period[5:7]) - 1] for period in ordered_periods)

    if mode == "ANNUAL_ENERGY":
        annual = _positive_decimal(annual_energy_kwh, "annual energy")
        ratio_sum = sum(calendar_ratios, Decimal(0))
        with localcontext() as context:
            context.prec = 36
            energies = [
                (annual * ratio / ratio_sum).quantize(NINE_PLACES, rounding=ROUND_HALF_UP)
                for ratio in calendar_ratios
            ]
        energies[-1] += annual.quantize(NINE_PLACES, rounding=ROUND_HALF_UP) - sum(
            energies, Decimal(0)
        )
        displayed_ratios = calendar_ratios
    else:
        if anchor_period not in ordered_periods:
            raise EnergySimulationPluginError("anchor period must belong to the target window")
        anchor = _positive_decimal(anchor_energy_kwh, "anchor energy")
        anchor_ratio = ratios[int(anchor_period[5:7]) - 1]
        with localcontext() as context:
            context.prec = 36
            energies = [
                (anchor * ratio / anchor_ratio).quantize(NINE_PLACES, rounding=ROUND_HALF_UP)
                for ratio in calendar_ratios
            ]
            displayed_ratios = tuple(
                (ratio * Decimal(100) / anchor_ratio).quantize(
                    NINE_PLACES, rounding=ROUND_HALF_UP
                )
                for ratio in calendar_ratios
            )

    if fixed_monthly_energy is not None or minimum_monthly_energy is not None:
        fixed = fixed_monthly_energy or {}
        minimum = minimum_monthly_energy or {}
        if (set(fixed) | set(minimum)) - set(ordered_periods) or set(fixed) & set(minimum):
            raise EnergySimulationPluginError('INVALID_ENTERED_ENERGY')
        if any(not value.is_finite() or value < 0 for value in (*fixed.values(), *minimum.values())):
            raise EnergySimulationPluginError('INVALID_ENTERED_ENERGY')
        if mode == 'ANNUAL_ENERGY':
            remaining = annual - sum(fixed.values(), Decimal(0)) - sum(minimum.values(), Decimal(0))
            if remaining < 0:
                raise EnergySimulationPluginError('ENERGY_TARGET_BELOW_ENTERED')
            available = [p for p in ordered_periods if p not in fixed]
            if not available and remaining:
                raise EnergySimulationPluginError('ENERGY_TARGET_NO_ALLOCATABLE_MONTH')
            allocations = proportional_energy(remaining, {p: ratios[int(p[5:]) - 1] for p in available})
            energies = [fixed[p] if p in fixed else minimum.get(p, Decimal(0)) + allocations[p]
                        for p in ordered_periods]
        else:
            energies = [fixed.get(p, energies[i]) for i, p in enumerate(ordered_periods)]

    input_material = {
        "pluginId": PLUGIN_ID,
        "pluginVersion": PLUGIN_VERSION,
        "profileId": profile_id,
        "profileSource": profile_source,
        "monthlyRatiosPercent": [str(value) for value in ratios],
        "mode": mode,
        "periods": list(ordered_periods),
        "annualEnergyKwh": None if annual_energy_kwh is None else str(annual_energy_kwh),
        "anchorPeriod": anchor_period,
        "anchorEnergyKwh": None if anchor_energy_kwh is None else str(anchor_energy_kwh),
    }
    if fixed_monthly_energy is not None or minimum_monthly_energy is not None:
        input_material.update(fixedMonthlyEnergy={p: str(v) for p, v in fixed.items()},
                              minimumMonthlyEnergy={p: str(v) for p, v in minimum.items()})
    target_material = [
        {
            "period": period,
            "calendarMonth": int(period[5:7]),
            "ratioPercent": str(displayed_ratios[index]),
            "energyKwh": str(energies[index]),
        }
        for index, period in enumerate(ordered_periods)
    ]
    input_sha = _digest(input_material)
    output_sha = _digest({"inputSha256": input_sha, "targets": target_material})
    targets = tuple(
        EnergySimulationTarget(
            period=period,
            calendar_month=int(period[5:7]),
            ratio_percent=displayed_ratios[index],
            energy_kwh=energies[index],
        )
        for index, period in enumerate(ordered_periods)
    )
    return EnergySimulationResult(
        plugin_id=PLUGIN_ID,
        plugin_version=PLUGIN_VERSION,
        profile_id=profile_id,
        profile_source=profile_source,
        monthly_ratios_percent=ratios,
        targets=targets,
        input_sha256=input_sha,
        output_sha256=output_sha,
    )


def proportional_energy(total, weights):
    """Allocate nonnegative residual with exact closure, including a zero residual."""
    if not weights:
        if total:
            raise EnergySimulationPluginError('ENERGY_TARGET_NO_ALLOCATABLE_MONTH')
        return {}
    denominator = sum(weights.values(), Decimal(0))
    if denominator <= 0:
        if total:
            raise EnergySimulationPluginError('ENERGY_TARGET_NO_ALLOCATABLE_BAND')
        return dict.fromkeys(weights, Decimal(0))
    with localcontext() as context:
        context.prec = 36
        result = {key: (total * value / denominator).quantize(NINE_PLACES, rounding=ROUND_DOWN)
                  for key, value in weights.items()}
    result[max(weights, key=weights.get)] += total - sum(result.values(), Decimal(0))
    return result


def entered_energy_limits(monthly_totals, band_targets):
    """Count each explicit month once; partial bands reserve only their entered sum."""
    def amount(raw):
        try:
            value = Decimal(str(raw))
        except (InvalidOperation, TypeError, ValueError) as error:
            raise EnergySimulationPluginError('INVALID_ENTERED_ENERGY') from error
        if not value.is_finite() or value < 0:
            raise EnergySimulationPluginError('INVALID_ENTERED_ENERGY')
        return value
    fixed = {period: amount(value) for period, value in monthly_totals.items()}
    minimum = {}
    for period, bands in band_targets.items():
        value = sum((amount(v) for v in bands.values()), Decimal(0))
        if period in fixed:
            if fixed[period] < value:
                raise EnergySimulationPluginError('ENERGY_TARGET_BELOW_ENTERED')
            if len(bands) == 5 and fixed[period] != value:
                raise EnergySimulationPluginError('ENERGY_TARGET_NO_ALLOCATABLE_BAND')
        elif len(bands) == 5:
            fixed[period] = value
        else:
            minimum[period] = value
    return fixed, minimum


def apply_monthly_offsets(
    base_monthly_ratios_percent: Iterable[Decimal],
    fixed_offsets_percent: Iterable[Decimal],
) -> tuple[Decimal, ...]:
    """Add twelve explicit captured percentage-point offsets, without sampling.

    This is a new-project input composition operation, not normalization or
    reinterpretation of previously saved multiplicative initialization values.
    """
    if base_monthly_ratios_percent is None or isinstance(base_monthly_ratios_percent, (str, bytes, dict)):
        raise EnergySimulationPluginError('monthly ratios must contain exactly 12 values')
    try:
        ratios, _, _ = _profile(base_monthly_ratios_percent)
    except TypeError as error:
        raise EnergySimulationPluginError('monthly ratios must contain exactly 12 values') from error
    if fixed_offsets_percent is None or isinstance(fixed_offsets_percent, (str, bytes, dict)):
        raise EnergySimulationPluginError('monthly offsets must contain exactly 12 values')
    try:
        offsets = tuple(value if isinstance(value, Decimal) else Decimal(str(value)) for value in fixed_offsets_percent)
    except (InvalidOperation, TypeError, ValueError) as error:
        raise EnergySimulationPluginError('monthly offsets must be finite decimals') from error
    if len(offsets) != 12:
        raise EnergySimulationPluginError('monthly offsets must contain exactly 12 values')
    if any(not value.is_finite() for value in offsets):
        raise EnergySimulationPluginError('monthly offsets must be finite decimals')
    with localcontext() as context:
        values = ratios + offsets
        context.prec = max(36, max(value.adjusted() for value in values)
                           - min(value.as_tuple().exponent for value in values) + 2)
        effective = tuple(ratio + offset for ratio, offset in zip(ratios, offsets))
    # Retain the existing calculation-input boundary. Never clamp, resample or
    # substitute another value when an explicit result cannot be calculated.
    return tuple(_positive_decimal(value, 'monthly ratio') for value in effective)


def apply_monthly_multipliers(
    base_monthly_ratios_percent: Iterable[Decimal],
    fixed_multipliers: Iterable[Decimal],
) -> tuple[Decimal, ...]:
    """Compose explicit saved Jan-Dec weights; no sampling, normalization or storage."""
    if isinstance(base_monthly_ratios_percent, (str, bytes, dict)):
        raise EnergySimulationPluginError('monthly ratios must contain exactly 12 values')
    try:
        ratios, _, _ = _profile(base_monthly_ratios_percent)
    except TypeError as error:
        raise EnergySimulationPluginError('monthly ratios must contain exactly 12 values') from error
    if fixed_multipliers is None or isinstance(fixed_multipliers, (str, bytes, dict)):
        raise EnergySimulationPluginError('monthly multipliers must contain exactly 12 values')
    try:
        multipliers = tuple(_positive_decimal(value, 'monthly multiplier') for value in fixed_multipliers)
    except TypeError as error:
        raise EnergySimulationPluginError('monthly multipliers must contain exactly 12 values') from error
    if len(multipliers) != 12:
        raise EnergySimulationPluginError('monthly multipliers must contain exactly 12 values')
    if any(value < Decimal('0.90') or value > Decimal('1.10') for value in multipliers):
        raise EnergySimulationPluginError('monthly multipliers must be within 0.90-1.10')
    with localcontext() as context:
        # Multiplication needs at most the sum of coefficient digits, so saved
        # decimal values are not rounded by the caller's ambient precision.
        context.prec = max(36, max(len(ratio.as_tuple().digits) + len(multiplier.as_tuple().digits)
                                  for ratio, multiplier in zip(ratios, multipliers)))
        return tuple(ratio * multiplier for ratio, multiplier in zip(ratios, multipliers))


def configuration_percentages(request: dict) -> dict:
    """Pure seed/input composition; the calling workflow owns capture and persistence."""
    capture = request.get('operation') == 'CAPTURE_CONFIGURATION_PERCENTAGES'
    operation = 'CAPTURE_CONFIGURATION_PERCENTAGES' if capture else 'COMPOSE_CONFIGURATION_PERCENTAGES'
    common = {'operation', 'monthlyBaseRatiosPercent', 'shiftBaseRatiosPercent'}
    expected = common | ({'seed', 'monthlyAmplitudesPercent', 'shiftAmplitudesPercent'} if capture
                         else {'monthlyOffsetsPercent', 'shiftOffsetsPercent'})
    if set(request) != expected or request['operation'] != operation:
        raise EnergySimulationPluginError('configuration percentage input invalid')
    if capture:
        seed = request['seed']
        if not isinstance(seed, str):
            raise EnergySimulationPluginError('configuration seed invalid')
        try:
            identity = UUID(seed)
        except (ValueError, AttributeError) as error:
            raise EnergySimulationPluginError('configuration seed invalid') from error
        if identity.version != 4 or str(identity) != seed:
            raise EnergySimulationPluginError('configuration seed invalid')
    def decimal_values(key, size, signed=False):
        values = request[key]
        monthly_base = key == 'monthlyBaseRatiosPercent'
        pattern = (r'[0-9]+(?:\.[0-9]+)?' if monthly_base else
                   r'-?[0-9]+(?:\.[0-9]{1,6})?' if signed else r'[0-9]+(?:\.[0-9]{1,6})?')
        if (not isinstance(values, list) or len(values) != size
                or any(not isinstance(value, str) or len(value) > (128 if monthly_base else 64)
                       or re.fullmatch(pattern, value) is None for value in values)):
            raise EnergySimulationPluginError('configuration percentages invalid')
        return tuple(Decimal(value) for value in values)
    def offset(amplitude, label):
        # Original two-SHA symmetric triangle, with signed HALF_UP at six percentage decimals.
        samples = sum(int.from_bytes(hashlib.sha256(f'{seed}:{label}:{tag}'.encode()).digest()[:8], 'big')
                      for tag in ('u1', 'u2'))
        units = int(amplitude * 1_000_000)
        denominator = 1 << 65
        numerator = 2 * units * samples - units * denominator
        rounded = (abs(numerator) + denominator // 2) // denominator
        signed_units = -rounded if numerator < 0 else rounded
        return Decimal(signed_units) / 1_000_000
    result = {'operation': operation, 'method': 'ADDITIVE_PERCENTAGE_POINTS_V1'}
    if capture:
        result['seed'] = seed
    # Bounded input strings can be up to 64 digits. Avoid ambient Decimal precision loss.
    with localcontext() as context:
        context.prec = 160
        for group, size, labels in [('monthly', 12, [f'month-{m:02}' for m in range(1, 13)]),
                                   ('shift', 4, ['morning', 'afternoon', 'evening', 'night'])]:
            bases = decimal_values(group + 'BaseRatiosPercent', size)
            if group == 'monthly' and any(value <= 0 for value in bases):
                raise EnergySimulationPluginError('monthly ratio must be positive')
            if capture:
                amplitudes = decimal_values(group + 'AmplitudesPercent', size)
                offsets = tuple(offset(amplitude, label) for amplitude, label in zip(amplitudes, labels))
                offset_text = [format(value, '.6f') for value in offsets]
            else:
                offsets = decimal_values(group + 'OffsetsPercent', size, signed=True)
                offset_text = request[group + 'OffsetsPercent']
            effective = (apply_monthly_offsets(bases, offsets) if group == 'monthly'
                         else tuple(base + change for base, change in zip(bases, offsets)))
            if group == 'shift' and any(value < 0 for value in effective):
                raise EnergySimulationPluginError('shift load ratio must be nonnegative')
            data = {'baseRatiosPercent': request[group + 'BaseRatiosPercent'],
                    'fixedOffsetsPercent': offset_text, 'effectiveRatiosPercent': [format(value, 'f') for value in effective]}
            if capture:
                data['amplitudesPercent'] = request[group + 'AmplitudesPercent']
            if group == 'shift':
                data['effectiveRatios'] = [format(value / 100, 'f') for value in effective]
            result['monthly' if group == 'monthly' else 'shifts'] = data
    return result

