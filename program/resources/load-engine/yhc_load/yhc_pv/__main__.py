"""One bounded UTF-8 pure PV request/result. No DB, network or LOAD identity."""
import json
import sys

from .contract import calculate_preview


def invalid_constant(_):
    raise ValueError('PV_PREVIEW_JSON_INVALID')


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('PV_PREVIEW_JSON_INVALID')
        result[key] = value
    return result


def main():
    try:
        sys.stdin.reconfigure(encoding='utf-8')
        sys.stdout.reconfigure(encoding='utf-8')
        sys.stderr.reconfigure(encoding='utf-8')
        text = sys.stdin.read(8*1024*1024+1)
        if len(text.encode('utf-8')) > 8*1024*1024:
            raise ValueError('PV_PREVIEW_RESOURCE_LIMIT')
        try:
            value = json.loads(text, parse_constant=invalid_constant, object_pairs_hook=unique_object)
        except (ValueError, UnicodeError, RecursionError):
            raise ValueError('PV_PREVIEW_JSON_INVALID') from None
        result = calculate_preview(value)
        output = json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
        if len(output.encode('utf-8')) > 8*1024*1024:
            raise ValueError('PV_PREVIEW_RESOURCE_LIMIT')
        sys.stdout.write(output+'\n')
        sys.stdout.flush()
        return 0
    except ValueError as error:
        code = str(error)
        if not code.startswith('PV_') or len(code) > 100 or not all(c.isupper() or c == '_' for c in code):
            code = 'PV_PREVIEW_INPUT_INVALID'
    except (TypeError, KeyError, ArithmeticError, RecursionError):
        code = 'PV_PREVIEW_INPUT_INVALID'
    except (OSError, UnicodeError):
        code = 'PV_PREVIEW_IO_FAILED'
    try:
        sys.stderr.write(code+'\n')
        sys.stderr.flush()
    except (OSError, ValueError):
        pass
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
