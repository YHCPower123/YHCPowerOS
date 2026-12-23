"""Product actions; authentication belongs to the request boundary, not storage."""
from __future__ import annotations

import copy
from uuid import uuid4

from .models import ProductDraft, SceneAssociation, SceneConfigurationDraft


class ProductError(ValueError):
    def __init__(self, code, status=400):
        super().__init__(code)
        self.code, self.status = code, status


class ProductService:
    def __init__(self, repository, private_scenes=None):
        self.repository = repository
        self.private_scenes = private_scenes

    async def save_platform(self, draft, *, product_id=None, expected_revision=None, actor_id):
        draft = ProductDraft.model_validate(draft)
        if not isinstance(actor_id, str) or not actor_id.strip():
            raise ProductError("PRODUCT_ACTOR_REQUIRED", 403)
        old = await self.repository.get_draft(product_id) if product_id else None
        if product_id is not None and old is None:
            raise ProductError("PRODUCT_NOT_FOUND", 404)
        if (old["revision"] if old else None) != expected_revision:
            raise ProductError("PRODUCT_REVISION_CONFLICT", 409)
        body = draft.model_dump(mode="json")
        technical = {key: value for key, value in body.items() if key != "price"}
        old_technical = {key: value for key, value in old["draft"].items() if key != "price"} if old else None
        value = {
            "productId": product_id or str(uuid4()), "ownership": "PLATFORM", "ownerUserId": None,
            "revision": old["revision"] + 1 if old else 1, "status": "DRAFT", "draft": body,
            "configurationVersion": old["configurationVersion"] if old and old_technical == technical else str(uuid4()),
            "priceVersion": old["priceVersion"] if old and old["draft"]["price"] == body["price"] else str(uuid4()),
            "updatedBy": actor_id,
        }
        # Repository repeats CAS atomically: a concurrent edit between read and put cannot be lost.
        return await self.repository.put_draft(value, expected_revision)

    async def publish(self, product_id, expected_revision):
        draft = await self.repository.get_draft(product_id)
        if draft is None:
            raise ProductError("PRODUCT_NOT_FOUND", 404)
        if draft["revision"] != expected_revision:
            raise ProductError("PRODUCT_REVISION_CONFLICT", 409)
        # Ordinary product publication has no invented calculation/procurement qualification gate.
        return await self.repository.publish(product_id, expected_revision)

    async def stop(self, product_id, expected_revision):
        current = await self.repository.get_current(product_id)
        if current is None:
            raise ProductError("PRODUCT_NOT_FOUND", 404)
        if current["revision"] != expected_revision:
            raise ProductError("PRODUCT_REVISION_CONFLICT", 409)
        return await self.repository.stop(product_id, expected_revision)

    async def current(self, product_id):
        current = await self.repository.get_current(product_id)
        if current is None:
            raise ProductError("PRODUCT_NOT_FOUND", 404)
        if current["status"] != "PUBLISHED":
            raise ProductError("PRODUCT_STOPPED", 409)
        return copy.deepcopy(current)

    async def save_scene(self, association, *, actor_id, expected_revision=None):
        association = SceneAssociation.model_validate(association)
        reference = await self.repository.scene_reference(association.sceneId)
        if reference is None:
            raise ProductError("SCENE_NOT_FOUND", 404)
        for key in ("name", "modelCode", "sourceVersion", "sourceSha256"):
            if getattr(association, key) != reference[key]:
                raise ProductError("SCENE_REFERENCE_CONFLICT", 409)
        for key in ("primaryClass", "order", "manualOnlyProductIds", "conditions"):
            if key in reference and getattr(association, key) != reference[key]:
                raise ProductError("SCENE_REFERENCE_CONFLICT", 409)
        old = await self.repository.scene(association.sceneId)
        if (old["revision"] if old else None) != expected_revision:
            raise ProductError("PRODUCT_REVISION_CONFLICT", 409)
        body = association.model_dump(mode="json")
        record = {"sceneId": association.sceneId, "revision": (old["revision"] if old else 0)+1,
                  "status": "DRAFT", "association": body, "ruleVersion": str(uuid4()), "updatedBy": actor_id}
        return await self.repository.save_scene(record, expected_revision)

    async def publish_scene(self, scene_id, expected_revision):
        return await self.repository.publish_scene(scene_id, expected_revision)

    async def save_scene_configuration(self, draft, *, actor_id, configuration_id=None, expected_revision=None):
        draft = SceneConfigurationDraft.model_validate(draft)
        if not isinstance(actor_id, str) or not actor_id.strip():
            raise ProductError("PRODUCT_ACTOR_REQUIRED", 403)
        old = await self.repository.scene_configuration(configuration_id) if configuration_id else None
        if configuration_id is not None and old is None:
            raise ProductError("SCENE_NOT_FOUND", 404)
        if (old["revision"] if old else None) != expected_revision:
            raise ProductError("PRODUCT_REVISION_CONFLICT", 409)
        reference = await self.repository.scene_reference(draft.baseSceneId)
        if reference is None:
            raise ProductError("SCENE_NOT_FOUND", 404)
        # Existing role boundaries (including separate electrical platforms) remain intact.
        if not set(draft.roles) <= set(reference["roles"]):
            raise ProductError("SCENE_REFERENCE_CONFLICT", 409)
        # Explicit configuration choices are not the source's automatic candidate pool.
        for role, references in draft.roles.items():
            category = "PV_INVERTER" if role.startswith("PV_INVERTER_") else role
            for ref in references:
                if ref.ownership != "PLATFORM":
                    raise ProductError("SCENE_REFERENCE_CONFLICT", 409)
                product = await self.repository.get_current(ref.productId)
                if not product or product["status"] != "PUBLISHED" or product["draft"]["category"] != category:
                    raise ProductError("SCENE_REFERENCE_CONFLICT", 409)
        record = {
            "configurationId": configuration_id or str(uuid4()), "baseSceneId": draft.baseSceneId,
            "ownership": "PLATFORM", "ownerUserId": None,
            "revision": (old["revision"] if old else 0) + 1, "status": "DRAFT",
            "reference": copy.deepcopy(reference), "roles": draft.model_dump(mode="json")["roles"],
            "ruleVersion": str(uuid4()), "updatedBy": actor_id,
        }
        # The owner repository must repeat CAS and reference availability atomically.
        return await self.repository.save_scene_configuration(record, expected_revision)

    async def current_scene_configuration(self, configuration_id):
        current = await self.repository.scene_configuration(configuration_id, current=True)
        if current is None:
            raise ProductError("SCENE_NOT_FOUND", 404)
        if current["status"] != "PUBLISHED":
            raise ProductError("PRODUCT_STOPPED", 409)
        return copy.deepcopy(current)

    async def admin_scene_configuration(self, identity):
        draft = await self.repository.scene_configuration(identity)
        if draft is None:
            raise ProductError("SCENE_NOT_FOUND", 404)
        return {"draft": draft, "current": await self.repository.scene_configuration(identity, current=True)}

    async def admin_scene_list(self, **filters):
        return await self.repository.scene_admin_list(**filters)

    async def publish_scene_configuration(self, identity, expected_revision):
        return await self.repository.scene_configuration_action('publish', identity, expected_revision)

    async def stop_scene_configuration(self, identity, expected_revision):
        return await self.repository.scene_configuration_action('stop', identity, expected_revision)

    async def preview_scene_configuration(self, identity):
        return await self.repository.scene_configuration_action('delete-preview', identity)

    async def delete_scene_configuration(self, identity, digest):
        return await self.repository.scene_configuration_action('delete', identity, value={'previewDigest':digest})

    async def preview_private_scene(self, owner, identity):
        return await self.repository.scene_admin_private_delete(owner, identity)

    async def delete_private_scene(self, owner, identity, digest):
        return await self.repository.scene_admin_private_delete(owner, identity, digest)

    async def admin_private_scene(self, owner, identity):
        if self.private_scenes is None:
            raise ProductError("PRODUCT_STORAGE_UNAVAILABLE", 503)
        return await self.private_scenes.get(owner, identity)

    async def admin_save_private_scene(self, owner, identity, body):
        # Highest-admin maintenance does not grant access to other owners' private
        # product facts. Preserve/remove/reorder already-saved identities only;
        # newly selected candidates must be platform products.
        old = await self.admin_private_scene(owner, identity)
        draft = body["draft"]
        preserved = draft["baseSceneId"] == old["draft"]["baseSceneId"] and draft["reference"] == old["draft"]["reference"]
        for role, refs in draft["roles"].items():
            previous = old["draft"]["roles"].get(role, []) if preserved else []
            if any(ref["ownership"] != "PLATFORM" and ref not in previous for ref in refs):
                raise ProductError("SCENE_REFERENCE_CONFLICT", 409)
        return await self.private_scenes.save(owner, identity, body)

    async def delete_preview(self, product_id):
        return await self.repository.delete_preview(product_id)

    async def delete(self, product_id, preview_digest):
        return await self.repository.delete(product_id, preview_digest)
