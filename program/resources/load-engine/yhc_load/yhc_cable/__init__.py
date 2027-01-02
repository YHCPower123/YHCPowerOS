"""Pure equivalent-reference cable capability; no default catalog or persistence."""
from .core import CableLossError, calculate_cable_loss

__all__ = ['CableLossError', 'calculate_cable_loss']
