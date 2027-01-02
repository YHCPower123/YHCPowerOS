"""Internal exact sizing values; runtime/publication identities stay upstream."""
from dataclasses import dataclass
from fractions import Fraction

@dataclass(frozen=True)
class PvTier:
    kind: str
    status: str
    consumption_target: Fraction | None
    capacity_kw: Fraction | None
    module_count: int | None
    installed_capacity_kw: Fraction | None
    actual_consumption_ratio: Fraction | None


def preview_object(value, names, code='PV_PREVIEW_INPUT_INVALID'):
    if type(value) is not dict or set(value) != set(names):
        raise ValueError(code)
    return value


def preview_decimal(value, code='PV_PREVIEW_EQUIPMENT_INVALID', *, positive=False):
    import re
    if type(value) is not str or not re.fullmatch(r'(0|[1-9][0-9]{0,63})(\.[0-9]{1,24})?', value):
        raise ValueError(code)
    exact = Fraction(value)
    if positive and exact <= 0:
        raise ValueError(code)
    return exact


def calculate_preview(request):
    """One Internal explicit-parameter preview; no catalog/provider access.

    Transport/candidate budgets are engineering limits, not business policy.
    The capacity domain is supplied explicitly by the Application consumer;
    The five consumption rows are capped by the approved whole-module area
    domain; the transformer reference is not clipped to it.
    """
    from datetime import datetime
    from math import isfinite
    from .core import PvInverter, PvEquivalentDcLine, PvAcLine, calculate_pv_first_year, equivalent_dc_strings
    from .solar import calculate_poa_series

    generation = type(request) is dict and request.get('operation')=='PV_FIRST_YEAR_GENERATION'
    value = preview_object(request, ('schemaVersion', 'operation', 'period', 'loadAlgorithmVersion',
                                    'timestamps', 'loadKwh', 'radiation', 'equipment',
                                    'installedCapacityKw' if generation else 'limits'))
    if type(value['schemaVersion']) is not int or value['schemaVersion'] != 1 or value['operation'] not in ('PV_SCENE_PREVIEW','PV_FIRST_YEAR_GENERATION'):
        raise ValueError('PV_PREVIEW_INPUT_INVALID')
    period = preview_object(value['period'], ('start', 'endExclusive'), 'PV_PREVIEW_PERIOD_INVALID')
    try:
        start, end = (datetime.strptime(period[k], '%Y-%m-%d') for k in ('start', 'endExclusive'))
    except (ValueError, TypeError):
        raise ValueError('PV_PREVIEW_PERIOD_INVALID') from None
    if (start.day != 1 or end.day != 1 or start.year >= 9999 or
            end != datetime(start.year+1, start.month, 1) or
            period['start'] != start.strftime('%Y-%m-%d') or period['endExclusive'] != end.strftime('%Y-%m-%d')):
        raise ValueError('PV_PREVIEW_PERIOD_INVALID')
    if value['loadAlgorithmVersion'] != '5.0.0' or type(value['loadKwh']) is not list or len(value['loadKwh']) != 8760:
        raise ValueError('PV_PREVIEW_LOAD_INVALID')
    load = tuple(preview_decimal(v, 'PV_PREVIEW_LOAD_INVALID') for v in value['loadKwh'])
    if type(value['timestamps']) is not list or len(value['timestamps']) != 8760:
        raise ValueError('PV_SOLAR_TIME_AXIS_INVALID')
    try:
        timestamps = tuple(datetime.strptime(v, '%Y-%m-%dT%H:%M:%S') for v in value['timestamps'])
    except (ValueError, TypeError):
        raise ValueError('PV_SOLAR_TIME_AXIS_INVALID') from None
    if timestamps[0] != start or any(raw != stamp.isoformat(timespec='seconds')
                                          for raw, stamp in zip(value['timestamps'], timestamps)):
        raise ValueError('PV_SOLAR_TIME_AXIS_INVALID')
    radiation = preview_object(value['radiation'], ('timeStandard', 'utcOffsetHours', 'unit',
                          'latitudeDeg', 'longitudeDeg', 'ghi', 'dni', 'dhi'), 'PV_PREVIEW_RADIATION_INVALID')
    if radiation['timeStandard'] != 'BJT' or type(radiation['utcOffsetHours']) is not int or radiation['utcOffsetHours'] != 8 or radiation['unit'] != 'W/m2':
        raise ValueError('PV_PREVIEW_RADIATION_INVALID')
    for name in ('ghi', 'dni', 'dhi'):
        vector = radiation[name]
        if type(vector) is not list or len(vector) != 8760:
            raise ValueError('PV_PREVIEW_RADIATION_INVALID')
        if any(v is None for v in vector):
            raise ValueError('PV_PREVIEW_RADIATION_INCOMPLETE')
        if any(type(v) not in (int, float) or not isfinite(v) for v in vector):
            raise ValueError('PV_PREVIEW_RADIATION_INVALID')
    if not generation:
        return calculate_tier_preview(value, timestamps, load, radiation)
    equipment = preview_object(value['equipment'], ('modulePowerKw', 'moduleAreaM2', 'moduleVmpV',
                'inverter', 'dcEquivalent', 'acLine', 'tiltDeg', 'azimuthDeg', 'groundAlbedo',
                'systemEfficiency', 'firstYearLid', 'dcAcRatio', 'referenceIrradianceKwPerM2',
                'areaUtilizationRatio', 'projectionFactor'), 'PV_PREVIEW_EQUIPMENT_INVALID')
    inverter = preview_object(equipment['inverter'], ('ratedAcKw', 'maximumAcKw'), 'PV_PREVIEW_EQUIPMENT_INVALID')
    dc = preview_object(equipment['dcEquivalent'], ('modulesPerString', 'oneWayLengthM', 'resistanceOhmPerKm'), 'PV_PREVIEW_EQUIPMENT_INVALID')
    ac = preview_object(equipment['acLine'], ('configuration', 'voltageV', 'powerFactor', 'equivalentResistanceOhm'), 'PV_PREVIEW_EQUIPMENT_INVALID')
    physical = {k: preview_decimal(equipment[k]) for k in (
        'modulePowerKw', 'moduleAreaM2', 'moduleVmpV', 'tiltDeg', 'azimuthDeg', 'groundAlbedo',
        'systemEfficiency', 'firstYearLid', 'dcAcRatio', 'referenceIrradianceKwPerM2', 'areaUtilizationRatio', 'projectionFactor')}
    if type(dc['modulesPerString']) is not int or dc['modulesPerString'] <= 0:
        raise ValueError('PV_PREVIEW_EQUIPMENT_INVALID')
    solar = calculate_poa_series(timestamps=timestamps,
        ghi=tuple(radiation['ghi']), dni=tuple(radiation['dni']), dhi=tuple(radiation['dhi']),
        latitude_deg=radiation['latitudeDeg'], longitude_deg=radiation['longitudeDeg'], utc_offset_hours=8,
        tilt_deg=float(physical['tiltDeg']), azimuth_deg=float(physical['azimuthDeg']),
        albedo=float(physical['groundAlbedo']), unit=radiation['unit'])
    if any(h.total_kwh_per_m2 is None or h.total_kwh_per_m2 < 0 for h in solar.hours):
        raise ValueError('PV_PREVIEW_GENERATION_INPUT_INVALID')
    if generation:
        capacity=preview_decimal(value['installedCapacityKw'],'PV_GENERATION_CAPACITY_INVALID',positive=True)
        if physical['modulePowerKw']<=0 or (capacity/physical['modulePowerKw']).denominator!=1:
            raise ValueError('PV_GENERATION_CAPACITY_INVALID')
        branches=equivalent_dc_strings(module_count=(capacity/physical['modulePowerKw']).numerator,
            modules_per_string=dc['modulesPerString'],module_vmp_v=physical['moduleVmpV'],
            one_way_length_m=preview_decimal(dc['oneWayLengthM']),resistance_ohm_per_km=preview_decimal(dc['resistanceOhmPerKm']))
        result=calculate_pv_first_year(installed_capacity_kw=capacity,
            poa_kwh_per_m2=tuple(Fraction(str(h.total_kwh_per_m2)) for h in solar.hours),
            reference_irradiance_kw_per_m2=physical['referenceIrradianceKwPerM2'],
            system_efficiency=physical['systemEfficiency'],first_year_lid=physical['firstYearLid'],
            dc_ac_ratio=physical['dcAcRatio'],inverter=PvInverter(preview_decimal(inverter['ratedAcKw']),
                None if inverter['maximumAcKw'] is None else preview_decimal(inverter['maximumAcKw'])),
            dc_branches=branches,ac_line=PvAcLine(ac['configuration'],preview_decimal(ac['voltageV']),
                preview_decimal(ac['powerFactor']),preview_decimal(ac['equivalentResistanceOhm'])))
        # Named energy exit for the next model, not hourly inventory rounding.
        # Reuses the actual POA/DC/inverter/AC/LID chain, never summary tiers.
        return dict(schemaVersion=1,operation='PV_FIRST_YEAR_GENERATION',methodVersion=solar.method_version,
            period=dict(period),timestamps=list(value['timestamps']),loadAlgorithmVersion=value['loadAlgorithmVersion'],
            installedCapacityKw=preview_text(capacity,24),
            generationKwh=[preview_text(hour.first_year_generation_kwh,2) for hour in result.hours],
            annualFirstYearGenerationKwh=preview_text(result.annual_first_year_generation_kwh,2))


def calculate_tier_preview(value, timestamps, load, radiation):
    """Tier-only entry; formal first-year generation above stays unchanged."""
    from .solar import calculate_poa_series
    from .tiers import calculate_total_efficiency_tiers
    equipment=preview_object(value['equipment'],('modulePowerKw','moduleAreaM2','tiltDeg',
        'azimuthDeg','groundAlbedo','referenceIrradianceKwPerM2','areaUtilizationRatio',
        'projectionFactor','totalEfficiencyRatio'),'PV_PREVIEW_EQUIPMENT_INVALID')
    physical={key:preview_decimal(raw) for key,raw in equipment.items()}
    limits=preview_object(value['limits'],('availableAreaM2','transformerLimitKw',
        'capacityQuantumKw'),'PV_PREVIEW_LIMITS_INVALID')
    area=preview_decimal(limits['availableAreaM2'],'PV_PREVIEW_LIMITS_INVALID')
    transformer=preview_decimal(limits['transformerLimitKw'],'PV_PREVIEW_LIMITS_INVALID')
    quantum=preview_decimal(limits['capacityQuantumKw'],'PV_PREVIEW_LIMITS_INVALID',positive=True)
    if (physical['modulePowerKw']<=0 or physical['moduleAreaM2']<=0
            or physical['referenceIrradianceKwPerM2']<=0 or not 0<physical['totalEfficiencyRatio']<=1
            or not 0<physical['areaUtilizationRatio']<=1 or physical['projectionFactor']<=0
            or physical['tiltDeg']>180 or physical['azimuthDeg']>360 or physical['groundAlbedo']>1):
        raise ValueError('PV_PREVIEW_EQUIPMENT_INVALID')
    if (quantum/physical['modulePowerKw']).denominator!=1:raise ValueError('PV_EQUIVALENT_DOMAIN_INVALID')
    solar=calculate_poa_series(timestamps=timestamps,
        ghi=tuple(radiation['ghi']),dni=tuple(radiation['dni']),dhi=tuple(radiation['dhi']),
        latitude_deg=radiation['latitudeDeg'],longitude_deg=radiation['longitudeDeg'],utc_offset_hours=8,
        tilt_deg=float(physical['tiltDeg']),azimuth_deg=float(physical['azimuthDeg']),
        albedo=float(physical['groundAlbedo']),unit=radiation['unit'])
    if any(h.total_kwh_per_m2 is None or h.total_kwh_per_m2<0 for h in solar.hours):
        raise ValueError('PV_PREVIEW_GENERATION_INPUT_INVALID')
    rows,generation=calculate_total_efficiency_tiers(load_kwh=load,
        poa_kwh_per_m2=tuple(Fraction(str(h.total_kwh_per_m2)) for h in solar.hours),
        reference_irradiance_kw_per_m2=physical['referenceIrradianceKwPerM2'],
        total_efficiency_ratio=physical['totalEfficiencyRatio'],module_power_kw=physical['modulePowerKw'],
        module_area_m2=physical['moduleAreaM2'],area_utilization=physical['areaUtilizationRatio'],
        projection_factor=physical['projectionFactor'],available_area_m2=area,transformer_limit_kw=transformer,
        capacity_quantum_kw=quantum)
    result=[]
    for row,series in zip(rows,generation):
        required=None if row.module_count is None else row.module_count*physical['moduleAreaM2']*physical['projectionFactor']/physical['areaUtilizationRatio']
        result.append(dict(kind=row.kind,status=row.status,consumptionTarget=preview_text(row.consumption_target,4),
            capacityKw=preview_text(row.capacity_kw,2),moduleCount=row.module_count,
            installedCapacityKw=preview_text(row.installed_capacity_kw,2),actualConsumptionRatio=preview_text(row.actual_consumption_ratio,4),
            requiredAreaM2=preview_text(required,2),fitsAvailableArea=None if required is None else required<=area,
            generationKwh=None if series is None else [preview_text(hour,2) for hour in series]))
    return dict(schemaVersion=1,operation='PV_SCENE_PREVIEW',methodVersion=solar.method_version,
        tierMethodVersion='PV_TOTAL_EFFICIENCY_TIERS_V1',totalEfficiencyRatio=equipment['totalEfficiencyRatio'],
        period=dict(value['period']),loadAlgorithmVersion=value['loadAlgorithmVersion'],
        timestamps=list(value['timestamps']),loadKwh=list(value['loadKwh']),tiers=result)


def preview_text(value, places):
    """Display projection after exact comparison, never an input to sizing."""
    if value is None:
        return None
    factor = 10**places
    scaled = value*factor
    integer, remainder = divmod(scaled.numerator, scaled.denominator)
    integer += 2*remainder >= scaled.denominator
    whole, fraction = divmod(integer, factor)
    return str(whole) if not fraction else f'{whole}.{fraction:0{places}d}'.rstrip('0')
