"""One local import process: stdin JSON -> stdout JSON; no network or storage.

Native owns path/size checks, persistence and the bundled Python identity. This
worker imports only its sibling byte-identical pure stdlib modules.
"""
from __future__ import annotations

import base64
import json
from pathlib import Path
import sys
from datetime import date, datetime, timedelta
from decimal import localcontext

# Isolated Python (-I) omits the script directory. Add only this verified bundle.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from spot_banding import derive_spot_price_bands, exact_price  # noqa: E402
from spot_xlsx import MAX_FILE_BYTES, SpotFileError, read_spot_xlsx  # noqa: E402


def project_preview(blob, unit, period):
    """Project-owned normalization; the original five-band arithmetic is reused."""
    if unit not in ('CNY_PER_KWH', 'CNY_PER_MWH') or not isinstance(period, dict) or set(period) != {'start', 'endExclusive'}:
        raise ValueError('INVALID_PROJECT_PRICE_INPUT')
    start, end = date.fromisoformat(period['start']), date.fromisoformat(period['endExclusive'])
    if start.day != 1 or end != start.replace(year=start.year+1):
        raise ValueError('INVALID_PROJECT_PRICE_PERIOD')
    imported = read_spot_xlsx(blob)
    source = imported['series'][0]['hourly']; selected = {}; dropped = 0
    with localcontext() as context:
        context.prec = 160
        for row in source:
            stamp = row['timestamp']
            if not start.isoformat()+'T00:00:00' <= stamp < end.isoformat()+'T00:00:00':
                raise ValueError('PROJECT_PRICE_OUTSIDE_PERIOD')
            if stamp[5:10] == '02-29':
                dropped += 1
                continue
            raw = row.get('sourcePriceText')
            value = None if row['priceCnyPerKwh'] is None else exact_price(raw if raw is not None else row['priceCnyPerKwh'])
            if value is not None and unit == 'CNY_PER_MWH':
                value /= 1000
            selected[stamp] = {'timestamp':stamp, 'priceCnyPerKwh':None if value is None else str(value)}
    if not selected:
        raise ValueError('NO_PROJECT_PRICE_ROWS')
    hours = []; hour = datetime.combine(start, datetime.min.time()); stop = datetime.combine(end, datetime.min.time())
    while hour < stop:
        stamp = hour.isoformat()
        if stamp[5:10] != '02-29':
            hours.append(selected.get(stamp, {'timestamp':stamp, 'priceCnyPerKwh':None}))
        hour += timedelta(hours=1)
    if len(hours) != 8760:
        raise ValueError('INVALID_PROJECT_PRICE_AXIS')
    derived = derive_spot_price_bands(hours)
    return {'sourceSha256': imported['sourceSha256'], 'policyVersion':derived['policyVersion'], 'rounding':derived['rounding'],
            'hourly':[row for day in derived['daily'] for row in day['assignments']], 'monthly':derived['monthly'],
            'sourceRows':len(selected), 'droppedLeapRows':dropped, 'period':period, 'inputUnit':unit}

def main() -> int:
    try:
        content = sys.stdin.buffer.read(MAX_FILE_BYTES * 4 // 3 + 4097)
        if len(content) > MAX_FILE_BYTES * 4 // 3 + 4096:
            raise SpotFileError("INVALID_FILE_SIZE")
        request = json.loads(content)
        if not isinstance(request, dict) or set(request) not in ({"fileBase64"}, {"fileBase64","unit","period"}) or not isinstance(request["fileBase64"], str):
            raise SpotFileError("INVALID_REQUEST")
        blob = base64.b64decode(request["fileBase64"], validate=True)
        if 'unit' in request:
            result = project_preview(blob, request['unit'], request['period'])
            sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
            return 0
        imported = read_spot_xlsx(blob)
        hourly = imported["series"][0]["hourly"]
        derived = derive_spot_price_bands(hourly)
        result = {"sourceSha256": imported["sourceSha256"], "policyVersion": derived["policyVersion"],
                  "rounding": derived["rounding"],
                  "hourly": [row for day in derived['daily'] for row in day['assignments']],
                  "monthly": derived["monthly"]}
        sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
        return 0
    except (SpotFileError, ValueError, KeyError, TypeError) as error:
        result = {"error": {"code": getattr(error, "code", "INVALID_IMPORT"),
                            "row": getattr(error, "row", 0), "column": getattr(error, "column", 0)}}
        sys.stdout.buffer.write(json.dumps(result).encode("utf-8"))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
