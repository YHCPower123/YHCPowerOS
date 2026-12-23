"""Account brand settings and signed installer sidecars using an active OEM entitlement."""
from base64 import b64decode, b64encode
from binascii import Error as Base64Error
from datetime import datetime, timedelta, timezone
from functools import cached_property
from hashlib import file_digest, sha256
import json
from pathlib import Path
from uuid import UUID
import zlib

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .account_service import AccountError
from .product_commerce import MONTHLY
from .wechat_native_pay import _read_config_file


PREFIX = "/api/v2/account/oem"
MAX_LOGO = 4 * 1024 * 1024
MAX_INSTALLER = 1024 * 1024 * 1024
MAX_PROGRAM = 2 * MAX_INSTALLER
PNG = b"\x89PNG\r\n\x1a\n"
ACCOUNT_BRAND = """
    SELECT brand.organization_id, brand.display_name, brand.logo
    FROM public.product_oem_brand brand
    JOIN public.product_oem_entitlement entitlement USING (organization_id)
    WHERE entitlement.administrator_id=$1
    ORDER BY brand.updated_at DESC, brand.organization_id
    LIMIT 1
"""


class BrandInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, hide_input_in_errors=True)
    displayName: str = Field(min_length=1, max_length=80)
    logoBase64: str = Field(max_length=4 * ((MAX_LOGO + 2) // 3))

    @field_validator("displayName")
    @classmethod
    def clean_name(cls, name):
        if not 1 <= len(name.encode("utf-16-le")) // 2 <= 80 or any(
            ord(character) < 32 or 127 <= ord(character) <= 159 for character in name
        ):
            raise ValueError("Invalid brand name")
        return name


def decode_logo(value):
    try:
        raw = b64decode(value, validate=True)
    except (Base64Error, ValueError):
        raise HTTPException(422, "OEM_LOGO_INVALID") from None
    if not raw.startswith(PNG) or not 45 <= len(raw) <= MAX_LOGO:
        raise HTTPException(422, "OEM_LOGO_INVALID")
    offset, image_data = 8, False
    while offset + 12 <= len(raw):
        size = int.from_bytes(raw[offset:offset + 4], "big")
        end = offset + 8 + size
        if end + 4 > len(raw):
            break
        kind = raw[offset + 4:offset + 8]
        if zlib.crc32(raw[offset + 4:end]) != int.from_bytes(raw[end:end + 4], "big"):
            break
        if offset == 8:
            width, height = (int.from_bytes(raw[i:i + 4], "big") for i in (16, 20))
            if kind != b"IHDR" or size != 13 or not (1 <= width <= 1024 and 1 <= height <= 1024):
                break
        if kind == b"IDAT":
            image_data = True
        if kind == b"IEND":
            if not size and image_data and end + 4 == len(raw):
                return raw
            break
        offset = end + 4
    raise HTTPException(422, "OEM_LOGO_INVALID")


class BrandSigner:
    def __init__(self, environment, key_path):
        self.environment = environment
        self.key = serialization.load_pem_private_key(_read_config_file(Path(key_path), private=True), None)
        if not isinstance(self.key, rsa.RSAPrivateKey) or self.key.key_size not in (2048, 3072, 4096):
            raise ValueError("Invalid brand signing key")

    def sign(self, fields, logo):
        descriptor = json.dumps(fields, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        signature = self.key.sign(descriptor, padding.PKCS1v15(), hashes.SHA256())
        return {name: b64encode(value).decode("ascii") for name, value in {
            "descriptor": descriptor, "signature": signature, "logo": logo,
        }.items()}

    def runtime_envelope(self, owner, brand, issued):
        maximum = issued + timedelta(hours=24)
        expires = brand["monthly_expires_at"]
        if expires is not None:
            expires = min(maximum, expires)
        return self.sign({
            "schemaVersion": 1, "purpose": "DESKTOP_OEM_BRAND", "environment": self.environment,
            "userId": str(owner), "organizationId": str(brand["organization_id"]),
            "displayName": brand["display_name"], "logoSha256": sha256(brand["logo"]).hexdigest(),
            "edition": brand["edition"], "issuedAt": int(issued.timestamp()),
            "validUntil": int(expires.timestamp()) if expires is not None else None,
        }, brand["logo"])


class Installer(BrandSigner):
    def __init__(self, environment, key_path, installer_path, signature_path, *, program_path=None, version=None):
        super().__init__(environment, key_path)
        self.path = Path(installer_path)
        if self.path.is_symlink() or not self.path.is_file() or not 512 <= self.path.stat().st_size <= MAX_INSTALLER:
            raise ValueError("Invalid installer path")
        self.signature = _read_config_file(Path(signature_path), private=False)
        if not 1 <= len(self.signature) <= 4096:
            raise ValueError("Invalid installer signature")
        self.program = Path(program_path) if program_path else None
        self.version = version
        if self.program is not None and (
            not version or len(version.split(".")) != 3 or not all(part.isascii() and part.isdigit() for part in version.split("."))
            or self.program.is_symlink() or not self.program.is_file() or not 512 <= self.program.stat().st_size <= MAX_PROGRAM
        ):
            raise ValueError("Invalid standard program archive")

    @cached_property
    def digest(self):
        with self.path.open("rb") as file:
            return file_digest(file, "sha256").hexdigest()

    @cached_property
    def program_digest(self):
        with self.program.open("rb") as file:
            return file_digest(file, "sha256").hexdigest()

    def envelope(self, organization, brand):
        logo = brand["logo"]
        envelope = self.sign({
            "schemaVersion": 1, "organizationId": str(organization), "environment": self.environment,
            "displayName": brand["display_name"], "logoSha256": sha256(logo).hexdigest(),
            "installerSha256": self.digest, "installerSignatureSha256": sha256(self.signature).hexdigest(),
        }, logo)
        envelope["installerSignature"] = b64encode(self.signature).decode("ascii")
        if self.program is not None:
            envelope.update(programSha256=self.program_digest, version=self.version)
        return envelope


def create_oem_brand_router(billing, accounts, installer, signer=None):
    from asyncio import to_thread

    router = APIRouter()
    headers = {"Cache-Control": "no-store"}

    signer = signer or installer

    async def owner_id(request):
        try:
            return UUID((await accounts.authenticate(request))["userId"])
        except AccountError as error:
            raise HTTPException(error.status, error.code) from None
    async def active_edition(connection, owner, organization_id):
        edition = await connection.fetchval(
            "SELECT edition FROM public.product_oem_active_entitlement WHERE organization_id=$1 AND administrator_id=$2",
            organization_id, owner,
        )
        if edition is None:
            raise HTTPException(404, "OEM_ORGANIZATION_NOT_FOUND")
        return edition

    async def administrator(request, organization_id):
        owner = await owner_id(request)
        async with billing.connect() as connection:
            return owner, await active_edition(connection, owner, organization_id)

    async def read(owner):
        async with billing.connect() as connection:
            return await connection.fetchrow(ACCOUNT_BRAND, owner)

    def view(brand):
        return {
            "installerAvailable": installer is not None,
            "displayName": brand["display_name"] if brand else None,
            "logoBase64": b64encode(brand["logo"]).decode("ascii") if brand else None,
        }

    @router.get(PREFIX + "/current-brand")
    async def current_brand(request: Request, response: Response):
        owner = await owner_id(request)
        response.headers.update(headers)
        if signer is None:
            raise HTTPException(503, "OEM_BRAND_SIGNING_UNAVAILABLE")
        async with billing.connect() as connection:
            brand = await connection.fetchrow(
                f"""
                WITH saved AS ({ACCOUNT_BRAND})
                SELECT grant_row.organization_id, saved.display_name, saved.logo, grant_row.edition, grant_row.monthly_expires_at
                FROM saved
                JOIN LATERAL (
                    SELECT active.organization_id, active.edition, active.monthly_expires_at
                    FROM public.product_oem_active_entitlement active WHERE active.administrator_id=$1
                    ORDER BY (active.organization_id=saved.organization_id) DESC,
                             CASE active.edition WHEN 'TEAM' THEN 0 WHEN 'PERSONAL' THEN 1 ELSE 2 END,
                             active.organization_id
                    LIMIT 1
                ) grant_row ON true
                """, owner,
            )
        issued = datetime.now(timezone.utc)
        if brand is None or (brand["monthly_expires_at"] and brand["monthly_expires_at"] <= issued):
            return None
        return await to_thread(signer.runtime_envelope, owner, brand, issued)

    @router.get(PREFIX + "/{organization_id}/package-access")
    async def package_access(request: Request, response: Response, organization_id: UUID):
        # The 0.1.25 client uses this route to create its locally branded, permanent ZIP.
        _, edition = await administrator(request, organization_id)
        if edition == MONTHLY:
            raise HTTPException(404, "OEM_ORGANIZATION_NOT_FOUND")
        response.headers.update(headers)
        return {"authorized": True}

    @router.get(PREFIX + "/{organization_id}/brand")
    async def brand(request: Request, response: Response, organization_id: UUID):
        owner, _ = await administrator(request, organization_id)
        response.headers.update(headers)
        return view(await read(owner))

    @router.put(PREFIX + "/{organization_id}/brand")
    async def save(request: Request, response: Response, organization_id: UUID, body: BrandInput):
        owner = await owner_id(request)
        async with billing.connect() as connection, connection.transaction():
            await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended($1, 115))", str(owner))
            await active_edition(connection, owner, organization_id)
            logo = decode_logo(body.logoBase64)
            brand = await connection.fetchrow(
                "INSERT INTO public.product_oem_brand(organization_id,display_name,logo,updated_at) "
                "VALUES($1,$2,$3,clock_timestamp()) "
                "ON CONFLICT(organization_id) DO UPDATE SET display_name=EXCLUDED.display_name,logo=EXCLUDED.logo,"
                "updated_at=EXCLUDED.updated_at RETURNING display_name,logo",
                organization_id, body.displayName, logo,
            )
        response.headers.update(headers)
        return view(brand)

    @router.get(PREFIX + "/{organization_id}/package")
    async def package(request: Request, response: Response, organization_id: UUID):
        owner, edition = await administrator(request, organization_id)
        if installer is None or (edition == MONTHLY and installer.program is None):
            raise HTTPException(503, "OEM_INSTALLER_UNAVAILABLE")
        brand = await read(owner)
        if brand is None:
            raise HTTPException(409, "OEM_BRAND_REQUIRED")
        response.headers.update(headers)
        return await to_thread(installer.envelope, organization_id, brand)

    @router.get(PREFIX + "/{organization_id}/installer")
    async def download(request: Request, organization_id: UUID):
        await administrator(request, organization_id)
        if installer is None:
            raise HTTPException(503, "OEM_INSTALLER_UNAVAILABLE")
        return FileResponse(installer.path, filename="YHCPowerOS-Setup.exe", headers=headers)

    @router.get(PREFIX + "/{organization_id}/program")
    async def program(request: Request, organization_id: UUID):
        await administrator(request, organization_id)
        if installer is None or installer.program is None:
            raise HTTPException(503, "OEM_INSTALLER_UNAVAILABLE")
        return FileResponse(installer.program, filename="program.zip", headers=headers)

    return router
