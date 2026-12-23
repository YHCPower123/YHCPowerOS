"""PostgreSQL owner adapter for proposal entries and immutable release versions."""
from ..database import connect as pooled_connect
from contextlib import asynccontextmanager
import json
from uuid import UUID

import asyncpg

from .models import ProposalCatalogError


class UnavailableProposalCatalogRepository:
    async def list(self, *args, **kwargs):
        raise ProposalCatalogError('PROPOSAL_CATALOG_STORAGE_UNAVAILABLE', 503)

    save = publish = stop = delete = list


class PostgresProposalCatalogRepository:
    def __init__(self, database_url):
        self.database_url = database_url

    @asynccontextmanager
    async def connection(self):
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=15)
            yield connection
        except (asyncpg.PostgresError, OSError, TimeoutError) as error:
            raise ProposalCatalogError('PROPOSAL_CATALOG_STORAGE_UNAVAILABLE', 503) from error
        finally:
            if connection is not None:
                await connection.close()

    @asynccontextmanager
    async def write(self, country):
        async with self.connection() as connection, connection.transaction():
            # Association checks and all changes in a country observe one writer at a time.
            await connection.execute(
                "SELECT pg_advisory_xact_lock(hashtextextended('proposal-catalog-v2:' || $1, 0))", country,
            )
            yield connection

    async def _read(self, connection, country, kind, entry_id, published_only=False):
        rows = await connection.fetch(
            """
            SELECT entry.entry_id, entry.revision, entry.catalog_scope, entry.owner_account_id,
                   entry.company_id, entry.lifecycle, release.version, release.content,
                   CASE WHEN $4 THEN NULL ELSE entry.draft END AS draft,
                   CASE WHEN entry.kind='companies' AND entry.catalog_scope='PLATFORM' THEN (
                       SELECT count(*) FROM public.proposal_catalog_entry AS candidate
                       WHERE candidate.country_code=entry.country_code AND candidate.kind='templates'
                         AND candidate.catalog_scope='PLATFORM' AND candidate.lifecycle='PUBLISHED'
                         AND candidate.deleted_at IS NULL
                   ) ELSE 0 END AS system_count,
                   CASE WHEN entry.kind='companies' AND entry.catalog_scope='OEM' THEN (
                       SELECT count(*) FROM public.proposal_catalog_entry AS candidate
                       WHERE candidate.country_code=entry.country_code AND candidate.kind='templates'
                         AND candidate.catalog_scope='OEM' AND candidate.owner_account_id=entry.owner_account_id
                         AND candidate.company_id=entry.entry_id AND candidate.deleted_at IS NULL
                   ) ELSE 0 END AS custom_count
            FROM public.proposal_catalog_entry entry
            LEFT JOIN LATERAL (
                SELECT version, content FROM public.proposal_catalog_release
                WHERE (country_code, kind, entry_id) = (entry.country_code, entry.kind, entry.entry_id)
                ORDER BY version DESC LIMIT 1
            ) release ON TRUE
            WHERE entry.country_code=$1 AND entry.kind=$2 AND entry.deleted_at IS NULL
              AND ($3::text IS NULL OR entry.entry_id=$3)
              AND (NOT $4 OR (entry.catalog_scope='PLATFORM' AND entry.lifecycle='PUBLISHED' AND release.version IS NOT NULL))
            ORDER BY entry.entry_id
            """, country, kind, entry_id, published_only,
        )
        return [{
            'id': row['entry_id'],
            'revision': row['revision'],
            'scope': row['catalog_scope'],
            'ownerAccountId': str(row['owner_account_id']) if row['owner_account_id'] is not None else None,
            'companyId': row['company_id'],
            'status': row['lifecycle'],
            'draft': json.loads(row['draft']) if row['draft'] is not None else None,
            'current': (
                {'version': row['version'], **json.loads(row['content'])}
                if row['version'] is not None else None
            ),
            **({'systemTemplateCount': row['system_count'], 'customTemplateCount': row['custom_count']}
               if kind == 'companies' else {}),
        } for row in rows]

    async def list(self, country, kind, entry_id=None, *, published_only=False):
        async with self.connection() as connection:
            return await self._read(connection, country, kind, entry_id, published_only)

    async def _existing(self, connection, country, kind, entry_id, revision):
        row = await connection.fetchrow(
            """
            SELECT revision, draft, lifecycle, deleted_at, catalog_scope, owner_account_id, company_id
            FROM public.proposal_catalog_entry WHERE (country_code, kind, entry_id)=($1,$2,$3) FOR UPDATE
            """, country, kind, entry_id,
        )
        if (row['revision'] if row else 0) != revision or (row and row['deleted_at'] is not None):
            raise ProposalCatalogError('PROPOSAL_CATALOG_REVISION_CONFLICT', 409)
        return row

    async def _check_ownership(self, connection, country, kind, scope, owner, company):
        if scope != 'OEM':
            return
        if not await connection.fetchval('SELECT public.proposal_catalog_has_active_account($1)', owner):
            raise ProposalCatalogError('PROPOSAL_CATALOG_OWNER_INVALID', 422)
        if kind == 'templates' and not await connection.fetchval(
            """
            SELECT EXISTS (SELECT FROM public.proposal_catalog_entry
                WHERE country_code=$1 AND kind='companies' AND entry_id=$2
                  AND catalog_scope='OEM' AND owner_account_id=$3 AND deleted_at IS NULL)
            """, country, company, owner,
        ):
            raise ProposalCatalogError('PROPOSAL_CATALOG_COMPANY_OWNER_MISMATCH', 422)

    async def _check_no_linked_groups(self, connection, country, kind, entry_id):
        if kind == 'companies' and await connection.fetchval(
            """
            SELECT EXISTS (SELECT FROM public.proposal_catalog_entry
                WHERE country_code=$1 AND kind='templates' AND company_id=$2 AND deleted_at IS NULL)
            """, country, entry_id,
        ):
            raise ProposalCatalogError('PROPOSAL_CATALOG_COMPANY_HAS_TEMPLATE_GROUPS', 409)

    async def save(self, country, kind, entry_id, revision, content, actor, *, scope, owner, company):
        encoded = json.dumps(content, ensure_ascii=False)
        owner_id = UUID(owner) if owner is not None else None
        async with self.write(country) as connection:
            row = await self._existing(connection, country, kind, entry_id, revision)
            if row and (row['catalog_scope'], row['owner_account_id'], row['company_id']) != (scope, owner_id, company):
                if row['lifecycle'] != 'DRAFT':
                    raise ProposalCatalogError('PROPOSAL_CATALOG_PUBLISHED_OWNERSHIP_IMMUTABLE', 409)
                await self._check_no_linked_groups(connection, country, kind, entry_id)
            await self._check_ownership(connection, country, kind, scope, owner_id, company)
            await connection.execute(
                """
                INSERT INTO public.proposal_catalog_entry
                    (country_code, kind, entry_id, revision, draft, updated_by, catalog_scope, owner_account_id, company_id)
                VALUES ($1, $2, $3, 1, $4::jsonb, $5, $6, $7, $8)
                ON CONFLICT (country_code, kind, entry_id) DO UPDATE SET
                    revision=proposal_catalog_entry.revision+1, draft=excluded.draft, updated_by=excluded.updated_by,
                    updated_at=now(), catalog_scope=excluded.catalog_scope, owner_account_id=excluded.owner_account_id,
                    company_id=excluded.company_id
                """, country, kind, entry_id, encoded, UUID(actor), scope, owner_id, company,
            )
            return (await self._read(connection, country, kind, entry_id))[0]

    async def publish(self, country, kind, entry_id, revision, actor, *, content):
        async with self.write(country) as connection:
            row = await self._existing(connection, country, kind, entry_id, revision)
            if row is None or row['draft'] is None:
                raise ProposalCatalogError('PROPOSAL_CATALOG_REVISION_CONFLICT', 409)
            if row['catalog_scope'] != 'PLATFORM':
                raise ProposalCatalogError('PROPOSAL_CATALOG_OEM_ENTITLEMENT_PENDING', 403)
            await connection.execute(
                """
                INSERT INTO public.proposal_catalog_release
                    (country_code, kind, entry_id, version, content, published_by)
                SELECT $1, $2, $3, COALESCE(MAX(version), 0)+1, $4::jsonb, $5
                FROM public.proposal_catalog_release WHERE (country_code, kind, entry_id)=($1,$2,$3)
                """, country, kind, entry_id, json.dumps(content, ensure_ascii=False), UUID(actor),
            )
            await connection.execute(
                """
                UPDATE public.proposal_catalog_entry SET
                    revision=revision+1, draft=NULL, updated_by=$4, updated_at=now(), lifecycle='PUBLISHED'
                WHERE (country_code, kind, entry_id)=($1,$2,$3)
                """, country, kind, entry_id, UUID(actor),
            )
            return (await self._read(connection, country, kind, entry_id))[0]

    async def stop(self, country, kind, entry_id, revision, actor):
        async with self.write(country) as connection:
            row = await self._existing(connection, country, kind, entry_id, revision)
            if row is None or row['lifecycle'] != 'PUBLISHED':
                raise ProposalCatalogError('PROPOSAL_CATALOG_NOT_PUBLISHED', 409)
            await connection.execute(
                """
                UPDATE public.proposal_catalog_entry SET
                    revision=revision+1, lifecycle='STOPPED', updated_by=$4, updated_at=now()
                WHERE (country_code, kind, entry_id)=($1,$2,$3)
                """, country, kind, entry_id, UUID(actor),
            )
            return (await self._read(connection, country, kind, entry_id))[0]

    async def delete(self, country, kind, entry_id, revision, actor):
        async with self.write(country) as connection:
            row = await self._existing(connection, country, kind, entry_id, revision)
            if row is None:
                raise ProposalCatalogError('PROPOSAL_CATALOG_ENTRY_NOT_FOUND', 404)
            await self._check_no_linked_groups(connection, country, kind, entry_id)
            await connection.execute(
                """
                UPDATE public.proposal_catalog_entry SET
                    revision=revision+1, lifecycle='STOPPED', updated_by=$4, updated_at=now(),
                    deleted_at=now(), draft=NULL
                WHERE (country_code, kind, entry_id)=($1,$2,$3)
                """, country, kind, entry_id, UUID(actor),
            )
            return {
                'id': entry_id, 'revision': revision + 1, 'scope': row['catalog_scope'],
                'ownerAccountId': str(row['owner_account_id']) if row['owner_account_id'] is not None else None,
                'companyId': row['company_id'], 'status': 'STOPPED', 'draft': None, 'current': None,
                **({'systemTemplateCount': 0, 'customTemplateCount': 0} if kind == 'companies' else {}),
            }
