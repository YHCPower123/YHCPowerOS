"""Which site this is: its address and its own WeChat official account and mini program.

The address comes from the deployment. The two app ids come with the WeChat credentials that this server was
given, so the same program runs for every site. The fallbacks below only serve development and tests.
"""
import json
import os
from pathlib import Path
import re

APP_ID = re.compile(r"wx[0-9a-f]{16}")


def _app_id(name: str, file: str, fallback: str) -> str:
    chosen = os.environ.get(name)
    folder = os.environ.get("YHCPOWER_WECHAT_LOGIN_CREDENTIALS_DIR")
    if not chosen and folder:
        try:
            chosen = json.loads((Path(folder) / file).read_text(encoding="utf-8")).get("appId")
        except (OSError, ValueError, AttributeError):
            chosen = None  # Not configured yet; signing in then reports exactly that.
    return chosen if isinstance(chosen, str) and APP_ID.fullmatch(chosen) else fallback


ORIGIN = os.environ.get("YHCPOWER_WECHAT_LOGIN_ORIGIN") or "https://staging.example.com"
OFFICIAL_APP = _app_id("YHCPOWER_OFFICIAL_APP_ID", "official-account.json", "wx0000000000000002")
MINI_APP = _app_id("YHCPOWER_MINI_APP_ID", "mini-program.json", "wx0000000000000001")


def _own_hosts(origin: str) -> re.Pattern[str]:
    """Hosts beside the site, such as download.example.com for www.example.com."""
    host = origin.removeprefix("https://")
    labels = host.split(".")
    shared = len(labels) == 3 and len(labels[-1]) == 2 and labels[-2] in ("com", "net", "org", "gov", "edu", "co")
    domain = host if len(labels) < 3 or shared else ".".join(labels[1:])
    return re.compile(r"(?:[a-z0-9-]+\.)*" + re.escape(domain))


OWN_HOSTS = _own_hosts(ORIGIN)
PROFILE_URL = (os.environ.get("YHCPOWER_OFFICIAL_PROFILE_URL")
               or "https://mp.weixin.qq.com/mp/profile_ext?action=home&__biz=MzYyNTQ1NjYyNA%3D%3D#wechat_redirect")


async def register_app_ids(database_url: str) -> None:
    """The sign-in functions of the database compare the same two ids."""
    from .database import connect
    connection = await connect(database_url, timeout=5, command_timeout=10)
    try:
        await connection.execute("SELECT public.site_app_set($1,$2)", OFFICIAL_APP, MINI_APP)
    finally:
        await connection.close()
