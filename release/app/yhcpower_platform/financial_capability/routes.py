from ..capability_pack.routes import create_pack_router
from .repository import PACK


def create_financial_capability_router(service, access_gate):
    return create_pack_router(PACK, service, access_gate)
