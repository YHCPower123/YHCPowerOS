"""发布到正式服: the owner's test site hands the version it runs to the stable channel, from which production updates.

This program holds no signing key and sends no files. It starts .github/workflows/publish-stable.yml, which signs again what
the test channel already holds. GitHub keeps the record of the runs, so nothing is stored here. The token (系统配置) can only
start workflows of the one repository. Other people's sites never see any of this: the stable channel is theirs too.
"""
from __future__ import annotations

from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
import json
import re
import time
from uuid import uuid4

from fastapi import HTTPException
import httpx

from .data_supply.issuer import ISSUER_HOST
from .site_config import ConfigError, Store

REPOSITORY = "https://api.github.com/repos/YHCPower123/YHCPowerOS"
WORKFLOW = REPOSITORY + "/actions/workflows/publish-stable.yml"
SIGN, MIRROR = "签名并发布", "同步到 Gitee"  # steps of the workflow
APPEARS = 12  # seconds until a run that was started is in the list


def publishes(environment: Mapping[str, str]) -> bool:
    origin = environment.get("YHCPOWER_PRODUCT_WEB_ORIGIN") or environment.get("YHCPOWER_WECHAT_LOGIN_ORIGIN") or ""
    return environment.get("YHCPOWER_ENVIRONMENT") == "staging" and bool(ISSUER_HOST.fullmatch(origin))


def connect(token: str, transport: httpx.BaseTransport | None = None) -> httpx.Client:
    # From China GitHub sometimes needs a second attempt to connect.
    return httpx.Client(timeout=httpx.Timeout(15, connect=8), transport=transport or httpx.HTTPTransport(retries=2), headers={
        "Authorization": "Bearer " + token, "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "YHCPowerOS"})


def check(token: str, transport: httpx.BaseTransport | None = None) -> str:
    """Asks for a run on a branch that does not exist: GitHub looks at the permission first, and nothing starts."""
    try:
        with connect(token, transport) as github:
            status = github.post(WORKFLOW + "/dispatches", json={"ref": "no-such-branch"}).status_code
    except httpx.HTTPError:
        return "PUBLISH_NO_ANSWER"
    return {422: "PUBLISH_OK", 401: "PUBLISH_TOKEN", 403: "PUBLISH_RIGHTS", 404: "PUBLISH_RIGHTS"}.get(status, "PUBLISH_NO_ANSWER")


class StablePublisher:
    def __init__(self, environment: Mapping[str, str], updater, transport: httpx.BaseTransport | None = None):
        self.on, self.environment, self.updater, self.transport = publishes(environment), environment, updater, transport

    def token(self) -> str | None:
        store = Store.from_environment(self.environment)
        try:
            return store.read()[1].get("publish", {}).get("token") if store else None
        except ConfigError:
            return None

    def get(self, github: httpx.Client, address: str, **options):
        answer = github.get(address, **options)
        if answer.status_code == 404:
            return None
        if answer.status_code in (401, 403):
            raise HTTPException(409, "PUBLISH_TOKEN")
        answer.raise_for_status()
        return answer.json()

    def last_run(self, github: httpx.Client) -> dict | None:
        found = self.get(github, WORKFLOW + "/runs", params={"event": "workflow_dispatch", "per_page": 1})
        if not found or not found["workflow_runs"]:
            return None
        run = found["workflow_runs"][0]
        version = re.search(r"\d+\.\d+\.\d+", run["display_title"])
        result = {"version": version and version[0], "startedAt": run["created_at"], "address": run["html_url"], "title": run["display_title"]}
        if run["status"] == "completed" and run["conclusion"] == "success":
            return {**result, "state": "DONE", "step": None}
        jobs = self.get(github, run["jobs_url"]) or {"jobs": []}
        steps = {step["name"]: step for job in jobs["jobs"] for step in job.get("steps") or []}
        signed = steps.get(SIGN, {}).get("conclusion") == "success"
        if run["status"] == "completed":  # Without Gitee production still updates from GitHub.
            return {**result, "state": "GITHUB_ONLY" if signed else "FAILED", "step": None}
        return {**result, "state": "RUNNING", "step": "MIRROR" if signed else "SIGN" if steps.get(SIGN, {}).get("status") == "in_progress" else "START"}

    def desktop_build(self, github: httpx.Client, release: str) -> str:
        """Why the desktop program of the running version has not reached the test site."""
        found = self.get(github, REPOSITORY + "/actions/workflows/publish-desktop.yml/runs", params={"per_page": 10}) or {"workflow_runs": []}
        for run in found["workflow_runs"]:
            if run["head_sha"].startswith(release):
                if run["status"] != "completed":
                    return "DESKTOP_BUILDING"
                return "DESKTOP_MISSING" if run["conclusion"] == "success" else "DESKTOP_FAILED"
        return "DESKTOP_MISSING"

    def blocked(self, github: httpx.Client, status: dict, stable: dict | None, run: dict | None) -> str | None:
        current, desktop = status.get("current"), status.get("desktop") or {}
        if status["state"] != "READY" or not current:
            return "UPDATER"
        if status["waiting"] or self.updater.busy(status):
            return "BUSY"
        if run and run["state"] == "RUNNING":
            return "RUNNING"
        if stable and stable["release"] == current["release"]:
            return "PUBLISHED"
        if stable and current.get("builtAt") and stable["builtAt"] > current["builtAt"]:
            return "OLDER"
        loaded = desktop.get("loaded") or {}
        if loaded.get("version") == current["version"]:
            # desktop-testing-kept holds the last few only; a version that is no longer in it cannot be signed again.
            kept = self.get(github, REPOSITORY + "/commits", params={"sha": "desktop-testing-kept", "per_page": 30}) or []
            title = f"{loaded['version']} {loaded['release']}"
            return None if any(row["commit"]["message"].splitlines()[0] == title for row in kept) else "DESKTOP_GONE"
        return "DESKTOP_UNTRIED" if (desktop.get("available") or {}).get("version") == current["version"] else self.desktop_build(github, current["release"])

    def look(self, github: httpx.Client) -> tuple[dict, dict]:
        """(what the page shows, what the updater reports)"""
        with ThreadPoolExecutor(2) as both:
            stable = both.submit(self.get, github, REPOSITORY + "/contents/latest.json", params={"ref": "site-info"}, headers={"Accept": "application/vnd.github.raw+json"})
            run = both.submit(self.last_run, github)
            stable, run = stable.result(), run.result()
        status = self.updater.read()
        shown = lambda row: {key: row.get(key) for key in ("version", "release", "publishedAt")} if row else None
        return {"state": "ON", "current": shown(status.get("current")), "stable": shown(stable), "run": run, "blocked": self.blocked(github, status, stable, run)}, status

    def view(self) -> dict:
        if not self.on:
            return {"state": "OFF"}
        token = self.token()
        if not token:
            return {"state": "NO_TOKEN"}
        try:
            with connect(token, self.transport) as github:
                return self.look(github)[0]
        except (httpx.HTTPError, json.JSONDecodeError):
            raise HTTPException(503, "PUBLISH_NO_ANSWER") from None

    def start(self, release: str) -> dict:
        """Publishes the running version, and only if it is still the one the owner saw."""
        token = self.token() if self.on else None
        if not token:
            raise HTTPException(404 if not self.on else 409, "PUBLISH_OFF" if not self.on else "PUBLISH_TOKEN")
        try:
            with connect(token, self.transport) as github:
                shown, status = self.look(github)
                if shown["blocked"] or status["current"]["release"] != release:
                    raise HTTPException(409, "PUBLISH_CHANGED")
                request = str(uuid4())
                answer = github.post(WORKFLOW + "/dispatches", json={"ref": "main", "inputs": {
                    "version": status["current"]["version"], "site": release, "desktop": status["desktop"]["loaded"]["release"], "request": request}})
                if answer.status_code in (401, 403, 404):
                    raise HTTPException(409, "PUBLISH_TOKEN")
                answer.raise_for_status()
                until = time.monotonic() + APPEARS
                while time.monotonic() < until:
                    time.sleep(1)
                    run = self.last_run(github)
                    if run and request in run["title"]:
                        return {**shown, "run": run, "blocked": "RUNNING"}
        except (httpx.HTTPError, json.JSONDecodeError):
            raise HTTPException(503, "PUBLISH_UNSURE") from None
        raise HTTPException(503, "PUBLISH_UNSURE")
