"""One explicit equivalent circuit. Never an hourly solver or catalog reader."""
from copy import deepcopy
from decimal import Decimal, ROUND_HALF_EVEN, localcontext
from fractions import Fraction
import hashlib
import json
import re
from uuid import UUID

METHOD = 'CABLE_LOSS_REFERENCE_V1'
DECIMAL = re.compile(r'^(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,12})?$')
PARAMETERS = {'currentKind', 'phase', 'connectionClass', 'operatingVoltageV', 'referenceInputKw',
    'referenceCurrentMode', 'referenceCurrentA', 'powerFactor', 'material', 'sectionMm2',
    'resistanceOhmPerKm', 'resistanceBasis', 'parallelCount', 'oneWayLengthM', 'productReferences'}


class CableLossError(ValueError):
    def __init__(self, code, field=None):
        super().__init__(code)
        self.code, self.field = code, field


def _invalid(code='CABLE_INPUT_INVALID', field=None):
    raise CableLossError(code, field)


def _uuid(value):
    try:
        return type(value) is str and str(UUID(value)) == value
    except (ValueError, TypeError, AttributeError):
        return False


def _text(value):
    return type(value) is str and bool(value.strip()) and len(value) <= 1000


def _number(parameters, key, *, positive=False, maximum=None):
    value = parameters.get(key)
    if value is None:
        _invalid('CABLE_PARAMETER_MISSING', key)
    if type(value) is not str or DECIMAL.fullmatch(value) is None:
        _invalid('CABLE_PARAMETER_INVALID', key)
    number = Fraction(value)
    if positive and number <= 0 or maximum is not None and number > maximum:
        _invalid('CABLE_PARAMETER_INVALID', key)
    return number


def _fraction_text(value):
    """Transport precision only. Exact loss ratio is separately retained."""
    with localcontext() as context:
        context.prec = 160
        context.rounding = ROUND_HALF_EVEN
        number = Decimal(value.numerator) / Decimal(value.denominator)
        number = number.quantize(Decimal('1e-36'))
        return format(number, 'f').rstrip('0').rstrip('.') if number else '0'


def _profile(record):
    if type(record) is not dict:
        _invalid('CABLE_PROFILE_INVALID')
    required = {'objectId', 'releaseId', 'version', 'countryCode', 'category', 'presetKey',
        'status', 'configuration', 'contentSha256', 'updatedBy'}
    if (not required.issubset(record) or set(record) - required - {'publishedBy'}
            or record['status'] not in ('PUBLISHED', 'INACTIVE')
            or any(not _uuid(record[key]) for key in ('objectId', 'releaseId', 'updatedBy'))
            or 'publishedBy' in record and not _uuid(record['publishedBy'])
            or type(record['version']) is not int or record['version'] <= 0
            or type(record['countryCode']) is not str or re.fullmatch('[A-Z]{2}', record['countryCode']) is None
            or record['category'] != 'CABLE_LOSS_PROFILE' or not _text(record['presetKey'])
            or type(record['contentSha256']) is not str or re.fullmatch('[a-f0-9]{64}', record['contentSha256']) is None):
        _invalid('CABLE_PROFILE_INVALID')
    body = record['configuration']
    if (type(body) is not dict or set(body) != {'category', 'countryCode', 'presetKey', 'name', 'projectTypes',
            'contractVersion', 'methodVersion', 'sourceRefs', 'parameters'}
            or body['category'] != record['category'] or body['countryCode'] != record['countryCode']
            or body['presetKey'] != record['presetKey'] or not _text(body['name'])
            or body['contractVersion'] != '1.0.0' or body['methodVersion'] != METHOD
            or type(body['projectTypes']) is not list or not body['projectTypes']
            or any(type(v) is not str or v not in ('RESIDENTIAL', 'COMMERCIAL_INDUSTRIAL', 'UTILITY_SCALE') for v in body['projectTypes'])
            or len(set(body['projectTypes'])) != len(body['projectTypes'])
            or type(body['sourceRefs']) is not list or not body['sourceRefs']
            or type(body['parameters']) is not dict or set(body['parameters']) - PARAMETERS):
        _invalid('CABLE_PROFILE_INVALID')
    for source in body['sourceRefs']:
        if (type(source) is not dict or set(source) != {'sourceId', 'sourceTypeCode', 'locator', 'version', 'sha256'}
                or not _uuid(source['sourceId']) or not _text(source['sourceTypeCode']) or not _text(source['locator'])
                or source['version'] is not None and not _text(source['version'])
                or source['sha256'] is not None and (type(source['sha256']) is not str or re.fullmatch('[a-f0-9]{64}', source['sha256']) is None)):
            _invalid('CABLE_PROFILE_INVALID')
    try:
        canonical = json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('utf8')
    except (ValueError, TypeError, UnicodeError, RecursionError):
        _invalid('CABLE_PROFILE_INVALID')
    if hashlib.sha256(canonical).hexdigest() != record['contentSha256']:
        _invalid('CABLE_PROFILE_DIGEST_MISMATCH')
    return body


def calculate_cable_loss(request):
    if (type(request) is not dict or set(request) != {'contractVersion', 'profile', 'overrides'}
            or request['contractVersion'] != '1.0.0' or type(request['overrides']) is not dict
            or set(request['overrides']) - PARAMETERS):
        _invalid()
    body = _profile(request['profile'])
    p = deepcopy(body['parameters'])
    p.update(deepcopy(request['overrides']))
    kind, phase = p.get('currentKind'), p.get('phase')
    if kind not in ('AC', 'DC') or phase not in ('DC', 'SINGLE_PHASE', 'THREE_PHASE_BALANCED'):
        _invalid('CABLE_CIRCUIT_MISMATCH')
    if (kind == 'DC' and (phase != 'DC' or p.get('powerFactor') is not None or p.get('connectionClass') is not None)
            or kind == 'AC' and phase == 'DC'):
        _invalid('CABLE_CIRCUIT_MISMATCH')
    voltage = _number(p, 'operatingVoltageV', positive=True)
    power = _number(p, 'referenceInputKw')
    resistance = _number(p, 'resistanceOhmPerKm')
    length = _number(p, 'oneWayLengthM')
    _number(p, 'sectionMm2', positive=True)
    for key in ('material', 'resistanceBasis'):
        if not _text(p.get(key)):
            _invalid('CABLE_PARAMETER_MISSING' if p.get(key) is None else 'CABLE_PARAMETER_INVALID', key)
    n = p.get('parallelCount')
    if n is None:
        _invalid('CABLE_PARAMETER_MISSING', 'parallelCount')
    if type(n) is not int or n <= 0:
        _invalid('CABLE_PARAMETER_INVALID', 'parallelCount')
    products = p.get('productReferences')
    if type(products) is not list or not products:
        _invalid('CABLE_PARAMETER_MISSING', 'productReferences')
    for product in products:
        if (type(product) is not dict or set(product) != {'productId', 'configurationVersion', 'parameters'}
                or not _text(product['productId']) or not _text(product['configurationVersion'])
                or type(product['parameters']) is not dict
                or any(type(value) not in (str, int, type(None)) for value in product['parameters'].values())):
            _invalid('CABLE_PARAMETER_INVALID', 'productReferences')
    factor = Fraction(1)
    if kind == 'AC':
        factor = _number(p, 'powerFactor', positive=True, maximum=1)
        connection = p.get('connectionClass')
        if connection is None:
            _invalid('CABLE_PARAMETER_MISSING', 'connectionClass')
        if not (connection == 'LOW_VOLTAGE' and voltage < 1000
                or connection == 'KV_10' and voltage == 10000
                or connection == 'KV_35_110' and 35000 <= voltage <= 110000):
            _invalid('CABLE_VOLTAGE_CLASS_MISMATCH')
    mode = p.get('referenceCurrentMode')
    if mode is None:
        _invalid('CABLE_PARAMETER_MISSING', 'referenceCurrentMode')
    if mode not in ('POWER_DERIVED', 'DIRECT'):
        _invalid('CABLE_PARAMETER_INVALID', 'referenceCurrentMode')
    phases = 3 if phase == 'THREE_PHASE_BALANCED' else 1
    derived_squared = (power * 1000) ** 2 / (phases * voltage ** 2 * factor ** 2)
    with localcontext() as context:
        context.prec = 160
        context.rounding = ROUND_HALF_EVEN
        current = (Decimal(derived_squared.numerator) / Decimal(derived_squared.denominator)).sqrt()
        if mode == 'DIRECT' or p.get('referenceCurrentA') is not None:
            explicit = _number(p, 'referenceCurrentA')
            decimal_places = len(p['referenceCurrentA'].partition('.')[2])
            tolerance = Decimal(5).scaleb(-decimal_places - 1)
            if bool(explicit) != bool(power) or abs(Decimal(p['referenceCurrentA']) - current) > tolerance:
                _invalid('CABLE_REFERENCE_CURRENT_MISMATCH')
        squared = explicit ** 2 if mode == 'DIRECT' else derived_squared
        if mode == 'DIRECT':
            current = Decimal(p['referenceCurrentA'])
        current_text = _fraction_text(Fraction(current))
    effective_resistance = resistance * length / (1000 * n) * (1 if phases == 3 else 2)
    loss = phases * squared * effective_resistance / 1000
    if loss > power:
        _invalid('CABLE_LOSS_EXCEEDS_INPUT')
    ratio = loss / power if power else None
    reference = {key: deepcopy(request['profile'][key]) for key in ('objectId', 'releaseId', 'version',
        'countryCode', 'category', 'presetKey', 'contentSha256')}
    return dict(contractVersion='1.0.0', methodVersion=METHOD, profileReference=reference,
        parameters=p, overrides=deepcopy(request['overrides']), referenceInputKw=_fraction_text(power),
        referenceCurrentA=current_text, effectiveResistanceOhm=_fraction_text(effective_resistance),
        lossKw=_fraction_text(loss), outputKw=_fraction_text(power-loss),
        lossRatio=None if ratio is None else _fraction_text(ratio),
        lossRatioExact=None if ratio is None else dict(numerator=str(ratio.numerator), denominator=str(ratio.denominator)),
        quality=[] if power else [dict(level='INFO', code='ZERO_REFERENCE_POWER')])
