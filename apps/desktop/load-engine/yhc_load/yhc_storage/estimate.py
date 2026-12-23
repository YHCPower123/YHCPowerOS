"""Read-only capacity window-budget operation, no physical candidate replay."""
from datetime import datetime, timedelta
from fractions import Fraction as F
from hashlib import sha256
from pathlib import Path
import json
import re

from .contract import strict_object, StorageInputError, NumericContract, parse_product
from .numeric import decimal_claim, business_energy_claim, checked, round_half_up
from .opportunity import derive_regional_theory
from .window_budget import build_curve, solve, load_space

OPERATION = 'STORAGE_WINDOW_BUDGET_ESTIMATE'
METHOD = 'REGIONAL_WINDOW_BUDGET_V2'
SOURCE_FILES = ('__init__.py', '__main__.py', 'contract.py', 'numeric.py', 'opportunity.py',
                'dispatch.py', 'tiers.py', 'highs.py', 'estimate.py', 'window_budget.py')
# Internal budget policy only, not the old physical dispatch numeric contract.
LIMITS = NumericContract('WINDOW_BUDGET_NUMERIC_V1', 1, 4, 12, 24, 4096, 1, 1, 1, 1)


def calculate_estimate(raw):
    code = 'STORAGE_ESTIMATE_INPUT_INVALID'
    value = strict_object(raw, ('schemaVersion', 'operation', 'loadAlgorithmVersion', 'period',
        'timestamps', 'loadKwh', 'gridChargeHeadroomKwh', 'product', 'physics', 'minimumSpread',
        'dischargeLoadReserveKw', 'regionalPriceInput'), code)
    if (type(value['schemaVersion']) is not int or value['schemaVersion'] != 1
            or value['operation'] != OPERATION or value['loadAlgorithmVersion'] != '5.0.0'):
        raise StorageInputError(code)
    period = strict_object(value['period'], ('start', 'endExclusive'), code)
    if any(type(stamp) is not str or not re.fullmatch(r'(?!0000)\d{4}-(0[1-9]|1[0-2])-01', stamp)
           for stamp in period.values()):
        raise StorageInputError(code)
    try:
        start = datetime.fromisoformat(period['start'])
        end = datetime.fromisoformat(period['endExclusive'])
    except ValueError:
        raise StorageInputError(code) from None
    if (end.year - start.year) * 12 + end.month - start.month != 12:
        raise StorageInputError(code)
    stamps = []
    current = start
    while current < end:
        if (current.month, current.day) != (2, 29):
            stamps.append(current.isoformat(timespec='seconds'))
        current += timedelta(hours=1)
    if len(stamps) != 8760 or type(value['timestamps']) is not list or value['timestamps'] != stamps:
        raise StorageInputError(code)
    def series(key):
        rows = value[key]
        if type(rows) is not list or len(rows) != 8760:
            raise StorageInputError(code)
        return tuple(business_energy_claim(row, LIMITS).internal for row in rows)
    load, headroom = series('loadKwh'), series('gridChargeHeadroomKwh')
    product = parse_product(value['product'], LIMITS)
    if product.rated_charge_power_kw.internal <= 0 or product.rated_discharge_power_kw.internal <= 0:
        raise StorageInputError(code)
    physics = strict_object(value['physics'], ('minSoc', 'maxSoc', 'initialSoc', 'soh',
                                             'chargeEfficiency', 'dischargeEfficiency'), code)
    claims = {key: decimal_claim(row, LIMITS) for key, row in physics.items()}
    p = {key: row.internal for key, row in claims.items()}
    for numbers in (p, {key: row.exact for key, row in claims.items()}):
        if not (0 <= numbers['minSoc'] <= numbers['initialSoc'] <= numbers['maxSoc'] <= 1
                and 0 < numbers['soh'] <= 1 and 0 < numbers['chargeEfficiency'] <= 1
                and 0 < numbers['dischargeEfficiency'] <= 1):
            raise StorageInputError(code)
    reserve = decimal_claim(value['dischargeLoadReserveKw'], LIMITS).internal
    spread = decimal_claim(value['minimumSpread'], LIMITS).internal
    report = derive_regional_theory(value['regionalPriceInput'],
        (period['start'], period['endExclusive']), tuple(stamps), spread, LIMITS)
    discharge = load_space(load, reserve)
    groups = tuple((headroom[row.charge_start:row.charge_end_exclusive],
                    discharge[row.discharge_start:row.discharge_end_exclusive]) for row in report.pairs)
    nominal = product.rated_energy_kwh.internal
    curve = build_curve(groups, product.rated_charge_power_kw.internal / nominal,
        p['chargeEfficiency'], p['dischargeEfficiency'], p['soh'] * (p['maxSoc'] - p['minSoc']),
        discharge_r=product.rated_discharge_power_kw.internal / nominal,
        guard=lambda value: checked(value, LIMITS))
    def exact(number):
        checked(number, LIMITS)
        return {'numerator': str(number.numerator), 'denominator': str(number.denominator)}
    tiers = []
    # Approved target policy: round the raw price-only count/365 first, then
    # invert these exact tenth-cycle targets. Preserve the raw maximum below.
    highest_target = F(round_half_up(report.daily_cycles, 1, LIMITS))
    for index in range(7):
        target = checked(highest_target - F(index, 10), LIMITS)
        # Business no-tier boundary precedes pure positive-target inversion.
        solved = solve(curve, target) if target > 0 else dict(status='NOT_APPLICABLE', energy=None, interval=None)
        energy, interval = solved['energy'], solved['interval']
        tiers.append(dict(tierIndex=index, cycleTarget=round_half_up(target, 1, LIMITS),
            cycleTargetExact=exact(target), status=solved['status'],
            capacityExact=None if energy is None else exact(energy),
            countExact=None if energy is None else exact(energy / nominal),
            capacityKwh=None if energy is None else round_half_up(energy, 2, LIMITS),
            equivalentCount=None if energy is None else round_half_up(energy / nominal, 2, LIMITS),
            platformInterval=None if interval is None else dict(lower=exact(interval[0]), upper=exact(interval[1]),
                lowerInclusive=solved['lowerInclusive'], upperInclusive=True)))
    runtime = {name: sha256(Path(__file__).with_name(name).read_bytes()).hexdigest() for name in SOURCE_FILES}
    digest = sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
    return dict(schemaVersion=1, operation=OPERATION, methodVersion=METHOD, period=dict(period),
        loadAlgorithmVersion='5.0.0', unitEnergy='kWh', unitCount='unit', unitCycles='cycles/day',
        inputSha256=digest, runtimeSourceSha256=runtime, initialSoc=physics['initialSoc'],
        initialInventoryUsed=False, groupCount=len(groups), effectiveDays=365,
        maximumDailyCycles=round_half_up(report.daily_cycles, 4, LIMITS),
        maximumDailyCyclesExact=exact(report.daily_cycles), tiers=tiers)
