"""Aggregate only the selected archives' cash rows. All metrics come from the installed finance kernel."""
import json
import sys
from fractions import Fraction

from yhc_load.yhc_finance.metrics import cashflow_metrics, metric


def combined(members, view):
    if any(not row[view]["project"] for row in members):
        return None
    rates = {Fraction(row["rate"]) if row["rate"] is not None else None for row in members}
    rate = next(iter(rates)) if len(rates) == 1 else None
    if view == "market":
        rate = Fraction(0)  # cashViews uses the undiscounted reporting basis
    years = len(members[0][view]["project"])
    result = {}
    for prefix in ("project", "equity"):
        rows = [member[view][prefix] for member in members]
        if any(len(row) != years for row in rows):
            if prefix == "project":
                raise ValueError("METER_CASH_PERIOD_MISMATCH")
            flows = [None] * years
        else:
            flows = [None if None in column else sum(map(Fraction, column), Fraction(0))
                     for column in zip(*rows, strict=True)]
        calculated = cashflow_metrics(flows, rate if rate is not None else Fraction(0))
        for name, value in calculated.items():
            if rate is None and name in ("npv", "dynamicPayback"):
                value = metric(status="MISSING")
            result[prefix + name[0].upper() + name[1:]] = value
    return result


members = json.load(sys.stdin)
if len(members) < 2:
    raise ValueError("METER_CASH_SCOPE_INVALID")
json.dump({view: combined(members, view) for view in ("investor", "market")}, sys.stdout)
