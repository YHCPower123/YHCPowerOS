"""Exact shortcuts for Fraction arithmetic in the browser.

The desktop runs its hourly loops in a compiled library that a browser cannot
load. These methods give the same exact Fractions as the standard library for
Fraction and int operands, with less interpreter work. Everything else goes to
the standard library methods.
"""
from fractions import Fraction
from math import gcd

_new = object.__new__


def _make(numerator, denominator):
    value = _new(Fraction)
    value._numerator = numerator
    value._denominator = denominator
    return value


def _reduced(numerator, denominator):
    common = gcd(numerator, denominator)
    return _make(numerator, denominator) if common == 1 else _make(numerator // common, denominator // common)


def _operands(name, fraction, integer):
    """Fraction and int operands get a shortcut, every other type the original method."""
    original = getattr(Fraction, name)

    def method(a, b):
        kind = type(b)
        if kind is Fraction:
            return fraction(a, b)
        if kind is int:
            return integer(a, b)
        return original(a, b)
    method.__name__ = name
    method.__qualname__ = 'Fraction.' + name
    return method


def _add(a, b):
    na = a._numerator
    nb = b._numerator
    if not nb:
        return a
    if not na:
        return b
    da = a._denominator
    db = b._denominator
    if da == db:
        return _reduced(na + nb, da)
    common = gcd(da, db)
    if common == 1:
        return _make(na * db + da * nb, da * db)
    scale = da // common
    total = na * (db // common) + nb * scale
    shared = gcd(total, common)
    return _make(total, scale * db) if shared == 1 else _make(total // shared, scale * (db // shared))


def _sub(a, b):
    nb = b._numerator
    return _add(a, _make(-nb, b._denominator)) if nb else a


def _mul(a, b):
    na = a._numerator
    da = a._denominator
    nb = b._numerator
    db = b._denominator
    common = gcd(na, db)
    if common > 1:
        na //= common
        db //= common
    common = gcd(nb, da)
    if common > 1:
        nb //= common
        da //= common
    return _make(na * nb, da * db)


def _div(a, b):
    nb = b._numerator
    if not nb:
        raise ZeroDivisionError(f'Fraction({a._numerator * b._denominator}, 0)')
    db = b._denominator
    return _mul(a, _make(db, nb) if nb > 0 else _make(-db, -nb))


def install():
    if getattr(Fraction, '_direct', False):
        return
    original_new = Fraction.__new__
    original_hash = Fraction.__hash__

    def __new__(cls, numerator=0, denominator=None, **options):
        if cls is Fraction and not options:
            kind = type(numerator)
            if denominator is None:
                if kind is int:
                    return _make(numerator, 1)
                if kind is Fraction:
                    return numerator
            elif kind is int and type(denominator) is int and denominator > 0:
                return _reduced(numerator, denominator)
        return original_new(cls, numerator, denominator, **options)

    methods = {
        '__add__': (_add, lambda a, b: _make(a._numerator + b * a._denominator, a._denominator) if b else a),
        '__sub__': (_sub, lambda a, b: _make(a._numerator - b * a._denominator, a._denominator) if b else a),
        '__mul__': (_mul, lambda a, b: _mul(a, _make(b, 1))),
        '__truediv__': (_div, lambda a, b: _div(a, _make(b, 1))),
        '__lt__': (lambda a, b: a._numerator * b._denominator < b._numerator * a._denominator,
                   lambda a, b: a._numerator < b * a._denominator),
        '__le__': (lambda a, b: a._numerator * b._denominator <= b._numerator * a._denominator,
                   lambda a, b: a._numerator <= b * a._denominator),
        '__gt__': (lambda a, b: a._numerator * b._denominator > b._numerator * a._denominator,
                   lambda a, b: a._numerator > b * a._denominator),
        '__ge__': (lambda a, b: a._numerator * b._denominator >= b._numerator * a._denominator,
                   lambda a, b: a._numerator >= b * a._denominator),
        '__eq__': (lambda a, b: a._numerator == b._numerator and a._denominator == b._denominator,
                   lambda a, b: a._numerator == b and a._denominator == 1),
    }
    for name, (fraction, integer) in methods.items():
        setattr(Fraction, name, _operands(name, fraction, integer))
    Fraction.__new__ = staticmethod(__new__)
    Fraction.__hash__ = original_hash
    Fraction._direct = True
