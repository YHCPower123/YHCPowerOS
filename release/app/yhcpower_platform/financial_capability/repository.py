"""国家财务规则: what is its own. Storing, checking and publishing are shared, see capability_pack."""
from ..capability_pack import pack_from
from ..capability_pack.repository import InMemoryRepository, PostgresRepository, UnavailableRepository
from . import models

PACK = pack_from(models, prefix='FINANCIAL_CAPABILITY', write_function='financial_capability_write', error_type=models.FinancialError,
                 admin_path='/api/v2/admin/system/financial-capabilities', read_path='/api/v2/system/financial-capability')


class UnavailableFinancialRepository(UnavailableRepository):
    def __init__(self): super().__init__(PACK)


class InMemoryFinancialRepository(InMemoryRepository):
    def __init__(self): super().__init__(PACK)


class PostgresFinancialRepository(PostgresRepository):
    def __init__(self, database_url): super().__init__(PACK, database_url)
