import re
import unicodedata
from difflib import SequenceMatcher
from functools import lru_cache
from hashlib import sha256
from math import log
from urllib.parse import parse_qs, urlsplit

from pydantic import ValidationError

from .reading import anchored
from .models import Excerpt, KnowledgeError
from ..teams.library import PREFIX
from .visual_references import VisualReference, visual_references, visual_topic_matches


def normalize(text):
    return unicodedata.normalize("NFKC", text).lower()


def compact_search_text(text):
    return "".join(filter(str.isalnum, normalize(text)))


def _question_search_terms(question):
    # Normalize an ordinary description of this ratio, not its value or denominator.
    # A candidate still has to contain the named term in its published material.
    query = compact_search_text(question)
    terms = []
    if re.search(r"覆盖(?:全厂|全站|全场|工厂|企业|全部|总)?(?:用电|负荷)(?:量)?的?(?:比例|比率|百分比)", query):
        terms.append("用电覆盖率")
    if "光伏消纳率" in query:
        terms.append("光伏自用率")
    return tuple(terms)


_SYSTEM_GUIDES = {
    "光伏系统": "PV-ARTICLE-20",
    "储能系统": "ES-GUIDE",
    "风电系统": "WIND-GUIDE",
    "充电桩系统": "EVSE-GUIDE",
    "微电网与耦合系统": "MG-GUIDE",
}

# These legacy unit and duration entries are covered by the new authored articles.
_LEGACY_EQUIVALENTS = {
    "BF-ARTICLE-01": ("KN-01-0001", "KN-01-0002", "KN-01-0003"),
    "ES-ARTICLE-04": ("KN-01-0004",),
}


def system_guide_id(question):
    topic = re.sub(r"^(?:请)?(?:介绍一下|介绍|什么是)|是什么$", "", compact_search_text(question))
    topic = re.sub(r"^(?:看看|查看|看)|(?:的)?(?:3d|三维)(?:图|模型)?$", "", topic)
    return _SYSTEM_GUIDES.get(topic)


def select_answer_media(question, citations, images, visuals):
    query = compact_search_text(question)

    def overlap(label):
        return SequenceMatcher(None, compact_search_text(label), query, autojunk=False).find_longest_match().size

    headings = {(row["articleId"], row["version"], row["excerptId"]): (row["title"], row["section"])
                for row in citations}

    def image_score(item):
        return max(map(overlap, headings[item["articleId"], item["version"], item["excerptId"]]))

    photo = max(images, key=image_score, default=None)
    # One character in common says nothing about the scene; the article's own order decides then.
    visual = max(visuals, key=lambda item: overlap(item["label"]) if overlap(item["label"]) > 1 else 0, default=None)
    if visual:
        match = overlap(visual["label"])
        if photo is None or re.search(r"3d|三维", query) or match >= max(4, image_score(photo)):
            return {"visualReferences": [visual]}
    return {"knowledgeMedia": [photo]} if photo else {}


def score(item, question, extra_aliases=()):
    query = normalize(question)
    compact_query = compact_search_text(query)
    title = compact_search_text(item["title"])
    if title and title in compact_query:
        return 100 + len(title)
    if visual_topic_matches(item["id"], item["version"], compact_query):
        return 80
    matches = []
    for term in _question_search_terms(question):
        if any(term in compact_search_text(part["section"] + part["text"])
               for part in item.get("excerpts", ())):
            matches.append(60 + len(term))
    for alias in (*item["aliases"], *extra_aliases):
        term = normalize(alias).strip()
        if len(term) < 2:
            continue
        if term.isascii():
            matched = re.search(r"(?<![a-z0-9])" + re.escape(term) + r"(?![a-z0-9])", query)
        else:
            compact_term = "".join(filter(str.isalnum, term))
            matched = len(compact_term) >= 2 and compact_term in compact_query
        if matched:
            matches.append(len(term))
    for excerpt in item.get("excerpts", ()):
        heading = compact_search_text(re.sub(r"^\s*\d+(?:[.、）)]|\s)+", "", excerpt["section"].split(" · ", 1)[0]))
        if len(heading) >= 3 and heading in compact_query:
            matches.append(40 + len(heading))
    if (item.get("reader") or {}).get("order") and not compact_query.isascii():
        # Published authored titles also match ordinary questions that omit punctuation
        # or use different connective words. Short generic overlaps stay below the cutoff.
        common = re.sub(r"是什么|有什么|怎么看|怎么读|怎么做|怎么算|怎样|如何|为什么|到底|有什么区别", "", compact_query)
        words = lambda text: {text[index:index + 2] for index in range(len(text) - 1)}
        query_words = words(common)
        candidates = (title, *(compact_search_text(alias) for alias in item["aliases"]))
        similarity = max((len(query_words & words(term)) for term in candidates), default=0)
        if similarity >= 3:
            matches.append(4 * similarity)
    return max(matches, default=0)



def _minor_spelling_term(question, terms):
    # Only a unique, nearby *published term*, never a fabricated synonym or a short unit.
    query = compact_search_text(question)
    query = re.sub(r"^(?:请问|请解释|解释一下|解释|什么是)", "", query)
    query = re.sub(r"(?:有什么作用|是做什么的|是什么意思|是什么|怎么理解|有什么区别|如何理解|呢)$", "", query)
    if not 3 <= len(query) <= 40 or query.isascii() and len(query) < 4:
        return None

    def near(term):
        if not 3 <= len(term) <= 40 or term.isascii() and len(term) < 4 or abs(len(query) - len(term)) > 1 or term == query:
            return False
        if len(term) == len(query):
            differences = [i for i, pair in enumerate(zip(query, term)) if pair[0] != pair[1]]
            return len(differences) == 1 or (len(differences) == 2 and differences[1] == differences[0] + 1
                and query[differences[0]] == term[differences[1]] and query[differences[1]] == term[differences[0]])
        short, long = sorted((term, query), key=len)
        return any(long[:i] + long[i + 1:] == short for i in range(len(long)))

    matches = {compact_search_text(term) for term in terms if near(compact_search_text(term))}
    return next(iter(matches)) if len(matches) == 1 else None


# Words that carry no subject. They must not make two texts look related.
_FILLER = re.compile(
    r"请问|是不是|能不能|会不会|要不要|可不可以|有没有|为什么|是什么|什么|怎么样|怎么办|怎么|怎样|如何|多少|多久|哪里|哪个|哪些"
    r"|可以|应该|需要|一下|一个|一般|大概|到底|我们|我家|你们|他们|自己|这个|那个|还是|或者|因为|所以|时候|今天|明天|昨天|现在"
    r"|[的了吗呢吧啊呀么我你您他她它是在和与就都也还很会能要把被给让对着过又再请帮]"
)
# What people say, and the word the articles use for it.
_EVERYDAY = {
    "大风车": "风机", "风车": "风机", "风力发电机": "风机", "风电厂": "风电场", "变速箱": "齿轮箱", "太阳能板": "光伏板", "太阳能": "光伏",
    "电池柜": "储能柜", "充电宝": "储能", "电瓶车": "电动车", "新能源车": "电动车", "停电了": "停电", "灰尘": "灰", "落灰": "灰",
    "回收成本": "回本", "本钱": "回本", "吵": "声音", "噪音": "声音", "噪声": "声音", "结了冰": "结冰", "有冰": "结冰",
}
_EVERYDAY_WORD = re.compile("|".join(sorted(_EVERYDAY, key=len, reverse=True)))
# Above this a title or alias match is specific enough to stand without the body.
_FIRM_TITLE_RANK = 17
# Up to here a title or alias match may still be a coincidence, so the AI is asked which article fits.
_UNSURE_TITLE_RANK = 20
# Share of the question's subject that a body must cover before it counts as related.
_BODY_COVERAGE = 0.4
# A lower share is enough for an article that is well ahead of every other one.
_BODY_LEADER = 0.28
_BODY_LEAD = 1.35
_BODY_WEIGHT = 16


def _subject_pairs(text):
    parts = _FILLER.sub(" ", _EVERYDAY_WORD.sub(lambda word: _EVERYDAY[word[0]], normalize(text)))
    return {part[index:index + 2] for part in re.findall(r"[^\W_]+", parts) for index in range(len(part) - 1)}


@lru_cache(maxsize=4096)
def _excerpt_pairs(section, text):
    return frozenset(_subject_pairs(section + " " + text))


def _body_ranks(rows, query):
    """Rank rows by how much of the question's subject one passage of their body covers."""
    wanted = _subject_pairs(query)
    if len(wanted) < 2:
        return {}
    # In a full question the names of an article count as one more passage. A short one may only be a misspelt name.
    named = len(wanted) >= 5
    bodies = {row["id"]: [_excerpt_pairs(row["title"], " ".join(row["aliases"])) if named else frozenset(),
                          *(_excerpt_pairs(part["section"], part["text"]) for part in row["excerpts"])]
              for row in rows if row["excerpts"]}
    found = {identifier: wanted & frozenset().union(*parts)
             for identifier, parts in bodies.items()}
    total = len(bodies)
    # A pair that few articles use says more about the subject than a common one.
    weight = {pair: log(1 + total / (1 + sum(pair in pairs for pairs in found.values()))) for pair in wanted}
    whole = sum(weight.values())
    shares = {}
    for identifier, parts in bodies.items():
        if len(found[identifier]) < 2:
            continue
        passage = max(sum(weight[pair] for pair in wanted & pairs) for pairs in parts)
        article = sum(weight[pair] for pair in found[identifier])
        shares[identifier] = (0.7 * passage + 0.3 * article) / whole
    first, second = (sorted(shares.values(), reverse=True) + [0, 0])[:2]
    needed = min(_BODY_COVERAGE, max(_BODY_LEADER, second * _BODY_LEAD))
    return {identifier: _BODY_WEIGHT * share for identifier, share in shares.items()
            if share >= _BODY_COVERAGE or share == first >= needed}


_OF_OUR_OWN = re.compile(r"我们(?:公司|单位|团队|部门|内部|自己)|(?:本|咱们)(?:公司|单位|团队)|内部|公司(?:的)?(?:规定|要求|制度|流程|标准)|^我们|[，,。]我们")


def _topic_excerpts(excerpts, question):
    """The passages that share most of the question's subject come first, otherwise the published order."""
    wanted = _subject_pairs(question)
    return sorted(excerpts, key=lambda part: -len(wanted & _excerpt_pairs(part["section"], part["text"])))


def _ranked_ai_candidates(eligible, query, aliases, *, body=True):
    replacements = {
        identifier: (*reader.get("supersedes", ()), *_LEGACY_EQUIVALENTS.get(identifier, ()))
        for identifier, row in eligible.items() if (reader := row.get("reader") or {}).get("order")
    }
    superseded = {old_id for old_ids in replacements.values() for old_id in old_ids}
    overview = system_guide_id(query)
    ranked = []
    for identifier, row in eligible.items():
        if identifier in superseded:
            continue
        inherited = [term for old_id in replacements.get(identifier, ()) if (old := eligible.get(old_id))
                     for term in (old["title"], *old["aliases"], *aliases.get(old_id, ()))]
        rank = 200 if identifier == overview and (row.get("reader") or {}).get("order") else score(
            row, query, (*aliases.get(identifier, ()), *inherited)
        )
        ranked.append((rank, row))
    if not any(rank for rank, _ in ranked):
        term = _minor_spelling_term(query, [term for _, row in ranked
            for term in (*row["aliases"], *aliases.get(row["id"], ()))])
        if term:
            spelling_matches = [(score(row, term, aliases.get(row["id"], ())), row) for _, row in ranked]
            if len({row["id"] for rank, row in spelling_matches if rank}) == 1:
                ranked, query = spelling_matches, term
    if body and max((rank for rank, _ in ranked), default=0) < _FIRM_TITLE_RANK:
        covered = _body_ranks([row for _, row in ranked], query)
        ranked = [(rank + covered.get(row["id"], 0), row) for rank, row in ranked]
    return ranked, query


def wechat_identity(source):
    if source is None:
        return None
    url = urlsplit(source["originalUrl"])
    if url.path.startswith("/s/"):
        return url.path.rstrip("/")
    args = parse_qs(url.query)
    keys = ("__biz", "mid", "idx")
    if any(len(args.get(key, [])) != 1 for key in keys):
        raise KnowledgeError("KNOWLEDGE_WECHAT_IDENTITY_REQUIRED", 422)
    return "/s?" + "|".join(args[key][0] for key in keys)


# A document selector and a request for a literal in the body have different jobs.
# A single positive operand is unambiguous. Comparisons and lists keep normal ranking.
_CONTAINS = re.compile(
    r'(?<![不未无包])(?:包含|含有?|带有?)\s*'
    r'(?:[“"「‘『\']([^”"」’』\'\n]+)[”"」’』\']|'
    r'([^\s，。！？、“"「」‘’『』\']+?)(?=的?(?:原句|句子|原文|段落)))'
)


def exact_quote_request(question):
    return bool(re.search(r"逐字|原话|原文|原句|直接引用|精确引用|只引用", question)
                or ("引用" in question and _CONTAINS.search(question)))


def _body_term(question):
    matches = list(_CONTAINS.finditer(question))
    if len(matches) != 1:
        return None
    match = matches[0]
    rest = question[:match.start()] + question[match.end():]
    if re.search(r'[“"「‘『\']|对比|比较|分别|概览|概述', rest):
        return None
    return (match[1] or match[2]).strip() or None


def _matching_excerpts(row, question, term):
    # Keep the trusted publication ID, layer, version and digest. Only return
    # verbatim substrings, never the model's rendering of the requested words.
    sentence = re.search(r'原句|句子|那一句', question)
    matches = []
    for part in row['excerpts']:
        if term not in normalize(part['text']):
            continue
        if not sentence:
            matches.append(part)
            continue
        layer = next(layer for layer in row['layers'] if layer['id'] == part['layerId'])
        for unit in re.split(r'(?<=[。！？!?])|(?<=\.)\s+|\n', part['text']):
            text = unit.strip()
            if term in normalize(text) and layer['text'].count(text) == 1:
                matches.append({**part, 'text': text})
    return matches


def relevant_excerpts(excerpts, question, introduction_heading=None):
    # The AI only receives a short excerpt window; choose it before that limit.
    # Keep stable identifiers and original text for the citation recheck.
    if len(excerpts) <= 2:
        return excerpts
    query = compact_search_text(question) + "".join(_question_search_terms(question))

    def overlap(text):
        value = "".join(filter(str.isalnum, normalize(text)))
        length = SequenceMatcher(None, query, value, autojunk=False).find_longest_match().size
        return length if length >= 2 else 0

    def relevance(part):
        heading, body = overlap(part["section"]), overlap(part["text"])
        return part["section"] != introduction_heading, max(heading, body), heading + body, heading

    return sorted(excerpts, key=relevance, reverse=True)


def chapter_excerpts(identifier, content):
    layers = content["layers"]
    if content["kind"] != "KNOWLEDGE" or not all(re.match(r"^##\s", layer["text"].lstrip()) for layer in layers):
        return None
    prefix = identifier if len(identifier) <= 46 else sha256(identifier.encode()).hexdigest()[:24]
    chapters = re.split(r"(?m)^##\s+", "\n\n".join(layer["text"].strip() for layer in layers))[1:]
    excerpts = []
    try:
        for chapter, section in enumerate(chapters, 1):
            heading, _, body = section.partition("\n")
            for block in re.split(r"\n[^\S\n]*\n", body):
                unit = block.strip()
                if not unit or unit == "---" or all(re.fullmatch(r"[-*]\s+\[[^\]]+\]\(knowledge:[\w-]+\)", line)
                                                       for line in unit.splitlines()):
                    continue
                kind = "要点"
                if unit.startswith("|"):
                    kind = "对照表"
                elif re.match(r"^\d+[.)]\s", unit):
                    kind = "步骤"
                elif unit.startswith("> "):
                    kind = "提示"
                    unit = "\n".join(line.removeprefix("> ") for line in unit.splitlines())
                part = len(excerpts) + 1
                excerpts.append(Excerpt(id=f"{prefix}-C{part}", section=f"{heading.strip()} · {kind}", text=unit,
                                        sources=[{"id": f"{prefix}-S{part}", "title": content["title"],
                                                  "locator": f"第 {chapter} 节 · {heading.strip()} · {kind}"}]).model_dump(mode="json"))
    except ValidationError as error:
        raise KnowledgeError("KNOWLEDGE_CHAPTER_UNIT_INVALID", 422) from error
    if len(excerpts) > 24:
        raise KnowledgeError("KNOWLEDGE_CHAPTER_UNIT_INVALID", 422)
    return excerpts


def reader_allows(row, authenticated, *, member=False):
    visibility = row.get("visibility", "LOGIN")
    # The current identity provider verifies sign-in. OEM membership requires
    # a separate verified entitlement before it can unlock any detail.
    # Articles of a team are only ever read for that team (KnowledgeService.articles).
    return visibility == "GUEST" or authenticated and (visibility == "LOGIN" or visibility in ("MEMBER", "TEAM") and member)


def outline(card):
    """A card without the article itself: enough to list, search by title, show its picture and open it."""
    listed = {key: value for key, value in card.items() if key not in ("layers", "sources")}
    reader = {key: value for key, value in card.get("reader", {}).items() if key not in ("figure", "demo")}
    return {**listed, "layers": [], "sources": [], **({"reader": reader} if "reader" in card else {}),
            **({"contents": "OUTLINE"} if card["layers"] else {})}


class KnowledgeService:
    async def require_reader_media(self, identifier, version, path, authenticated):
        publication = await self.repository.publication()
        row = next((item for item in publication['articles'] if item['id'] == identifier and item['desktop']), None)
        if row is None:
            raise KnowledgeError('KNOWLEDGE_ARTICLE_NOT_FOUND', 404)
        if row['version'] != version:
            raise KnowledgeError('KNOWLEDGE_MEDIA_VERSION_CHANGED', 409)
        if not reader_allows(row, authenticated):
            raise KnowledgeError('KNOWLEDGE_MEDIA_NOT_READABLE', 403)
        reader = row.get('reader') or {}
        demo = (reader.get('demo') or {}).get('path')
        if path not in (reader.get('image'), reader.get('thumbnail'), demo) and not (
                demo and path in ('/knowledge-v2/runtime/runtime.js', '/knowledge-v2/runtime/runtime.css')):
            raise KnowledgeError('KNOWLEDGE_MEDIA_NOT_DECLARED', 403)

    def __init__(self, repository):
        self.repository = repository
        self.commerce = None
        self._home = None
        self._readings = {}
        self.models3d = None

    async def team_of(self, owner):
        """The team whose own articles the AI may use for this person now, or None."""
        return await self.repository.team_of(owner) if owner else None

    async def articles(self, team=None):
        """What is published, and with it the articles of this one team."""
        published = (await self.repository.publication())["articles"]
        return published if team is None else [*published, *await self.repository.team_articles(team)]

    async def scene_names(self):
        """The 3D scenes the admin shows; None when that cannot be told, and then every scene shows."""
        try:
            return await self.models3d.scene_names() if self.models3d else None
        except Exception:
            return None

    async def can_read_demo(self,path,authenticated):
        publication=await self.repository.publication()
        return any(row.get('desktop') and ((row.get('reader') or {}).get('demo') or {}).get('path')==path
            and reader_allows(row,authenticated) for row in publication['articles'])

    async def can_read_cover(self, path, authenticated, *, member=False):
        publication = await self.repository.publication()
        return any(row.get("desktop") and (row.get("reader") or {}).get("image") == path
                   and reader_allows(row, authenticated, member=member) for row in publication["articles"])

    async def snapshot(self, authenticated=True, *, member=False):
        publication = await self.repository.publication()
        scenes = await self.scene_names()
        cards = []
        retrieval = []
        for row in publication["articles"]:
            identity = {key: row[key] for key in ("id", "version", "title", "categoryId", "sourceVersion")}
            can_read = reader_allows(row, authenticated, member=member)
            reader = row.get("reader") or {}
            if row["desktop"]:
                if can_read:
                    card = {**identity, **{key: row[key] for key in (
                        "kind", "summary", "layers", "publishedAt", "externalSource", "sources",
                    )}}
                    references = visual_references(row["id"], row["version"], reader.get("visualAssets"), scenes)
                    if references:
                        card["visualReferences"] = references
                else:
                    card = {**identity, "kind": row["kind"], "summary": row["summary"], "publishedAt": row["publishedAt"],
                            "layers": [], "externalSource": None, "sources": [], "sourceVersion": None}
                # Preserve the old authenticated projection for legacy rows at
                # the same catalog revision. A newly published policy is explicit.
                if not authenticated or "visibility" in row:
                    card.update(visibility=row.get("visibility", "LOGIN"), canRead=can_read)
                public_reader = {key: reader[key] for key in ("order", "thumbnail", "scene") if key in reader and (
                    key != "scene" or row.get("visibility", "LOGIN") in ("GUEST", "LOGIN"))}
                if reader:
                    card["reader"] = reader if can_read else public_reader
                if can_read and row.get("coverImage") and not reader.get("thumbnail"):
                    card["coverImage"] = row["coverImage"]
                cards.append(card)
            if row["ai"] and can_read:
                retrieval.append({**identity, "aliases": row["aliases"], "excerpts": row["excerpts"]})
        cards.sort(key=lambda card: (card.get("reader") or {}).get("order") or 1001)
        displayed_categories = {card["categoryId"] for card in cards}
        snapshot = {
            "schemaVersion": 1, "revision": publication["revision"],
            "categories": [item for item in publication["categories"] if item["id"] in displayed_categories],
            "cards": cards, "retrieval": retrieval,
        }
        featured = [identifier for identifier in publication.get("featured") or [] if any(card["id"] == identifier for card in cards)]
        if featured:
            snapshot["featured"] = featured
        if not authenticated:
            snapshot["audience"] = "GUEST"
        return snapshot

    def keeps_published_reads(self):
        from .repository import PostgresKnowledgeRepository
        return isinstance(self.repository, PostgresKnowledgeRepository)

    async def publication_mark(self):
        """Changes with everything the library shows: its own publications and the names of the 3D scenes."""
        scenes = await self.scene_names()
        return await self.repository.head_revision(), None if scenes is None else frozenset(scenes.items())

    async def reading(self, authenticated=True, *, member=False):
        """The library as one kind of reader may see it, read once per publication: the list, and the articles by id."""
        revision, scenes = await self.repository.head_revision(), await self.scene_names()
        key = authenticated, member
        kept = self._readings.get(key)
        if kept is None or kept["mark"] != (revision, scenes):
            snapshot = await self.snapshot(authenticated, member=member)
            kept = {"mark": (snapshot["revision"], scenes), "revision": snapshot["revision"],
                    "outline": {**snapshot, "contents": "OUTLINE", "cards": [outline(card) for card in snapshot["cards"]],
                                "retrieval": [{key: row[key] for key in ("id", "aliases")} for row in snapshot["retrieval"]]},
                    "articles": {card["id"]: card for card in snapshot["cards"] if card.get("canRead", True)}}
            kept["words"] = {identifier: "\n".join(layer["text"] for layer in card["layers"]).lower()
                             for identifier, card in kept["articles"].items()}
            self._readings[key] = kept
        return kept

    async def home(self):
        """What the library shows first: categories and a few article cards, the same for every reader and without text."""
        if self._home is None or self._home["revision"] != await self.repository.head_revision():
            snapshot = await self.snapshot(False)
            cards = [card for card in snapshot["cards"] if "order" in card.get("reader", {})] or snapshot["cards"]
            first = {}
            for card in cards:
                first.setdefault(card["categoryId"], card["id"])
            featured = snapshot.get("featured") or [first[row["id"]] for row in snapshot["categories"] if row["id"] in first][:8]
            shown = {card["id"]: card for card in snapshot["cards"]}
            scenes = {}
            for card in cards:
                if scene := card.get("reader", {}).get("scene"):
                    scenes.setdefault(card["categoryId"], scene)
            self._home = {
                "schemaVersion": 1, "revision": snapshot["revision"],
                "categories": [{**row, "count": sum(card["categoryId"] == row["id"] for card in cards),
                                **({"scene": scenes[row["id"]]} if row["id"] in scenes else {})} for row in snapshot["categories"]],
                "featured": [{**{key: shown[identifier][key] for key in ("id", "version", "title", "categoryId", "kind", "summary", "visibility")},
                              "reader": {key: value for key, value in shown[identifier].get("reader", {}).items() if key in ("order", "thumbnail", "scene")}}
                             for identifier in featured],
            }
        return self._home

    async def search(self, query):
        results, _ = await self.search_for_ai(query, {})
        return results

    async def restricted_match_for_ai(self, query, aliases, *, member=False):
        publication = await self.repository.publication()
        candidates = {row["id"]: row for row in publication["articles"] if row["ai"]}
        # Only a named topic may refuse an answer; a resemblance to a member body may not.
        ranked, _ = _ranked_ai_candidates(candidates, query, aliases, body=False)
        best = max((rank for rank, _ in ranked), default=0)
        return bool(best) and all(not reader_allows(row, True, member=member) for rank, row in ranked if rank == best)

    async def titles_to_choose_from(self, query, aliases, *, member=False, team=None):
        """The articles this reader may open, or nothing when a title already answers the question."""
        eligible = {row["id"]: row for row in await self.articles(team)
                    if row["ai"] and row["excerpts"] and reader_allows(row, True, member=member)}
        ranked, _ = _ranked_ai_candidates(eligible, query, aliases, body=False)
        own = [row for _, row in ranked if row.get("visibility") == "TEAM"] if _OF_OUR_OWN.search(query) else []
        if not own and max((rank for rank, _ in ranked), default=0) > _UNSURE_TITLE_RANK:
            return []
        # A rule of the company itself stands before a general article with a better matching title.
        return [{"id": row["id"], "title": f"团队自己的：{row['title']}"} for row in own] + [
            {"id": row["id"], "title": row["title"]} for _, row in ranked if row not in own and ((row.get("reader") or {}).get("order") or row.get("visibility") in ("MEMBER", "TEAM"))]

    async def search_for_ai(self, query, aliases, *, member=False, team=None, exact=False, quote_question=None,
                            chosen=(), rephrased=""):
        articles = await self.articles(team)
        eligible = {row["id"]: row for row in articles
                    if row["ai"] and reader_allows(row, True, member=member)}
        # A related turn may locate the article but cannot relax this turn's body constraint.
        body_query = quote_question or query
        if exact:
            # A named title takes precedence even when another article shares an alias.
            explicit = re.findall(r"《([^《》]+)》", query)
            query_key = compact_search_text(query)
            if explicit:
                labels = {normalize(label.strip()) for label in explicit}
                named = [row for row in articles if normalize(row["title"].strip()) in labels]
                if len(labels) != 1 or len(named) != 1:
                    return [], {}
            else:
                named = [row for row in articles
                         if (title := compact_search_text(row["title"])) and title in query_key]
                names = [compact_search_text(row["title"]) for row in named]
                named = [row for row, title in zip(named, names)
                         if not any(title != other and title in other for other in names)]
            if named:
                eligible = {row["id"]: row for row in named if row["id"] in eligible}
                if len(named) != 1 or len(eligible) != 1:
                    return [], {}
                body_query = (re.sub(r"《[^《》]+》", " ", body_query) if explicit
                              else normalize(body_query).replace(normalize(named[0]["title"]), " ", 1))
        term = _body_term(normalize(body_query)) if exact else None
        ranked, query = _ranked_ai_candidates(eligible, query, aliases)
        picked = {identifier: place for place, identifier in enumerate(chosen)}
        results = []
        for rank, article in sorted(ranked, key=lambda entry: (
                picked.get(entry[1]["id"], len(picked)), -entry[0], not (entry[1].get("reader") or {}).get("order"), entry[1]["id"]))[:5]:
            if not rank and article["id"] not in picked:
                continue
            row = anchored(article, exact=exact)
            excerpts = _matching_excerpts(row, body_query, term) if term else row["excerpts"]
            if excerpts:
                results.append({
                    **{key: row[key] for key in ("id", "version", "title", "sourceVersion", "sourceSha256", "memberOnly")},
                    "excerpts": _topic_excerpts(excerpts, f"{query} {rephrased}") if row["id"] in picked
                    else relevant_excerpts(excerpts, body_query if exact else query,
                                           row["title"] if rank == 200 else None),
                })
        references = {
            identifier: {"articleId": identifier, "version": row["version"], "excerptId": row["excerpts"][0]["id"]}
            for identifier, row in eligible.items() if row["excerpts"] and row.get("visibility") not in ("MEMBER", "TEAM")
        }
        return results, references

    async def visual_references_for_citations(self, citations) -> list[VisualReference]:
        if not citations:
            return []
        publication = await self.repository.publication()
        readable = {
            (row["id"], row["version"]): row
            for row in publication["articles"] if row["ai"] and reader_allows(row, True)
        }
        references: list[VisualReference] = []
        scenes = await self.scene_names()
        matched = set()
        for citation in citations:
            article = (citation["articleId"], citation["version"])
            row = readable.get(article)
            if article not in matched and row and any(part["id"] == citation["excerptId"] for part in row["excerpts"]):
                references.extend(visual_references(*article, (row.get("reader") or {}).get("visualAssets"), scenes))
                matched.add(article)
        return references

    async def answer_media(self, citations):
        if not citations:
            return []
        publication = await self.repository.publication()
        readable = {(row["id"], row["version"]): row for row in publication["articles"]
                    if row["desktop"] and row["ai"] and reader_allows(row, True)}
        images = []
        for citation in citations:
            row = readable.get((citation["articleId"], citation["version"]))
            if not row or not any(excerpt["id"] == citation["excerptId"] for excerpt in row["excerpts"]):
                continue
            media = row.get("reader") or {}
            if media.get("thumbnail") and media.get("image"):
                images.append({**{key: citation[key] for key in ("articleId", "version", "excerptId")},
                               "thumbnail": media["thumbnail"], "image": media["image"]})
        return images

    async def save_article(self, identifier, value, actor):
        if identifier.upper().startswith(PREFIX):   # These numbers belong to the articles of the teams.
            raise KnowledgeError("KNOWLEDGE_ID_RESERVED", 422)
        content = value.model_dump(mode="json", exclude={"expectedRevision"})
        if value.reader is None:
            content.pop("reader")
        else:
            content["reader"] = value.reader.model_dump(mode="json", exclude_none=True)
        derived = chapter_excerpts(identifier, content)
        if derived is not None:
            content["excerpts"] = derived
        if content["coverImage"] is None:
            del content["coverImage"]
        await self.repository.save_article(
            identifier, content, value.expectedRevision, wechat_identity(content["externalSource"]), actor,
        )

    async def publish(self, identifier, value, actor):
        if not (value.desktop or value.ai):
            raise KnowledgeError("KNOWLEDGE_CHANNEL_REQUIRED", 422)
        await self.repository.publish(identifier, value, actor)
