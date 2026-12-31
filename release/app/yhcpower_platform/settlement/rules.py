"""The arithmetic: whole 分 and basis points, nothing else."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

BEIJING = timezone(timedelta(hours=8))
BILL_DAY = 2   # The orders of the last day of a month arrive during the first day of the next.


def today() -> date:
    return datetime.now(BEIJING).date()


def day_of(moment: datetime) -> date:
    return moment.astimezone(BEIJING).date()


def month_of(day: date) -> str:
    return f"{day.year:04d}-{day.month:02d}"


def next_month(month: str) -> str:
    year, number = int(month[:4]), int(month[5:])
    return f"{year + number // 12:04d}-{number % 12 + 1:02d}"


def fee(amount_fen: int, rate_bps: int) -> int:
    """Rounded to the nearest 分, half up."""
    return (amount_fen * rate_bps + 5000) // 10000


def refund_fee(amount_fen: int, refunded_before: int, refund: int, rate_bps: int) -> int:
    """What a refund takes back (negative or zero). Refunds in parts add up to exactly the fee that was booked."""
    left = amount_fen - refunded_before
    return fee(left - refund, rate_bps) - fee(left, rate_bps)


def term_on(terms, day: date):
    """The term that holds on this day, or None before the first one. `terms` in any order."""
    return max((term for term in terms if term["from_day"] <= day), key=lambda term: term["from_day"], default=None)


def ready_until(day: date) -> str:
    """The last month that may be billed on this day."""
    first = day.replace(day=1)
    before = first - timedelta(days=1)
    return month_of(before if day.day >= BILL_DAY else before.replace(day=1) - timedelta(days=1))


def bill(fee_fen: int, brought_fen: int, carry_fen: int) -> tuple[int, str]:
    """(total, state). Small months and months with more refunds than payments go over into the next bill."""
    total = fee_fen + brought_fen
    return total, "DUE" if total > 0 and total >= carry_fen else "CARRIED"
