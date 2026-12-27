from __future__ import annotations

from pydantic import ValidationError

from ..device_templates.models import defaults as template_defaults
from .models import RULES, CalculationRuleError


class CalculationRuleService:
    """Drafts, publishing and history. Month weights stay owned by the load policy."""
    def __init__(self, repository, load_policy=None, checks=None):
        """`checks`: for some rules, what a draft must also satisfy that its own shape cannot tell."""
        self.repository = repository
        self.checks = checks or {}
        self.load_policy = load_policy

    @staticmethod
    def validate(key, content):
        try:
            return RULES[key].model_validate(content).model_dump(mode="json")
        except ValidationError as error:
            reason = next((str(item["ctx"]["error"]) for item in error.errors()
                           if item["type"] == "value_error"), "请检查各项数字，最多 4 位小数")
            raise CalculationRuleError("CALCULATION_RULE_INVALID:" + reason, 422) from None

    @staticmethod
    def view(country, key, row):
        row = row or {"revision": 0, "draft": None, "published": None, "publishedRevision": 0, "publishedAt": None}
        return {"countryCode": country, "ruleKey": key, **row, "publishedRevision": row["publishedRevision"] or 0}

    async def month_weights(self, country):
        if self.load_policy is None:
            return None
        defaults = (await self.load_policy.current(country)).get("defaultParameters") or {}
        weights = (defaults.get("monthlyProfile") or {}).get("baseRatiosPercent")
        return list(weights) if weights else None

    async def current(self, country):
        """What a new project copies. A missing rule is reported, never replaced by a default."""
        row = self.view(country, "GRID_CAPACITY", await self.repository.state(country, "GRID_CAPACITY"))
        return {"contractVersion": "1.0.0", "countryCode": country, "revision": row["publishedRevision"],
                "gridCapacity": row["published"],
                "monthWeights": await self.month_weights(country) if row["published"] else None,
                "weatherSeats": await self.weather_seats(country)}

    async def device_templates(self):
        """Device types and brand templates; the same for every country."""
        row = await self.repository.state("CN", "DEVICE_TEMPLATES")
        published = row and row["published"]
        content = published or template_defaults()
        return {"contractVersion": "1.0.0", "revision": row["publishedRevision"] if published else 0,
                "types": content["types"], "templates": [item for item in content["templates"] if not item["hidden"]]}

    async def weather_seats(self, country):
        """Province or city to the county whose climate it uses."""
        row = await self.repository.state(country, "REGION_DATA")
        rule = row and row["published"]
        return await self.repository.region_objects(rule["seats"]) if rule else {}

    async def admin_state(self, country, key):
        return {**self.view(country, key, await self.repository.state(country, key)),
                "monthWeights": await self.month_weights(country)}

    async def history(self, country, key):
        return {"items": await self.repository.history(country, key)}

    async def save(self, country, key, content, expected, actor):
        content = self.validate(key, content)
        if key in self.checks:
            await self.checks[key](content)
        await self.repository.save(country, key, content, expected, actor)
        return await self.admin_state(country, key)

    async def discard(self, country, key, expected, actor):
        await self.repository.save(country, key, None, expected, actor)
        return await self.admin_state(country, key)

    async def publish(self, country, key, expected, note, actor):
        await self.repository.publish(country, key, expected, note.strip(), actor)
        return await self.admin_state(country, key)

    async def restore(self, country, key, published_revision, expected, actor):
        """An earlier version comes back as a draft, so it is tried out and published like any change."""
        found = next((item for item in await self.repository.history(country, key)
                      if item["publishedRevision"] == published_revision), None)
        if found is None:
            raise CalculationRuleError("CALCULATION_RULE_VERSION_NOT_FOUND", 404)
        return await self.save(country, key, found["content"], expected, actor)
