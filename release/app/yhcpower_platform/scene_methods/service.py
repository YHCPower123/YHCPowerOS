"""Scene method maintenance, not a server-side model executor."""
from .models import MethodConfiguration, PvGenerationParameters, PvTierParameters

class SceneMethodsError(ValueError):
    def __init__(self,code,status=409):
        super().__init__(code)
        self.code,self.status=code,status

class SceneMethodsService:
    def __init__(self,repository,products):
        self.repository,self.products=repository,products

    async def head(self,country):
        if country not in {"CN","VN"}:
            raise SceneMethodsError("SCENE_METHODS_INPUT_INVALID",422)
        return await self.repository.head(country)

    async def changes(self,country,after,through,limit):
        if country not in {"CN","VN"} or any(type(v) is not int for v in (after,through,limit)) \
            or not 0<=after<=through<=9007199254740991 or not 1<=limit<=200:
            raise SceneMethodsError("SCENE_METHODS_INPUT_INVALID",422)
        return await self.repository.changes(country,after,through,limit)

    async def reference(self,scene_id):
        reference=await self.products.scene_reference(scene_id)
        if reference is None:
            raise SceneMethodsError("SCENE_NOT_FOUND",404)
        return reference

    async def admin_state(self,country,scene_id):
        await self.reference(scene_id)
        return {**await self.repository.state(country,scene_id),
                'pvGenerationDefaults':PvGenerationParameters().model_dump(mode='json'),
                'pvTierDefaults':PvTierParameters().model_dump(mode='json')}

    async def current(self,country,scene_id):
        await self.reference(scene_id)
        return (await self.repository.state(country,scene_id))["current"]

    async def save(self,country,scene_id,configuration,expected_revision,actor_id):
        configuration=MethodConfiguration.model_validate(configuration)
        reference=await self.reference(scene_id)
        if (configuration.methods or configuration.pvGeneration is not None or configuration.pvTier is not None) and reference["modelCode"]!="PV":
            raise SceneMethodsError("SCENE_METHOD_MODEL_MISMATCH",422)
        return await self.repository.write("save",country,scene_id,expected_revision,
            configuration.model_dump(mode="json",exclude_none=True),actor_id)

    async def publish(self,country,scene_id,expected_revision,actor_id):
        reference=await self.reference(scene_id)
        state=await self.repository.state(country,scene_id)
        if state["revision"]!=expected_revision:
            raise SceneMethodsError("SCENE_METHODS_REVISION_CONFLICT")
        if state["draft"] is not None:
            configuration=MethodConfiguration.model_validate(state["draft"])
            if (configuration.methods or configuration.pvGeneration is not None or configuration.pvTier is not None) and reference["modelCode"]!="PV":
                raise SceneMethodsError("SCENE_METHOD_MODEL_MISMATCH",422)
        return await self.repository.write("publish",country,scene_id,expected_revision,None,actor_id)
