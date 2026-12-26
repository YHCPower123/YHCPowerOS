"""One UTF-8 saved-meter JSON request in, one result out; no persistent process."""
import json
import sys
from decimal import Decimal

from .core import MinimumInputBoundaryError, simulate_saved_state, simulate, schedule_statistics
from .monthly import apply_monthly_multipliers, apply_monthly_offsets, configuration_percentages


def close_failed_stream(name: str) -> None:
    try:
        getattr(sys, name).close()
    except (OSError, ValueError):
        pass
    # Prevent a second flush at interpreter shutdown after the OS pipe failed.
    setattr(sys, name, None)


def fail(code: str, exit_code: int = 2) -> int:
    try:
        sys.stderr.write(code.replace('\r', ' ').replace('\n', ' ')[:200] + '\n')
        sys.stderr.flush()
    except (OSError, ValueError):
        close_failed_stream('stderr')
    return exit_code


def reject_constant(value: str):
    raise ValueError('nonfinite JSON number')


def main() -> int:
    try:
        sys.stdin.reconfigure(encoding='utf-8')
        sys.stdout.reconfigure(encoding='utf-8')
        sys.stderr.reconfigure(encoding='utf-8')
    except (OSError, ValueError):
        close_failed_stream('stdout')
        return fail('LOAD_IO_FAILED', 1)
    try:
        saved_state = json.load(sys.stdin, parse_float=Decimal, parse_constant=reject_constant)
    except OSError:
        return fail('LOAD_IO_FAILED', 1)
    except (ValueError, UnicodeError, RecursionError):
        return fail('LOAD_INPUT_JSON_INVALID')
    try:
        if isinstance(saved_state, dict) and saved_state.get('operation') in ('CAPTURE_CONFIGURATION_PERCENTAGES','COMPOSE_CONFIGURATION_PERCENTAGES'):
            result = configuration_percentages(saved_state)
        elif isinstance(saved_state, dict) and saved_state.get('operation') == 'SCHEDULE_STATISTICS':
            if set(saved_state) != {'operation','parameters'} or not isinstance(saved_state['parameters'],dict):
                raise MinimumInputBoundaryError('LOAD_PARAMETERS_INVALID')
            result={'operation':'SCHEDULE_STATISTICS','result':schedule_statistics(saved_state['parameters'])}
        elif isinstance(saved_state, dict) and saved_state.get('operation') == 'CONFIGURATION_PREVIEW':
            if set(saved_state) != {'operation','parameters'} or not isinstance(saved_state['parameters'],dict):
                raise MinimumInputBoundaryError('LOAD_PARAMETERS_INVALID')
            result={'operation':'CONFIGURATION_PREVIEW','result':simulate(saved_state['parameters'],classify_tou=False)}
        elif isinstance(saved_state, dict) and saved_state.get('operation') == 'COMPOSE_MONTHLY_OFFSETS':
            if (set(saved_state) != {'operation', 'baseRatiosPercent', 'fixedOffsetsPercent'}
                    or any(not isinstance(values, list) or any(not isinstance(v, str) for v in values)
                           for values in (saved_state['baseRatiosPercent'], saved_state['fixedOffsetsPercent']))):
                raise MinimumInputBoundaryError('LOAD_MONTHLY_PROFILE_INVALID')
            effective = apply_monthly_offsets(saved_state['baseRatiosPercent'], saved_state['fixedOffsetsPercent'])
            result = {**saved_state, 'effectiveRatiosPercent': [format(v, 'f') for v in effective]}
        elif isinstance(saved_state, dict) and 'operation' in saved_state:
            if (set(saved_state) != {'operation', 'baseRatiosPercent', 'fixedMultipliers'}
                    or saved_state['operation'] != 'COMPOSE_MONTHLY_WEIGHTS'
                    or any(not isinstance(values, list) or any(not isinstance(v, str) for v in values)
                           for values in (saved_state['baseRatiosPercent'], saved_state['fixedMultipliers']))):
                raise MinimumInputBoundaryError('LOAD_MONTHLY_PROFILE_INVALID')
            effective = apply_monthly_multipliers(saved_state['baseRatiosPercent'], saved_state['fixedMultipliers'])
            result = {**saved_state, 'effectiveRatiosPercent': [format(v, 'f') for v in effective]}
        else:
            result = simulate_saved_state(saved_state)
        output = json.dumps(result, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    except MinimumInputBoundaryError as error:
        return fail(str(error))
    except (ValueError, TypeError, KeyError, ArithmeticError):
        return fail('LOAD_PARAMETERS_INVALID')
    except Exception:
        return fail('LOAD_CALCULATION_FAILED', 1)
    try:
        sys.stdout.write(output + '\n')
        sys.stdout.flush()
    except (OSError, ValueError):
        close_failed_stream('stdout')
        return fail('LOAD_IO_FAILED', 1)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
