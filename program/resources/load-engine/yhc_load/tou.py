from __future__ import annotations
import re
from typing import Any, Mapping
BANDS = frozenset(('sharp','peak','flat','valley','deepValley'))

def _require(ok: bool, code: str) -> None:
    if not ok:
        raise ValueError(code)


def _minute(value: Any) -> int:
    _require(isinstance(value, str) and
             re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00', value) is not None,
             'FIXED_TOU_INTERVAL_INVALID')
    hour, minute = map(int, value.split(':'))
    return hour * 60 + minute


def _slots(scheme: Mapping[str, Any]) -> dict[int, list[str]]:
    slots: dict[int, list[str | None]] = {month: [None] * 1440 for month in range(1, 13)}
    rules = scheme.get('rules')
    _require(isinstance(rules, list) and bool(rules), 'FIXED_TOU_RULES_MISSING')
    seasonal_overrides = []
    for rule in rules:
        _require(isinstance(rule, Mapping), 'FIXED_TOU_RULES_INVALID')
        if rule.get('mode') == 'override':
            # These two published labels describe month-wide peak/deep-valley
            # replacements. Holiday, weather, user-scope and day-specific
            # conditions still need a dated resolver and must not be guessed.
            _require(rule.get('condition') in (
                '原回传明确的尖峰/深谷覆盖',
                '原回传峰谷时段内的尖峰/深谷覆盖',
            ), 'FIXED_TOU_CONDITION_RESOLUTION_MISSING')
            seasonal_overrides.append(rule)
            continue
        _require(rule.get('mode') == 'base' and rule.get('condition') in (None, ''),
                 'FIXED_TOU_CONDITION_RESOLUTION_MISSING')
        months, intervals = rule.get('months'), rule.get('intervals')
        _require(isinstance(months, list) and bool(months) and
                 isinstance(intervals, list) and bool(intervals), 'FIXED_TOU_RULES_INVALID')
        for month in months:
            _require(type(month) is int and 1 <= month <= 12, 'FIXED_TOU_RULES_INVALID')
            for interval in intervals:
                _require(isinstance(interval, Mapping) and interval.get('band') in BANDS,
                         'FIXED_TOU_INTERVAL_INVALID')
                start, end = _minute(interval.get('start')), _minute(interval.get('end'))
                _require(start < end, 'FIXED_TOU_INTERVAL_INVALID')
                for minute in range(start, end):
                    _require(slots[month][minute] is None, 'FIXED_TOU_INTERVAL_OVERLAP')
                    slots[month][minute] = interval['band']
    overridden: set[tuple[int, int]] = set()
    for rule in seasonal_overrides:
        months, intervals = rule.get('months'), rule.get('intervals')
        _require(isinstance(months, list) and bool(months) and
                 isinstance(intervals, list) and bool(intervals), 'FIXED_TOU_RULES_INVALID')
        for month in months:
            _require(type(month) is int and 1 <= month <= 12, 'FIXED_TOU_RULES_INVALID')
            for interval in intervals:
                _require(isinstance(interval, Mapping) and interval.get('band') in BANDS,
                         'FIXED_TOU_INTERVAL_INVALID')
                start, end = _minute(interval.get('start')), _minute(interval.get('end'))
                _require(start < end, 'FIXED_TOU_INTERVAL_INVALID')
                for minute in range(start, end):
                    _require(slots[month][minute] is not None and
                             (month, minute) not in overridden, 'FIXED_TOU_INTERVAL_OVERLAP')
                    slots[month][minute] = interval['band']
                    overridden.add((month, minute))
    _require(all(all(band is not None for band in day) for day in slots.values()),
             'FIXED_TOU_DAY_INCOMPLETE')
    return {month: [str(band) for band in day] for month, day in slots.items()}
