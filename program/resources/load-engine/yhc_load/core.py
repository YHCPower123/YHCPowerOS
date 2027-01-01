"""Local Decimal load adaptation. No DB, HTTP, platform rules or source lookup.

Numerical allocation/month/band bodies are taken from the frozen reference;
the boundary accepts saved project inputs, not the legacy F0 admission chain.
"""
from __future__ import annotations
import copy, hashlib, json, re
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext
from typing import Mapping
from . import allocation as load_variation
from .monthly import EnergySimulationPluginError, simulate_monthly_energy_targets
NINE_PLACES=Decimal('0.000000001')
ALLOWED_BANDS=('SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY')
class MinimumInputBoundaryError(ValueError): pass
def _digest(value):
    return hashlib.sha256(json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode('utf-8')).hexdigest()

def _decimal(value: object, label: str, *, positive: bool = True) -> Decimal:
    if isinstance(value, bool):
        raise MinimumInputBoundaryError(f"{label} must be a finite decimal")
    try:
        parsed = Decimal(str(value))
    except (InvalidOperation, ValueError) as error:
        raise MinimumInputBoundaryError(f"{label} must be a finite decimal") from error
    if not parsed.is_finite() or (positive and parsed <= 0):
        qualifier = "positive " if positive else ""
        raise MinimumInputBoundaryError(f"{label} must be a finite {qualifier}decimal")
    return parsed


def _measured_hour_weights(axis, states, scheduled, observed):
    """Fit a clock-hour shape within each day type of the selected calendar."""
    if not isinstance(observed, list) or len(observed) != len(axis):
        raise MinimumInputBoundaryError('LOAD_OBSERVED_AXIS_INVALID')
    samples = {}
    measured_total = scheduled_total = Decimal(0)
    for ts, value in zip(axis, observed):
        if value is None:
            continue
        amount = _decimal(value, 'observed load', positive=False)
        if amount < 0:
            raise MinimumInputBoundaryError('LOAD_OBSERVED_VALUE_INVALID')
        kind = states[ts][1]
        for key in ((kind, ts.hour), (None, ts.hour)):
            energy, weight, count = samples.get(key, (Decimal(0), Decimal(0), 0))
            samples[key] = (energy + amount, weight + scheduled[ts], count + 1)
        measured_total += amount
        scheduled_total += scheduled[ts]
    if measured_total == 0 or scheduled_total == 0:
        return scheduled
    scale = measured_total / scheduled_total
    result = {}
    for ts in axis:
        direct = samples.get((states[ts][1], ts.hour))
        same_hour = samples.get((None, ts.hour))
        if direct:
            result[ts] = direct[0] / direct[2]
        elif same_hour and same_hour[1] > 0:
            result[ts] = scheduled[ts] * same_hour[0] / same_hour[1]
        else:
            result[ts] = scheduled[ts] * scale
    return result


def _require_text(value: object, label: str) -> str:
    text = str(value or "").strip()
    if not text:
        raise MinimumInputBoundaryError(f"{label} is required")
    return text


@dataclass(frozen=True, slots=True)
class SimulatedLoadHour:
    timestamp: datetime
    energy_kwh: Decimal
    tou_band: str
    load_state: str
    calendar_state: str
    band_contributions: tuple[tuple[str, Decimal], ...] = ()


@dataclass(frozen=True, slots=True)
class MonthlyEnergyTarget:
    month: int
    ratio_percent: Decimal
    energy_kwh: Decimal
    period: str = ""


def _year_axis(year: int) -> list[datetime]:
    if year < 2000 or year > 2100:
        raise MinimumInputBoundaryError("year is outside the supported range")
    current = datetime(year, 1, 1)
    end = datetime(year + 1, 1, 1)
    axis: list[datetime] = []
    while current < end:
        if not (current.month == 2 and current.day == 29):
            axis.append(current)
        current += timedelta(hours=1)
    if len(axis) != 8760:
        raise MinimumInputBoundaryError("calendar normalization did not produce 8760 hours")
    return axis


def _tou_config(value: object) -> tuple[dict[int, tuple[str, ...]], str, str, dict[int, tuple[dict[str, Decimal], ...]] | None]:
    if not isinstance(value, Mapping):
        raise MinimumInputBoundaryError("tou project-local copy is required")
    by_month: dict[int, tuple[str, ...]] = {}
    if value.get("schemaVersion") == "TOU_POLICY_V2":
        from collections import Counter
        from .tou import _slots
        scheme_id = value.get("selectedSchemeId")
        schemes = value.get("schemes")
        matches = [scheme for scheme in schemes if isinstance(scheme, Mapping)
                   and scheme.get("schemeId") == scheme_id] if isinstance(schemes, list) else []
        if len(matches) != 1:
            raise MinimumInputBoundaryError("selected TOU scheme is missing")
        try:
            slots = _slots(matches[0])
        except ValueError as error:
            raise MinimumInputBoundaryError(str(error)) from error
        aliases = {"sharp": "SHARP", "peak": "PEAK", "flat": "FLAT",
                   "valley": "VALLEY", "deepValley": "DEEP_VALLEY"}
        coverage = {}
        for month, day in slots.items():
            hours = []
            labels = []
            for hour in range(24):
                counts = Counter(day[hour * 60:(hour + 1) * 60])
                shares = {aliases[band]: Decimal(count) / Decimal(60)
                          for band, count in counts.items()}
                hours.append(shares)
                labels.append(max(shares, key=shares.get))
            coverage[month] = tuple(hours)
            by_month[month] = tuple(labels)
        return (by_month, None,
                None, coverage)
    monthly = value.get("monthlyHourBands")
    common = value.get("hourBands")
    catalog_months = value.get("months")
    band_aliases = {
        "sharp": "SHARP", "peak": "PEAK", "flat": "FLAT",
        "valley": "VALLEY", "deep_valley": "DEEP_VALLEY", "deepValley": "DEEP_VALLEY",
    }
    if catalog_months is not None and monthly is None:
        if not isinstance(catalog_months, list) or len(catalog_months) != 12:
            raise MinimumInputBoundaryError("tou catalog months must contain 12 month rows")
        monthly = {
            str(month): [band_aliases.get(str(item), str(item).upper()) for item in row]
            for month, row in enumerate(catalog_months, start=1)
            if isinstance(row, list)
        }
    if monthly is not None:
        if not isinstance(monthly, Mapping):
            raise MinimumInputBoundaryError("tou monthlyHourBands must be an object")
        for month in range(1, 13):
            raw = monthly.get(str(month)) or monthly.get(f"{month:02d}")
            if not isinstance(raw, list) or len(raw) != 24:
                raise MinimumInputBoundaryError("tou must define 24 bands for every month")
            bands = tuple(str(item) for item in raw)
            if any(band not in ALLOWED_BANDS for band in bands):
                raise MinimumInputBoundaryError("tou contains an unsupported band")
            by_month[month] = bands
    else:
        if not isinstance(common, list) or len(common) != 24:
            raise MinimumInputBoundaryError("tou hourBands must contain 24 entries")
        bands = tuple(str(item) for item in common)
        if any(band not in ALLOWED_BANDS for band in bands):
            raise MinimumInputBoundaryError("tou contains an unsupported band")
        by_month = {month: bands for month in range(1, 13)}
    return (
        by_month,
        None,
        None,
        None,
    )

def simulate(payload, *, classify_tou=True, selected_periods=None):
    if not isinstance(payload, Mapping): raise MinimumInputBoundaryError('LOAD_INPUT_REQUIRED')
    if payload.get('monthlyRatiosPercent') is None: raise MinimumInputBoundaryError('MONTHLY_RATIOS_REQUIRED')
    if not isinstance(payload.get('productionSchedule'),dict): raise MinimumInputBoundaryError('SAVED_SCHEDULE_REQUIRED')
    project_id=_require_text(payload.get('projectId'),'project id') if classify_tou else None
    meter_id=_require_text(payload.get('meteringPointId'),'meter id') if classify_tou else None
    if not classify_tou:
        _require_text(payload.get('variationSeed'),'preview seed')
        if payload.get('effectiveBandTargets') and 'hourlyBandMinuteCounts' not in payload:
            raise MinimumInputBoundaryError('LOAD_PREVIEW_BAND_TARGETS_UNSUPPORTED')
    mode=payload.get('inputMode')
    if mode not in ('ANNUAL_ENERGY','MONTHLY_ENERGY'): raise MinimumInputBoundaryError('ENERGY_INPUT_MODE_UNSUPPORTED')
    if 'historyWindowStart' in payload:
        start=date.fromisoformat(payload['historyWindowStart'])
        end=date.fromisoformat(payload['historyWindowEndExclusive'])
        if start.day!=1 or end.day!=1 or (end.year-start.year)*12+end.month-start.month!=12:
            raise MinimumInputBoundaryError('LOAD_WINDOW_INVALID')
        axis=[]; current=datetime.combine(start,datetime.min.time()); finish=datetime.combine(end,datetime.min.time())
        while current<finish:
            if (current.month,current.day)!=(2,29): axis.append(current)
            current+=timedelta(hours=1)
        periods=tuple(dict.fromkeys(ts.strftime('%Y-%m') for ts in axis))
    else:
        year=payload.get('year')
        if type(year) is not int: raise MinimumInputBoundaryError('YEAR_REQUIRED')
        axis=_year_axis(year); periods=tuple(f'{year:04d}-{month:02d}' for month in range(1,13))
    calendar=payload.get('calendar')
    if not isinstance(calendar,dict) or not isinstance(calendar.get('holidays'),list): raise MinimumInputBoundaryError('CALENDAR_REQUIRED')
    holidays={date.fromisoformat(d) for d in calendar['holidays']}
    adjusted_workdays={date.fromisoformat(d) for d in calendar.get('adjustedWorkdays',[])}
    if holidays & adjusted_workdays: raise MinimumInputBoundaryError('CALENDAR_DAY_CONFLICT')
    if any(d<axis[0].date() or d>axis[-1].date() for d in holidays|adjusted_workdays): raise MinimumInputBoundaryError('CALENDAR_DATE_OUTSIDE_WINDOW')
    schedule=load_variation.configuration(payload['productionSchedule'])
    schedule['holidayGroupsByDate']=copy.deepcopy(calendar.get('holidayGroupsByDate',{}))
    variation_origin = str(payload.get('variationOrigin') or axis[0].date().isoformat())
    variation_seed = str(payload.get('variationSeed') or _digest({'project': project_id, 'meter': meter_id, 'version': load_variation.VERSION}))
    variation = load_variation.factors(axis, schedule, holidays, variation_seed, variation_origin, adjusted_workdays)
    nonpositive_hours = {ts for ts in axis if ts.hour in load_variation.boundary_hours(schedule)}
    if classify_tou:
        tou_bands, tou_ref, tou_sha, tou_minute_coverage = _tou_config(payload.get("tou"))
    else:
        # No tariff value or source is supplied. This labels, rather than prices, the
        # identical monthly -> daily -> hourly allocation for the configuration tool.
        tou_bands={month:('UNPRICED',)*24 for month in range(1,13)}
        tou_ref=tou_sha='';tou_minute_coverage=None
    # Project-bill configuration preview consumes the same explicit minute shares
    # as the caller's pinned classification. It reuses the existing allocation
    # below; it never manufactures a saved project/revision or resolves a tariff.
    preview_coverage = None
    if 'hourlyBandMinuteCounts' in payload:
        counts = payload['hourlyBandMinuteCounts']
        if (classify_tou or not isinstance(counts,list) or len(counts)!=len(axis)
                or any(not isinstance(row,list) or len(row)!=5
                       or any(type(n) is not int or not 0<=n<=60 for n in row)
                       or sum(row)!=60 for row in counts)):
            raise MinimumInputBoundaryError('LOAD_PREVIEW_CLASSIFICATION_INVALID')
        preview_coverage = {ts:{band:Decimal(n)/Decimal(60) for band,n in zip(ALLOWED_BANDS,row) if n}
                            for ts,row in zip(axis,counts)}
        # Non-None selects the pre-existing minute-share allocation branch.
        tou_minute_coverage = {}
    def hour_shares(ts):
        return preview_coverage[ts] if preview_coverage is not None else tou_minute_coverage[ts.month][ts.hour]
    def hour_band(ts):
        return max(preview_coverage[ts],key=preview_coverage[ts].get) if preview_coverage is not None else tou_bands[ts.month][ts.hour]
    weight_by_hour: dict[datetime, Decimal] = {}
    state_by_hour: dict[datetime, tuple[str, str]] = {}
    for timestamp in axis:
        load_state, calendar_state, weight = load_variation.state_weight(timestamp, schedule, holidays, adjusted_workdays)
        weight_by_hour[timestamp] = weight
        state_by_hour[timestamp] = (load_state, calendar_state)
    if not classify_tou and 'observedLoadKw' in payload:
        weight_by_hour = _measured_hour_weights(axis, state_by_hour, weight_by_hour, payload['observedLoadKw'])

    calculation: dict[str, Decimal] = {}
    disclosures: tuple[str, ...] = ()
    tariff_pins: dict[str, str] | None = None
    if mode == "ANNUAL_ENERGY":
        annual_energy = _decimal(payload.get("annualEnergyKwh"), "annual energy")
        base_energy = annual_energy / Decimal(12)
        confirmed_energy = annual_energy
        data_identity = "USER_CONFIRMED_ANNUAL_ENERGY"
        generation_method = "SIMULATED_FROM_ANNUAL_ENERGY"
        billing_month = None
    elif mode == "MONTHLY_ENERGY":
        annual_energy = None
        billing_period = _require_text(payload.get("billingMonth"), "billing month")
        if billing_period not in periods:
            raise MinimumInputBoundaryError("billing month must belong to the rolling history window")
        billing_month = int(billing_period[-2:])
        base_energy = _decimal(payload.get("monthlyEnergyKwh"), "monthly energy")
        confirmed_energy = base_energy
        data_identity = "USER_CONFIRMED_MONTHLY_ENERGY"
        generation_method = "SIMULATED_FROM_MONTHLY_ENERGY"
    else:
        raise MinimumInputBoundaryError('ENERGY_INPUT_MODE_UNSUPPORTED')

    raw_ratios = payload.get("monthlyRatiosPercent")
    if raw_ratios is not None and not isinstance(raw_ratios, list):
        raise MinimumInputBoundaryError("monthly ratios must contain exactly 12 values")
    constraints = copy.deepcopy(payload.get('effectiveBandTargets', {}))
    if not isinstance(constraints, Mapping) or set(constraints) - set(periods):
        raise MinimumInputBoundaryError('invalid effective band periods')
    for period, bands in constraints.items():
        if not isinstance(bands, Mapping) or not bands or set(bands) - set(ALLOWED_BANDS):
            raise MinimumInputBoundaryError('invalid effective band targets')
        constraints[period] = {band: _decimal(value, 'band energy', positive=False) for band, value in bands.items()}
        if any(value < 0 for value in constraints[period].values()):
            raise MinimumInputBoundaryError('negative effective band energy')
    rebase = payload.get('preserveEnteredEnergy') is True and mode in ('ANNUAL_ENERGY', 'MONTHLY_ENERGY')
    fixed, minimum = {}, {}
    try:
        if rebase:
            from .monthly import entered_energy_limits
            fixed, minimum = entered_energy_limits(payload.get('effectiveMonthlyTargets', {}), constraints)
        energy_simulation = simulate_monthly_energy_targets(
            mode=mode,
            periods=periods,
            annual_energy_kwh=annual_energy,
            anchor_period=None if mode == "ANNUAL_ENERGY" else billing_period,
            anchor_energy_kwh=None if mode == "ANNUAL_ENERGY" else base_energy,
            monthly_ratios_percent=raw_ratios,
            **({'fixed_monthly_energy': fixed, 'minimum_monthly_energy': minimum} if rebase else {}),
        )
    except EnergySimulationPluginError as error:
        raise MinimumInputBoundaryError(str(error)) from error
    ratios = energy_simulation.monthly_ratios_percent
    targets = tuple(
        MonthlyEnergyTarget(
            month=target.calendar_month,
            ratio_percent=target.ratio_percent,
            energy_kwh=target.energy_kwh,
            period=target.period,
        )
        for target in energy_simulation.targets
    )
    # Only complete USER input months anchor other months. Partial input is an
    # explicit override, never evidence that absent bands were confirmed zero.
    anchors = {p: b for p, b in constraints.items() if set(b) == set(ALLOWED_BANDS)}
    if rebase:
        anchors = {}
    ordinal = lambda p: int(p[:4]) * 12 + int(p[5:7])
    anchor_by_period = {}
    resolved_groups = {}
    for target in targets:
        if anchors:
            anchor = min(anchors, key=lambda p: (abs(ordinal(p) - ordinal(target.period)), ordinal(p)))
            anchor_by_period[target.period] = anchor
            with localcontext() as context:
                context.prec = 50
                resolved_groups[target.period] = {
                    b: (v * ratios[target.month - 1] / ratios[int(anchor[5:7]) - 1]).quantize(NINE_PLACES, rounding=ROUND_HALF_UP)
                    for b, v in anchors[anchor].items()}
            resolved_groups[target.period].update(constraints.get(target.period, {}))
    hours: list[SimulatedLoadHour] = []
    variation_diagnostics = {}
    allocation_windows = {}
    effective_targets = []
    for target in targets:
        if selected_periods is not None and target.period not in selected_periods:
            continue
        target_year = int(target.period[:4])
        month_axis = [
            timestamp for timestamp in axis
            if timestamp.year == target_year and timestamp.month == target.month
        ]
        month_weight = sum((weight_by_hour[timestamp] for timestamp in month_axis), Decimal(0))
        if month_weight <= 0:
            raise MinimumInputBoundaryError(f"month {target.month} has no allocatable hours")
        month_map = dict.fromkeys(month_axis, Decimal(0))
        contributions = {ts: {} for ts in month_axis}
        groups = resolved_groups.get(target.period)
        daily_radii = {ts.date(): Decimal(schedule['holidayDailyVariation' if
            state_by_hour[ts][1] == 'HOLIDAY' else 'normalDailyVariation']) for ts in month_axis}
        if groups is None:
            # Path A: monthly TOTAL -> daily TOTAL -> hours. TOU is only a
            # classification of the final hourly result, not an input budget.
            values, _ = load_variation.distribute(month_axis, [weight_by_hour[ts] for ts in month_axis],
                target.energy_kwh, variation, daily_radii=daily_radii, nonpositive_hours=nonpositive_hours)
            month_map.update(zip(month_axis, values))
            for ts, value in zip(month_axis, values):
                contributions[ts] = (
                    {band: value * share for band, share in hour_shares(ts).items()}
                    if tou_minute_coverage is not None else {hour_band(ts): value})
            variation_diagnostics[target.period] = 'MONTH_TOTAL_DAILY_TOTAL_HOURLY'
            if target.period in constraints:
                # Complete only the unknown cells with this fresh simulation;
                # these values are not promoted to user-confirmed anchors.
                groups = dict.fromkeys(ALLOWED_BANDS, Decimal(0))
                for ts in month_map:
                    for band, amount in contributions[ts].items():
                        groups[band] += amount
                groups.update(constraints[target.period])
                if rebase and (mode == 'ANNUAL_ENERGY' or target.period in fixed):
                    from .monthly import proportional_energy
                    known = constraints[target.period]
                    remainder = target.energy_kwh - sum(known.values(), Decimal(0))
                    if remainder < 0:
                        raise MinimumInputBoundaryError('ENERGY_TARGET_BELOW_ENTERED')
                    unknown = {band: amount for band, amount in groups.items() if band not in known}
                    groups = {**known, **proportional_energy(remainder, unknown)}
        if groups is not None:
            month_map = dict.fromkeys(month_axis, Decimal(0))
            contributions = {ts: {} for ts in month_axis}
        for band, energy in sorted((groups or {}).items()):
            if tou_minute_coverage is None:
                group_axis, window = load_variation.allocation_window(month_axis, tou_bands, band)
                group_weights = [weight_by_hour[ts] for ts in group_axis]
            else:
                group_axis = [ts for ts in month_axis if hour_shares(ts).get(band, 0) > 0]
                window = band
                group_weights = [weight_by_hour[ts] * hour_shares(ts)[band]
                                 for ts in group_axis]
                if not group_axis and energy:
                    raise MinimumInputBoundaryError(f"{target.period} {band}: no applicable TOU minutes")
            if window != band and energy:
                allocation_windows[target.period + ':' + band] = window
            try:
                values, diagnostic = load_variation.distribute(group_axis, group_weights, energy, variation,
                                                               daily_radii=daily_radii, nonpositive_hours=nonpositive_hours)
            except ValueError as error:
                raise MinimumInputBoundaryError(f'{target.period} {band}: {error}') from error
            for ts, value in zip(group_axis, values):
                month_map[ts] += value
                contributions[ts][band] = value
            variation_diagnostics[target.period + ':' + band] = diagnostic
        effective_targets.append(MonthlyEnergyTarget(month=target.month, ratio_percent=target.ratio_percent,
            period=target.period, energy_kwh=sum(month_map.values(), Decimal(0))))
        month_values = [month_map[ts] for ts in month_axis]
        for timestamp, value in zip(month_axis, month_values, strict=True):
            load_state, calendar_state = state_by_hour[timestamp]
            hours.append(
                SimulatedLoadHour(
                    timestamp,
                    value,
                    hour_band(timestamp),
                    load_state,
                    calendar_state,
                    tuple(sorted(contributions[timestamp].items())),
                )
            )

    targets = tuple(effective_targets)

    return {'algorithmVersion':load_variation.VERSION,
        'hours':[[h.timestamp.isoformat(),str(h.energy_kwh),h.tou_band,h.load_state,h.calendar_state,
                  {b:str(v) for b,v in h.band_contributions}] for h in hours],
        'monthlyTargets':[{'period':t.period,'energyKwh':str(t.energy_kwh)} for t in targets if selected_periods is None or t.period in selected_periods]}


def assemble_saved_input(saved_state: Mapping) -> dict:
    """Internal saved-meter adapter; never mutates, initializes or supplies data."""
    if not isinstance(saved_state, Mapping):
        raise MinimumInputBoundaryError('LOAD_SAVED_STATE_REQUIRED')
    if type(saved_state.get('revision')) is not int or saved_state['revision'] < 1:
        raise MinimumInputBoundaryError('LOAD_SAVED_REVISION_INVALID')
    project_id, meter_id = saved_state.get('projectId'), saved_state.get('meterId')
    if any(not isinstance(value, str) or not value.strip() for value in (project_id, meter_id)):
        raise MinimumInputBoundaryError('LOAD_SAVED_IDENTITIES_REQUIRED')
    content = saved_state.get('content')
    if not isinstance(content, Mapping) or not isinstance(content.get('parameters'), dict):
        raise MinimumInputBoundaryError('LOAD_SAVED_PARAMETERS_REQUIRED')
    ids = ('morning', 'afternoon', 'evening', 'night')
    ratios = saved_state.get('effectiveRatios')
    if not isinstance(ratios, Mapping) or any(not isinstance(ratios.get(key), str) for key in ids):
        raise MinimumInputBoundaryError('LOAD_EFFECTIVE_RATIOS_REQUIRED')
    payload = copy.deepcopy(content['parameters'])
    payload['projectId'], payload['meteringPointId'] = project_id, meter_id
    schedule = payload.get('productionSchedule')
    if not isinstance(schedule, dict):
        raise MinimumInputBoundaryError('SAVED_SCHEDULE_REQUIRED')
    for key in ('nonProductionLoadRatio', 'normalDailyVariation', 'normalHourlyVariation',
                'holidayDailyVariation', 'holidayHourlyVariation'):
        if key not in schedule:
            raise MinimumInputBoundaryError('LOAD_SAVED_PARAMETER_REQUIRED:' + key)
    shifts = schedule.get('shifts')
    if (not isinstance(shifts, list) or len(shifts) != 4
            or any(not isinstance(row, dict) or row.get('id') not in ids for row in shifts)
            or len({row['id'] for row in shifts}) != 4):
        raise MinimumInputBoundaryError('LOAD_SAVED_SHIFTS_REQUIRED')
    for row in shifts:
        row['loadRatio'] = ratios[row['id']]
    tou = payload.get('tou')
    if (isinstance(tou, Mapping) and 'periods' in tou
            and tou.get('schemaVersion') != 'TOU_POLICY_V2'
            and not any(key in tou for key in ('hourBands', 'monthlyHourBands', 'months'))):
        raise MinimumInputBoundaryError('LOAD_TOU_PERIODS_ADAPTER_REQUIRED')
    return payload


def simulate_saved_state(saved_state: Mapping) -> dict:
    """Compute from one saved revision; persistence remains with the caller."""
    payload = assemble_saved_input(saved_state)
    generation=saved_state.get('generation')
    result = simulate_generation(payload,generation,saved_state.get('previousResult')) if generation is not None else simulate(payload)
    return {'projectId': payload['projectId'], 'meterId': payload['meteringPointId'],
            'sourceRevision': saved_state['revision'],
            'algorithmVersion': result['algorithmVersion'], 'result': result}


def simulate_generation(payload, generation, previous):
    """Explicit action input; annual/ratios come only from the captured saved state.

    Domain supplies real calendar/TOU windows, repository supplies the prior result.
    No storage, clock, network, or initialization is accessed by the plugin.
    """
    def period_range(start,end):
        start_day=date.fromisoformat(start);end_day=date.fromisoformat(end)
        if start_day.day!=1 or end_day.day!=1 or start_day>=end_day:
            raise MinimumInputBoundaryError('LOAD_WINDOW_INVALID')
        result=[];year,month=start_day.year,start_day.month
        while (year,month)<(end_day.year,end_day.month):
            result.append(f'{year:04}-{month:02}')
            year,month=(year+1,1) if month==12 else (year,month+1)
        return result
    if not isinstance(generation,dict) or set(generation)!={'action','historyWindowEndExclusive','windows'}:
        raise MinimumInputBoundaryError('LOAD_GENERATION_INPUT_INVALID')
    action=generation['action'];windows=generation['windows'];end=generation['historyWindowEndExclusive']
    if action not in ('RESIMULATE','COMPLETE') or not isinstance(windows,list) or not windows:
        raise MinimumInputBoundaryError('LOAD_GENERATION_INPUT_INVALID')
    checked=[]
    for window in windows:
        if not isinstance(window,dict) or set(window)!={'historyWindowStart','historyWindowEndExclusive','calendar','tou'}:
            raise MinimumInputBoundaryError('LOAD_GENERATION_INPUT_INVALID')
        periods=period_range(window['historyWindowStart'],window['historyWindowEndExclusive'])
        if len(periods)!=12 or window['historyWindowEndExclusive']>end:
            raise MinimumInputBoundaryError('LOAD_WINDOW_INVALID')
        checked.append((window,periods))
    if not any(window['historyWindowEndExclusive']==end for window,_ in checked):
        raise MinimumInputBoundaryError('LOAD_WINDOW_INVALID')
    old_targets={};old_hours=[]
    if action=='COMPLETE' and previous is not None:
        if not isinstance(previous,dict) or previous.get('algorithmVersion')!='5.0.0':
            raise MinimumInputBoundaryError('LOAD_RESULT_CORRUPT')
        old_targets={row['period']:copy.deepcopy(row) for row in previous['monthlyTargets']}
        old_hours=copy.deepcopy(previous['hours'])
        if len(old_targets)!=len(previous['monthlyTargets']):raise MinimumInputBoundaryError('LOAD_RESULT_CORRUPT')
    if action=='RESIMULATE' and len(checked)!=1:raise MinimumInputBoundaryError('LOAD_WINDOW_INVALID')
    earliest=min([checked[-1][1][0],*old_targets])+'-01'
    wanted=set(period_range(earliest,end))-set(old_targets)
    if action=='RESIMULATE':wanted=set(checked[0][1])
    if not wanted and previous is not None:return copy.deepcopy(previous)
    # Never silently omit an older gap simply because it is outside the latest year.
    if wanted-set(period for _,periods in checked for period in periods):
        raise MinimumInputBoundaryError('LOAD_WINDOW_COVERAGE_REQUIRED')
    new_hours=[];new_targets={}
    for window,periods in checked:
        selected=wanted.intersection(periods)-set(new_targets)
        if not selected:continue
        parameters=copy.deepcopy(payload)
        parameters.update(window)
        parameters['inputMode']='ANNUAL_ENERGY'
        if parameters.get('variationOrigin'):
            parameters['variationOrigin']=min(parameters['variationOrigin'],window['historyWindowStart'])
        # Existing actual monthly/band constraints stay in saved JSON; only this
        # computation's applicable periods are selected, never replaced by simulation.
        for key in ('effectiveMonthlyTargets','effectiveBandTargets'):
            if key in parameters:
                parameters[key]={p:v for p,v in parameters[key].items() if p in periods}
        if parameters.get('effectiveMonthlyTargets') or parameters.get('effectiveBandTargets'):
            parameters['preserveEnteredEnergy']=True
        partial=simulate(parameters,selected_periods=selected)
        new_hours.extend(partial['hours'])
        new_targets.update({row['period']:row for row in partial['monthlyTargets']})
    targets={**old_targets,**new_targets} if action=='COMPLETE' else new_targets
    return {'algorithmVersion':'5.0.0','hours':sorted(old_hours+new_hours,key=lambda row:row[0]),
            'monthlyTargets':[targets[period] for period in sorted(targets)]}


def schedule_statistics(parameters: Mapping) -> dict:
    """Read saved hours and the plugin calendar. Never allocate or resimulate load."""
    from .calendar import classify_day
    required={'historyWindowStart','historyWindowEndExclusive','timestamps','loadKw','productionSettings','calendar'}
    if not isinstance(parameters,dict) or set(parameters) not in (required,required|{'billTotals'}):
        raise MinimumInputBoundaryError('LOAD_STATISTICS_INPUT_INVALID')
    start=date.fromisoformat(parameters['historyWindowStart']);end=date.fromisoformat(parameters['historyWindowEndExclusive'])
    if start.day!=1 or end.day!=1 or end.year!=start.year+1 or end.month!=start.month:
        raise MinimumInputBoundaryError('LOAD_STATISTICS_WINDOW_INVALID')
    axis=[t for year in range(start.year,end.year+(end.month!=1)) for t in _year_axis(year) if start<=t.date()<end]
    stamps=parameters['timestamps'];values=parameters['loadKw']
    if not isinstance(stamps,list) or stamps!=[t.isoformat() for t in axis] or not isinstance(values,list) or len(values)!=8760:
        raise MinimumInputBoundaryError('LOAD_STATISTICS_AXIS_INVALID')
    settings=parameters['productionSettings'];calendar=parameters['calendar']
    known=settings is not None and calendar is not None
    config=None if not known else {'weekendMode':'不休' if settings['weeklyRestType']=='无休' else settings['weeklyRestType'],
            'statutoryHolidayEnabled':settings['statutoryHolidayEnabled'],
            'holidaySelections':settings.get('holidaySelections',{}),
            'holidayGroupsByDate':calendar.get('holidayGroupsByDate',{})}
    holidays=frozenset(date.fromisoformat(v) for v in calendar['holidays']) if known else frozenset()
    workdays=frozenset(date.fromisoformat(v) for v in calendar['adjustedWorkdays']) if known else frozenset()
    active=known and any(s['enabled'] for s in settings['shifts'])
    months={}
    with localcontext() as context:
        context.prec=80
        for offset in range(0,len(axis),24):
            day=axis[offset].date();key=day.isoformat()[:7]
            row=months.setdefault(key,{'productionDays':0,'restDays':0,'energy':Decimal(0),'restEnergy':Decimal(0),'missing':False})
            production=active and classify_day(day,config,holidays,workdays)=='WORKDAY'
            row['productionDays' if production else 'restDays']+=1
            hours=values[offset:offset+24]
            if any(v is None for v in hours):row['missing']=True;continue
            if any(not isinstance(v,str) for v in hours):raise MinimumInputBoundaryError('LOAD_STATISTICS_LOAD_INVALID')
            numbers=[_decimal(v,'load',positive=False) for v in hours]
            if any(v<0 for v in numbers):raise MinimumInputBoundaryError('LOAD_STATISTICS_LOAD_INVALID')
            energy=sum(numbers,Decimal(0));row['energy']+=energy
            if not production:row['restEnergy']+=energy
        rows=[]
        for month,row in months.items():
            weighted=None;effective=None
            if known and not row['missing'] and row['energy']>0:
                weighted=(row['restEnergy']*(row['productionDays']+row['restDays'])/row['energy']).quantize(NINE_PLACES,rounding=ROUND_HALF_UP)
                effective=Decimal(row['productionDays'])+weighted
            rows.append({'month':month,'productionDays':row['productionDays'] if known else None,'restDays':row['restDays'] if known else None,
                         'weightedRestDays':None if weighted is None else format(weighted,'f'),
                         'effectiveDays':None if effective is None else format(effective,'f')})
        annual=None if any(r['effectiveDays'] is None for r in rows) else format(sum((Decimal(r['effectiveDays']) for r in rows),Decimal(0)),'f')
    result={'algorithmVersion':'5.0.0','methodVersion':'SCHEDULE_DAY_STATISTICS_V1',
            'historyWindowStart':start.isoformat(),'historyWindowEndExclusive':end.isoformat(),
            'loadSha256':_digest([stamps,values]),'months':rows,'annualEffectiveDays':annual}

    if 'billTotals' in parameters:
        totals=parameters['billTotals']
        if not isinstance(totals,dict) or set(totals)!=set(months):
            raise MinimumInputBoundaryError('LOAD_STATISTICS_BILL_INVALID')
        reviews=[]
        with localcontext() as context:
            context.prec=80
            for month,row in months.items():
                total=totals[month];coefficient=None;matches=None
                if total is not None:
                    if not isinstance(total,str):raise MinimumInputBoundaryError('LOAD_STATISTICS_BILL_INVALID')
                    amount=_decimal(total,'bill total',positive=False)
                    if amount<0:raise MinimumInputBoundaryError('LOAD_STATISTICS_BILL_INVALID')
                    if not row['missing'] and row['energy']>0:
                        ratio=amount/row['energy'];matches=Decimal('0.95')<=ratio<=Decimal('1.05')
                        coefficient=format(ratio.quantize(Decimal('0.01'),rounding=ROUND_HALF_UP),'f')
                reviews.append({'month':month,'coefficient':coefficient,'matches':matches})
        result['billReview']=reviews;result['billSha256']=_digest(totals)
    return result
