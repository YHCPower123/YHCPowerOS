"""AI 办事流程: what is its own. Storing, checking and publishing are shared, see capability_pack."""
from ..capability_pack import pack_from
from ..capability_pack.repository import InMemoryRepository, PostgresRepository, UnavailableRepository
from ..capability_pack.routes import create_pack_router
from ..capability_pack.service import PackService
from . import models

PACK = pack_from(models, prefix="ASSISTANT_FLOW", write_function="assistant_flow_write", error_type=models.AssistantFlowError,
                 admin_path="/api/v2/admin/system/assistant-flows", read_path="/api/v2/system/assistant-flows")


class AssistantFlowService(PackService):
    def __init__(self, repository):
        super().__init__(PACK, repository)

    async def published(self, country):
        """For the program. MISSING: never published, it goes by its own list. STOPPED: no flows at all."""
        try:
            current = await self.current(country)
        except models.AssistantFlowError as error:
            if error.status != 503:
                raise
            return {"status": "MISSING", "flows": []}
        return {"status": current["status"], "flows": current["items"][0]["configuration"]["parameters"]["flows"] if current["items"] else []}


def assistant_flow_service(database_url=None, *, memory=False):
    return AssistantFlowService(InMemoryRepository(PACK) if memory else PostgresRepository(PACK, database_url) if database_url else UnavailableRepository(PACK))


def create_assistant_flow_router(service, access_gate):
    return create_pack_router(PACK, service, access_gate)
