"""CALC-LOAD-01: direct daily/hourly samples with staged bounded closure.

All quantities are Decimal; UI percentages are ratios. No DB reads or writes.
"""
from datetime import date, timedelta
from decimal import Decimal, localcontext, ROUND_FLOOR, ROUND_CEILING
import hashlib
import re
from copy import deepcopy

VERSION = '5.0.0'
Q = Decimal('0.000000001')
LEGACY_DEFAULTS = dict(shiftType='白班', restLoadRatio='0.5', nonProductionLoadRatio='0.2',
                weekendMode='双休', weekendLoadRatio='0.3', statutoryHolidayEnabled=True,
                statutoryHolidayLoadRatio='0.2', normalDailyVariation='0.05',
                normalHourlyVariation='0.05', holidayDailyVariation='0.03', holidayHourlyVariation='0.03',
                holidaySelections={}, shiftBoundaryRampEnabled=True)
SHIFTS = {'白班': (True, False, False), '白班+晚班': (True, True, False),
          '白班+晚班+夜班': (True, True, True), '白班+夜班': (True, False, True),
          '晚班+夜班': (False, True, True), '24小时连续生产': (True, True, True)}
DEFAULTS = {**LEGACY_DEFAULTS, 'restLoadRatio': '0.7', 'nonProductionLoadRatio': '0.5',
            'weekendLoadRatio': '0.6', 'statutoryHolidayLoadRatio': '0.3',
            **{key: '0.2' for key in LEGACY_DEFAULTS if 'Variation' in key}}


def shift_rows(config, legacy=False):
    day, evening, night = SHIFTS[config['shiftType']]
    continuous = legacy and config['shiftType'] == '24小时连续生产'
    intervals = ((0, 6), (6, 12), (12, 18), (18, 24)) if continuous else ((8, 12), (13, 18), (19, 23), (0, 6))
    enabled = (day, day, evening, night)
    ratios = ('1', '1', '1', '1') if legacy else ('1', '1.1', '0.8', '0.7')
    rows = [dict(id=name, enabled=enabled[i], startHour=start, endHour=end, loadRatio=ratios[i])
            for i, (name, (start, end)) in enumerate(zip(('morning', 'afternoon', 'evening', 'night'), intervals))]
    handovers = [dict(id=row['id'], enabled=not continuous, startHour=row['endHour'] % 24,
                      endHour=(row['endHour'] % 24) + (2 if legacy and i == 3 else 1),
                      loadRatio=config['restLoadRatio']) for i, row in enumerate(rows)]
    return rows, handovers


def interval_hours(row):
    start, end = row['startHour'], row['endHour']
    if type(start) is not int or type(end) is not int or not 0 <= start < 24 or not 0 <= end <= 24 or start == end:
        raise ValueError('班次时间须为不同的整点，开始0–23、结束0–24')
    return set(range(start, end)) if end > start else set(range(start, 24)) | set(range(end))


def active_handovers(config):
    rows = config['shifts']
    return [r for i, r in enumerate(config['handovers'])
            if r['enabled'] and rows[i]['enabled'] and rows[(i + 1) % 4]['enabled']]


def configuration(value=None):
    if value is not None and (not isinstance(value, dict) or set(value) - (set(DEFAULTS) | {'shifts', 'handovers'})):
        raise ValueError('invalid production schedule')
    legacy = isinstance(value, dict) and 'shiftType' in value and 'shifts' not in value
    config = deepcopy({**(LEGACY_DEFAULTS if legacy else DEFAULTS), **(value or {})})
    if config['shiftType'] not in SHIFTS:
        raise ValueError('custom shift intervals are not configured')
    if config['weekendMode'] not in ('双休', '单休', '不休') or not isinstance(config['statutoryHolidayEnabled'], bool):
        raise ValueError('invalid weekend or holiday setting')
    if type(config['shiftBoundaryRampEnabled']) is not bool:
        raise ValueError('invalid shift boundary ramp setting')
    selections = config['holidaySelections']
    if (not isinstance(selections, dict) or any(type(selected) is not bool or not isinstance(key, str)
            or not key.strip()
            for key, selected in selections.items())):
        raise ValueError('invalid holiday selections')
    for key in DEFAULTS:
        if key in ('shiftType', 'weekendMode', 'statutoryHolidayEnabled', 'holidaySelections', 'shiftBoundaryRampEnabled'):
            continue
        number = Decimal(str(config[key]))
        limit = Decimal('0.5') if 'Variation' in key else Decimal(1)
        if not number.is_finite() or not 0 <= number <= limit:
            raise ValueError('production schedule ratio out of range: ' + key)
        config[key] = str(number)
    if ('shifts' in config) != ('handovers' in config):
        raise ValueError('班次和交接设置必须一同保存')
    if 'shifts' not in config:
        config['shifts'], config['handovers'] = shift_rows(config, legacy)
    ids = ('morning', 'afternoon', 'evening', 'night')
    for kind in ('shifts', 'handovers'):
        rows = config[kind]
        if not isinstance(rows, list) or len(rows) != 4:
            raise ValueError('必须提供四个班次及对应交接设置')
        for i, row in enumerate(rows):
            if not isinstance(row, dict) or set(row) != {'id', 'enabled', 'startHour', 'endHour', 'loadRatio'} or row['id'] != ids[i] or type(row['enabled']) is not bool:
                raise ValueError('班次结构无效')
            interval_hours(row)
            ratio = Decimal(str(row['loadRatio']))
            # The configuration's morning base is distinct from the explicitly
            # captured effective ratio after its editable new-project offset.
            if not ratio.is_finite() or ratio < 0:
                raise ValueError('负荷比例须为有限非负值')
            row['loadRatio'] = str(ratio)
    occupied = set()
    for row in [r for r in config['shifts'] if r['enabled']] + active_handovers(config):
        hours = interval_hours(row)
        if occupied & hours:
            raise ValueError('启用的班次或交接时段重叠，请调整时间')
        occupied |= hours
    for i, row in enumerate(config['handovers']):
        if row not in active_handovers(config):
            continue
        end = config['shifts'][i]['endHour'] % 24
        next_start = config['shifts'][(i + 1) % 4]['startHour']
        gap = {(end + h) % 24 for h in range((next_start - end) % 24)}
        if not interval_hours(row) <= gap:
            raise ValueError('交接时段须位于相邻已选班次之间')
    return config


def state_weight(timestamp, config, holidays, adjusted_workdays=frozenset()):
    from .calendar import classify_day
    h = timestamp.hour
    production = next((r for r in config['shifts'] if r['enabled'] and h in interval_hours(r)), None)
    handover = next((r for r in active_handovers(config) if h in interval_hours(r)), None)
    state = 'PRODUCTION' if production else 'REST' if handover else 'NON_PRODUCTION'
    weight = Decimal((production or handover)['loadRatio'] if production or handover else config['nonProductionLoadRatio'])
    day_kind = classify_day(timestamp.date(), config, holidays, adjusted_workdays)
    if day_kind == 'HOLIDAY':
        return state, 'HOLIDAY', weight * Decimal(config['statutoryHolidayLoadRatio'])
    if day_kind == 'WEEKEND':
        return state, 'WEEKEND', weight * Decimal(config['weekendLoadRatio'])
    return state, 'WORKDAY', weight


def _sample(seed, label, radius):
    # Addressed streams permit appended months without shifting earlier samples.
    x = int.from_bytes(hashlib.sha256(f'{seed}:{label}'.encode()).digest()[:8], 'big')
    mask = (1 << 64) - 1
    z = (x + 0x9E3779B97F4A7C15) & mask
    z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & mask
    z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & mask
    z ^= z >> 31
    return (Decimal(z) / Decimal(mask) * 2 - 1) * radius


def boundary_hours(config):
    if not config.get('shiftBoundaryRampEnabled', True):
        return set()
    return {hour for row in config['shifts'] if row['enabled']
            for hour in (row['startHour'], (row['endHour'] - 1) % 24)}


def factors(axis, config, holidays, seed, origin, adjusted_workdays=frozenset()):
    from .calendar import classify_day
    daily = {}
    boundaries = boundary_hours(config)
    current = date.fromisoformat(origin)
    if current > axis[0].date() or (axis[-1].date() - current).days > 36600:
        raise ValueError('invalid variation origin')
    with localcontext() as ctx:
        ctx.prec = 50
        while current <= axis[-1].date():
            if (current.month, current.day) != (2, 29):
                holiday = classify_day(current, config, holidays, adjusted_workdays) == 'HOLIDAY'
                radius = Decimal(config['holidayDailyVariation' if holiday else 'normalDailyVariation'])
                daily[current] = _sample(seed, f'day:{current}', radius)
            current += timedelta(days=1)
        output = {}
        for ts in axis:
            holiday = classify_day(ts.date(), config, holidays, adjusted_workdays) == 'HOLIDAY'
            radius = Decimal(config['holidayHourlyVariation' if holiday else 'normalHourlyVariation'])
            change = _sample(seed, f'hour:{ts.isoformat()}', radius)
            output[ts] = (daily[ts.date()], -abs(change) if ts.hour in boundaries else change, radius)
    return output


def allocate(weights, total):
    """Largest remainder; stable timestamp order, exact 1e-9 kWh units."""
    if not total.is_finite() or total < 0 or total != total.quantize(Q):
        raise ValueError('invalid energy target precision')
    units = int(total / Q)
    if not units:
        return [Decimal(0)] * len(weights)
    summed = sum(weights, Decimal(0))
    if summed <= 0:
        raise ValueError('nonzero energy has no eligible hours')
    raw = [Decimal(units) * w / summed for w in weights]
    result = [int(v.to_integral_value(rounding=ROUND_FLOOR)) for v in raw]
    order = sorted(range(len(raw)), key=lambda i: (-(raw[i] - result[i]), i))
    for i in order[:units - sum(result)]:
        result[i] += 1
    return [v * Q for v in result]


def _bounded_stage(weights, total, changes, radii, *, upper_radii=None):
    """One budget, one variation layer; the quantized baseline is feasible."""
    with localcontext() as ctx:
        ctx.prec = 50
        base = allocate(weights, total)
        if total == 0:
            return base
        lower, upper, candidate = [], [], []
        for value, change, radius, upper_radius in zip(base, changes, radii,
                radii if upper_radii is None else upper_radii, strict=True):
            lower.append(int((value * (1 - radius) / Q).to_integral_value(rounding=ROUND_CEILING)))
            upper.append(int((value * (1 + upper_radius) / Q).to_integral_value(rounding=ROUND_FLOOR)))
            candidate.append(value * (1 + change) / Q)
        target = int(total / Q)
        if sum(lower) > target or sum(upper) < target or any(lo > hi for lo, hi in zip(lower, upper)):
            raise ValueError('infeasible variation bounds')
        values = [max(lo, min(hi, int(v.to_integral_value(rounding=ROUND_FLOOR)))) for lo, hi, v in zip(lower, upper, candidate)]
        remainder = target - sum(values)
        # Weighted, bounded integer correction; each iteration either completes
        # or saturates a bound. Stable single-unit residual assignment.
        while remainder:
            sign = 1 if remainder > 0 else -1
            capacity = [hi - v if sign > 0 else v - lo for lo, hi, v in zip(lower, upper, values)]
            available = sum(capacity)
            amount = abs(remainder)
            increments = [min(c, amount * c // available) for c in capacity]
            left = amount - sum(increments)
            for i, c in enumerate(capacity):
                if left and increments[i] < c:
                    increments[i] += 1
                    left -= 1
            for i, inc in enumerate(increments):
                values[i] += sign * inc
            remainder = target - sum(values)
        return [v * Q for v in values]


def distribute(axis, weights, total, multipliers, *, daily_radii=None, nonpositive_hours=frozenset()):
    """One month/TOU band -> daily band budgets -> hours within each day.

    Daily samples are shared across bands. Hourly correction never borrows
    energy from another date. No second persisted data store is introduced.
    """
    if len(axis) != len(weights) or axis != sorted(set(axis)):
        raise ValueError('invalid ordered load axis')
    if total == 0:
        return allocate(weights, total), 'ZERO_ENERGY'
    days = {}
    for i, ts in enumerate(axis):
        days.setdefault(ts.date(), []).append(i)
    with localcontext() as ctx:
        ctx.prec = 50
        representatives = [axis[indexes[0]] for indexes in days.values()]
        budgets = _bounded_stage(
            [sum((weights[i] for i in indexes), Decimal(0)) for indexes in days.values()], total,
            [multipliers[ts][0] for ts in representatives],
            [daily_radii[ts.date()] if daily_radii is not None else abs(multipliers[ts][0]) for ts in representatives])
        output = [Decimal(0)] * len(axis)
        for indexes, budget in zip(days.values(), budgets, strict=True):
            values = _bounded_stage([weights[i] for i in indexes], budget,
                                    [multipliers[axis[i]][1] for i in indexes],
                                    [multipliers[axis[i]][2] for i in indexes],
                                    upper_radii=[Decimal(0) if axis[i] in nonpositive_hours else multipliers[axis[i]][2] for i in indexes])
            for i, value in zip(indexes, values, strict=True):
                output[i] = value
        return output, 'STAGED_DAILY_TOU_CLOSURE'


def allocation_window(axis, bands, band):
    """Approved simulation-only borrowing; never relabel the platform TOU.

    Return eligible timestamps and the chosen window, not a replacement band.
    Contributions retain their original bill category when windows overlap.
    """
    eligible = [ts for ts in axis if bands[ts.month][ts.hour] == band]
    if eligible:
        return eligible, band
    borrowed = {'SHARP': 'PEAK', 'DEEP_VALLEY': 'VALLEY'}.get(band)
    if borrowed:
        eligible = [ts for ts in axis if bands[ts.month][ts.hour] == borrowed]
        if eligible:
            return eligible, borrowed
    return list(axis), 'ALL_HOURS'
