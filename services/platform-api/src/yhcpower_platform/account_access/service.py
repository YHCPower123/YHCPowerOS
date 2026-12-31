from __future__ import annotations

import time

from fastapi import HTTPException

from ..database import connect
from .models import CLIENTS, LEVELS, MODULES, OEM, REGISTERED, RULE_KEY, TEAM_OEM, TIERS, VISITOR

EDITIONS = {"PERSONAL": OEM, "PERSONAL_MONTHLY": OEM, "TEAM": TEAM_OEM}
# While someone is in a team, the team edition of the team's owner counts for them too.
IN_A_TEAM = ("SELECT e.edition,e.monthly_expires_at FROM public.team_member m JOIN public.team t USING(team_id) "
             "JOIN public.product_oem_active_entitlement e ON e.administrator_id=t.owner_user_id AND e.edition='TEAM' WHERE m.user_id=$1 AND m.role<>'OWNER'")


class PostgresEntitlements:
    def __init__(self, database_url):
        self.database_url = database_url

    async def active(self, owner):
        """Editions the user holds now, each with the time it ends (None: no end)."""
        connection = await connect(self.database_url, timeout=5, command_timeout=10)
        try:
            return [(row["edition"], row["monthly_expires_at"]) for row in await connection.fetch(
                "SELECT edition,monthly_expires_at FROM public.product_oem_active_entitlement WHERE administrator_id=$1 UNION ALL " + IN_A_TEAM, owner)]
        finally:
            await connection.close()


def evaluate(content: dict, tiers: list[str], client: str) -> dict:
    """The answer for one person on one client. Someone with several kinds of access gets the best of them."""
    rules = {rule["key"]: rule["levels"] for rule in content["rules"]}
    levels, need = {}, {}
    for module in MODULES:
        # A module that is newer than the published rule stays open, as it was before.
        chosen = content["modules"].get(module.key)
        row = rules[chosen[client]] if chosen else dict.fromkeys(TIERS, "VIEW" if client == "web" and module.display_on_web else "USE")
        levels[module.key] = max((row[tier] for tier in tiers), key=LEVELS.__getitem__)
        if levels[module.key] != "USE":
            need[module.key] = next((tier for tier in (REGISTERED, OEM, TEAM_OEM) if row[tier] == "USE"), None)
    return {"modules": levels, "need": need}


class AccountAccessService:
    """Reads the published rule. Without one nothing is restricted, so an older database keeps working."""
    def __init__(self, repository, entitlements, *, opened=None, now=time.monotonic, keep_seconds=5):
        """`opened`: modules that single accounts may use whatever the rule says."""
        self.repository, self.entitlements, self.opened = repository, entitlements, opened
        self.now, self.keep_seconds, self.cached = now, keep_seconds, None

    async def rule(self):
        if self.cached is None or self.now() - self.cached[0] > self.keep_seconds:
            row = await self.repository.state("CN", RULE_KEY)
            self.cached = self.now(), row if row and row["published"] else None
        return self.cached[1]

    async def tiers(self, owner):
        if owner is None:
            return [VISITOR], None
        held = await self.entitlements.active(owner)
        ends = [until for _, until in held if until is not None]
        return [REGISTERED, *{EDITIONS[edition] for edition, _ in held if edition in EDITIONS}], min(ends, default=None)

    async def current(self, owner, client: str) -> dict:
        row, (tiers, until) = await self.rule(), await self.tiers(owner)
        answer = {"contractVersion": "1.0.0", "client": client, "tier": max(tiers, key=list(TIERS).index),
                  "validUntil": until.isoformat() if until else None}
        own = await self.opened(owner) if self.opened and owner is not None else ()
        if row is None:
            return {**answer, "revision": 0, "modules": dict.fromkeys(own, "USE"), "need": {}, "projects": None}
        terms = [row["published"]["tiers"][tier] for tier in tiers if tier != VISITOR]
        found = evaluate(row["published"], tiers, client)
        for module in own:
            found["modules"][module] = "USE"
            found["need"].pop(module, None)
        return {**answer, "revision": row["publishedRevision"], **found,
                "projects": {kind: row["published"]["tiers"][kind] for kind in (REGISTERED, OEM, TEAM_OEM)},
                "ownProjects": {"projects": max(term["projects"] for term in terms),
                                "keepDays": None if any(term["keepDays"] is None for term in terms)
                                else max(term["keepDays"] for term in terms)} if terms else None}

    async def level(self, owner, module: str, client: str) -> tuple[str, str | None]:
        """What this person may do with one module: USE, VIEW or HIDE, and the kind of user it needs."""
        answer = await self.current(owner, client)
        return answer["modules"].get(module, "USE"), answer["need"].get(module)

    async def require(self, owner, modules: str | tuple[str, ...], client: str) -> None:
        """For the server's own work: refuse unless one of the modules may be used."""
        if client not in CLIENTS:
            raise ValueError("ACCOUNT_ACCESS_CLIENT_INVALID")
        answer = await self.current(owner, client)
        names = (modules,) if isinstance(modules, str) else modules
        if all(answer["modules"].get(name, "USE") != "USE" for name in names):
            raise HTTPException(403, "ACCOUNT_ACCESS_REQUIRED")
