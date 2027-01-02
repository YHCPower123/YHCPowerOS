"""Annual storage projection: cycles use the preceding year's ending SOH.

The first year remains fixed. Later energy uses YEAR_END_SOH; only completed
first-year paths repeat. Counts and projected energy are separate quantities.
"""
from fractions import Fraction as F


def project_lifecycle(*, first_year_cycles, initial_soh, operating_years,
                      cycles_per_percent, cycle_life, replacement_mode,
                      soh_threshold, repeatable_cycles=None, annual_cycle_bases=None):
    numbers = (first_year_cycles, initial_soh, cycles_per_percent, cycle_life, soh_threshold)
    if (any(type(v) is not F for v in numbers)
            or first_year_cycles < 0 or not 0 < initial_soh <= 1
            or cycles_per_percent <= 0 or cycle_life <= 0
            or not 0 < soh_threshold <= 1
            or type(operating_years) is not int or operating_years < 1
            or replacement_mode not in ('SOH_THRESHOLD', 'CUMULATIVE_EFC')):
        raise ValueError('STORAGE_FORMAL_LIFECYCLE_INVALID')
    repeatable = first_year_cycles if repeatable_cycles is None else repeatable_cycles
    if type(repeatable) is not F or not 0 <= repeatable <= first_year_cycles:
        raise ValueError('STORAGE_FORMAL_LIFECYCLE_INVALID')
    if annual_cycle_bases is not None and (len(annual_cycle_bases)!=operating_years or any(
            type(a) is not F or type(b) is not F or not 0<=b<=a for a,b in annual_cycle_bases)):
        raise ValueError('STORAGE_FORMAL_LIFECYCLE_INVALID')
    denominator = cycles_per_percent * 100
    rows, start, cumulative, replace = [], initial_soh, F(0), False
    for year in range(1, operating_years + 1):
        first,repeat=(first_year_cycles,repeatable) if annual_cycle_bases is None else annual_cycle_bases[year-1]
        replaced = replace
        if replaced:
            start, cumulative = F(1), F(0)
        if year == 1:
            cycles, factor = first, F(1)
            end = max(F(0), start - cycles / denominator)
        else:
            cycles = repeat * start
            end = max(F(0), start - cycles / denominator)
            # Energy retains YEAR_END_SOH normalization. Cycle counts above
            # use start SOH instead, never this same-year energy multiplier.
            factor = end / initial_soh
        cumulative += cycles
        reached = end <= soh_threshold if replacement_mode == 'SOH_THRESHOLD' else cumulative >= cycle_life
        replace = reached and year < operating_years
        rows.append(dict(year=year, startSoh=start, endSoh=end, energyFactor=factor,
                         cycles=cycles, cumulativeCycles=cumulative,
                         replacedAtStart=replaced, replacementNextYear=reached))
        start = end
    return rows
