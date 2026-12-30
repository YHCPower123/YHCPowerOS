"""Base data for sites that run the open-source edition.

One site gives data out (issuer.py): it packs its published data (build.py) and hands each licensed site the kinds and
provinces it was granted. Another site takes it in (receiver.py, apply.py) and keeps whatever its own people changed.
kinds.py says what belongs to each kind and how it is read; both sides read with the same code, so they can compare.
"""


def include(app, url: str) -> None:
    """Adds both sides to the program. Packing and daily updates run in one container only, the admin's."""
    import asyncio
    import os
    from pathlib import Path

    from .build import FOLDER
    from .issuer import create_grant_router, create_supply_router, gives_out, keep_packed
    from .receiver import create_receiver_router, from_environment

    folder, issuing = Path(os.environ.get(FOLDER) or "/nonexistent"), gives_out() and bool(os.environ.get(FOLDER))
    receiver = None if issuing else from_environment(url)
    if issuing:
        app.include_router(create_supply_router(url, folder))
    app.include_router(create_grant_router(url, folder, issuing=issuing))
    app.include_router(create_receiver_router(receiver, issuing=issuing))
    if os.environ.get("YHCPOWER_DATA_SUPPLY_WORKER") != "1" or not issuing and receiver is None:
        return
    stop, tasks = asyncio.Event(), []

    @app.on_event("startup")
    async def start_data_supply() -> None:
        tasks.append(asyncio.create_task(keep_packed(url, folder, stop) if issuing else receiver.watch(stop)))

    @app.on_event("shutdown")
    async def stop_data_supply() -> None:
        stop.set()
        running = tasks + ([receiver.task] if receiver is not None and receiver.task else [])
        for task in running:
            task.cancel()
        await asyncio.gather(*running, return_exceptions=True)
