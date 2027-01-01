"""The customer's side: once a day the orders of this site go to the other side of the contract, and its bills come back.

Without a contract nothing is ever sent. What is sent: order number, amount, time, refunds. No names, no phone numbers,
not what was bought. The page in the admin shows the same list."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import logging
import re

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response
import httpx

from ..admin_staff.routes import person_of
from ..data_supply.receiver import SOURCE
from ..database import connect
from .issuer import MOST_ORDERS, PREFIX, InvoiceProfile

LOG = logging.getLogger(__name__)
ADMIN = "/api/v2/admin/service-fee"
OVERLAP = timedelta(days=3)   # Sent again to be safe; the other side books every order once.
# Money that came in. Paying with a balance is not new money (its top-up was counted), and a gift is none.
ORDERS = """SELECT o.order_id,o.amount_fen,o.paid_at,coalesce((SELECT jsonb_agg(jsonb_build_object('ref',encode(sha256(r.refund_number::bytea),'hex'),'amountFen',r.amount_fen,
 'at',r.recorded_at) ORDER BY r.recorded_at,r.refund_number) FROM public.product_verified_refund r WHERE r.order_id=o.order_id),'[]') AS refunds
 FROM public.product_payment_order o WHERE o.state='FULFILLED' AND o.channel NOT IN ('BALANCE','GIFT') AND o.paid_at>=$1
 AND (o.paid_at>=$2 OR EXISTS(SELECT 1 FROM public.product_verified_refund r WHERE r.order_id=o.order_id AND r.recorded_at>=$2)) AND (o.paid_at,o.order_id)>($3,$4)
 ORDER BY o.paid_at,o.order_id LIMIT $5"""
START = datetime(2000, 1, 1, tzinfo=timezone.utc)
NOBODY = "00000000-0000-0000-0000-000000000000"


class NotReported(Exception):
    """A reason the owner can read."""


class Reporter:
    def __init__(self, url: str, receiver, *, client=None):
        self.url, self.receiver, self.client, self.lock = url, receiver, client, asyncio.Lock()

    async def _sql(self, method: str, *args):
        connection = await connect(self.url, timeout=5, command_timeout=60)
        try:
            return await getattr(connection, method)(*args)
        finally:
            await connection.close()

    async def state(self) -> dict:
        value = await self._sql("fetchval", "SELECT state FROM public.fee_report_state")
        return json.loads(value) if isinstance(value, str) else value or {}

    async def keep(self, **values) -> None:
        await self._sql("execute", "UPDATE public.fee_report_state SET state=state||$1::jsonb", json.dumps(values, ensure_ascii=False))

    async def _call(self, method: str, path: str, body: dict | None = None) -> dict:
        code, address = self.receiver.code.read(), (await self.receiver.state()).get("address") or SOURCE
        if code is None:
            return {"contract": None, "terms": [], "bills": []}
        client = self.client or httpx.AsyncClient(timeout=httpx.Timeout(60, connect=15), follow_redirects=False)
        try:
            response = await client.request(method, address + PREFIX + path, json=body, headers={"Authorization": f"Bearer {code}", "User-Agent": "YHCPowerOS-settlement"})
            if response.status_code == 404:   # The other side runs a version without 结算中心.
                return {"contract": None, "terms": [], "bills": []}
            if response.status_code == 401:
                raise NotReported("授权码不对，请到“数据更新”里核对。")
            if response.status_code == 409:
                raise NotReported("这张账单已经付过，或者不需要付。")
            if response.status_code == 429:
                raise NotReported("这张账单的付款码要得太多了，请按合同上的账户转账。")
            if response.status_code == 503 and path.startswith("/bills/"):
                raise NotReported("对方暂时不能扫码收款，请按合同上的账户转账。")
            if response.status_code == 422:
                raise NotReported("有内容没有填对，请核对后再试。")
            if response.status_code != 200:
                raise NotReported("对方服务器暂时不能接收，明天会自动补报。")
            value = response.json()
            if not isinstance(value, dict):
                raise ValueError
            return value
        except (httpx.HTTPError, ValueError):
            raise NotReported("连不上对方服务器，恢复后会自动补报。") from None
        finally:
            if self.client is None:
                await client.aclose()

    async def run(self) -> None:
        async with self.lock:
            began, state = datetime.now(timezone.utc), await self.state()
            try:
                account = await self._call("GET", "/account")
                if account.get("contract"):
                    begin = datetime.fromisoformat(account["contract"]["startsOn"] + "T00:00:00+08:00")
                    # Another contract or an earlier start: from the beginning.
                    same = (state.get("account") or {}).get("contract") or {}
                    sent = state.get("reportedAt") if same.get("startsOn") == account["contract"]["startsOn"] and state.get("code") == self._mark() else None
                    since, after, number = datetime.fromisoformat(sent) - OVERLAP if sent else START, (START, NOBODY), 0
                    while True:
                        rows = await self._sql("fetch", ORDERS, begin, since, *after, MOST_ORDERS)
                        if rows:
                            await self._call("POST", "/orders", {"orders": [{"ref": str(row["order_id"]), "amountFen": row["amount_fen"], "paidAt": row["paid_at"].isoformat(),
                                "refunds": json.loads(row["refunds"]) if isinstance(row["refunds"], str) else row["refunds"]} for row in rows]})
                            after, number = (rows[-1]["paid_at"], rows[-1]["order_id"]), number + len(rows)
                        if len(rows) < MOST_ORDERS:
                            break
                    if number == 0:   # Says that the site is alive although nothing was sold.
                        await self._call("POST", "/orders", {"orders": []})
                    account = await self._call("GET", "/account")
                    await self.keep(reportedAt=began.isoformat(), code=self._mark())
                await self.keep(account=account, triedAt=began.isoformat(), error=None)
            except NotReported as error:
                await self.keep(triedAt=began.isoformat(), error=str(error))

    def _mark(self) -> str:
        return (self.receiver.code.read() or "")[-4:]

    async def watch(self, stop: asyncio.Event, every: float = 1800) -> None:
        while not stop.is_set():
            try:
                state, now = await self.state(), datetime.now(timezone.utc)
                tried = datetime.fromisoformat(state["triedAt"]) if state.get("triedAt") else None
                if tried is None or now - tried > (timedelta(hours=2) if state.get("error") else timedelta(hours=20)):
                    await self.run()
            except Exception as error:
                LOG.warning("service fee report failed: %s", type(error).__name__)
            try:
                await asyncio.wait_for(stop.wait(), every)
            except TimeoutError:
                pass

    async def view(self) -> dict:
        state = await self.state()
        return {"issuing": False, "hasCode": self.receiver.code.read() is not None, "reportedAt": state.get("reportedAt"), "triedAt": state.get("triedAt"), "error": state.get("error"),
                **(state.get("account") or {"contract": None, "terms": [], "bills": []})}

    async def invoice(self, body: dict) -> dict:
        """What goes on this site's invoices; kept at the other side, with the contract."""
        await self.keep(account=await self._call("PUT", "/invoice", body))
        return await self.view()

    async def code(self, month: str) -> dict:
        """The code to scan for one bill."""
        answer = await self._call("POST", f"/bills/{month}/code")
        if not answer.get("qrImage"):
            raise NotReported("对方暂时不能扫码收款，请按合同上的账户转账。")
        return {key: answer.get(key) for key in ("month", "amountFen", "qrImage", "expiresAt")}

    async def check(self, month: str) -> dict:
        """Reads the bills again while a code is on the screen."""
        account = await self._call("POST", f"/bills/{month}/check")
        if account.get("contract"):
            await self.keep(account=account)
        return await self.view()

    async def entries(self, month: str) -> dict:
        return {"entries": (await self._call("GET", f"/entries/{month}")).get("entries", [])}


def create_account_router(reporter: Reporter | None, *, issuing: bool) -> APIRouter:
    router = APIRouter(prefix=ADMIN)

    async def answer(request: Request, response: Response, action):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        if reporter is None:
            raise HTTPException(404, "SETTLEMENT_OFF")
        try:
            return await action()
        except NotReported as error:
            raise HTTPException(502, {"message": str(error)}) from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "SETTLEMENT_UNAVAILABLE") from None

    @router.get("")
    async def read(request: Request, response: Response):
        if issuing:
            person_of(request)
            return {"issuing": True}
        return await answer(request, response, reporter.view if reporter else None)

    @router.post("/run")
    async def run(request: Request, response: Response):
        async def action():
            await reporter.run()
            return await reporter.view()
        return await answer(request, response, action)

    @router.put("/invoice")
    async def invoice(body: InvoiceProfile, request: Request, response: Response):
        return await answer(request, response, lambda: reporter.invoice(body.model_dump()))

    def known(month: str) -> str:
        if not re.fullmatch(r"\d{4}-\d{2}", month):
            raise HTTPException(422, "FEE_MONTH")
        return month

    @router.get("/entries/{month}")
    async def entries(month: str, request: Request, response: Response):
        return await answer(request, response, lambda: reporter.entries(known(month)))

    @router.post("/bills/{month}/code")
    async def code(month: str, request: Request, response: Response):
        return await answer(request, response, lambda: reporter.code(known(month)))

    @router.post("/bills/{month}/check")
    async def check(month: str, request: Request, response: Response):
        return await answer(request, response, lambda: reporter.check(known(month)))

    return router
