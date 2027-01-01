"""Paying a bill by scanning a code. The money goes straight to the account of the side that gives out the data;
this program only shows the code and writes down the answer of the payment company."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import logging
from uuid import UUID, uuid4

from fastapi import HTTPException

from ..identity_oem.wechat_demo import qr
from ..identity_oem.wechat_native_pay import WechatPayError
from .rules import day_of

LOG = logging.getLogger(__name__)
VALID = timedelta(hours=2)
SPARE = timedelta(minutes=10)   # A code that ends this soon is not shown again.
MOST_CODES = 20                 # Per bill; each new code costs a call to the payment company.


class BillPay:
    """`provider` is the same one that takes users' payments; without it bills are paid by transfer only."""

    def __init__(self, provider=None):
        self.provider = provider

    async def code(self, connection, contract: UUID, month: str) -> dict:
        """The code for one unpaid bill. The caller holds the contract."""
        bill = await connection.fetchrow("SELECT bill_id,total_fen,state FROM public.fee_bill WHERE contract_id=$1 AND month=$2", contract, month)
        if bill is None:
            raise HTTPException(404, "FEE_BILL_UNKNOWN")
        if bill["state"] != "DUE" or bill["total_fen"] <= 0:
            raise HTTPException(409, "FEE_BILL_NOT_DUE")
        if self.provider is None:
            raise HTTPException(503, "FEE_PAY_UNAVAILABLE")
        now = datetime.now(timezone.utc)
        row = await connection.fetchrow("SELECT payment_id,code_url,expires_at FROM public.fee_bill_payment WHERE bill_id=$1 AND state='WAITING' AND code_url IS NOT NULL AND amount_fen=$2 "
                                        "AND expires_at>$3 ORDER BY created_at DESC LIMIT 1", bill["bill_id"], bill["total_fen"], now + SPARE)
        if row is None:
            if await connection.fetchval("SELECT count(*) FROM public.fee_bill_payment WHERE bill_id=$1", bill["bill_id"]) >= MOST_CODES:
                raise HTTPException(429, "FEE_PAY_TOO_OFTEN")
            identity, expires = uuid4(), now + VALID
            try:
                url = await self.provider.create(identity.hex, bill["total_fen"], f"技术服务费 {month}", expires_at=expires)
            except WechatPayError as error:
                LOG.warning("bill code: %s", error.code)
                raise HTTPException(503, "FEE_PAY_UNAVAILABLE") from None
            row = await connection.fetchrow("INSERT INTO public.fee_bill_payment(payment_id,bill_id,amount_fen,code_url,expires_at) VALUES($1,$2,$3,$4,$5) RETURNING payment_id,code_url,expires_at",
                                            identity, bill["bill_id"], bill["total_fen"], url, expires)
        return {"month": month, "amountFen": bill["total_fen"], "qrImage": qr(row["code_url"]), "expiresAt": row["expires_at"].isoformat()}

    async def check(self, connection, contract: UUID, month: str) -> None:
        """Asks the payment company about the last code of a bill, in case its message was lost."""
        if self.provider is None:
            return
        identity = await connection.fetchval("SELECT p.payment_id FROM public.fee_bill_payment p JOIN public.fee_bill b USING(bill_id) WHERE b.contract_id=$1 AND b.month=$2 AND b.state='DUE' "
                                             "AND p.state='WAITING' ORDER BY p.created_at DESC LIMIT 1", contract, month)
        if identity is None:
            return
        try:
            payment = await self.provider.query(identity.hex)
        except WechatPayError:
            return
        if payment.state == "SUCCESS":
            await self.book(connection, payment)

    async def book(self, connection, payment) -> bool:
        """True when the payment belongs to a bill. Booked once; said twice changes nothing."""
        try:
            identity = UUID(hex=payment.trade_no)
        except (TypeError, ValueError):
            return False
        row = await connection.fetchrow("SELECT p.bill_id,p.amount_fen,p.state,p.transaction_id,b.state AS bill FROM public.fee_bill_payment p JOIN public.fee_bill b USING(bill_id) "
                                        "WHERE p.payment_id=$1 FOR UPDATE", identity)
        if row is None:
            return False
        if identity.hex != payment.trade_no or payment.state != "SUCCESS" or not payment.transaction_id or payment.amount_fen != row["amount_fen"]:
            raise HTTPException(422, "PAYMENT_ORDER_MISMATCH")
        if row["state"] == "PAID":
            if row["transaction_id"] != payment.transaction_id:
                raise HTTPException(422, "PAYMENT_ORDER_MISMATCH")
            return True
        at = payment.successful_at or datetime.now(timezone.utc)
        await connection.execute("UPDATE public.fee_bill_payment SET state='PAID',transaction_id=$2,paid_at=$3,code_url=NULL WHERE payment_id=$1", identity, payment.transaction_id, at)
        if row["bill"] == "DUE":
            await connection.execute("UPDATE public.fee_bill SET state='PAID',paid_on=$2,receipt=$3,changed_by='扫码付款' WHERE bill_id=$1 AND state='DUE'",
                                     row["bill_id"], day_of(at), f"微信 {payment.transaction_id}"[:80])
        else:   # Paid by transfer as well: the money is there twice, the owner has to give one back.
            LOG.warning("bill %s was paid twice", row["bill_id"])
        return True

    def settles(self, url: str):
        """For the place where the payment company's messages arrive."""
        from .issuer import with_connection

        async def settle(payment) -> bool:
            return await with_connection(url, lambda connection: self.book(connection, payment))
        return settle
