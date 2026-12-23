import asyncio
import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from test_platform_knowledge import published
from yhcpower_platform.identity_oem.product_web_login import WEB_ROUTES
from yhcpower_platform.knowledge.models import SaveFeatured
from yhcpower_platform.knowledge.service import KnowledgeService
from yhcpower_platform.response_compression import COMPRESSED_PATHS


class Library:
    def __init__(self, featured=()):
        self.revision, self.featured, self.reads = 4, list(featured), 0

    async def head_revision(self):
        return self.revision

    async def publication(self):
        self.reads += 1
        rows = []
        for identifier, category, order in (("pv-2", "PV", 12), ("pv-1", "PV", 11), ("es-1", "ES", 21), ("old", "PV", None)):
            row = {**published(identifier, desktop=True, ai=True), "categoryId": category}
            rows.append({**row, **({"reader": {"order": order, "image": "/covers/x.jpg"}} if order else {})})
        rows.append({**published("hidden", desktop=False, ai=True), "categoryId": "PV"})
        return {"revision": self.revision, "featured": self.featured, "articles": rows,
                "categories": [{"id": "PV", "label": "光伏", "position": 1}, {"id": "ES", "label": "储能", "position": 2}]}


def test_home_counts_what_the_library_lists_and_never_carries_article_text():
    home = asyncio.run(KnowledgeService(Library()).home())
    assert [(row["id"], row["count"]) for row in home["categories"]] == [("PV", 2), ("ES", 1)]
    assert [row["id"] for row in home["featured"]] == ["pv-1", "es-1"]
    text = json.dumps(home, ensure_ascii=False)
    assert "完整正文" not in text and "excerpts" not in text and "/covers/" not in text


def test_chosen_articles_keep_their_order_and_unavailable_ones_drop_out():
    service = KnowledgeService(Library(["es-1", "hidden", "gone", "pv-2"]))
    assert [row["id"] for row in asyncio.run(service.home())["featured"]] == ["es-1", "pv-2"]
    assert asyncio.run(service.snapshot(False))["featured"] == ["es-1", "pv-2"]
    assert "featured" not in asyncio.run(KnowledgeService(Library()).snapshot())


def test_home_is_worked_out_again_only_after_a_publication():
    async def run():
        library = Library()
        service = KnowledgeService(library)
        await service.home()
        await service.home()
        assert library.reads == 1
        library.revision, library.featured = 5, ["pv-2"]
        assert [row["id"] for row in (await service.home())["featured"]] == ["pv-2"]
    asyncio.run(run())




def test_featured_list_is_short_and_has_no_repeats():
    assert SaveFeatured(expectedRevision=1, articles=["a", "b"]).articles == ["a", "b"]
    for articles in (["a", "a"], [f"a{n}" for n in range(9)]):
        with pytest.raises(ValidationError):
            SaveFeatured(expectedRevision=1, articles=articles)
