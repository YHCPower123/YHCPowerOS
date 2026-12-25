"""Draft and immutable release storage for the local AI rules capability."""

from __future__ import annotations

import hashlib
import json
import os
import stat
import tempfile
from pathlib import Path
from threading import Lock
from typing import Annotated, Literal
from unicodedata import normalize
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


# Leave room for release metadata in the 256 KiB Desktop transport limit.
MAX_CONFIG_BYTES = 255 * 1024
MAX_STATE_BYTES = 8 * 1024 * 1024
Identifier = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9-]{0,63}$")]
PlainText = r"^[^\x00]*$"
Alias = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=100, pattern=PlainText)]
Question = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160, pattern=PlainText)]
Page = Literal["BASICS", "ASSUMPTIONS", "ANALYSIS", "FINANCE", "OPTIMIZATION", "PROPOSAL"]
Requirement = Literal["SAVED_RESULT", "PROPOSAL", "OPTIMIZATION_RESULT"]
PROJECT_PAGES: dict[str, Page] = {
    "project-tariff": "BASICS",
    "capacity-tier": "ASSUMPTIONS",
    "saved-generation": "ANALYSIS",
    "saved-irr": "FINANCE",
    "optimization-scope": "OPTIMIZATION",
    "saved-proposals": "PROPOSAL",
}


class RuleModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ChatRules(RuleModel):
    role: str = Field(min_length=1, max_length=300)
    style: str = Field(min_length=1, max_length=1500)


class BillRules(RuleModel):
    guidance: str = Field(min_length=1, max_length=2000)


class KnowledgeRelated(RuleModel):
    question: Question
    articleId: Identifier | None = None


class KnowledgeRule(RuleModel):
    articleId: Identifier
    aliases: list[Alias] = Field(max_length=20)
    related: list[KnowledgeRelated] = Field(max_length=12)


class ProjectRelated(RuleModel):
    question: Question
    requires: Requirement | None = None
    targetId: Identifier | None = None


class ProjectRule(RuleModel):
    id: Identifier
    page: Page
    label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100, pattern=PlainText)]
    aliases: list[Alias] = Field(max_length=20)
    related: list[ProjectRelated] = Field(max_length=12)

    @model_validator(mode="after")
    def validate_registered_page(self):
        if PROJECT_PAGES.get(self.id) != self.page:
            raise ValueError("Project rule must refer to a registered index and its page.")
        return self


def canonical_json(value: BaseModel) -> bytes:
    return json.dumps(value.model_dump(mode="json", exclude_none=True), ensure_ascii=False,
                      sort_keys=True, separators=(",", ":")).encode("utf-8")


def content_sha256(value: BaseModel) -> str:
    return hashlib.sha256(canonical_json(value)).hexdigest()


class PublicRules(RuleModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100, pattern=PlainText)]
    notes: str = Field(max_length=1000, pattern=PlainText)
    project: list[ProjectRule] = Field(max_length=len(PROJECT_PAGES))


class RuleConfig(PublicRules):
    chat: ChatRules
    bill: BillRules
    knowledge: list[KnowledgeRule] = Field(max_length=100)

    @model_validator(mode="after")
    def validate_references_and_size(self):
        project_ids = {item.id for item in self.project}
        if len(project_ids) != len(self.project):
            raise ValueError("Project rule identifiers must be unique.")
        if len({item.articleId for item in self.knowledge}) != len(self.knowledge):
            raise ValueError("Knowledge article identifiers must be unique.")
        for item in self.project:
            if any(related.targetId is not None and related.targetId not in project_ids for related in item.related):
                raise ValueError("A related project question refers to a missing project rule.")
        if len(canonical_json(self)) > MAX_CONFIG_BYTES:
            raise ValueError("The AI rules configuration exceeds the size limit.")
        return self

    def public(self) -> PublicRules:
        return PublicRules(name=self.name, notes=self.notes, project=self.project)

    def related_questions(self, matched: set[str], allowed: dict[str, dict]) -> dict:
        questions = []
        references = []
        seen = set()
        for rule in self.knowledge:
            if rule.articleId not in matched:
                continue
            for relation in rule.related:
                key = normalize("NFKC", relation.question).casefold()
                if key in seen or (relation.articleId is not None and relation.articleId not in allowed):
                    continue
                seen.add(key)
                questions.append(relation.question)
                if relation.articleId is not None and relation.articleId not in matched:
                    references.append({"question": relation.question, "reference": allowed[relation.articleId]})
                if len(questions) == 3:
                    break
            if len(questions) == 3:
                break
        result = {}
        if questions:
            result["relatedQuestions"] = questions
        if references:
            result["relatedReferences"] = references
        return result


class Release(RuleModel):
    version: int = Field(gt=0, strict=True)
    releaseId: UUID
    contentSha256: str
    config: RuleConfig

    @model_validator(mode="after")
    def verify_content(self):
        if self.contentSha256 != content_sha256(self.config):
            raise ValueError("Invalid AI rules content hash.")
        return self

    def public(self) -> dict:
        projection = self.config.public()
        return {"version": self.version, "releaseId": str(self.releaseId),
                "contentSha256": content_sha256(projection),
                "config": projection.model_dump(mode="json", exclude_none=True)}


class RuleState(RuleModel):
    revision: int = Field(ge=0, strict=True)
    draft: RuleConfig
    active: Release
    history: list[Release]

    @model_validator(mode="after")
    def verify_versions(self):
        releases = [self.active, *self.history]
        if (self.active.version != len(releases) or self.revision < len(releases) - 1
                or len({release.releaseId for release in releases}) != len(releases)
                or any(release.version != len(releases) - index for index, release in enumerate(releases))):
            raise ValueError("Invalid AI rules release history.")
        return self


class ChangeRevision(RuleModel):
    expectedRevision: int = Field(ge=0, strict=True)


class SaveDraft(ChangeRevision):
    draft: RuleConfig


class RestoreRelease(ChangeRevision):
    version: int = Field(gt=0, strict=True)


def initial_state() -> RuleState:
    config = RuleConfig.model_validate({
        "name": "AI 应用初始规则",
        "notes": "本机初始发布。包含现有问答、电费单识别和专家模式六个板块的代表索引。",
        "chat": {
            "role": "你是新能源工作台助手。",
            "style": "涉及新能源项目怎么做、装机或收益，先给出可执行的通用建议，"
                     "再说明工作台可以快速做项目方案，并提示用户还需提供的关键信息。",
        },
        "bill": {"guidance": "按票面读取电费单。以账单月份和票面分时档位对齐，保留票面可确认的零值。"},
        "knowledge": [],
        "project": [
            {"id": "project-tariff", "page": "BASICS", "label": "项目月度分时电价",
             "aliases": ["分时电价", "月度电价", "峰谷价差", "峰段单价", "谷段单价"],
             "related": [{"question": "当前项目有哪些电费单月份？"}, {"question": "项目负荷来源是什么？"}]},
            {"id": "capacity-tier", "page": "ASSUMPTIONS", "label": "装机推荐",
             "aliases": ["推荐档位", "推荐容量", "装机档位", "推荐装机"],
             "related": [{"question": "当前光伏装机容量是多少？"},
                         {"question": "当前项目首年发电量是多少？", "requires": "SAVED_RESULT",
                          "targetId": "saved-generation"}]},
            {"id": "saved-generation", "page": "ANALYSIS", "label": "首年发电量",
             "aliases": ["发电量", "发了多少电", "发多少电"],
             "related": [{"question": "光伏有哪些推荐装机档位？", "targetId": "capacity-tier"},
                         {"question": "当前项目全投资动态收益率是多少？", "requires": "SAVED_RESULT",
                          "targetId": "saved-irr"}]},
            {"id": "saved-irr", "page": "FINANCE", "label": "全投资动态收益率",
             "aliases": ["IRR", "内部收益率", "投资收益率", "全投资收益率", "资本金收益率"],
             "related": [{"question": "市场口径的全投资收益率是多少？", "requires": "SAVED_RESULT"},
                         {"question": "资方口径的全投资动态回收期是多少？", "requires": "SAVED_RESULT"}]},
            {"id": "optimization-scope", "page": "OPTIMIZATION", "label": "寻优范围",
             "aliases": ["寻优指标", "寻优分析", "容量步长", "敏感性分析"],
             "related": [{"question": "当前项目的容量步长和投资步长分别是多少？"},
                         {"question": "当前项目已保存的 IRR 是多少？", "requires": "SAVED_RESULT",
                          "targetId": "saved-irr"},
                         {"question": "当前寻优结果是哪一组？", "requires": "OPTIMIZATION_RESULT"}]},
            {"id": "saved-proposals", "page": "PROPOSAL", "label": "已保存方案",
             "aliases": ["方案数量", "几份方案", "保存了哪些方案"],
             "related": [{"question": "当前项目保存了哪些方案？", "requires": "PROPOSAL"},
                         {"question": "当前项目全投资动态收益率是多少？", "requires": "SAVED_RESULT",
                          "targetId": "saved-irr"}]},
        ],
    })
    checksum = content_sha256(config)
    release = Release(version=1, releaseId=uuid5(NAMESPACE_URL, "yhcpower/ai-rules/bootstrap/" + checksum),
                      contentSha256=checksum, config=config)
    return RuleState(revision=0, draft=config, active=release, history=[])


class RulesFile:
    """Atomic local storage for the single Platform API writer."""

    def __init__(self, path: Path | None):
        self.path = path
        self.lock = Lock()
        self.seed = initial_state()

    def read(self) -> RuleState:
        if self.path is None:
            raise HTTPException(503, "AI_RULES_UNAVAILABLE")
        try:
            if os.name == "posix":
                folder = self.path.parent.lstat()
                if (not stat.S_ISDIR(folder.st_mode) or folder.st_uid != os.geteuid()
                        or stat.S_IMODE(folder.st_mode) != 0o700):
                    raise OSError()
            with os.fdopen(os.open(self.path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
                                   | getattr(os, "O_NONBLOCK", 0)), "rb") as handle:
                info = os.fstat(handle.fileno())
                if not stat.S_ISREG(info.st_mode) or (os.name == "posix" and
                        (info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600)):
                    raise OSError()
                data = handle.read(MAX_STATE_BYTES + 1)
            if len(data) > MAX_STATE_BYTES:
                raise OSError()
            return RuleState.model_validate_json(data)
        except FileNotFoundError:
            return self.seed
        except (OSError, ValueError):
            raise HTTPException(503, "AI_RULES_UNAVAILABLE") from None

    def active(self, expected_version: int | None) -> Release:
        active = self.read().active
        if expected_version is not None and expected_version != active.version:
            raise HTTPException(409, "AI_RULES_CHANGED")
        return active

    def change(self, command: ChangeRevision) -> RuleState:
        with self.lock:
            current = self.read()
            if current.revision != command.expectedRevision:
                raise HTTPException(409, "AI_RULES_CHANGED")
            if isinstance(command, SaveDraft):
                state = current.model_copy(update={"revision": current.revision + 1, "draft": command.draft})
            else:
                config = current.draft
                if isinstance(command, RestoreRelease):
                    previous = next((release for release in current.history if release.version == command.version), None)
                    if previous is None:
                        raise HTTPException(404, "AI_RULES_RELEASE_NOT_FOUND")
                    config = previous.config
                active = Release(version=current.active.version + 1, releaseId=uuid4(),
                                 contentSha256=content_sha256(config), config=config)
                state = RuleState(revision=current.revision + 1, draft=current.draft, active=active,
                                  history=[current.active, *current.history])
            self.write(state)
            return state

    def write(self, state: RuleState) -> None:
        data = state.model_dump_json(exclude_none=True).encode()
        if len(data) > MAX_STATE_BYTES:
            raise HTTPException(503, "AI_RULES_STORAGE_LIMIT")
        temp_path = None
        try:
            with tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False) as handle:
                temp_path = Path(handle.name)
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp_path, self.path)
        except OSError:
            if temp_path is not None:
                try:
                    temp_path.unlink(missing_ok=True)
                except OSError:
                    pass
            raise HTTPException(503, "AI_RULES_UNAVAILABLE") from None


def create_ai_rules_router(store: RulesFile, access) -> APIRouter:
    router = APIRouter()
    admin = "/api/v2/admin/system/ai-rules"

    async def administrator(request: Request, response: Response):
        await access.require_platform_administrator(request)
        response.headers["Cache-Control"] = "no-store"

    @router.get(admin, response_model_exclude_none=True)
    async def state(request: Request, response: Response) -> RuleState:
        await administrator(request, response)
        return store.read()

    @router.put(admin, response_model_exclude_none=True)
    async def save(request: Request, response: Response, body: SaveDraft) -> RuleState:
        await administrator(request, response)
        return store.change(body)

    @router.post(admin + "/publish", response_model_exclude_none=True)
    async def publish(request: Request, response: Response, body: ChangeRevision) -> RuleState:
        await administrator(request, response)
        return store.change(body)

    @router.post(admin + "/restore", response_model_exclude_none=True)
    async def restore(request: Request, response: Response, body: RestoreRelease) -> RuleState:
        await administrator(request, response)
        return store.change(body)

    @router.get("/api/v2/ai/rules")
    async def public(request: Request, response: Response) -> dict:
        await access.require_platform_subject(request)
        response.headers["Cache-Control"] = "no-store"
        return store.read().active.public()

    return router
