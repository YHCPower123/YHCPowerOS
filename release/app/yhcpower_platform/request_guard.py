"""Every request gets a number, a line in the access log, and a fair share of the server."""
from __future__ import annotations

from collections import OrderedDict
import hmac
import ipaddress
import json
import logging
import os
import secrets
import time

LOG = logging.getLogger("yhcpower.access")
SLOW_SECONDS = 1.0
QUIET = ("/health/",)
CLIENT_HEADER = b"x-yhcpower-client-address"
SECRET_HEADER = b"x-yhcpower-handover"
PRIVATE_HEADERS = {CLIENT_HEADER, SECRET_HEADER}


def trusts_proxy() -> bool:
    return os.environ.get("YHCPOWER_TRUSTED_PROXY", "0") == "1"


def caller_address(scope, headers, trusted_proxy: bool) -> str:
    """The real caller. Behind the gateway the connection itself always comes from the gateway."""
    if trusted_proxy:
        forwarded = headers.get(b"x-forwarded-for", b"").decode("latin-1").split(",")[0].strip()
        if forwarded:
            return forwarded[:64]
    client = scope.get("client")
    return client[0] if client else "unknown"


def request_address(request) -> str:
    """The same address for a limit inside a route."""
    return caller_address(request.scope, dict(request.scope["headers"]), trusts_proxy())


class RequestGuard:
    """Pure ASGI, so streamed answers and downloads pass through untouched.

    One address may send `limit` requests a minute (an office shares one address, so the limit is generous);
    beyond that it is told to wait. Counters live in this process only.
    """

    def __init__(self, app, *, limit: int | None = None, trusted_proxy: bool | None = None, now=time.monotonic, log=LOG, secret: str | None = None):
        self.app, self.now, self.log = app, now, log
        self.limit = int(os.environ.get("YHCPOWER_RATE_LIMIT_PER_MINUTE", "1800")) if limit is None else limit
        self.trusted_proxy = trusts_proxy() if trusted_proxy is None else trusted_proxy
        self.secret = (os.environ.get("YHCPOWER_HANDOVER_SECRET", "") if secret is None else secret).encode()
        self.buckets: OrderedDict[str, tuple[float, float]] = OrderedDict()
        if os.environ.get("YHCPOWER_ACCESS_LOG") == "1" and not log.handlers:
            # One line per request for the log collector; without it only slow, refused and failed ones are written.
            handler = logging.StreamHandler()
            handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
            log.addHandler(handler)
            log.setLevel(logging.INFO)
            log.propagate = False

    def address(self, scope, headers) -> str:
        return caller_address(scope, headers, self.trusted_proxy)

    def allowed(self, address: str) -> bool:
        if self.limit <= 0:
            return True
        try:
            # A private address is the gateway in front of this service, standing for everybody at once.
            # Until YHCPOWER_TRUSTED_PROXY=1 lets it name the real callers, nobody is held back.
            if not ipaddress.ip_address(address).is_global:
                return True
        except ValueError:
            return True
        now = self.now()
        tokens, stamp = self.buckets.pop(address, (float(self.limit), now))
        tokens = min(float(self.limit), tokens + (now - stamp) * self.limit / 60.0)
        allowed = tokens >= 1.0
        self.buckets[address] = (tokens - 1.0 if allowed else tokens, now)
        while len(self.buckets) > 20000:
            self.buckets.popitem(last=False)
        return allowed

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = dict(scope["headers"])
        handed_over = None
        if PRIVATE_HEADERS & headers.keys():
            if self.secret and hmac.compare_digest(headers.get(SECRET_HEADER, b""), self.secret):
                # Passed on by a sibling process, which names the real caller; it is counted and logged here, once.
                handed_over = headers.get(CLIENT_HEADER, b"unknown").decode("latin-1")
                scope = {**scope, "client": (handed_over, 0)}
            scope = {**scope, "headers": [(name, value) for name, value in scope["headers"] if name not in PRIVATE_HEADERS]}
        given = headers.get(b"x-request-id", b"").decode("latin-1")
        request_id = given if given.isalnum() and 8 <= len(given) <= 64 else secrets.token_hex(8)
        address, path, started, status = handed_over or self.address(scope, headers), scope["path"], self.now(), [0]

        async def answer(message):
            if message["type"] == "http.response.start":
                status[0] = message["status"]
                message = {**message, "headers": [*message.get("headers", ()), (b"x-request-id", request_id.encode())]}
            await send(message)

        try:
            if path.startswith("/api/") and not self.allowed(address):
                body = json.dumps({"detail": "TOO_MANY_REQUESTS"}).encode()
                await answer({"type": "http.response.start", "status": 429, "headers": [
                    (b"content-type", b"application/json"), (b"content-length", str(len(body)).encode()), (b"retry-after", b"10")]})
                await send({"type": "http.response.body", "body": body})
            else:
                await self.app(scope, receive, answer)
        finally:
            seconds = self.now() - started
            if not path.startswith(QUIET) or status[0] >= 500:
                level = logging.WARNING if status[0] >= 500 or status[0] == 429 or seconds >= SLOW_SECONDS else logging.INFO
                self.log.log(level, "request id=%s method=%s path=%s status=%s ms=%d from=%s",
                             request_id, scope["method"], path, status[0] or 500, seconds * 1000, address)
