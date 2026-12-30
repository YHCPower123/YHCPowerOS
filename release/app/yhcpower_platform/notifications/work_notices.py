"""What the administrators' WeCom group receives, and when."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import os

from ..admin_staff.health import read_machine, unreachable, watched_addresses
from ..admin_staff.overview import read_business
from ..customers.repository import waiting as waiting_customers
from ..download_limits import DownloadLimits
from ..site_brand import branded
from ..system_settings.downloads import CHANNELS, behind
from ..system_settings.map_source import refused_today
from . import wecom

BEIJING = timezone(timedelta(hours=8))
ATTEMPTS = 6
MAP_REFUSED = ("【源和储】天地图今天拒绝了用户的地图请求，多半是今日用量已满，通常第二天恢复。请到天地图控制台查看用量；"
               "用量没满时，请检查“系统配置”里“地图”的密钥。经常用满时，可以向天地图申请提高配额。")
# WeCom takes 20 messages a minute from one robot.
PER_ROUND = 10


def yuan(fen: int) -> str:
    return f"{fen / 100:,.2f} 元"


def problems(machine: dict) -> list[str]:
    found = []
    if not machine["disk"]["ready"]:
        found.append(f"磁盘已用 {machine['disk']['usedPercent']}%")
    if machine["backup"] and not machine["backup"]["ready"]:
        found.append("每日备份没有按时完成")
    elif machine["backup"] and machine["backup"].get("offsite") and not machine["backup"]["offsite"]["ready"]:
        found.append("异地备份没有按时完成")
    for host in machine.get("unreachable", ()):
        found.append(f"网站 {host} 打不开")
    return found


def daily_text(business: dict, machine: dict, drafts: int, today, customers: int = 0) -> str:
    """Yesterday in numbers, then what is waiting for someone."""
    yesterday = str(today - timedelta(days=1))
    day = next((row for row in business["days"] if row["day"] == yesterday), {"users": 0, "paidFen": 0})
    users, payments, withdrawals = business["users"], business["payments"], business["withdrawals"]
    lines = [f"【源和储】{int(yesterday[5:7])}月{int(yesterday[8:])}日运营情况",
             f"新增用户 {day['users']} 人，累计 {users['total']} 人",
             f"收款 {yuan(day['paidFen'])}",
             f"本月新增用户 {users['month']} 人，收款 {yuan(payments['monthFen'])}（{payments['monthOrders']} 笔）"]
    waiting = []
    if withdrawals["waiting"]:
        waiting.append(f"提现申请 {withdrawals['waiting']} 笔，共 {yuan(withdrawals['waitingFen'])}")
    if customers:
        waiting.append(f"要跟进的客户 {customers} 位")
    if drafts:
        waiting.append(f"未发布的草稿 {drafts} 份")
    lines.append("待处理：" + ("；".join(waiting) or "无"))
    lines.append("系统运行：" + ("；".join(problems(machine)) or "正常"))
    return branded("\n".join(lines))


def event_text(kind: str, amounts: list[int]) -> str:
    count, total = len(amounts), yuan(sum(amounts))
    return branded({"PAYMENT": f"【源和储】收款到账 {total}" + (f"，共 {count} 笔" if count > 1 else ""),
            "WITHDRAWAL": f"【源和储】新的提现申请 {count} 笔，共 {total}，请到总后台“用户账号”处理",
            "REGISTRATION": f"【源和储】新注册用户 {count} 人"}[kind])


async def daily_content(connection, now: datetime | None = None) -> str:
    drafts = await connection.fetchval("SELECT coalesce(sum(waiting),0) FROM public.admin_waiting_drafts()")
    return daily_text(await read_business(connection), read_machine(), int(drafts), (now or datetime.now(BEIJING)).astimezone(BEIJING).date(),
                      await waiting_customers(connection))


def download_notices(page: dict, limits: DownloadLimits, today) -> list[tuple[str, str]]:
    """What the download page needs from somebody. Each key is sent once."""
    found, late = [], behind(page)
    if late:
        disks = "、".join(f"{CHANNELS[channel['id']]}（{channel['version']}）" for channel in late)
        found.append((f"disk:{page['version']}", f"【源和储】桌面端 {page['version']} 已经发布，网盘里还是旧版本：{disks}。"
                      "请到总后台“多端生成管理”下载新安装包，传到网盘后，在“桌面端下载页”更新版本号。"))
    full = limits.full()
    if full:
        found.append((f"download-limit:{today}", f"【源和储】备用下载今天已经用了 {full['bytes'] / (1 << 30):.1f} GB，到了每天 {full['gigabytes']} GB 的上限，"
                      "今天不再提供，网盘下载不受影响。需要时可以到总后台“多端生成管理”的“桌面端下载页”调整。"))
    updates = limits.updates_full()
    if updates:
        found.append((f"update-limit:{today}", f"【源和储】桌面端升级今天已经用了 {updates['bytes'] / (1 << 30):.1f} GB，到了每天 {updates['gigabytes']} GB 的上限，"
                      "今天不能再下载升级文件。需要时可以到总后台“多端生成管理”的“桌面端下载页”调整。"))
    installs = limits.installs_full()
    if installs:
        found.append((f"install-limit:{today}", f"【源和储】小安装程序今天已经用了 {installs['bytes'] / (1 << 30):.1f} GB，到了每天 {installs['gigabytes']} GB 的上限，"
                      "今天新用户要从网盘下载。需要时可以到总后台“多端生成管理”的“桌面端下载页”调整。"))
    return found


async def collect(connection, now: datetime | None = None, machine: dict | None = None) -> None:
    """Turn what happened since the last look into notices. Several processes may call this at once."""
    now = (now or datetime.now(BEIJING)).astimezone(BEIJING)
    if machine is None:
        machine = read_machine()
        addresses = watched_addresses()
        if addresses:  # Asked before the transaction: a site that is down takes seconds to say nothing.
            machine["unreachable"] = await asyncio.to_thread(unreachable, addresses)
    async with connection.transaction():
        settings = await connection.fetchrow("SELECT * FROM public.admin_notice_settings FOR UPDATE")
        if not settings["enabled"]:
            return
        kinds = set(settings["kinds"])
        # An hour of overlap catches payments whose transaction ended late; the event table keeps each one single.
        since = max(settings["started_at"], settings["collected_at"] - timedelta(hours=1))
        amounts: dict[str, list[int]] = {}
        for row in await connection.fetch("SELECT * FROM public.admin_notice_events($1)", since):
            if await connection.fetchval("INSERT INTO public.admin_notice_event(event_key) VALUES($1) ON CONFLICT DO NOTHING RETURNING true", row["event_key"]):
                amounts.setdefault(row["kind"], []).append(row["amount_fen"])
        for kind, values in amounts.items():
            if kind in kinds:
                await add(connection, kind, event_text(kind, values))
        if settings["enquiries"]:
            # No name and no phone: a group is not the place for them.
            asked = 0
            for row in await connection.fetch("SELECT enquiry_id FROM public.customer_enquiry WHERE created_at>$1", since):
                asked += bool(await connection.fetchval("INSERT INTO public.admin_notice_event(event_key) VALUES($1) ON CONFLICT DO NOTHING RETURNING true",
                                                        f"enquiry:{row['enquiry_id']}"))
            if asked:
                await add(connection, "ENQUIRY", branded(f"【源和储】有新咨询 {asked} 条，请到总后台“客户管理”查看"))
        if "DAILY" in kinds and now.time() >= settings["daily_time"]:
            key = f"daily:{now.date()}"
            if not await connection.fetchval("SELECT true FROM public.admin_notice WHERE event_key=$1", key):
                await add(connection, "DAILY", await daily_content(connection, now), key)
        state = "；".join(problems(machine))
        if "SYSTEM" in kinds and state != settings["system_problems"]:
            await add(connection, "SYSTEM", branded(f"【源和储】系统提醒：{state}" if state else "【源和储】系统已恢复正常"))
        if "SYSTEM" in kinds:
            page = await connection.fetchval("SELECT content FROM public.product_download_settings WHERE singleton")
            for key, content in download_notices(json.loads(page), DownloadLimits(os.environ.get("YHCPOWER_DESKTOP_DIR")), now.date()) if page else ():
                await add(connection, "SYSTEM", branded(content), key)
            if await refused_today(connection, now):
                await add(connection, "SYSTEM", branded(MAP_REFUSED), f"map-refused:{now.date()}")
        await connection.execute("UPDATE public.admin_notice_settings SET collected_at=clock_timestamp(),system_problems=$1", state)


async def add(connection, kind: str, content: str, key: str | None = None) -> int | None:
    return await connection.fetchval("INSERT INTO public.admin_notice(kind,content,event_key) VALUES($1,$2,$3) "
                                     "ON CONFLICT DO NOTHING RETURNING notice_id", kind, content, key)


async def deliver(connection, only: int | None = None, post=wecom.post) -> None:
    """Send what is due. A notice that got no answer goes again: twice is better than never for administrators."""
    for _ in range(1 if only else PER_ROUND):
        row = await connection.fetchrow(
            "UPDATE public.admin_notice SET state='SENDING',attempts=attempts+1,next_at=now()+interval '5 minutes',updated_at=now() "
            "WHERE notice_id=(SELECT notice_id FROM public.admin_notice WHERE state IN ('WAITING','SENDING') AND next_at<=now() "
            "AND ($1::bigint IS NULL OR notice_id=$1) ORDER BY notice_id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING notice_id,content,attempts", only)
        if row is None:
            return
        address = await connection.fetchval("SELECT webhook FROM public.admin_notice_settings")
        reason = await asyncio.to_thread(post, address, row["content"])
        state = "SENT" if reason is None else "FAILED" if only or row["attempts"] >= ATTEMPTS else "WAITING"
        await connection.execute("UPDATE public.admin_notice SET state=$2,reason=$3,next_at=now()+$4::interval,updated_at=now() WHERE notice_id=$1",
                                 row["notice_id"], state, reason, timedelta(minutes=2 ** row["attempts"]))
