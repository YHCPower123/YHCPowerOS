from ..database import connect as pooled_connect
from contextlib import asynccontextmanager
from hashlib import sha256
import json
from uuid import UUID

import asyncpg

from ..teams.library import TeamArticles, team_to_ask
from .models import KnowledgeError
from .wechat_sync import SOURCE_FIELDS, source_digest


HEAD = "public.platform_knowledge_head"
CATEGORIES = "public.platform_knowledge_category"
ARTICLES = "public.platform_knowledge_article"
VERSIONS = "public.platform_knowledge_version"
WECHAT_SETTINGS = "public.platform_knowledge_wechat_sync"
WECHAT_SYNC_LOCK = 903_102


class PostgresKnowledgeRepository:
    def __init__(self, database_url):
        self.database_url = database_url
        self.teams = TeamArticles()

    async def team_of(self, owner):
        async with self.connection() as connection:
            return await team_to_ask(connection, owner)

    async def team_articles(self, team):
        async with self.connection() as connection:
            return await self.teams.of(connection, team)

    @asynccontextmanager
    async def connection(self):
        if not self.database_url:
            raise KnowledgeError("KNOWLEDGE_STORAGE_UNAVAILABLE", 503)
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=15)
            yield connection
        except asyncpg.UniqueViolationError:
            raise KnowledgeError("KNOWLEDGE_DUPLICATE", 409) from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise KnowledgeError("KNOWLEDGE_STORAGE_UNAVAILABLE", 503) from None
        finally:
            if connection:
                await connection.close()

    @asynccontextmanager
    async def transaction(self, *, write=False):
        async with self.connection() as connection:
            async with connection.transaction(isolation="read_committed" if write else "repeatable_read", readonly=not write):
                revision = await connection.fetchval(
                    f"SELECT revision FROM {HEAD}" + (" FOR UPDATE" if write else ""),
                )
                yield connection, revision

    async def wechat_settings(self):
        async with self.transaction() as (connection, _):
            row = await connection.fetchrow(f"SELECT * FROM {WECHAT_SETTINGS} WHERE singleton")
            categories = await connection.fetch(f"SELECT id,label,position FROM {CATEGORIES} ORDER BY position,id")
        if row is None:
            raise KnowledgeError("KNOWLEDGE_STORAGE_UNAVAILABLE", 503)
        return {
            "revision": row["revision"], "account": row["account"], "categoryId": row["category_id"],
            "visibility": row["visibility"], "enabled": row["enabled"],
            "actor": str(row["configured_by"]) if row["configured_by"] else None,
            "lastAttemptAt": row["last_attempt_at"].isoformat() if row["last_attempt_at"] else None,
            "lastResult": json.loads(row["last_result"]) if row["last_result"] else None,
            "categories": [dict(category) for category in categories],
        }

    async def save_wechat_settings(self, value, actor):
        async with self.transaction(write=True) as (connection, _):
            row = await connection.fetchrow(f"SELECT revision FROM {WECHAT_SETTINGS} WHERE singleton")
            self.expect(row, value.expectedRevision)
            await self.require_category(connection, value.categoryId)
            await connection.execute(f"""
                UPDATE {WECHAT_SETTINGS} SET revision=revision+1, account=$1, category_id=$2,
                  visibility=$3, enabled=$4, configured_by=$5 WHERE singleton
            """, value.account, value.categoryId, value.visibility, value.enabled, UUID(actor))

    @asynccontextmanager
    async def wechat_run(self):
        async with self.connection() as connection:
            if not await connection.fetchval("SELECT pg_try_advisory_lock($1::bigint)", WECHAT_SYNC_LOCK):
                raise KnowledgeError("KNOWLEDGE_WECHAT_BUSY", 409)
            # Closing this dedicated session releases the lock on every exit path.
            yield connection

    @staticmethod
    async def record_wechat_run(connection, started_at, result):
        await connection.execute(f"""
            UPDATE {WECHAT_SETTINGS} SET last_attempt_at=$1,last_result=$2 WHERE singleton
        """, started_at, json.dumps(result))

    async def apply_wechat_drafts(self, expected, drafts, actor):
        counts = {"added": 0, "updated": 0, "unchanged": 0, "needsReview": 0}
        async with self.transaction(write=True) as (connection, _):
            settings = await connection.fetchrow(f"SELECT revision,category_id FROM {WECHAT_SETTINGS} WHERE singleton")
            self.expect(settings, expected)
            if not settings["category_id"]:
                raise KnowledgeError("KNOWLEDGE_CATEGORY_REQUIRED", 422)
            for key, content in drafts.items():
                row = await connection.fetchrow(f"""
                    SELECT id,draft,wechat_source_digest FROM {ARTICLES} WHERE external_key=$1
                """, key)
                if row is None:
                    identifier = "WX-" + sha256(key.encode()).hexdigest()[:60]
                    await connection.execute(f"""
                        INSERT INTO {ARTICLES}(id,external_key,draft,revision,updated_by,wechat_source_digest)
                        VALUES($1,$2,$3,1,$4,$5)
                    """, identifier, key, json.dumps(content, ensure_ascii=False), UUID(actor), source_digest(content))
                    counts["added"] += 1
                    continue
                existing = json.loads(row["draft"])
                current = source_digest(existing)
                incoming = source_digest(content)
                if incoming == current or incoming == row["wechat_source_digest"]:
                    counts["unchanged"] += 1
                elif current != row["wechat_source_digest"]:
                    counts["needsReview"] += 1
                else:
                    existing.update({field: content[field] for field in SOURCE_FIELDS})
                    await connection.execute(f"""
                        UPDATE {ARTICLES} SET draft=$2,revision=revision+1,updated_by=$3,
                          updated_at=now(),wechat_source_digest=$4 WHERE id=$1
                    """, row["id"], json.dumps(existing, ensure_ascii=False), UUID(actor), incoming)
                    counts["updated"] += 1
        return counts

    async def publication(self):
        async with self.transaction() as (connection, revision):
            featured = await connection.fetchval(f"SELECT featured FROM {HEAD}")
            categories = await connection.fetch(f"SELECT id,label,position FROM {CATEGORIES} ORDER BY position,id")
            articles = await connection.fetch(f"""
                SELECT a.id, v.version, v.content, v.desktop, v.ai, v.published_at
                FROM {ARTICLES} a JOIN {VERSIONS} v
                  ON v.article_id=a.id AND v.version=a.active_version
                ORDER BY v.published_at DESC, a.id
            """)
        return {"revision": revision, "featured": list(featured), "categories": [dict(category) for category in categories], "articles": [
            {"id": row["id"], **json.loads(row["content"]), "version": row["version"],
             "desktop": row["desktop"], "ai": row["ai"], "publishedAt": row["published_at"].isoformat()}
            for row in articles
        ]}

    async def head_revision(self):
        async with self.connection() as connection:
            return await connection.fetchval(f"SELECT revision FROM {HEAD}")

    async def save_featured(self, articles, expected):
        async with self.transaction(write=True) as (connection, revision):
            self.expect({"revision": revision}, expected)
            shown = await connection.fetchval(f"""
                SELECT count(*) FROM {ARTICLES} a JOIN {VERSIONS} v ON v.article_id=a.id AND v.version=a.active_version
                WHERE v.desktop AND a.id=ANY($1::text[])
            """, articles)
            if shown != len(articles):
                raise KnowledgeError("KNOWLEDGE_FEATURED_NOT_PUBLISHED", 422)
            await connection.execute(f"UPDATE {HEAD} SET featured=$1", articles)
            await self.bump(connection)

    async def is_public_cover(self, path):
        async with self.connection() as connection:
            return await connection.fetchval(f"""
                SELECT EXISTS(
                    SELECT 1 FROM {ARTICLES} a JOIN {VERSIONS} v
                    ON v.article_id=a.id AND v.version=a.active_version
                    WHERE v.desktop AND v.content->>'visibility'='GUEST'
                      AND v.content->'reader'->>'image'=$1
                )
            """, path)

    async def administration(self):
        async with self.transaction() as (connection, revision):
            featured = await connection.fetchval(f"SELECT featured FROM {HEAD}")
            categories = await connection.fetch(f"SELECT id,label,position,revision FROM {CATEGORIES} ORDER BY position,id")
            articles = await connection.fetch(f"""
                SELECT a.id, a.draft, a.revision, a.active_version, a.last_version,
                       v.content, v.desktop, v.ai
                FROM {ARTICLES} a LEFT JOIN {VERSIONS} v
                  ON v.article_id=a.id AND v.version=a.active_version
                ORDER BY a.updated_at DESC, a.id
            """)
        return {"featured": {"articles": list(featured), "revision": revision},
                "categories": [dict(category) for category in categories], "articles": [
            {"id": row["id"], "draft": json.loads(row["draft"]), "revision": row["revision"],
             "publishedVersion": row["active_version"], "lastVersion": row["last_version"],
             "publishedVisibility": json.loads(row["content"]).get("visibility", "LOGIN") if row["content"] else None,
             "draftChanged": row["content"] is None or row["draft"] != row["content"],
             "desktop": row["desktop"] or False, "ai": row["ai"] or False}
            for row in articles
        ]}

    @staticmethod
    def expect(row, expected):
        if (row["revision"] if row else 0) != expected:
            raise KnowledgeError("KNOWLEDGE_REVISION_CONFLICT", 409)

    @staticmethod
    async def bump(connection):
        await connection.execute(f"UPDATE {HEAD} SET revision=revision+1")

    async def apply_catalog_release(self, release, actor):
        """Apply a reviewed catalog revision atomically, keeping all previous versions."""
        async with self.transaction(write=True) as (connection, head):
            if await connection.fetchval("SELECT current_database()") != release.database:
                raise KnowledgeError("KNOWLEDGE_RELEASE_DATABASE_MISMATCH", 409)
            already_applied = head == release.expectedHead + 1
            if head != release.expectedHead and not already_applied:
                raise KnowledgeError("KNOWLEDGE_RELEASE_CONFLICT", 409)
            for category in release.categories:
                row = await connection.fetchrow(
                    f"SELECT label,position,revision FROM {CATEGORIES} WHERE id=$1", category.id,
                )
                if already_applied:
                    if not row or (row["label"], row["position"]) != (category.label, category.position):
                        raise KnowledgeError("KNOWLEDGE_RELEASE_CONFLICT", 409)
                    continue
                self.expect(row, category.baseRevision)
                await connection.execute(f"""
                    UPDATE {CATEGORIES} SET label=$2,position=$3,revision=revision+1
                    WHERE id=$1 AND (label,position) IS DISTINCT FROM ($2,$3)
                """, category.id, category.label, category.position)
            for entry in release.entries:
                content = entry.content.model_dump(mode="json")
                content["reader"] = entry.content.reader.model_dump(mode="json", exclude_none=True)
                if content["coverImage"] is None:
                    content.pop("coverImage")
                if entry.ai and not content["excerpts"]:
                    raise KnowledgeError("KNOWLEDGE_APPROVED_EXCERPT_REQUIRED", 422)
                row = await connection.fetchrow(f"""
                    SELECT a.revision,a.last_version,a.draft,v.content,v.desktop,v.ai
                    FROM {ARTICLES} a LEFT JOIN {VERSIONS} v
                    ON v.article_id=a.id AND v.version=a.active_version
                    WHERE a.id=$1
                """, entry.id)
                if already_applied:
                    if not row or not row["content"] or json.loads(row["content"]) != content or (
                        row["desktop"], row["ai"]
                    ) != (entry.desktop, entry.ai):
                        raise KnowledgeError("KNOWLEDGE_RELEASE_CONFLICT", 409)
                    continue
                self.expect(row, entry.baseRevision)
                if row and (row["draft"] != row["content"] or
                            json.loads(row["content"]).get("visibility", "LOGIN") != content["visibility"] or
                            (row["desktop"], row["ai"]) != (entry.desktop, entry.ai)):
                    raise KnowledgeError("KNOWLEDGE_RELEASE_CONFLICT", 409)
                await self.require_category(connection, content["categoryId"])
                version = row["last_version"] + 1 if row else 1
                encoded = json.dumps(content, ensure_ascii=False)
                await connection.execute(f"""
                    INSERT INTO {ARTICLES}(id,draft,revision,updated_by,last_version,active_version)
                    VALUES($1,$2,1,$3,$4,$4)
                    ON CONFLICT(id) DO UPDATE SET draft=EXCLUDED.draft,revision={ARTICLES}.revision+1,
                      updated_by=EXCLUDED.updated_by,updated_at=now(),
                      last_version=EXCLUDED.last_version,active_version=EXCLUDED.active_version
                """, entry.id, encoded, actor, version)
                await connection.execute(f"""
                    INSERT INTO {VERSIONS}(article_id,version,content,desktop,ai,published_by)
                    VALUES($1,$2,$3,$4,$5,$6)
                """, entry.id, version, encoded, entry.desktop, entry.ai, actor)
            if not already_applied:
                await self.bump(connection)
            return {"revision": release.expectedHead + 1, "entries": len(release.entries), "applied": not already_applied}

    @staticmethod
    async def require_category(connection, category):
        if not await connection.fetchval(f"SELECT EXISTS(SELECT FROM {CATEGORIES} WHERE id=$1)", category):
            raise KnowledgeError("KNOWLEDGE_CATEGORY_REQUIRED", 422)

    async def save_category(self, identifier, value):
        async with self.transaction(write=True) as (connection, _):
            row = await connection.fetchrow(f"SELECT revision FROM {CATEGORIES} WHERE id=$1", identifier)
            self.expect(row, value.expectedRevision)
            await connection.execute(f"""
                INSERT INTO {CATEGORIES}(id,label,position,revision) VALUES($1,$2,$3,1)
                ON CONFLICT(id) DO UPDATE SET label=EXCLUDED.label, position=EXCLUDED.position, revision={CATEGORIES}.revision+1
            """, identifier, value.label, value.position)
            await self.bump(connection)

    async def delete_category(self, identifier, expected):
        async with self.transaction(write=True) as (connection, _):
            row = await connection.fetchrow(f"SELECT revision FROM {CATEGORIES} WHERE id=$1", identifier)
            if row is None:
                raise KnowledgeError("KNOWLEDGE_NOT_FOUND", 404)
            self.expect(row, expected)
            used = await connection.fetchval(f"""
                SELECT EXISTS(
                    SELECT FROM {ARTICLES} a LEFT JOIN {VERSIONS} v
                      ON v.article_id=a.id AND v.version=a.active_version
                    WHERE a.draft->>'categoryId'=$1 OR v.content->>'categoryId'=$1
                )
            """, identifier)
            if used:
                raise KnowledgeError("KNOWLEDGE_CATEGORY_IN_USE", 409)
            await connection.execute(f"DELETE FROM {CATEGORIES} WHERE id=$1", identifier)
            await self.bump(connection)

    async def save_article(self, identifier, content, expected, external_key, actor):
        async with self.transaction(write=True) as (connection, _):
            row = await connection.fetchrow(f"SELECT revision,external_key FROM {ARTICLES} WHERE id=$1", identifier)
            self.expect(row, expected)
            await self.require_category(connection, content["categoryId"])
            if row and row["external_key"] != external_key:
                raise KnowledgeError("KNOWLEDGE_SOURCE_IDENTITY_CHANGED", 409)
            await connection.execute(f"""
                INSERT INTO {ARTICLES}(id,external_key,draft,revision,updated_by) VALUES($1,$2,$3,1,$4)
                ON CONFLICT(id) DO UPDATE SET draft=EXCLUDED.draft, revision={ARTICLES}.revision+1,
                  updated_by=EXCLUDED.updated_by, updated_at=now()
            """, identifier, external_key, json.dumps(content, ensure_ascii=False), UUID(actor))

    async def publish(self, identifier, value, actor):
        async with self.transaction(write=True) as (connection, _):
            row = await connection.fetchrow(f"SELECT * FROM {ARTICLES} WHERE id=$1", identifier)
            if row is None:
                raise KnowledgeError("KNOWLEDGE_NOT_FOUND", 404)
            self.expect(row, value.expectedRevision)
            draft = json.loads(row["draft"])
            if value.ai and not draft["excerpts"]:
                raise KnowledgeError("KNOWLEDGE_APPROVED_EXCERPT_REQUIRED", 422)
            await self.require_category(connection, draft["categoryId"])
            version = row["last_version"] + 1
            await connection.execute(f"""
                INSERT INTO {VERSIONS}(article_id,version,content,desktop,ai,published_by)
                VALUES($1,$2,$3,$4,$5,$6)
            """, identifier, version, row["draft"], value.desktop, value.ai, UUID(actor))
            await connection.execute(f"""
                UPDATE {ARTICLES} SET active_version=$2,last_version=$2,revision=revision+1,
                  updated_by=$3,updated_at=now() WHERE id=$1
            """, identifier, version, UUID(actor))
            await self.bump(connection)

    async def withdraw(self, identifier, expected, actor):
        async with self.transaction(write=True) as (connection, _):
            row = await connection.fetchrow(f"SELECT revision,active_version FROM {ARTICLES} WHERE id=$1", identifier)
            if row is None:
                raise KnowledgeError("KNOWLEDGE_NOT_FOUND", 404)
            self.expect(row, expected)
            if row["active_version"] is not None:
                await connection.execute(f"""
                    UPDATE {ARTICLES} SET active_version=NULL,revision=revision+1,
                      updated_by=$2,updated_at=now() WHERE id=$1
                """, identifier, UUID(actor))
                await self.bump(connection)

    async def delete_article(self, identifier, expected):
        async with self.transaction(write=True) as (connection, _):
            row = await connection.fetchrow(f"SELECT revision,active_version FROM {ARTICLES} WHERE id=$1", identifier)
            if row is None:
                raise KnowledgeError("KNOWLEDGE_NOT_FOUND", 404)
            self.expect(row, expected)
            if row["active_version"] is not None:
                raise KnowledgeError("KNOWLEDGE_WITHDRAW_REQUIRED", 409)
            await connection.execute(f"DELETE FROM {ARTICLES} WHERE id=$1", identifier)
