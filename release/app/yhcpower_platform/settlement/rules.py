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


def contract_year(start_month: str, month: str) -> int | None:
    """The contract year that ends with this month (1, 2, ...), or None in any other month."""
    months = (int(month[:4]) - int(start_month[:4])) * 12 + int(month[5:]) - int(start_month[5:]) + 1
    return months // 12 if months > 0 and months % 12 == 0 else None


def back(month: str, months: int) -> str:
    """The month this many months earlier."""
    index = int(month[:4]) * 12 + int(month[5:]) - 1 - months
    return f"{index // 12:04d}-{index % 12 + 1:02d}"


def last_day(month: str) -> date:
    return date(int(next_month(month)[:4]), int(next_month(month)[5:]), 1) - timedelta(days=1)


def shortfall(year: int, booked_fen: int, licence_fen: int, minimum_bps: int) -> int:
    """What a contract year stayed below its minimum. The first year has none: the licence fee was just paid."""
    return max(0, fee(licence_fen, minimum_bps) - booked_fen) if year >= 2 else 0


def year_months(start_month: str, year: int) -> tuple[str, str]:
    """First and last month of a contract year."""
    first = back(start_month, -12 * (year - 1))
    return first, back(first, -11)


def year_of(start_month: str, month: str) -> int | None:
    """The contract year a month lies in, or None before the contract."""
    months = (int(month[:4]) - int(start_month[:4])) * 12 + int(month[5:]) - int(start_month[5:])
    return months // 12 + 1 if months >= 0 else None


def billable(month: str, day: date, reported: list, wait_days: int, joined: date | None = None) -> bool:
    """Whether a month may be billed: every site reported after its end, or the longest wait is over. `reported` has a moment or None per site.
    The wait runs from the end of the month, or from the day the last site joined when that is later."""
    first = last_day(month) + timedelta(days=1)
    end = datetime(first.year, first.month, first.day, tzinfo=BEIJING)
    return day >= max(first, joined or first) + timedelta(days=wait_days) or bool(reported) and all(moment is not None and moment >= end for moment in reported)
