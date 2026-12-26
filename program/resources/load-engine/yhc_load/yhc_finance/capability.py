"""Financial capability execution. Country publication binding is verified by Native.

The public numeric payload, formulas, precision, and result hashing remain owned
by the existing financial contract/core; this is the single runtime entry.
"""
from .core import calculate_financial_statements

METHOD_VERSION = 'MODEL_FINANCIAL_STATEMENTS_V1'
__all__ = ['METHOD_VERSION', 'calculate_financial_statements']
