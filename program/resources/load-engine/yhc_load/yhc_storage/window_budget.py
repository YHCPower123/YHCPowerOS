"""Exact storage window-budget inversion, not continuous-SOC dispatch.

Inputs are explicit hourly charge/discharge headrooms and battery parameters.
This module does not select prices, derive product targets, or access storage.
"""
from bisect import bisect_right
from dataclasses import dataclass
from fractions import Fraction as F


def _exact(value, code):
    if type(value) is F:
        return value
    if type(value) is int:
        return F(value)
    raise ValueError(code)


@dataclass(frozen=True)
class Segment:
    lo: F
    hi: F | None
    a: F
    b: F


@dataclass(frozen=True)
class Curve:
    segments: tuple[Segment, ...]
    days: int
    group_count: int
    maximum_cycles: F
    starts: tuple[F, ...]

    def budget(self, energy):
        energy = _exact(energy, 'EXACT_NONNEGATIVE_CAPACITY_REQUIRED')
        if energy < 0:
            raise ValueError('EXACT_NONNEGATIVE_CAPACITY_REQUIRED')
        segment = self.segments[bisect_right(self.starts, energy) - 1]
        return segment.a * energy + segment.b

    def cycles(self, energy):
        energy = _exact(energy, 'POSITIVE_EXACT_CAPACITY_REQUIRED')
        if energy <= 0:
            raise ValueError('POSITIVE_EXACT_CAPACITY_REQUIRED')
        return self.budget(energy) / (self.days * energy)


def load_space(load, reserve):
    reserve = _exact(reserve, 'RESERVE_INVALID')
    if reserve < 0:
        raise ValueError('RESERVE_INVALID')
    return tuple(max(F(0), _exact(value, 'EXACT_LOAD_REQUIRED') - reserve)
                 for value in load)


def _append(segments, lo, hi, a, b):
    if hi is not None and hi <= lo:
        return
    if segments and segments[-1].hi == lo and (segments[-1].a, segments[-1].b) == (a, b):
        previous = segments[-1]
        segments[-1] = Segment(previous.lo, hi, a, b)
    else:
        segments.append(Segment(lo, hi, a, b))


def _window_segments(charge, discharge, charge_r, discharge_r, eta_c, eta_d, alpha):
    events = {}
    charge_a = discharge_a = charge_b = discharge_b = F(0)
    for headroom in charge:
        value = _exact(headroom, 'EXACT_HEADROOM_REQUIRED')
        if value < 0:
            raise ValueError('NEGATIVE_SPACE')
        if value:
            charge_a += eta_c * charge_r
            delta = events.setdefault(value / charge_r, [F(0)] * 4)
            delta[0] -= eta_c * charge_r
            delta[1] += eta_c * value
    for headroom in discharge:
        value = _exact(headroom, 'EXACT_HEADROOM_REQUIRED')
        if value < 0:
            raise ValueError('NEGATIVE_SPACE')
        if value:
            discharge_a += discharge_r / eta_d
            delta = events.setdefault(value / discharge_r, [F(0)] * 4)
            delta[2] -= discharge_r / eta_d
            delta[3] += value / eta_d

    boundaries = [F(0)] + sorted(events)
    segments = []
    for index, lo in enumerate(boundaries):
        if lo:
            ca, cb, da, db = events[lo]
            charge_a += ca
            charge_b += cb
            discharge_a += da
            discharge_b += db
        hi = boundaries[index + 1] if index + 1 < len(boundaries) else None
        lines = ((charge_a, charge_b), (discharge_a, discharge_b), (alpha, F(0)))
        # Headroom saturation alone is insufficient: the bottleneck can switch
        # at an interior intersection of these three exact linear functions.
        cuts = {lo}
        for i in range(len(lines)):
            for j in range(i + 1, len(lines)):
                a, b = lines[i]
                other_a, other_b = lines[j]
                if a != other_a:
                    crossing = (other_b - b) / (a - other_a)
                    if crossing > lo and (hi is None or crossing < hi):
                        cuts.add(crossing)
        cuts = sorted(cuts)
        for index, left in enumerate(cuts):
            right = cuts[index + 1] if index + 1 < len(cuts) else hi
            probe = (left + right) / 2 if right is not None else left + 1
            a, b = min(lines, key=lambda line: line[0] * probe + line[1])
            _append(segments, left, right, a, b)
    return tuple(segments)


def build_curve(groups, r, eta_c, eta_d, alpha, *, days=365, discharge_r=None,
                guard=lambda value: value):
    """Sum each window's min(charge budget, discharge budget, usable energy).

    r and discharge_r are independently specified rated AC power/energy ratios.
    alpha is the already assembled usable SOC fraction times SOH. Initial SOC is
    deliberately absent: a window budget is not a year-long state trajectory.
    """
    code = 'BUDGET_PARAMETERS_INVALID'
    r = _exact(r, code)
    discharge_r = r if discharge_r is None else _exact(discharge_r, code)
    eta_c = _exact(eta_c, code)
    eta_d = _exact(eta_d, code)
    alpha = _exact(alpha, code)
    if (type(days) is not int or days <= 0 or r <= 0 or discharge_r <= 0
            or not 0 < eta_c <= 1 or not 0 < eta_d <= 1 or not 0 <= alpha <= 1):
        raise ValueError(code)

    groups = tuple(groups)
    events = {}
    a = b = F(0)
    for charge, discharge in groups:
        local = _window_segments(charge, discharge, r, discharge_r, eta_c, eta_d, alpha)
        a = guard(a + local[0].a)
        b = guard(b + local[0].b)
        for segment in local:
            for value in (segment.lo, segment.hi, segment.a, segment.b):
                if value is not None:
                    guard(value)
        for previous, current in zip(local, local[1:]):
            delta = events.setdefault(current.lo, [F(0), F(0)])
            delta[0] = guard(delta[0] + current.a - previous.a)
            delta[1] = guard(delta[1] + current.b - previous.b)

    assert b == 0
    maximum = guard(a / days)
    segments = []
    left = F(0)
    for boundary, (delta_a, delta_b) in sorted(events.items()):
        if not (delta_a or delta_b):
            continue
        _append(segments, left, boundary, a, b)
        assert delta_a <= 0 and delta_b >= 0
        assert a * boundary + b == (a + delta_a) * boundary + b + delta_b
        a = guard(a + delta_a)
        b = guard(b + delta_b)
        left = boundary
    _append(segments, left, None, a, b)
    assert segments[-1].a == 0
    return Curve(tuple(segments), days, len(groups), maximum,
                 tuple(segment.lo for segment in segments))


def solve(curve, target):
    """Invert exact cycles, choosing the largest capacity on a flat interval."""
    target = _exact(target, 'POSITIVE_EXACT_TARGET_REQUIRED')
    if target <= 0:
        raise ValueError('POSITIVE_EXACT_TARGET_REQUIRED')
    if target > curve.maximum_cycles:
        return dict(target=target, status='UNREACHABLE', energy=None,
                    interval=None, platform=False)

    points = []
    platforms = []
    for segment in curve.segments:
        denominator = curve.days * target - segment.a
        if segment.b == 0:
            if denominator == 0:
                platforms.append((segment.lo, segment.hi))
        elif denominator > 0:
            energy = segment.b / denominator
            if energy > 0 and energy >= segment.lo and (segment.hi is None or energy <= segment.hi):
                points.append(energy)
    if platforms:
        assert all(hi is not None for _, hi in platforms), 'Positive target cannot have an unbounded platform'
        low = min(lo for lo, _ in platforms)
        high = max([hi for _, hi in platforms] + points)
        energy = high
        interval = (low, high)
    elif points:
        energy = max(points)
        interval = None
    else:
        raise AssertionError('Reachability and exact inversion disagree')
    assert energy > 0 and curve.cycles(energy) == target
    return dict(target=target, status='REACHABLE', energy=energy,
                interval=interval, platform=bool(platforms),
                lowerInclusive=bool(interval and interval[0] > 0), upperInclusive=True)
