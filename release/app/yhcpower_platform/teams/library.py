"""The team's own articles.

They have the format of the platform library: a title, a summary and text in the style of its articles, cut into passages
that are quoted word for word. The page, the text on it, the search and the AI are those of the platform library
(knowledge.service asks here for the articles of one team). Here is only what belongs to a team: who may read and change
them, their files, and how much there may be."""
from __future__ import annotations

from collections import OrderedDict
from datetime import datetime
import hashlib
import re
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query, Request, Response
from pydantic import StrictBool, StringConstraints

from ..account_access.routes import signed_in
from ..build_records import storage
from ..build_records.limits import MOST_FILE
from ..build_records.routes import KINDS, refuse, room_for, send_file, with_connection
from ..knowledge.models import BodyText, Excerpt, Input, Revision, ShortText

PATH = "/api/v2/team/knowledge"
# How much one library may hold.
MOST_ARTICLES, MOST_FILES, MOST_PASSAGES = 500, 20, 60
PREFIX, CATEGORY, VISIBILITY = "TEAM-", "TEAM", "TEAM"
SOURCE = "团队知识库"
PASSAGE, WHOLE = 1400, 700   # The longest passage, and up to where short paragraphs are kept together.
KEPT_TEAMS = 16
# The team of someone, and whether its team edition runs: without it the articles can still be read, but nothing more.
MINE = ("SELECT t.team_id,t.owner_user_id,m.role,EXISTS(SELECT 1 FROM public.product_held_edition e WHERE e.user_id=t.owner_user_id AND e.edition='TEAM' AND NOT e.through_team) AS active "
        "FROM public.team_member m JOIN public.team t USING(team_id) WHERE m.user_id=$1")


class ArticleBody(Input):
    title: ShortText
    summary: Annotated[str, StringConstraints(strip_whitespace=True, max_length=180, pattern=r"^[^\x00]*$")] = ""
    text: BodyText


class ArticleChange(ArticleBody):
    expectedVersion: Revision


class ShownBody(Input):
    shown: StrictBool


def cut(text: str) -> list[str]:
    """One paragraph in pieces that fit, broken after a sentence or a line when there is one."""
    pieces = []
    while len(text) > PASSAGE:
        end = max((match.end() for match in re.finditer(r"[。！？；!?\n]|\.\s", text[:PASSAGE]) if match.end() > PASSAGE // 3), default=PASSAGE)
        pieces.append(text[:end].strip())
        text = text[end:]
    return [piece for piece in [*pieces, text.strip()] if piece]


def passages(identifier: str, title: str, text: str) -> list[dict]:
    """What can be quoted, word for word, under the heading it stands under. Any text is taken, whatever its form."""
    # As the reader compares it (knowledge.reading.anchored): without the marks of a quotation.
    body = "\n".join(line.removeprefix("> ") for line in text.replace("\r\n", "\n").splitlines())
    found, start = [], 0
    marks = [*re.finditer(r"(?m)^#{1,6}\s+(.+)$", body)]
    parts = [(title, body[:marks[0].start()] if marks else body)]
    parts += [(mark[1].strip(), body[mark.end():marks[at + 1].start() if at + 1 < len(marks) else len(body)]) for at, mark in enumerate(marks)]
    for heading, part in parts:
        first = last = None
        for block in [*re.finditer(r"\S(?:.|\n(?![^\S\n]*\n))*", part), None]:
            if block and first is not None and block.end() - first <= WHOLE:
                last = block.end()
                continue
            if first is not None:
                found += [(heading, piece) for piece in cut(part[first:last].strip())]
            if block:
                first, last = block.start(), block.end()
    return [Excerpt(id=f"{identifier}-P{number}", section=heading[:180] or title, text=piece,
                    sources=[{"id": f"{identifier}-S{number}", "title": f"{SOURCE}：{title}"[:180], "locator": heading[:180] or None}]).model_dump(mode="json")
            for number, (heading, piece) in enumerate(found[:MOST_PASSAGES], 1)]


def article(row) -> dict:
    """In the form of a published article of the platform library."""
    identifier = PREFIX + str(row["article_id"])
    return {"id": identifier, "version": row["version"], "title": row["title"], "categoryId": CATEGORY, "sourceVersion": None, "kind": "KNOWLEDGE",
            "summary": row["summary"], "aliases": [], "visibility": VISIBILITY, "layers": [{"id": "ARTICLE", "text": row["body"]}], "sources": [], "externalSource": None,
            "excerpts": passages(identifier, row["title"], row["body"]), "desktop": True, "ai": True, "publishedAt": row["updated_at"].isoformat()}


class TeamArticles:
    """The shown articles of a team for the search and the AI, read again only after a change."""
    def __init__(self):
        self.kept: OrderedDict[UUID, tuple] = OrderedDict()

    async def of(self, connection, team: UUID) -> list[dict]:
        shown = "FROM public.team_article WHERE team_id=$1 AND shown AND removed_at IS NULL"
        # Every change raises a version, so the sum tells of it whichever change ended first.
        mark = tuple(await connection.fetchrow(f"SELECT count(*),coalesce(sum(version),0),max(updated_at) {shown}", team))
        kept = self.kept.get(team)
        if kept is None or kept[0] != mark:
            kept = mark, [article(row) for row in await connection.fetch(f"SELECT * {shown} ORDER BY updated_at DESC,article_id", team)]
            self.kept[team] = kept
            while len(self.kept) > KEPT_TEAMS:
                self.kept.popitem(last=False)
        self.kept.move_to_end(team)
        return kept[1]


async def team_to_ask(connection, user: UUID) -> UUID | None:
    """The team whose articles the AI may use for this person now."""
    row = await connection.fetchrow(MINE, user)
    return row["team_id"] if row and row["active"] else None


async def end_files(connection, where: str, *values) -> None:
    """Removed files are shown to nobody and count no more; clearing.py takes the contents away."""
    await connection.execute(f"UPDATE public.team_article_file f SET void_at=now(),keep_until=now() WHERE f.void_at IS NULL AND {where}", *values)


async def close(connection, team: UUID) -> None:
    """With the team its library ends."""
    await end_files(connection, "EXISTS(SELECT 1 FROM public.team_article a WHERE a.article_id=f.article_id AND a.team_id=$1)", team)
    await connection.execute("UPDATE public.team_article SET removed_at=now(),version=version+1 WHERE team_id=$1 AND removed_at IS NULL", team)


def file_view(row) -> dict:
    return {"id": str(row["file_id"]), "name": row["name"], "mime": row["mime"], "bytes": row["bytes"]}


def create_team_library_router(url: str, accounts, web=None) -> APIRouter:
    router, owner = APIRouter(prefix=PATH), signed_in(accounts, web)

    async def entered(request: Request, response: Response) -> UUID:
        user = await owner(request)
        if user is None:
            refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
        response.headers["Cache-Control"] = "private, no-store"
        return user

    async def reading(connection, user: UUID):
        row = await connection.fetchrow(MINE, user)
        if row is None:
            refuse(404, "TEAM_NONE")
        return row

    async def managing(connection, user: UUID, *, adding=True):
        """Locked, so that two people changing at once are counted one after the other."""
        await connection.fetchval("SELECT 1 FROM public.team t JOIN public.team_member m USING(team_id) WHERE m.user_id=$1 FOR UPDATE OF t", user)
        team = await reading(connection, user)
        if team["role"] == "MEMBER":
            refuse(403, "TEAM_NOT_ALLOWED")
        if adding and not team["active"]:
            refuse(403, "TEAM_EDITION_REQUIRED")
        return team

    async def one(connection, team, key: UUID, *, all_of_them=None):
        """An article that this person may see: a hidden one only who manages the team."""
        row = await connection.fetchrow("SELECT * FROM public.team_article WHERE article_id=$1 AND team_id=$2 AND removed_at IS NULL AND (shown OR $3)", key, team["team_id"],
                                        team["role"] != "MEMBER" if all_of_them is None else all_of_them)
        if row is None:
            refuse(404, "TEAM_ARTICLE_UNKNOWN")
        return row

    async def listing(connection, user: UUID) -> dict:
        team = await reading(connection, user)
        manages = team["role"] != "MEMBER"
        rows = await connection.fetch("SELECT a.article_id,a.title,a.summary,a.shown,a.version,a.updated_at,(SELECT count(*) FROM public.team_article_file f WHERE f.article_id=a.article_id AND f.void_at IS NULL) AS files "
                                      "FROM public.team_article a WHERE a.team_id=$1 AND a.removed_at IS NULL AND (a.shown OR $2) ORDER BY a.updated_at DESC,a.article_id", team["team_id"], manages)
        return {"manages": manages, "active": team["active"], "most": MOST_ARTICLES, "mostFiles": MOST_FILES, "articles": [
            {"id": PREFIX + str(row["article_id"]), "title": row["title"], "summary": row["summary"], "shown": row["shown"], "version": row["version"],
             "updatedAt": row["updated_at"].isoformat(), "files": row["files"]} for row in rows]}

    async def whole(connection, team, key: UUID) -> dict:
        row = await one(connection, team, key)
        card = {name: value for name, value in article(row).items() if name not in ("aliases", "excerpts", "desktop", "ai")}
        files = await connection.fetch("SELECT * FROM public.team_article_file WHERE article_id=$1 AND void_at IS NULL ORDER BY uploaded_at,file_id", key)
        return {"card": card, "shown": row["shown"], "files": [file_view(file) for file in files]}

    def number(text: str) -> UUID:
        try:
            key = UUID(text.removeprefix(PREFIX))
        except ValueError:
            refuse(404, "TEAM_ARTICLE_UNKNOWN")
        return key

    @router.get("")
    async def read(request: Request, response: Response):
        user = await entered(request, response)
        return await with_connection(url, lambda connection: listing(connection, user))

    @router.post("")
    async def add(body: ArticleBody, request: Request, response: Response):
        user = await entered(request, response)

        async def work(connection):
            team = await managing(connection, user)
            if await connection.fetchval("SELECT count(*) FROM public.team_article WHERE team_id=$1 AND removed_at IS NULL", team["team_id"]) >= MOST_ARTICLES:
                refuse(409, "TEAM_ARTICLES_FULL")
            key = await connection.fetchval("INSERT INTO public.team_article(team_id,title,summary,body,made_by,changed_by) VALUES($1,$2,$3,$4,$5,$5) RETURNING article_id",
                                            team["team_id"], body.title, body.summary, body.text, user)
            return await whole(connection, team, key)
        return await with_connection(url, work)

    @router.get("/{key}")
    async def read_one(key: str, request: Request, response: Response):
        user = await entered(request, response)

        async def work(connection):
            return await whole(connection, await reading(connection, user), number(key))
        return await with_connection(url, work)

    @router.put("/{key}")
    async def change(key: str, body: ArticleChange, request: Request, response: Response):
        user = await entered(request, response)

        async def work(connection):
            team, article_id = await managing(connection, user), number(key)
            if (await one(connection, team, article_id))["version"] != body.expectedVersion:
                refuse(409, "TEAM_ARTICLE_CHANGED")
            await connection.execute("UPDATE public.team_article SET title=$2,summary=$3,body=$4,changed_by=$5,version=version+1,updated_at=clock_timestamp() WHERE article_id=$1",
                                     article_id, body.title, body.summary, body.text, user)
            return await whole(connection, team, article_id)
        return await with_connection(url, work)

    @router.put("/{key}/shown")
    async def show(key: str, body: ShownBody, request: Request, response: Response):
        user = await entered(request, response)

        async def work(connection):
            team, article_id = await managing(connection, user, adding=body.shown), number(key)
            await one(connection, team, article_id)
            await connection.execute("UPDATE public.team_article SET shown=$2,changed_by=$3,version=version+1,updated_at=clock_timestamp() WHERE article_id=$1 AND shown<>$2", article_id, body.shown, user)
            return await listing(connection, user)
        return await with_connection(url, work)

    @router.delete("/{key}")
    async def remove(key: str, request: Request, response: Response):
        user = await entered(request, response)

        async def work(connection):
            team, article_id = await managing(connection, user, adding=False), number(key)
            await one(connection, team, article_id)
            await end_files(connection, "f.article_id=$1", article_id)
            await connection.execute("UPDATE public.team_article SET removed_at=now(),changed_by=$2,version=version+1 WHERE article_id=$1", article_id, user)
            return await listing(connection, user)
        return await with_connection(url, work)

    @router.post("/{key}/files")
    async def add_file(key: str, request: Request, response: Response, name: str = Query(min_length=1, max_length=120, pattern=r"^[^\x00-\x1f]*\S[^\x00-\x1f]*$")):
        """The body is the file itself."""
        user, article_id = await entered(request, response), number(key)
        mime = request.headers.get("content-type", "").split(";")[0].strip().lower()
        if mime not in KINDS:
            refuse(415, "BUILD_FILE_KIND")
        body = bytearray()
        async for chunk in request.stream():
            body += chunk
            if len(body) > MOST_FILE:
                refuse(413, "BUILD_FILE_TOO_LARGE")
        if not body:
            refuse(422, "BUILD_FILE_EMPTY")
        data = bytes(body)
        sha256, place = hashlib.sha256(data).hexdigest(), storage.place_now()

        async def allowed(connection) -> tuple[dict, datetime]:
            team = await managing(connection, user)
            await one(connection, team, article_id)
            # The team's files lie in the space of who pays for the team, like those of its projects.
            await room_for(connection, team["owner_user_id"], len(data), place, sha256)
            if await connection.fetchval("SELECT count(*) FROM public.team_article_file WHERE article_id=$1 AND void_at IS NULL", article_id) >= MOST_FILES:
                refuse(409, "TEAM_ARTICLE_FILES_FULL")
            return team, await connection.fetchval("SELECT clock_timestamp()")

        async def keep():
            try:
                await storage.keep(place, sha256, data)
            except storage.ContentError:
                refuse(503, "BUILD_FILE_NOT_KEPT")
        _, asked = await with_connection(url, allowed)
        await keep()

        async def work(connection):
            team, _ = await allowed(connection)
            if await connection.fetchval("SELECT EXISTS(SELECT 1 FROM public.kept_file WHERE place=$1 AND sha256=$2 AND content_gone_at>=$3)", place, sha256, asked):
                await keep()
            await connection.execute("INSERT INTO public.team_article_file(article_id,name,mime,bytes,sha256,place,account_id) VALUES($1,$2,$3,$4,$5,$6,$7)",
                                     article_id, name.strip(), mime, len(data), sha256, place, team["owner_user_id"])
            return await whole(connection, team, article_id)
        return await with_connection(url, work)

    @router.get("/{key}/files/{file}")
    async def read_file(key: str, file: UUID, request: Request, response: Response):
        user = await entered(request, response)

        async def work(connection):
            team, article_id = await reading(connection, user), number(key)
            await one(connection, team, article_id)
            return await connection.fetchrow("SELECT * FROM public.team_article_file WHERE file_id=$1 AND article_id=$2 AND void_at IS NULL", file, article_id)
        return await send_file(await with_connection(url, work))

    @router.delete("/{key}/files/{file}")
    async def remove_file(key: str, file: UUID, request: Request, response: Response):
        user = await entered(request, response)

        async def work(connection):
            team, article_id = await managing(connection, user, adding=False), number(key)
            await one(connection, team, article_id)
            await end_files(connection, "f.file_id=$1 AND f.article_id=$2", file, article_id)
            return await whole(connection, team, article_id)
        return await with_connection(url, work)

    return router
