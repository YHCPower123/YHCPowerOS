"""Hours that the weather itself gives: the base that a reference value is compared with.

First year of a south-facing plant at its reference tilt, 82 % efficiency, without 29 February.
A province or city uses the county where its government sits, as projects do.
"""
from decimal import Decimal
from math import fsum

from .reference_tilt import METHOD as TILT_METHOD

EFFICIENCY = '0.82'


def source_row(rows, identity, seats):
    """The county row whose weather stands for this region."""
    row = rows.get(identity)
    return rows.get(seats.get(identity), row) if row and row['level'] != 'COUNTY' else row


def source_artifact(row):
    return row['artifactSha256'] if row['level'] == 'COUNTY' else (row.get('pvReferenceTilt') or {}).get('sourceArtifactSha256')


def computable(row):
    tilt = row.get('pvReferenceTilt') or {}
    return bool(row['level'] == 'COUNTY' and row.get('coordinates') and row['year'] == 2024
                and tilt.get('status') == 'AVAILABLE' and tilt.get('methodVersion') == TILT_METHOD)


def resource_baseline(row, annual):
    """The same facts, under the same names, as the baselines that were published with the weather."""
    from yhc_load.yhc_pv import solar
    if not computable(row) or (annual.location_key, annual.year) != (row['regionObjectId'], row['year']):
        raise ValueError('WEATHER_REFERENCE_BASELINE_MISSING')
    tilt, (latitude, longitude) = row['pvReferenceTilt'], row['coordinates']
    # A missing hour counts as no radiation; the observations themselves stay unchanged.
    vectors = [[0. if value is None else value for value in annual.values[field]] for field in ('ghi_w_m2', 'dni_w_m2', 'dhi_w_m2')]
    total = fsum(solar.transpose_hour(hour, latitude_deg=latitude, longitude_deg=longitude, utc_offset_hours=8,
                                      tilt_deg=float(tilt['tiltDeg']), azimuth_deg=180, albedo=float(tilt['albedo']),
                                      ghi=ghi, dni=dni, dhi=dhi, unit='W/m2').total_kwh_per_m2
                 for hour, ghi, dni, dhi in zip(annual.hours, *vectors) if (hour.month, hour.day) != (2, 29))
    return dict(generationHours=format(Decimal(str(total)) * Decimal(EFFICIENCY), 'f'), efficiencyRatio=EFFICIENCY, tiltDeg=tilt['tiltDeg'],
                azimuthDeg='180', groundAlbedoRatio=tilt['albedo'], coordinates=list(row['coordinates']), hourCount=8760,
                includesFirstYearLid=True, mappingRule='DROP_FEB29_NO_ENERGY_REDISTRIBUTION', missingRule='INTERNAL_ZERO_KEEP_RAW',
                referenceYear=row['year'], timeStandard='BJT', solarSourceSha256=tilt['solarSourceSha256'],
                sourceArtifactSha256=row['artifactSha256'], sourceResourceVersion=row['resourceVersion'])
