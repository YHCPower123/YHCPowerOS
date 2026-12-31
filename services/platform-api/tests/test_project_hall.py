"""项目大厅 for single accounts: only the owner opens it, and it ends by itself."""
import asyncio
from datetime import date
import os
from uuid import uuid4

from fastapi import FastAPI
import httpx
import pytest

from yhcpower_platform.admin_staff.policy import Person, refusal
from yhcpower_platform.project_hall import demo


def test_only_the_owner_decides():
    assert refusal(Person("1", "小李", roles=("OPERATIONS", "DATA")), "GET", demo.ADMIN + "/grants") == "ADMIN_OWNER_REQUIRED"
    assert refusal(Person("1", "负责人", owner=True), "PUT", f"{demo.ADMIN}/grants/{uuid4()}") is None


@pytest.mark.skipif(not os.environ.get("YHC_ENERGY_MAP_PG"), reason="owned PostgreSQL with all migrations, opt-in")
def test_postgres_open_expire_close(monkeypatch):
    url, user = os.environ["YHC_ENERGY_MAP_PG"], uuid4()

    async def run():
        import asyncpg
        db = await asyncpg.connect(url)
        await db.execute("INSERT INTO product_user_account(user_id,login_name,display_name,status,activation_hash,activation_expires_at) VALUES($1,$2,$2,'PENDING_ACTIVATION',$3,now())",
                         user, f"hall{user.hex[:12]}", user.hex * 2)
        store = demo.DemoAccounts(url.replace("yhcpower_app@", "yhcpower_runtime@", 1))
        monkeypatch.setattr(demo, "person_of", lambda request: Person("1", "负责人", owner=True))
        app = FastAPI()
        app.include_router(demo.create_project_hall_admin_router(store))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as web:
            assert await store.modules(user) == ()
            given = (await web.put(f"{demo.ADMIN}/grants/{user}", json={"until": date.max.isoformat(), "note": " 演示 "})).json()["grants"]
            assert [(row["note"], row["ended"]) for row in given if row["userId"] == str(user)] == [("演示", False)]
            assert await store.modules(user) == ("project-hall",)
            await web.put(f"{demo.ADMIN}/grants/{user}", json={"until": "2026-01-01"})
            assert await store.modules(user) == ()
            assert (await web.put(f"{demo.ADMIN}/grants/{uuid4()}", json={})).status_code == 404
            assert str(user) not in (await web.delete(f"{demo.ADMIN}/grants/{user}")).text
        await db.execute("DELETE FROM product_user_account WHERE user_id=$1", user)
        await db.close()
    asyncio.run(run())
