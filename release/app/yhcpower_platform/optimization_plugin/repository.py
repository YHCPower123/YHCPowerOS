"""寻优与敏感性分析: what is its own. Storing, checking and publishing are shared, see capability_pack."""
from ..capability_pack import pack_from
from ..capability_pack.repository import InMemoryRepository, PostgresRepository, UnavailableRepository
from . import models

PACK = pack_from(models, prefix='OPTIMIZATION_PLUGIN', write_function='optimization_plugin_write', error_type=models.OptimizationError,
                 admin_path='/api/v2/admin/system/optimization-plugins', read_path='/api/v2/system/optimization-plugin')


class UnavailableOptimizationRepository(UnavailableRepository):
    def __init__(self): super().__init__(PACK)


class InMemoryOptimizationRepository(InMemoryRepository):
    def __init__(self): super().__init__(PACK)


class PostgresOptimizationRepository(PostgresRepository):
    def __init__(self, database_url): super().__init__(PACK, database_url)
