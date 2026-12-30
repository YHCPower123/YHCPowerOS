"""Validate and apply a reviewed knowledge catalog bundle in one transaction."""

import argparse
import asyncio
import json
import os
from pathlib import Path
import re
from uuid import UUID

from pydantic import Field, model_validator

from .models import Article, Excerpt, Identifier, Input, ReaderMedia, Revision, ShortText
from .repository import PostgresKnowledgeRepository


class ReleaseArticle(Article):
    reader: ReaderMedia


class Entry(Input):
    id: Identifier
    baseRevision: Revision
    desktop: bool
    ai: bool
    content: ReleaseArticle


class Category(Input):
    id: Identifier
    label: ShortText
    position: int = Field(strict=True, ge=0, le=9999)
    baseRevision: Revision


class Successor(Input):
    oldId: Identifier
    preferredId: Identifier


class CatalogRelease(Input):
    revision: ShortText
    database: ShortText
    expectedHead: Revision
    categories: list[Category] = Field(min_length=1, max_length=100)
    entries: list[Entry] = Field(min_length=1, max_length=1000)
    retained: list[Identifier]
    hideWhenReadable: list[Successor]

    @model_validator(mode="after")
    def validate_entities(self):
        categories = {item.id for item in self.categories}
        entries = {item.id for item in self.entries}
        retained = set(self.retained)
        if len(entries) != len(self.entries) or len(categories) != len(self.categories) or entries & retained:
            raise ValueError("Conflicting release identities")
        for item in self.entries:
            if item.content.categoryId not in categories or not (item.ai or item.desktop):
                raise ValueError("Article without a release category or channel")
            for link in item.content.reader.links or []:
                if link not in entries | retained:
                    raise ValueError("Unknown compatibility destination")
        supersedes = {(old_id, item.id) for item in self.entries for old_id in item.content.reader.supersedes or []}
        if supersedes != {(item.oldId, item.preferredId) for item in self.hideWhenReadable}:
            raise ValueError("Compatibility plans do not match the reader metadata")
        return self


def chapter_units(text):
    heading, lines = "", []
    for line in text.splitlines():
        match = re.match(r"^#{2,4}\s+(.+)", line)
        if match:
            if lines:
                yield heading, "\n".join(lines)
            heading, lines = match[1], []
        else:
            lines.append(line)
    if lines:
        yield heading, "\n".join(lines)


def reviewed_excerpt_units(article):
    """Keep paragraphs and complete table rows as individually citable units."""
    existing = {part.text for part in article.excerpts}
    for layer in article.layers:
        count = 0
        for heading, chapter in chapter_units(layer.text):
            section = (heading or article.title)[:155]
            paragraphs = [unit.strip() for unit in re.split(r"\n\s*\n", chapter) if unit.strip()]
            tables = [unit for unit in paragraphs if unit.startswith("|")]
            prose = [unit for unit in paragraphs if not unit.startswith("|")]
            selected = [*tables[:1], *prose[:1]]
            for unit in selected:
                if count >= 8:
                    break
                if len(unit) > 1400:
                    lines = unit.splitlines()
                    if unit.startswith("|") and len(lines) > 2:
                        picked = lines[:2]
                        for line in lines[2:]:
                            if sum(len(p) + 1 for p in picked) + len(line) > 1400:
                                break
                            picked.append(line)
                        unit = "\n".join(picked) if len(picked) > 2 else ""
                    else:
                        boundary = max(unit.rfind(c, 0, 1400) for c in "。；！？\n")
                        unit = unit[:boundary + 1] if boundary >= 24 else ""
                if not 12 <= len(unit) <= 1400 or unit in existing:
                    continue
                count += 1
                existing.add(unit)
                identifier = f"node-{layer.id}-{count}"
                yield Excerpt(id=identifier, section=section, text=unit, sources=[
                    {"id": identifier, "title": article.title, "locator": ("正文 " + layer.id + " · " + section)[:180]},
                ])


def build_retrieval(release):
    for entry in release.entries:
        article = entry.content
        if not entry.ai:
            continue
        article.excerpts = [*article.excerpts, *reviewed_excerpt_units(article)][:24]
        if not article.excerpts:
            article.excerpts = [Excerpt(id="summary", section="摘要", text=article.summary, sources=[
                {"id": "source-summary", "title": article.title, "locator": "摘要"},
            ])]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--apply-actor", type=UUID)
    args = parser.parse_args()
    release = CatalogRelease.model_validate_json(args.file.read_bytes())
    build_retrieval(release)
    evidence = {"release": release.revision, "database": release.database, "entries": len(release.entries),
                "searchable": sum(item.ai and bool(item.content.excerpts) for item in release.entries)}
    if args.apply_actor:
        repository = PostgresKnowledgeRepository(os.environ["DATABASE_URL"])
        evidence.update(asyncio.run(repository.apply_catalog_release(release, args.apply_actor)))
    print(json.dumps(evidence))


if __name__ == "__main__":
    main()
