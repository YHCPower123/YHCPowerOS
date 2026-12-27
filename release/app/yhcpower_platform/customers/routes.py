from __future__ import annotations

from datetime import datetime, timedelta, timezone
from io import BytesIO
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request, Response

from ..admin_staff.routes import person_of
from ..identity_oem.account_service import AccountError
from . import models
from .models import CustomerError

PATH = "/api/v2/account/enquiries"
ADMIN_PATH = "/api/v2/admin/customers"
MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
TIERS = {"REGISTERED": "注册用户", "OEM": "OEM", "TEAM_OEM": "团队 OEM"}
BEIJING = timezone(timedelta(hours=8))
Page = Annotated[int, Query(ge=1, le=100000)]
Owner = Annotated[str, Query(pattern=r"^(ME|NONE|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})?$")]
Stage = Annotated[str, Query(pattern=r"^([A-Z][A-Z0-9_]{0,39})?$")]


async def call(action, *args):
    try:
        return await action(*args)
    except (AccountError, CustomerError) as error:
        raise HTTPException(error.status, error.code) from None


def beijing_day(value: str | None) -> str:
    return datetime.fromisoformat(value).astimezone(BEIJING).date().isoformat() if value else ""


def workbook(rows: list[dict]) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter

    book = Workbook()
    sheet = book.active
    sheet.title = "客户"
    columns = (("称呼", 16), ("公司", 28), ("地区", 16), ("电话", 18), ("来源", 12), ("版本", 12), ("负责人", 12), ("标签", 20),
               ("下次联系", 14), ("不再联系", 10), ("最近使用", 14), ("添加日期", 14))
    sheet.append([title for title, _ in columns])
    for index, (_, width) in enumerate(columns, 1):
        sheet.cell(1, index).font = Font(bold=True)
        sheet.column_dimensions[get_column_letter(index)].width = width
    for number, row in enumerate(rows, 2):
        values = (row["name"], row["company"], row["region"], row["phone"], models.SOURCES[row["source"]], TIERS.get(row["tier"], ""), row["ownerName"],
                  "、".join(row["tags"]), row["nextContactOn"] or "", "是" if row["doNotContact"] else "", row["lastUsedOn"] or "", beijing_day(row["createdAt"]))
        for index, value in enumerate(values, 1):
            # Users write some of these words themselves; as text, none of them can act as a formula.
            cell = sheet.cell(number, index)
            cell.value, cell.data_type = value, "s"
    sheet.freeze_panes = "A2"
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def create_enquiry_router(accounts, repository, web=None) -> APIRouter:
    router = APIRouter()

    @router.post(PATH)
    async def enquire(request: Request, response: Response, body: models.Enquiry):
        """The account comes from the sign-in only, never from the request."""
        response.headers["Cache-Control"] = "no-store"
        if request.headers.get("authorization") is not None or web is None:
            user, client = await call(accounts.authenticate, request), "desktop"
        else:
            user, client = await web.current_user(request), "web"
        await call(repository.enquire, user["userId"], client, body)
        return {"received": True}

    return router


def create_customer_router(repository) -> APIRouter:
    """Who may do what is decided in admin_staff/policy.py; whose customers these are, in the repository."""
    router = APIRouter(prefix=ADMIN_PATH)

    def admitted(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return person_of(request)

    def owner(request: Request, response: Response):
        person = admitted(request, response)
        if not person.owner:
            raise HTTPException(403, "ADMIN_OWNER_REQUIRED")
        return person

    async def changed(person, customer_id: UUID, action, *args):
        await call(action, person, customer_id, *args)
        return await call(repository.detail, person, customer_id)

    @router.get("")
    async def customers(request: Request, response: Response, search: Annotated[str, Query(max_length=80)] = "",
                        owner: Owner = "", tier: Annotated[str, Query(pattern=r"^(REGISTERED|OEM|TEAM_OEM|NONE)?$")] = "",
                        stage: Stage = "", region: Annotated[str, Query(max_length=40)] = "",
                        tag: Annotated[str, Query(max_length=20)] = "", page: Page = 1):
        find = models.Find(search=search, owner=owner, tier=tier, stage=stage, region=region, tag=tag)
        return await call(repository.list, admitted(request, response), find, page)

    @router.post("")
    async def create(request: Request, response: Response, body: models.NewCustomer):
        person = admitted(request, response)
        return await call(repository.detail, person, UUID(await call(repository.create, person, body)))

    @router.get("/options")
    async def options(request: Request, response: Response):
        return await call(repository.options, admitted(request, response))

    @router.put("/settings")
    async def settings(request: Request, response: Response, body: models.SaveSettings):
        return await call(repository.save_settings, owner(request, response), body)

    @router.get("/today")
    async def today(request: Request, response: Response):
        return await call(repository.today, admitted(request, response))

    @router.get("/deals")
    async def deals(request: Request, response: Response, stage: Stage = "",
                    owner: Owner = "", page: Page = 1):
        return await call(repository.deals, admitted(request, response), stage, owner, page)

    @router.post("/export")
    async def export(request: Request, response: Response, body: models.Find):
        rows = await call(repository.export, body, owner(request, response))
        return Response(workbook(rows), media_type=MIME, headers={"Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="customers.xlsx"'})

    @router.get("/{customer_id}")
    async def detail(request: Request, response: Response, customer_id: UUID):
        return await call(repository.detail, admitted(request, response), customer_id)

    @router.put("/{customer_id}")
    async def change(request: Request, response: Response, customer_id: UUID, body: models.CustomerChange):
        return await changed(admitted(request, response), customer_id, repository.change, body)

    @router.post("/{customer_id}/claim")
    async def claim(request: Request, response: Response, customer_id: UUID):
        return await changed(admitted(request, response), customer_id, repository.take)

    @router.put("/{customer_id}/assign")
    async def assign(request: Request, response: Response, customer_id: UUID, body: models.Assign):
        return await changed(owner(request, response), customer_id, repository.assign, body.ownerId)

    @router.post("/{customer_id}/notes")
    async def note(request: Request, response: Response, customer_id: UUID, body: models.Note):
        return await changed(admitted(request, response), customer_id, repository.note, body)

    @router.post("/{customer_id}/dismiss")
    async def dismiss(request: Request, response: Response, customer_id: UUID):
        return await changed(admitted(request, response), customer_id, repository.dismiss)

    @router.post("/{customer_id}/deals")
    async def add_deal(request: Request, response: Response, customer_id: UUID, body: models.NewDeal):
        return await changed(admitted(request, response), customer_id, repository.add_deal, body)

    @router.put("/{customer_id}/deals/{deal_id}")
    async def change_deal(request: Request, response: Response, customer_id: UUID, deal_id: UUID, body: models.DealChange):
        return await changed(admitted(request, response), customer_id, repository.change_deal, deal_id, body)

    @router.post("/{customer_id}/phone")
    async def phone(request: Request, response: Response, customer_id: UUID):
        return {"phone": await call(repository.phone, admitted(request, response), customer_id)}

    @router.post("/{customer_id}/message")
    async def message(request: Request, response: Response, customer_id: UUID, body: models.Message):
        return await changed(admitted(request, response), customer_id, repository.message, body)

    @router.post("/{customer_id}/merge")
    async def merge(request: Request, response: Response, customer_id: UUID, body: models.Merge):
        person = owner(request, response)
        await call(repository.merge, person, customer_id, body.into)
        return await call(repository.detail, person, body.into)

    return router
