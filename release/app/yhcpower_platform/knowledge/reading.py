"""Publication identity and short-lived reading rights shared by search and delivery."""
import json
import re
import time
from hashlib import sha256
from uuid import UUID

from fastapi import HTTPException

from ..consumption_billing import metering_token

SOURCE_FIELDS = ("id", "version", "title", "categoryId", "sourceVersion", "kind", "summary", "layers", "sources", "externalSource")


def source_fingerprint(article):
    return sha256(json.dumps(article, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


async def reader_scope(service, request, subject):
    """The catalog identity alone is not a product subscription."""
    commerce = getattr(service, "commerce", None)
    if commerce is None:
        return None, None
    if subject.get("provenanceRef") == "web-user-session":
        # Issued only by the authenticated product Web adapter.
        owner = UUID(str(subject["subject"]["user"]["userId"]))
        token = getattr(request.state, "web_billing_token", None)
        if token and await commerce.billing.account_id(token) != owner:
            raise HTTPException(403, "ACCOUNT_STALE_OPERATION")
    else:
        token = metering_token(request)
        if not token:
            return None, None
        owner = await commerce.billing.account_id(token)
    deadline = await commerce.member_access_until(owner)
    return owner, deadline if deadline and time.time() < deadline <= time.time()+61 else None


def anchored(row, *, exact=False):
    """Legacy AI-only index entries may ground explanations but cannot be quoted as reader text."""
    member = row.get("visibility") == "MEMBER"
    layers = (row.get("layers") or []) if row.get("desktop") else []
    bodies = [(layer.get("id"), "\n".join(line.removeprefix("> ") for line in layer["text"].splitlines()))
              for layer in layers]
    parts = []
    for part in row["excerpts"]:
        text = part["text"].replace("\r\n", "\n").strip()
        candidates = [(key, body) for key, body in bodies if text and text in body]
        layer = candidates[0][0] if len(candidates) == 1 else None
        if len(candidates) > 1:
            # chapter_excerpts numbers chapters across A/B/C, including identical headings.
            locator = (part.get("sources") or [{}])[0].get("locator") or ""
            match = re.fullmatch(r"第 (\d+) 节 · (.+)", locator)
            if match and match[2] == part["section"]:
                chapters = [(key, chapter) for key, body in bodies
                            for chapter in re.split(r"(?m)^##\s+", body)[1:]]
                index = int(match[1])-1
                if 0 <= index < len(chapters):
                    key, chapter = chapters[index]
                    heading, _, content = chapter.partition("\n")
                    if text in content and part["section"].startswith(heading.strip()+" · "):
                        layer = key
        # The existing viewer addresses a layer and a phrase. Never select a
        # first occurrence that cannot be distinguished from another in that layer.
        if layer and any(key == layer and body.count(text) > 1 for key, body in bodies):
            layer = None
        if not layer and (exact or member or any(body.lstrip().startswith("## ") for _, body in bodies)):
            continue
        parts.append({**part, "layerId": layer})
    return {**row, "excerpts": parts, "memberOnly": member,
            "sourceSha256": source_fingerprint({key: row.get(key) for key in SOURCE_FIELDS})}


def reference(row):
    return {key: row[key] for key in ("articleId", "version", "excerptId", "sourceSha256")}


async def authorized_references(service, requested, *, member):
    from .service import reader_allows
    publication = await service.repository.publication()
    wanted = {(ref.articleId, ref.version) for ref in requested}
    known = {}
    for row in publication["articles"]:
        if not row["ai"] or (row["id"], row["version"]) not in wanted or not reader_allows(row, True, member=member):
            continue
        current = anchored(row)
        for part in current["excerpts"]:
            known[row["id"], row["version"], part["id"]] = current
    allowed = []
    for ref in requested:
        row = known.get((ref.articleId, ref.version, ref.excerptId))
        if row and (ref.sourceSha256 == row["sourceSha256"] or not row["memberOnly"] and ref.sourceSha256 is None):
            allowed.append(ref.model_dump(exclude_none=True))
    return allowed
