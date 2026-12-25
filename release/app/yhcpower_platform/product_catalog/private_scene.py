"""Same-account scene configurations; product facts and identity stay with their owners."""
from uuid import UUID

from pydantic import Field, StrictBool, StrictInt

from .models import ProductValue, SceneConfigurationReference, SceneConfigurationDraft
from .service import ProductError


class PrivateSceneDraft(SceneConfigurationDraft):
    reference: SceneConfigurationReference


class PrivateSceneSave(ProductValue):
    expectedRevision: StrictInt | None = Field(default=None, ge=1, le=9223372036854775807)
    draft: PrivateSceneDraft


class SceneChangesQuery(ProductValue):
    afterRevision: StrictInt = Field(ge=0, le=9223372036854775807)
    limit: StrictInt = Field(default=50, ge=1, le=200)


class SceneDelete(ProductValue):
    expectedRevision: StrictInt = Field(ge=1, le=9223372036854775807)


class SceneRead(ProductValue):
    includeDeleted: StrictBool = False


class PrivateSceneService:
    def __init__(self, repository, catalog, private_products):
        self.repository = repository
        self.catalog = catalog
        self.private_products = private_products

    @staticmethod
    def identity(owner, identity=None):
        try:
            owner = str(UUID(owner))
            identity = str(UUID(identity)) if identity is not None else None
        except (ValueError, TypeError, AttributeError):
            raise ProductError("PRODUCT_INPUT_INVALID", 422) from None
        return owner, identity

    async def save(self, owner, identity, body):
        owner, identity = self.identity(owner, identity)
        body = PrivateSceneSave.model_validate(body).model_dump(mode="json", exclude_unset=True)
        try:
            old = await self.repository.call("get", owner, identity, {"includeDeleted": True})
        except ProductError as error:
            if error.code != "SCENE_PRIVATE_NOT_FOUND":
                raise
            old = None
        if (old["revision"] if old else None) != body.get("expectedRevision"):
            raise ProductError("SCENE_PRIVATE_REVISION_CONFLICT", 409)
        draft = body["draft"]
        reference = draft["reference"]
        old_draft = old["draft"] if old and not old["deleted"] else None
        preserved = old_draft and draft["baseSceneId"] == old_draft["baseSceneId"] and reference == old_draft["reference"]
        current_reference = await self.catalog.scene_reference(draft["baseSceneId"])
        if reference["sceneId"] != draft["baseSceneId"] or (not preserved and current_reference != reference):
            raise ProductError("SCENE_REFERENCE_CONFLICT", 409)
        if not set(draft["roles"]) <= set(reference["roles"]):
            raise ProductError("SCENE_REFERENCE_CONFLICT", 409)
        for role, refs in draft["roles"].items():
            category = "PV_INVERTER" if role.startswith("PV_INVERTER_") else role
            previous = old_draft["roles"].get(role, []) if preserved else []
            for ref in refs:
                if ref["ownership"] == "PERSONAL" and ref["ownerUserId"] != owner:
                    raise ProductError("SCENE_REFERENCE_CONFLICT", 409)
                # Old saved references survive source stop/delete; newly selected ones must be available.
                if ref in previous:
                    continue
                if ref["ownership"] == "PLATFORM":
                    product = await self.catalog.get_current(ref["productId"])
                    if not product or product["status"] != "PUBLISHED":
                        raise ProductError("SCENE_REFERENCE_CONFLICT", 409)
                else:
                    try:
                        product = await self.private_products.call("get", owner, ref["productId"], {"includeDeleted": False})
                    except ProductError as error:
                        if error.code != "PRODUCT_PRIVATE_NOT_FOUND":
                            raise
                        raise ProductError("SCENE_REFERENCE_CONFLICT", 409) from None
                if product["draft"]["category"] != category:
                    raise ProductError("SCENE_REFERENCE_CONFLICT", 409)
        return await self.repository.call("save", owner, identity, body)

    async def get(self, owner, identity, include_deleted=False):
        owner, identity = self.identity(owner, identity)
        body = SceneRead(includeDeleted=include_deleted)
        return await self.repository.call("get", owner, identity, body.model_dump(mode="json"))

    async def changes(self, owner, after_revision, limit=50):
        owner, _ = self.identity(owner)
        body = SceneChangesQuery(afterRevision=after_revision, limit=limit)
        return await self.repository.call("changes", owner, None, body.model_dump(mode="json"))

    async def delete(self, owner, identity, expected_revision):
        owner, identity = self.identity(owner, identity)
        body = SceneDelete(expectedRevision=expected_revision)
        return await self.repository.call("delete", owner, identity, body.model_dump(mode="json"))
