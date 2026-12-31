"""结算中心: the technical service fee of customers that run their own site under a commercial contract.

The site that gives out the data also keeps the contracts and the bills (issuer.py). The customer's site reports what
was paid there once a day and shows the same bills (reporter.py). rules.py has the arithmetic. A bill can be paid by
scanning a code (pay.py); the money goes straight to the company's account, nothing here holds or moves it.
services.py is apart from that: contracts for work with data on some projects, written down by hand.
"""


def include(app, url: str) -> None:
    """Adds both sides to the program. The daily work runs in one container only, the admin's."""
    import asyncio
    import os

    from ..data_supply.issuer import gives_out
    from ..data_supply.receiver import from_environment
    from .issuer import create_contract_router, create_report_router, keep_billed
    from .pay import BillPay
    from .reporter import Reporter, create_account_router
    from .services import create_service_router

    issuing = gives_out()
    receiver = None if issuing else from_environment(url)
    reporter = Reporter(url, receiver) if receiver is not None else None
    if issuing:
        app.state.fee_bill_pay = BillPay()   # Gets the payment company once the program has read its settings.
        app.state.fee_bill_settle = app.state.fee_bill_pay.settles(url)
        app.include_router(create_report_router(url, app.state.fee_bill_pay))
    app.include_router(create_contract_router(url, issuing=issuing))
    app.include_router(create_account_router(reporter, issuing=issuing))
    app.include_router(create_service_router(url))
    if os.environ.get("YHCPOWER_DATA_SUPPLY_WORKER") != "1" or not issuing and reporter is None:
        return
    stop, tasks = asyncio.Event(), []

    @app.on_event("startup")
    async def start_settlement() -> None:
        tasks.append(asyncio.create_task(keep_billed(url, stop) if issuing else reporter.watch(stop)))

    @app.on_event("shutdown")
    async def stop_settlement() -> None:
        stop.set()
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
