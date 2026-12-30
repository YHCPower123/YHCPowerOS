"""The administrators' WeCom group robot."""
from __future__ import annotations

import json
import re
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

ADDRESS = re.compile(r"https://qyapi\.weixin\.qq\.com/cgi-bin/webhook/send\?key=[A-Za-z0-9-]{16,80}")


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None


def post(address: str, content: str) -> str | None:
    """None when WeCom accepted the message, otherwise a short reason. The address never appears in it."""
    if not ADDRESS.fullmatch(address):
        return "ADDRESS_INVALID"
    request = Request(address, headers={"Content-Type": "application/json"},
                      data=json.dumps({"msgtype": "text", "text": {"content": content}}, ensure_ascii=False).encode())
    try:
        with build_opener(_NoRedirect()).open(request, timeout=10) as reply:
            answer = json.loads(reply.read(65536))
        # WeCom answers HTTP 200 even when it refuses.
        code = answer.get("errcode") if isinstance(answer, dict) else None
    except (URLError, OSError, ValueError):
        return "NO_ANSWER"
    return None if code == 0 and type(code) is int else f"WECOM_{code}" if type(code) is int else "NO_ANSWER"
