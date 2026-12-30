from ..capability_pack.service import PackService
from .repository import PACK


class RecognitionService(PackService):
    def __init__(self, repository): super().__init__(PACK, repository)
