from pydantic import Field, StrictInt

from .models import ProductDraft, ProductValue
from .service import ProductError


class ProductOrigin(ProductValue):
    productId: str = Field(min_length=1,max_length=160)
    configurationVersion: str = Field(min_length=1,max_length=160)
    priceVersion: str = Field(min_length=1,max_length=160)


class PrivateSave(ProductValue):
    expectedRevision: StrictInt | None = Field(default=None,ge=1)
    draft: ProductDraft
    origin: ProductOrigin | None = None


class PrivateProductService:
    def __init__(self,repository):
        self.repository=repository

    async def save(self,owner,identity,body):
        body=PrivateSave.model_validate(body)
        return await self.repository.call("save",owner,identity,body.model_dump(mode="json"))

    async def get(self,owner,identity,include_deleted=False):
        return await self.repository.call("get",owner,identity,{"includeDeleted":include_deleted})

    async def changes(self,owner,after_revision,limit=50):
        if isinstance(limit,bool) or not isinstance(limit,int) or not 1<=limit<=200:
            raise ProductError('PRODUCT_INPUT_INVALID',422)
        return await self.repository.call("changes",owner,None,{"afterRevision":after_revision,"limit":limit})

    async def delete(self,owner,identity,expected_revision):
        return await self.repository.call("delete",owner,identity,{"expectedRevision":expected_revision})
