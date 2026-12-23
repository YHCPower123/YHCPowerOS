"""负荷与电费单识别: what is its own. Storing, checking and publishing are shared, see capability_pack."""
from ..capability_pack import pack_from
from ..capability_pack.repository import InMemoryRepository, PostgresRepository, UnavailableRepository
from . import models

PACK = pack_from(models, prefix='DATA_RECOGNITION', write_function='data_recognition_write', error_type=models.RecognitionError,
                 admin_path='/api/v2/admin/system/data-recognition-plugins', read_path='/api/v2/system/data-recognition-plugin', by_project=True)


class UnavailableRecognitionRepository(UnavailableRepository):
    def __init__(self): super().__init__(PACK)


class InMemoryRecognitionRepository(InMemoryRepository):
    def __init__(self): super().__init__(PACK)


class PostgresRecognitionRepository(PostgresRepository):
    def __init__(self, database_url): super().__init__(PACK, database_url)
