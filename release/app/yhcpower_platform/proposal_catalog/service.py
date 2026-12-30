"""Proposal catalog workflow. Draft revisions and release versions are distinct."""
from uuid import UUID

from pydantic import ValidationError

from .models import (
    BUILTIN_LEVELS, LEGACY_TEMPLATE_FORMATS, PLATFORM_COMPANY_ID, TEMPLATE_FORMATS,
    CompanyContent, ProposalCatalogError, TemplateContent,
)


def require_uuid(value, code):
    try:
        if str(UUID(value)) == value:
            return
    except (ValueError, AttributeError, TypeError):
        pass
    raise ProposalCatalogError(code, 422)


def require_entry_id(kind, entry_id):
    if kind == 'templates':
        if entry_id in BUILTIN_LEVELS:
            return
        try:
            require_uuid(entry_id, 'PROPOSAL_CATALOG_ENTRY_INVALID')
        except ProposalCatalogError:
            raise ProposalCatalogError('PROPOSAL_CATALOG_ENTRY_NOT_FOUND', 404) from None
    else:
        require_uuid(entry_id, 'PROPOSAL_CATALOG_ENTRY_INVALID')


def template_content(entry_id, content):
    if content is None or 'variants' in content:
        return content
    level = BUILTIN_LEVELS.get(entry_id)
    return {**content, 'variants': [{'level': level, 'format': format_code} for format_code in TEMPLATE_FORMATS]
            if level else []}


def project_admin(kind, row):
    if kind == 'templates':
        draft = template_content(row['id'], row['draft'])
        current = template_content(row['id'], row['current'])
        active = draft if draft is not None else current
        formats = list(dict.fromkeys(variant['format'] for variant in active['variants'])) if active else []
        return {**row, 'draft': draft, 'current': current, 'formatCodes': formats}
    return row


def validate_content(kind, raw):
    model = TemplateContent if kind == 'templates' else CompanyContent
    try:
        return model.model_validate(raw).model_dump(exclude_none=True)
    except ValidationError as error:
        fields = ['.'.join(map(str, item['loc'])) or 'variants' for item in error.errors(include_input=False)]
        raise ProposalCatalogError('PROPOSAL_CATALOG_CONTENT_INVALID', 422, fields) from None


def require_complete(kind, content):
    missing = [] if content['name'] else ['name']
    if kind == 'templates' and not content['variants']:
        missing.append('variants')
    for collection, required in (('cases', ('name',)), ('contacts', ('name', 'phone'))):
        for index, entry in enumerate(content.get(collection, [])):
            missing.extend(f'{collection}.{index}.{field}' for field in required if not entry[field])
    if missing:
        raise ProposalCatalogError('PROPOSAL_CATALOG_DRAFT_INCOMPLETE', 422, missing)


def require_ownership(kind, entry_id, scope, owner, company):
    if scope == 'PLATFORM':
        if owner is not None or company is not None:
            raise ProposalCatalogError('PROPOSAL_CATALOG_OWNERSHIP_INVALID', 422)
        return
    if entry_id in BUILTIN_LEVELS or entry_id == PLATFORM_COMPANY_ID:
        raise ProposalCatalogError('PROPOSAL_CATALOG_SYSTEM_OWNER_REQUIRED', 422)
    require_uuid(owner, 'PROPOSAL_CATALOG_OWNER_INVALID')
    if kind == 'templates':
        require_uuid(company, 'PROPOSAL_CATALOG_COMPANY_INVALID')
    elif company is not None:
        raise ProposalCatalogError('PROPOSAL_CATALOG_OWNERSHIP_INVALID', 422)


class ProposalCatalogService:
    def __init__(self, repository):
        self.repository = repository

    async def published(self, country):
        template_rows = await self.repository.list(country, 'templates', published_only=True)
        company_rows = await self.repository.list(country, 'companies', published_only=True)
        templates = []
        groups = []
        for row in template_rows:
            entry_id = row['id']
            current = template_content(entry_id, row['current'])
            identity = {'id': entry_id, 'version': current['version'], 'name': current['name']}
            groups.append({**identity, 'variants': current['variants']})
            legacy_formats = [
                format_code for format_code in LEGACY_TEMPLATE_FORMATS.get(entry_id, [])
                if {'level': BUILTIN_LEVELS[entry_id], 'format': format_code} in current['variants']
            ]
            if legacy_formats:
                templates.append({**identity, 'formatCodes': legacy_formats})
        return {
            'templates': templates,
            'templateGroups': groups,
            'companies': [{'id': row['id'], **row['current']} for row in company_rows],
        }

    async def list(self, country, kind):
        rows = [project_admin(kind, row) for row in await self.repository.list(country, kind)]
        return {'items': rows, 'rows': rows}

    async def _current_entry(self, country, kind, entry_id, revision):
        rows = await self.repository.list(country, kind, entry_id)
        if not rows:
            raise ProposalCatalogError('PROPOSAL_CATALOG_ENTRY_NOT_FOUND', 404)
        if rows[0]['revision'] != revision:
            raise ProposalCatalogError('PROPOSAL_CATALOG_REVISION_CONFLICT', 409)
        return rows[0]

    async def save(self, country, kind, entry_id, payload, actor):
        require_entry_id(kind, entry_id)
        revision = payload.expectedRevision
        existing = await self._current_entry(country, kind, entry_id, revision) if revision else {}
        fields = payload.model_fields_set
        scope = payload.scope or existing.get('scope', 'PLATFORM')
        owner = payload.ownerAccountId if 'ownerAccountId' in fields else existing.get('ownerAccountId')
        company = payload.companyId if 'companyId' in fields else existing.get('companyId')
        require_ownership(kind, entry_id, scope, owner, company)
        raw = payload.content
        if kind == 'templates' and entry_id in BUILTIN_LEVELS and 'variants' not in raw:
            # The original Admin sends only a name. Preserve a variant set already adopted in V2.
            previous = existing.get('draft') or existing.get('current') or {}
            raw = {**raw, 'variants': template_content(entry_id, previous)['variants']}
        content = validate_content(kind, raw)
        row = await self.repository.save(
            country, kind, entry_id, revision, content, actor, scope=scope, owner=owner, company=company,
        )
        return project_admin(kind, row)

    async def publish(self, country, kind, entry_id, revision, actor):
        require_entry_id(kind, entry_id)
        row = await self._current_entry(country, kind, entry_id, revision)
        if row['scope'] == 'OEM':
            raise ProposalCatalogError('PROPOSAL_CATALOG_OEM_ENTITLEMENT_PENDING', 403)
        draft = row['draft']
        if draft is None:
            raise ProposalCatalogError('PROPOSAL_CATALOG_DRAFT_MISSING', 422)
        if kind == 'templates':
            draft = template_content(entry_id, draft)
        content = validate_content(kind, draft)
        require_complete(kind, content)
        row = await self.repository.publish(country, kind, entry_id, revision, actor, content=content)
        return project_admin(kind, row)

    async def stop(self, country, kind, entry_id, revision, actor):
        require_entry_id(kind, entry_id)
        return project_admin(kind, await self.repository.stop(country, kind, entry_id, revision, actor))

    async def delete(self, country, kind, entry_id, revision, actor):
        require_entry_id(kind, entry_id)
        return project_admin(kind, await self.repository.delete(country, kind, entry_id, revision, actor))
