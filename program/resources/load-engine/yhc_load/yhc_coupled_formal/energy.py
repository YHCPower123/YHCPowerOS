"""Exact shared-bus allocation primitives, independent of settlement prices."""
from fractions import Fraction as F
if __package__ == 'yhc_coupled_formal':
    from yhc_storage.dispatch import allocate_renewable_supply
else:
    from ..yhc_storage.dispatch import allocate_renewable_supply

def take_renewables(sources,demand,allocation,limits):
    """Use existing continuous D1 allocation; commit only a validated result.

    Callers supply already prepared available energy and explicit demand. This
    step never turns a raw renewable amount into an eligible storage price path.
    """
    if type(sources) is not dict or set(sources)!={'WIND','PV'}:raise ValueError('COUPLED_SOURCE_INVALID')
    result=allocate_renewable_supply(demand,sources['WIND'],sources['PV'],allocation,limits)
    next_values={kind:sources[kind]-result[kind] for kind in ('WIND','PV')}
    if any(v<0 for v in next_values.values()) or sum(result.values(),F(0))>demand:raise ValueError('COUPLED_ENERGY_BALANCE_INVALID')
    sources.update(next_values)
    return result
