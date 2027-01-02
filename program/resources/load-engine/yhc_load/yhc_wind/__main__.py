"""One bounded UTF-8 pure request/result; no persistence, DB or network."""
import json
import sys
from .contract import calculate_preview


def _unique(pairs):
    result={}
    for key,value in pairs:
        if key in result:raise ValueError('WIND_PREVIEW_JSON_INVALID')
        result[key]=value
    return result


def _constant(_):raise ValueError('WIND_PREVIEW_JSON_INVALID')


def main():
    try:
        for stream in (sys.stdin,sys.stdout,sys.stderr):stream.reconfigure(encoding='utf8')
        raw=sys.stdin.read(8*1024*1024+1)
        if len(raw.encode('utf8'))>8*1024*1024:raise ValueError('WIND_PREVIEW_RESOURCE_LIMIT')
        try:value=json.loads(raw,object_pairs_hook=_unique,parse_constant=_constant)
        except (ValueError,UnicodeError,RecursionError):raise ValueError('WIND_PREVIEW_JSON_INVALID') from None
        result=calculate_preview(value)
        output=json.dumps(result,ensure_ascii=False,allow_nan=False,separators=(',',':'))
        if len(output.encode('utf8'))>8*1024*1024:raise ValueError('WIND_PREVIEW_RESOURCE_LIMIT')
        sys.stdout.write(output+'\n');sys.stdout.flush()
        return 0
    except ValueError as error:
        code=str(error)
        if not code.startswith('WIND_') or len(code)>100 or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_' for c in code):
            code='WIND_PREVIEW_INPUT_INVALID'
    except (TypeError,KeyError,ArithmeticError,RecursionError):code='WIND_PREVIEW_INPUT_INVALID'
    except (OSError,UnicodeError):code='WIND_PREVIEW_IO_FAILED'
    try:sys.stderr.write(code+'\n');sys.stderr.flush()
    except (OSError,ValueError):pass
    return 2


if __name__=='__main__':raise SystemExit(main())
