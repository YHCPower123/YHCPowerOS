"""Private read-only budget assembly; owner APIs, not a new catalog truth."""
import asyncio
from copy import deepcopy
from hashlib import sha256
import json
import re

from .preview import (_invalid, _period_axis, _quantity, _text, _SCALE,
                      assemble_scene_hourly_inputs, read_scene_tariff_prices,
                      scene_source_period, map_scene_load_to_period, map_scene_hourly_values)

OPERATION = 'STORAGE_WINDOW_BUDGET_ESTIMATE'


async def read_estimate_spot_prices(catalog, country, period, selection):
    """Keep each original hour's band; read its original business-month mean."""
    pinned = deepcopy(selection)
    stamps = [hour.isoformat(timespec='seconds') for hour in _period_axis(period)]
    months = list(dict.fromkeys(stamp[:7] for stamp in stamps))
    code = 'SCENE_PREVIEW_STORAGE_SPOT_SELECTION_INVALID'
    if (country not in ('CN', 'VN') or type(pinned) is not dict or set(pinned) !=
            {'regionObjectId', 'nodeId', 'scopeType', 'ownerOemId', 'releaseIds'}
            or any(type(pinned[key]) is not str or not pinned[key].strip() for key in ('regionObjectId', 'nodeId'))
            or pinned['scopeType'] not in ('GLOBAL', 'OEM') or type(pinned['releaseIds']) is not dict
            or set(pinned['releaseIds']) != set(months)
            or any(type(value) is not str or not value.strip() for value in pinned['releaseIds'].values())
            or (pinned['scopeType'] == 'GLOBAL' and pinned['ownerOemId'] is not None)
            or (pinned['scopeType'] == 'OEM' and (type(pinned['ownerOemId']) is not str or not pinned['ownerOemId'].strip()))):
        _invalid(code)
    rows = await asyncio.gather(*(catalog.select_spot_month(country_code=country,
        region_object_id=pinned['regionObjectId'], business_month=month, node_id=pinned['nodeId'],
        scope_type=pinned['scopeType'], owner_oem_id=pinned['ownerOemId']) for month in months))
    prices = {}
    for month, row in zip(months, rows):
        if type(row) is not dict or row.get('businessMonth') != month:
            _invalid(code)
        record = row.get('record')
        if row.get('status') != 'RESOLVED' or type(record) is not dict:
            _invalid('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED')
        release, data = record.get('release', {}), record.get('data', {})
        if (release.get('status') != 'PUBLISHED' or release.get('releaseId') != pinned['releaseIds'][month]
                or release.get('scopeType') != pinned['scopeType'] or release.get('ownerOemId') != pinned['ownerOemId']
                or data.get('countryCode') != country or data.get('nodeId') != pinned['nodeId']
                or data.get('regionObjectId') != pinned['regionObjectId'] or data.get('billingPeriod') != month
                or data.get('energyUnit') != 'CNY/kWh' or type(data.get('hourly')) is not list):
            _invalid(code)
        summary = data.get('summary')
        if type(summary) is not dict or summary.get('yearMonth') != month or type(summary.get('bands')) is not list:
            _invalid(code)
        bands = {}
        for band in summary['bands']:
            if type(band) is not dict or type(band.get('band')) is not int or not 1 <= band['band'] <= 5 or band['band'] in bands:
                _invalid(code)
            value = band.get('averagePriceCnyPerKwh')
            if value is not None:
                if type(value) is not str:
                    _invalid(code)
                _quantity(value[1:] if value.startswith('-') else value)
            bands[band['band']] = value
        if set(bands) != set(range(1, 6)):
            _invalid(code)
        for hour in data['hourly']:
            if (type(hour) is not dict or type(hour.get('timestamp')) is not str
                    or re.fullmatch(r'\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):00:00', hour['timestamp']) is None
                    or hour['timestamp'][:7] != month or hour.get('durationMinutes') != 60
                    or hour['timestamp'] in prices):
                _invalid(code)
            band = hour.get('band')
            if (type(band) is not int or not 1 <= band <= 5 or bands[band] is None
                    or hour.get('priceCnyPerKwh') is None):
                _invalid('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED')
            raw_price = hour['priceCnyPerKwh']
            if type(raw_price) is not str:
                _invalid(code)
            _quantity(raw_price[1:] if raw_price.startswith('-') else raw_price)
            prices[hour['timestamp']] = bands[band]
    if any(stamp not in prices for stamp in stamps):
        _invalid('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED')
    return {'timestamps': stamps, 'priceCnyPerKwh': [prices[stamp] for stamp in stamps],
            'releaseIds': deepcopy(pinned['releaseIds'])}


async def read_estimate_equipment(products, country, selection, overrides, physics):
    chosen, changes, p = deepcopy((selection, overrides, physics))
    code = 'SCENE_PREVIEW_STORAGE_INPUT_INVALID'
    fields = ('ratedEnergyKwh', 'ratedChargePowerKw', 'ratedDischargePowerKw')
    if (country not in ('CN', 'VN') or type(chosen) is not dict or set(chosen) != {'productId', 'configurationVersion'}
            or any(type(value) is not str or not value.strip() or value != value.strip() for value in chosen.values())
            or type(changes) is not dict or set(changes) != set(fields)
            or type(p) is not dict or set(p) != {'minSoc', 'maxSoc', 'initialSoc', 'soh', 'chargeEfficiency', 'dischargeEfficiency'}):
        _invalid(code)
    row = await products.current(chosen['productId'])
    if (row.get('productId') != chosen['productId'] or row.get('configurationVersion') != chosen['configurationVersion']
            or row.get('status') != 'PUBLISHED' or row.get('ownership') != 'PLATFORM'
            or row.get('draft', {}).get('category') != 'STORAGE'
            or row.get('draft', {}).get('parameters', {}).get('kind') != 'STORAGE'):
        _invalid('SCENE_PRODUCT_NOT_CURRENT')
    product = dict(chosen)
    for key in fields:
        # Null means the exact selected fact, never PCS/continuous/output power.
        value = row['draft']['parameters'].get(key) if changes[key] is None else changes[key]
        product[key] = _text(_quantity(value, True))
    numbers = {key: _quantity(value) for key, value in p.items()}
    if not (0 <= numbers['minSoc'] <= numbers['initialSoc'] <= numbers['maxSoc'] <= _SCALE
            and 0 < numbers['soh'] <= _SCALE and 0 < numbers['chargeEfficiency'] <= _SCALE
            and 0 < numbers['dischargeEfficiency'] <= _SCALE):
        _invalid(code)
    return {'product': product, 'physics': {key: _text(value) for key, value in numbers.items()}}


async def preview_scene_storage_estimate(products, methods, professional, catalog, country, scene_id, inputs):
    pinned = deepcopy(inputs)
    code = 'SCENE_PREVIEW_STORAGE_INPUT_INVALID'
    if (type(pinned) is not dict or set(pinned)-{'future'} != {'operation', 'period', 'loadPreview', 'selection',
            'equipmentOverrides', 'physics', 'transformer', 'prices', 'minimumSpread', 'dischargeLoadReserveKw'}
            or pinned['operation'] != OPERATION):
        _invalid(code)
    reference = await methods.reference(scene_id)
    if reference.get('modelCode') != 'STORAGE':
        _invalid('SCENE_METHOD_MODEL_MISMATCH')
    future=pinned.get('future')
    source_period=scene_source_period(pinned['period'],future)
    load=map_scene_load_to_period(pinned['loadPreview'],source_period,pinned['period']) if future is not None else pinned['loadPreview']
    hourly = assemble_scene_hourly_inputs(load, pinned['period'], pinned['transformer'])
    equipment = await read_estimate_equipment(products, country, pinned['selection'], pinned['equipmentOverrides'], pinned['physics'])
    selection = pinned['prices']
    if type(selection) is not dict or set(selection) != {'kind', 'selection'}:
        _invalid(code)
    if selection['kind'] == 'TARIFF':
        prices = await read_scene_tariff_prices(catalog, country, hourly['period'], selection['selection'],future)
    elif selection['kind'] == 'SPOT':
        prices = await read_estimate_spot_prices(catalog, country, source_period, selection['selection'])
        if future is not None:
            prices['priceCnyPerKwh']=map_scene_hourly_values(source_period,hourly['period'],prices['priceCnyPerKwh'])
            prices['timestamps']=hourly['timestamps']
    else:
        _invalid(code)
    if prices['timestamps'] != hourly['timestamps'] or any(value is None for value in prices['priceCnyPerKwh']):
        _invalid('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED')
    minimum_spread = _text(_quantity(pinned['minimumSpread']))
    discharge_reserve = _text(_quantity(pinned['dischargeLoadReserveKw']))
    identity_selection={**selection,'future':future} if future is not None else selection
    identity = sha256(json.dumps({'country': country, 'selection': identity_selection, 'releases': prices['releaseIds']},
        sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()
    request = {'schemaVersion': 1, 'operation': OPERATION, 'loadAlgorithmVersion': hourly['loadAlgorithmVersion'],
        'period': hourly['period'], 'timestamps': hourly['timestamps'], 'loadKwh': hourly['loadKwh'],
        'gridChargeHeadroomKwh': hourly['gridChargeHeadroomKwh'], **equipment,
        'minimumSpread': minimum_spread, 'dischargeLoadReserveKw': discharge_reserve,
        'regionalPriceInput': {'kind': selection['kind'], 'sourceIdentity': identity,
                              'priceCnyPerKwh': prices['priceCnyPerKwh']}}
    return await professional.storage_estimate(request)
