"""A few invented listings in different states, made with the button in the admin. Every name, ratio and amount is made up;
the listings carry the invented mark everywhere, and none of their projects is in another list."""
from __future__ import annotations

from datetime import timedelta
import json

from ..build_records.routes import refuse
from ..settlement.rules import today
from . import flow, rules

PROJECTS = (
    ("示例食品厂屋顶光伏", "CI", "示例路 1 号", "320506", 120.63, 31.26, 2400, 0, 0, "EPC", "LISTED"),
    ("示例机加工厂光储", "CI", "示例大道 8 号", "330212", 121.55, 29.81, 860, 0, 2000, "INVEST", "LISTED"),
    ("示例港口风电", "WIND", "示例码头", "370211", 120.05, 35.96, 0, 30000, 0, "INVEST", "SIGNED"),
    ("示例物流园充电站", "CHARGING", "示例园区 3 号", "440106", 113.36, 23.13, 1200, 0, 0, "GOODS", "COMPLETED"),
    ("示例独立储能", "STORAGE", "示例村", "340111", 117.31, 31.78, 0, 0, 20000, "OPERATE", "CHECKING"),
)
DEPOSIT, BROKERAGE = 1_234_00, 80_000_00


async def make(connection, by: str):
    if await connection.fetchval("SELECT 1 FROM public.hall_listing WHERE project_id IS NULL LIMIT 1"):
        refuse(409, "PROJECT_HALL_SAMPLES_THERE")
    number, content = await flow.published(connection)
    if number is None:
        refuse(409, "PROJECT_HALL_NO_RULE")
    day = today()
    for index, (name, kind, place, code, x, y, pv, wind, kwh, sought, state) in enumerate(PROJECTS):
        project = {"name": name, "kind": kind, "place": place, "regionCode": code, "longitude": x, "latitude": y, "pvKw": pv, "windKw": wind, "storageKwh": kwh,
                   "gridOn": (day - timedelta(days=3)).isoformat() if state == "COMPLETED" else None}
        serial = await connection.fetchval("SELECT nextval('public.hall_listing_number')")
        signed = state in ("SIGNED", "COMPLETED")
        listing = await connection.fetchval("INSERT INTO public.hall_listing(listing_no,sample_project,state,sought,brokerage_fen,first_bps,deposit_fen,quote_until,note,no_tender,person,rule_id,signed_on) "
                                            "VALUES($1,$2::jsonb,$3,$4,$5,4000,$6,$7,'虚构的项目，只用来演示流程。',true,'示例业主',$8,$9) RETURNING listing_id", f"DT{serial:08d}", json.dumps(project, ensure_ascii=False), state, sought,
                                            BROKERAGE + index * 10_000_00, DEPOSIT, day + timedelta(days=30), number if signed else None, day - timedelta(days=20) if signed else None)
        await flow.event(connection, listing, "CHECKING", "示例业主")
        if state != "CHECKING":
            await flow.event(connection, listing, "LISTED", by, True)
        for at, (person, amount) in enumerate((("示例工程公司", 5_600_000_00), ("示例能源公司", 5_900_000_00)) if index != 1 and state != "CHECKING" else ()):
            await connection.execute("INSERT INTO public.hall_quote(listing_id,person,amount_fen,days,note,state) VALUES($1,$2,$3,$4,'示例报价',$5)", listing, person, amount, 90 + at * 15, "CHOSEN" if signed and at == 0 else "OPEN")
        if not signed:
            continue
        await flow.event(connection, listing, "CHOSEN", "示例业主")
        await flow.event(connection, listing, "SIGNED", by, True)
        # One role has nobody: its share goes to the fallback role, which always has somebody.
        keys = [item["key"] for item in content["roles"] if item["key"] != rules.US]
        nobody = next((key for key in reversed(keys) if key != content["fallback"]), None)
        for at, role in enumerate(key for key in keys if key != nobody):
            await connection.execute("INSERT INTO public.hall_holder(listing_id,role_key,person,accepted_at,done_at,checked_at,checked_by) VALUES($1,$2,$3,now(),CASE WHEN $4 THEN now() END,CASE WHEN $4 THEN now() END,CASE WHEN $4 THEN $5 ELSE '' END)",
                                     listing, role, f"示例人员{at + 1}", state == "COMPLETED" or at < 3, by)
        row = await flow.one(connection, listing, None)
        await flow.receive(connection, row, flow.fee(row["brokerage_fen"], row["first_bps"]), day - timedelta(days=5), f"示例回单{index + 1}", "", by)
        if state == "COMPLETED":
            await flow.event(connection, listing, "COMPLETED", by, True)
