import asyncio

from yhcpower_platform.knowledge.service import KnowledgeService


def article(identifier, title, *texts, visibility="GUEST"):
    return {
        "id": identifier, "version": 1, "title": title, "aliases": [title], "reader": {"order": 1},
        "sourceVersion": "1", "sourceSha256": "0" * 64, "desktop": True, "ai": True, "visibility": visibility,
        "excerpts": [{"id": f"{identifier}-{index}", "layerId": "A", "section": "说明", "text": text, "sources": []}
                     for index, text in enumerate(texts)],
    }


WIND = article("WIND", "风电入门", "风太大时，风机会主动停下来保护自己。", "叶片会转动角度，少接一点风。", "塔筒越高，风越稳。")
SOLAR = article("SOLAR", "光伏入门", "板子越热，发电反而越少。", "影子挡住一块，整串都会变弱。")


class Repository:
    def __init__(self, *rows):
        self.rows = rows

    async def publication(self):
        return {"revision": 1, "categories": [], "articles": list(self.rows)}


def found(question, *rows):
    results, _ = asyncio.run(KnowledgeService(Repository(*rows)).search_for_ai(question, {}))
    return results


def test_question_answered_only_in_the_body_finds_the_article():
    results = found("叶片为什么会转动角度", WIND, SOLAR)
    assert [row["id"] for row in results] == ["WIND"]
    assert results[0]["excerpts"][0]["id"] == "WIND-1"


def test_unrelated_questions_and_filler_words_find_nothing():
    for question in ("给我讲个笑话", "今天天气怎么样", "为什么会这样", "附近哪里有好吃的"):
        assert found(question, WIND, SOLAR) == []


def test_body_of_a_member_article_neither_appears_nor_refuses_the_answer():
    member = {**WIND, "visibility": "MEMBER"}
    service = KnowledgeService(Repository(member, SOLAR))
    results, _ = asyncio.run(service.search_for_ai("叶片为什么会转动角度", {}))
    assert results == []
    assert asyncio.run(service.restricted_match_for_ai("叶片为什么会转动角度", {})) is False


def test_everyday_words_reach_the_article_that_uses_another_word():
    assert [row["id"] for row in found("风车会不会主动停下来", WIND, SOLAR)] == ["WIND"]
