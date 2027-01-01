"""后评估 of one project, and the summary per region for the people who maintain 参考值 and 修正系数.

The forecast comes from the program of the user, which calculated it; this keeps it, puts the real months beside it and compares.
Whoever answers for the project writes (its owner, who manages its team); the rest of the team reads. The summary names no project and
no person, shows no region with fewer projects than set, and never writes into the resource data."""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
import json
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from ..account_access.routes import signed_in
from ..admin_staff.routes import person_of
from ..build_records.routes import PROJECTS, decoded, refuse, retired_in, role_in, with_connection
from ..power_sale.routes import MONTH, MOST_FEN, first_of
from ..projects.routes import is_late
from ..settlement.rules import month_of, today
from . import rules

ADMIN = "/api/v2/admin/post-review"
MOST_VERSIONS, MOST_LINES = 200, 5000
FULL_YEAR = 12   # So many months a project needs before it counts in the summary.
ENOUGH_FOR_SPREAD = 5   # Of fewer projects only the median is told: with three, the three numbers are the projects themselves.
Wh = Annotated[int, Field(ge=0, le=10 ** 15)]
Kwh = Annotated[Decimal, Field(ge=0, le=Decimal(10 ** 12), max_digits=16, decimal_places=3)]
Fen = Annotated[int, Field(ge=0, le=MOST_FEN)]
Ppm = Annotated[int, Field(ge=0, le=10 * rules.MILLION)]
Name = Annotated[str, Field(min_length=1, max_length=120)]
Factor = Annotated[Decimal, Field(gt=0, le=100, decimal_places=8)]
Hours = Annotated[Decimal, Field(gt=0, le=10000, decimal_places=6)]
Version = Annotated[str, Field(max_length=80)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class PlanMonth(Strict):
    month: Annotated[int, Field(ge=1, le=12)]
    pvWh: Wh
    windWh: Wh
    selfWh: Wh

    @model_validator(mode="after")
    def within(self):
        if self.selfWh > self.pvWh + self.windWh:
            raise ValueError("BUILD_REVIEW_FORECAST")
        return self


class PlanYear(Strict):
    ppm: Ppm   # Generation against year 1.
    revenueFen: Fen | None = None   # Money expected from others.
    savedFen: Fen | None = None   # Electricity that the owner need not buy; never received.


class Factors(Strict):
    pvReferenceHours: Hours | None = None
    pvResourceHours: Hours | None = None
    pvCorrection: Factor | None = None
    windCoefficient: Factor | None = None


class Origin(Strict):
    projectId: UUID
    name: Name
    savedAt: datetime
    method: Version = ""
    contract: Version = ""


class ForecastBody(Strict):
    source: Literal["CALCULATION", "HAND"]
    calculation: Origin | None = None
    watts: Annotated[int, Field(ge=1, le=10 ** 13)] | None = None
    months: Annotated[list[PlanMonth], Field(max_length=12)] = []
    yearWh: Annotated[int, Field(ge=1, le=10 ** 15)]
    selfPpm: Annotated[int, Field(ge=0, le=rules.MILLION)] | None = None
    years: Annotated[list[PlanYear], Field(min_length=1, max_length=rules.MOST_YEARS)]
    factors: Factors = Factors()

    @model_validator(mode="after")
    def whole(self):
        made = sum(row.pvWh + row.windWh for row in self.months)
        calculated = self.source == "CALCULATION"
        if (calculated != (self.calculation is not None) or calculated != ({row.month for row in self.months} == set(range(1, 13)))
                or not calculated and (self.months or self.factors != Factors()) or calculated and made != self.yearWh or self.years[0].ppm != rules.MILLION):
            raise ValueError("BUILD_REVIEW_FORECAST")
        return self


class ChoiceBody(Strict):
    forecastId: UUID | None = None
    startDay: Annotated[date, Field(ge=date(2000, 1, 1), le=date(2099, 12, 31))] | None = None


class MonthBody(Strict):
    """Everything typed for the month as it is from now on; null: nothing typed."""
    generationKwh: Kwh | None = None
    selfKwh: Kwh | None = None
    receivedFen: Fen | None = None
    included: bool = False

    @model_validator(mode="after")
    def within(self):
        if self.selfKwh is not None and (self.generationKwh is None or self.selfKwh > self.generationKwh):
            raise ValueError("BUILD_REVIEW_SELF")
        return self


class YearBody(Strict):
    causes: Annotated[list[Literal["CURTAILED", "FAULT", "SHADE", "DIRT", "WEATHER", "DATA"]], Field(max_length=6)] = []
    note: Annotated[str, Field(max_length=500)] = ""


class SettingBody(Strict):
    nearBps: Annotated[int, Field(ge=100, le=5000)]
    farBps: Annotated[int, Field(ge=100, le=9000)]
    minProjects: Annotated[int, Field(ge=2, le=100)]

    @model_validator(mode="after")
    def order(self):
        if self.nearBps >= self.farBps:
            raise ValueError("POST_REVIEW_BANDS")
        return self


def wh_of(kwh: Decimal | None) -> int | None:
    return None if kwh is None else int(kwh * 1000)


async def setting_of(connection) -> dict:
    row = await connection.fetchrow("SELECT near_bps,far_bps,min_projects FROM public.post_review_setting")
    return {"nearBps": row["near_bps"], "farBps": row["far_bps"], "minProjects": row["min_projects"]}


async def grid_day(connection, project: UUID) -> str | None:
    """The date written down in the finished step 并网 of the building record, as a proposal for the first day."""
    row = await connection.fetchrow("SELECT fields,answers FROM public.build_step WHERE project_id=$1 AND work_order_id IS NULL AND mark='GRID' AND state='DONE' ORDER BY position LIMIT 1", project)
    if row is None:
        return None
    answers = decoded(row["answers"])
    for field in decoded(row["fields"]):
        try:
            return date.fromisoformat(answers.get(field["label"], "")).isoformat() if field["type"] == "DATE" else None
        except ValueError:
            continue
    return None


async def real_rows(connection, project: UUID, start: date, wind: bool) -> list[dict]:
    """What is known of every finished month. Ledger: the sums that it keeps per day, never its single records."""
    months = rules.months_from(start, first_of(month_of(today())))
    if not months:
        return []
    ledger: dict[date, list[dict]] = {}
    if await connection.fetchval("SELECT 1 FROM public.power_reading WHERE project_id=$1 AND role='PV' LIMIT 1", project):
        for row in await connection.fetch("SELECT DISTINCT ON (day) day,sums FROM public.power_day WHERE project_id=$1 AND day>=$2 AND day<$3 ORDER BY day,revision DESC",
                                          project, start, rules.following(months[-1], 1)):
            ledger.setdefault(row["day"].replace(day=1), []).append(decoded(row["sums"]))
    bills = {row["month"]: row for row in await connection.fetch(
        "SELECT b.month,b.body,(SELECT sum(r.amount_fen)::bigint FROM public.sale_receipt r WHERE r.bill_id=b.bill_id) AS fen "
        "FROM public.sale_bill b WHERE b.project_id=$1 AND b.state IN ('ISSUED','CONFIRMED','DISPUTED') AND b.month>=$2", project, months[0])}
    typed = {row["month"]: {"wh": row["generation_wh"], "selfWh": row["self_wh"], "fen": row["received_fen"], "included": row["included"]} for row in await connection.fetch(
        "SELECT DISTINCT ON (month) * FROM public.post_review_month WHERE project_id=$1 ORDER BY month,line_id DESC", project)}
    rows = []
    for month in months:
        bill, hand = bills.get(month), typed.get(month)
        found = rules.real_month(rules.of_ledger(ledger[month], start, month) if month in ledger else None, rules.of_bill(decoded(bill["body"])) if bill else None, hand, wind)
        by_hand, received = hand["fen"] if hand else None, bill["fen"] if bill else None
        rows.append({"month": month, **found, "included": bool(hand and hand["included"]), "typed": hand,
                     # What was typed is the whole of a month; the receipts of a bill may lack what the grid pays.
                     "fen": by_hand if by_hand is not None else received, "fenFrom": "HAND" if by_hand is not None else "BILL" if received is not None else None})
    return rows


def forecast_card(row) -> dict:
    body = decoded(row["body"])
    if body["calculation"]:   # The number of the calculation is only of use to whoever saved it.
        body["calculation"].pop("projectId", None)
    return {"id": str(row["forecast_id"]), "version": row["version"], "createdAt": row["created_at"].isoformat(), **body}


def shown(value):
    if isinstance(value, dict):
        return {key: shown(part) for key, part in value.items()}
    if isinstance(value, list):
        return [shown(part) for part in value]
    return value.isoformat() if isinstance(value, date) else value


async def keep_result(connection, project: UUID, found: dict | None):
    if found is None:
        await connection.execute("DELETE FROM public.post_review_result WHERE project_id=$1", project)
        return
    await connection.execute(
        "INSERT INTO public.post_review_result AS r(project_id,kind,months,real_wh,forecast_wh,factor) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(project_id) DO UPDATE SET "
        "kind=excluded.kind,months=excluded.months,real_wh=excluded.real_wh,forecast_wh=excluded.forecast_wh,factor=excluded.factor,updated_at=now() "
        "WHERE (r.kind,r.months,r.real_wh,r.forecast_wh,r.factor) IS DISTINCT FROM (excluded.kind,excluded.months,excluded.real_wh,excluded.forecast_wh,excluded.factor)",
        project, found["kind"], found["months"], found["realWh"], found["forecastWh"], Decimal(found["factor"]))


async def overview(connection, user: UUID, project: UUID) -> dict:
    role, retired, setting = await role_in(connection, user, project), await retired_in(connection, project), await setting_of(connection)
    forecasts = [forecast_card(row) for row in await connection.fetch("SELECT * FROM public.post_review_forecast WHERE project_id=$1 ORDER BY version DESC", project)]
    row = await connection.fetchrow("SELECT forecast_id,start_day FROM public.post_review WHERE project_id=$1", project)
    chosen = next((card for card in forecasts if row and card["id"] == str(row["forecast_id"])), None)
    start = row["start_day"] if row else None
    compared = {"months": [], "years": []}
    if start:
        wind = bool(chosen and any(month["windWh"] for month in chosen["months"]))
        compared = rules.compare(chosen, start, await real_rows(connection, project, start, wind), setting)
    await keep_result(connection, project, rules.result(chosen, compared["months"]))
    causes = {line["year"]: line for line in await connection.fetch("SELECT * FROM public.post_review_year WHERE project_id=$1", project)}
    for year in compared["years"]:
        said = causes.get(year["year"])
        year.update(causes=list(said["causes"]) if said else [], note=said["note"] if said else "")
    size = await connection.fetchrow("SELECT pv_kw,wind_kw,EXISTS(SELECT 1 FROM public.project_stage s WHERE s.project_id=p.project_id AND s.stage='RUN') AS runs FROM public.platform_project p WHERE project_id=$1", project)
    return shown({"canChange": role == "ANSWERS" and not retired, "retired": retired, "running": size["runs"], "today": today(), "startDay": start, "proposedStart": None if start else await grid_day(connection, project),
                  "projectWatts": int(((size["pv_kw"] or 0) + (size["wind_kw"] or 0)) * 1000) or None, "bands": {"nearBps": setting["nearBps"], "farBps": setting["farBps"]},
                  "forecasts": forecasts, "forecastId": chosen["id"] if chosen else None, **compared})


def create_post_review_router(url: str, accounts, web=None) -> APIRouter:
    router, owner = APIRouter(), signed_in(accounts, web)
    BASE = PROJECTS + "/{project}/review"

    async def run(project: UUID, request: Request, response: Response, action=None):
        user = await owner(request)
        if user is None:
            refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
        response.headers["Cache-Control"] = "private, no-store"

        async def work(connection):
            if action:
                # Holds the project, so that versions and lines are written one after another.
                if await role_in(connection, user, project, lock=True) != "ANSWERS":
                    refuse(403, "BUILD_REVIEW_NOT_ALLOWED")
                stages = [row["stage"] for row in await connection.fetch("SELECT stage FROM public.project_stage WHERE project_id=$1", project)]
                if "RUN" not in stages:
                    await connection.execute("INSERT INTO public.project_stage(project_id,stage,opened_by,late) VALUES($1,'RUN',$2,$3)", project, user, is_late("RUN", stages))
                await action(connection, user)
            return await overview(connection, user, project)
        return await with_connection(url, work)

    async def choose(connection, user: UUID, project: UUID, *, forecast: UUID | None = None, start: date | None = None):
        await connection.execute("INSERT INTO public.post_review AS r(project_id,forecast_id,start_day,changed_by) VALUES($1,$2,$3,$4) ON CONFLICT(project_id) DO UPDATE SET "
                                 "forecast_id=coalesce($2,r.forecast_id),start_day=coalesce($3,r.start_day),changed_by=$4,updated_at=now()", project, forecast, start, user)

    @router.get(BASE)
    async def read(project: UUID, request: Request, response: Response):
        return await run(project, request, response)

    @router.post(BASE + "/forecasts")
    async def new_forecast(project: UUID, body: ForecastBody, request: Request, response: Response):
        text = body.model_dump_json()

        async def action(connection, user):
            last = await connection.fetchrow("SELECT forecast_id,version,body=$2::jsonb AS same FROM public.post_review_forecast WHERE project_id=$1 ORDER BY version DESC LIMIT 1", project, text)
            if last and last["same"]:   # Sent twice.
                return await choose(connection, user, project, forecast=last["forecast_id"])
            if last and last["version"] >= MOST_VERSIONS:
                refuse(409, "BUILD_REVIEW_TOO_MANY")
            made = await connection.fetchval("INSERT INTO public.post_review_forecast(project_id,version,source,body,created_by) VALUES($1,$2,$3,$4::jsonb,$5) RETURNING forecast_id",
                                             project, last["version"] + 1 if last else 1, body.source, text, user)
            await choose(connection, user, project, forecast=made)
        return await run(project, request, response, action)

    @router.put(BASE)
    async def change(project: UUID, body: ChoiceBody, request: Request, response: Response):
        async def action(connection, user):
            if body.forecastId and not await connection.fetchval("SELECT 1 FROM public.post_review_forecast WHERE project_id=$1 AND forecast_id=$2", project, body.forecastId):
                refuse(404, "BUILD_REVIEW_UNKNOWN")
            if body.startDay and body.startDay > today():
                refuse(422, "BUILD_REVIEW_START")
            await choose(connection, user, project, forecast=body.forecastId, start=body.startDay)
        return await run(project, request, response, action)

    @router.put(BASE + "/months/{month}")
    async def write_month(project: UUID, month: Annotated[str, StringConstraints(pattern=MONTH)], body: MonthBody, request: Request, response: Response):
        async def action(connection, user):
            if month >= month_of(today()):
                refuse(409, "BUILD_REVIEW_MONTH_OPEN")
            if await connection.fetchval("SELECT count(*) FROM public.post_review_month WHERE project_id=$1", project) >= MOST_LINES:
                refuse(409, "BUILD_REVIEW_TOO_MANY")
            await connection.execute("INSERT INTO public.post_review_month(project_id,month,generation_wh,self_wh,received_fen,included,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)",
                                     project, first_of(month), wh_of(body.generationKwh), wh_of(body.selfKwh), body.receivedFen, body.included, user)
        return await run(project, request, response, action)

    @router.put(BASE + "/years/{year}")
    async def write_year(project: UUID, year: int, body: YearBody, request: Request, response: Response):
        if not 1 <= year <= rules.MOST_YEARS:
            refuse(404, "BUILD_REVIEW_UNKNOWN")

        async def action(connection, user):
            await connection.execute("INSERT INTO public.post_review_year(project_id,year,causes,note,changed_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(project_id,year) DO UPDATE SET "
                                     "causes=excluded.causes,note=excluded.note,changed_by=excluded.changed_by,updated_at=now()", project, year, sorted(set(body.causes)), body.note, user)
        return await run(project, request, response, action)
    return router


SUMMARY = """WITH one AS (
 SELECT rpad(left(p.region_code,$1),6,'0') AS region,r.real_wh::numeric/r.forecast_wh AS ratio,r.factor,r.factor*r.real_wh/r.forecast_wh AS suggested
 FROM public.post_review_result r JOIN public.platform_project p USING(project_id)
 WHERE NOT p.sample AND p.region_code IS NOT NULL AND r.kind=$2 AND r.months>=$3 AND left(p.region_code,length($4))=$4)
SELECT region,count(*) AS projects,percentile_cont(ARRAY[.25,.5,.75]) WITHIN GROUP (ORDER BY ratio::float8) AS ratio,
 percentile_cont(.5) WITHIN GROUP (ORDER BY factor::float8) AS factor,percentile_cont(.5) WITHIN GROUP (ORDER BY suggested::float8) AS suggested
FROM one GROUP BY region ORDER BY region"""


def create_post_review_admin_router(url: str) -> APIRouter:
    """Reading: who maintains the resource data. Settings: the owner (admin_staff/policy.py)."""
    router = APIRouter()

    async def summary(connection, region: str, kind: str, counties: bool) -> dict:
        setting = await setting_of(connection)
        parent = region[:2] if region.endswith("0000") else region[:4]
        rows = await connection.fetch(SUMMARY, 2 if not region else 4 if region.endswith("0000") and not counties else 6, kind, FULL_YEAR, parent)
        enough = [row for row in rows if row["projects"] >= setting["minProjects"]]
        ppm = lambda value: round(value * rules.MILLION)
        return {"setting": setting, "region": region, "kind": kind, "tooFew": len(rows) - len(enough), "rows": [
            {"region": row["region"], "projects": row["projects"], "ratio": ppm(row["ratio"][1]), **({"low": ppm(row["ratio"][0]), "high": ppm(row["ratio"][2]),
             "factor": ppm(row["factor"]), "suggested": ppm(row["suggested"])} if row["projects"] >= ENOUGH_FOR_SPREAD else {})} for row in enough]}

    @router.get(ADMIN)
    async def read(request: Request, response: Response, region: Annotated[str, StringConstraints(pattern=r"^([0-9]{4}00)?$")] = "", kind: Literal["PV", "WIND"] = "PV", counties: bool = False):
        person_of(request)
        response.headers["Cache-Control"] = "private, no-store"
        return await with_connection(url, lambda connection: summary(connection, region, kind, counties))

    @router.put(ADMIN + "/setting")
    async def change(body: SettingBody, request: Request, response: Response):
        person = person_of(request)
        response.headers["Cache-Control"] = "private, no-store"

        async def work(connection):
            await connection.execute("UPDATE public.post_review_setting SET near_bps=$1,far_bps=$2,min_projects=$3,changed_by=left($4,120),updated_at=now()",
                                     body.nearBps, body.farBps, body.minProjects, person.name)
            return {"setting": await setting_of(connection)}
        return await with_connection(url, work)
    return router
