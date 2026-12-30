"""Account brand settings and signed brand descriptions for packages, using an active OEM entitlement."""
from base64 import b64decode, b64encode
from binascii import Error as Base64Error
from datetime import datetime, timedelta, timezone
from hashlib import blake2b, sha256
import json
from pathlib import Path
from uuid import UUID
import zlib

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ed25519, padding, rsa
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import Base64Bytes, BaseModel, ConfigDict, Field, field_validator

from ..request_guard import request_address
from .account_service import AccountError
from .product_commerce import MONTHLY
from .wechat_native_pay import _read_config_file


PREFIX = "/api/v2/account/oem"
MAX_LOGO = 4 * 1024 * 1024
MAX_INSTALLER = 2 * 1024 * 1024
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


class PackageInput(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    installer: Base64Bytes = Field(min_length=512, max_length=MAX_INSTALLER)
    installerSignature: Base64Bytes = Field(b"", max_length=4096)  # empty: an installer that this site made itself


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
            # Installed programs take an end only from the monthly edition; a team edition given for some months has one too.
            "edition": brand["edition"] if expires is None else MONTHLY, "issuedAt": int(issued.timestamp()),
            "validUntil": int(expires.timestamp()) if expires is not None else None,
        }, brand["logo"])


class ProgramKey:
    """The public half of the key that signs our programs (minisign text, prehashed signatures)."""

    def __init__(self, path):
        raw = self.second_line(_read_config_file(Path(path), private=False), 42)
        if raw[:2] != b"Ed":
            raise ValueError("Invalid program key")
        self.identity, self.key = raw[2:10], ed25519.Ed25519PublicKey.from_public_bytes(raw[10:])

    @staticmethod
    def second_line(text, size):
        lines = text.decode("utf-8").splitlines()
        raw = b64decode(lines[1], validate=True) if len(lines) > 1 else b""
        if len(raw) != size:
            raise ValueError("Invalid program key or signature")
        return raw

    def signed(self, file, signature):
        try:
            raw = self.second_line(signature, 74)
            if raw[:2] != b"ED" or raw[2:10] != self.identity:
                return False
            self.key.verify(raw[10:], blake2b(file).digest())
        except (ValueError, InvalidSignature):
            return False
        return True


class PackageSigner(BrandSigner):
    """Signs the brand description of a package. The package itself is made on the user's computer from the
    installed program; only its small installer is sent here, and only one signed by us or handed out by this site is
    accepted. `issued` answers for the second kind (DesktopPackages.issued)."""

    def __init__(self, environment, key_path, program_key_path=None, issued=None):
        super().__init__(environment, key_path)
        self.program_key = ProgramKey(program_key_path) if program_key_path else None
        self.issued = issued

    def _accepted(self, installer, signature):
        if signature:
            return self.program_key is not None and self.program_key.signed(installer, signature)
        return self.issued is not None and self.issued(sha256(installer).hexdigest())

    def envelope(self, organization, brand, installer, signature):
        if not self._accepted(installer, signature):
            raise HTTPException(409, "OEM_INSTALLER_REFUSED")
        logo = brand["logo"]
        return self.sign({
            "schemaVersion": 1, "organizationId": str(organization), "environment": self.environment,
            "displayName": brand["display_name"], "logoSha256": sha256(logo).hexdigest(),
            "installerSha256": sha256(installer).hexdigest(), "installerSignatureSha256": sha256(signature).hexdigest(),
        }, logo)


def create_oem_brand_router(billing, accounts, packages, signer=None):
    from asyncio import to_thread

    router = APIRouter()
    headers = {"Cache-Control": "no-store"}

    signer = signer or packages

    async def owner_id(request):
        try:
            return UUID((await accounts.authenticate(request))["userId"])
        except AccountError as error:
            raise HTTPException(error.status, error.code) from None
    async def active_edition(connection, owner, organization_id, *, permanent=False):
        edition = await connection.fetchval(
            "SELECT edition FROM public.product_oem_active_entitlement WHERE organization_id=$1 AND administrator_id=$2 "
            "AND (NOT $3 OR monthly_expires_at IS NULL)", organization_id, owner, permanent,
        )
        if edition is None:
            raise HTTPException(404, "OEM_ORGANIZATION_NOT_FOUND")
        return edition

    async def administrator(request, organization_id, *, permanent=False):
        owner = await owner_id(request)
        async with billing.connect() as connection:
            return owner, await active_edition(connection, owner, organization_id, permanent=permanent)

    async def read(owner):
        async with billing.connect() as connection:
            return await connection.fetchrow(ACCOUNT_BRAND, owner)

    def view(brand):
        return {
            "installerAvailable": packages is not None,
            "displayName": brand["display_name"] if brand else None,
            "logoBase64": b64encode(brand["logo"]).decode("ascii") if brand else None,
        }

    @router.get(PREFIX + "/current-brand")
    async def current_brand(request: Request, response: Response):
        """The brand that a desktop client shows for this account: its own, else that of the OEM user it came from.
        The latter is a name and a logo only; member functions stay with the account that bought them."""
        owner = await owner_id(request)
        response.headers.update(headers)
        if signer is None:
            raise HTTPException(503, "OEM_BRAND_SIGNING_UNAVAILABLE")
        async with billing.connect() as connection:
            brand = await connection.fetchrow(
                f"""
                WITH person AS (
                    SELECT $1::uuid AS user_id, 0 AS place
                    UNION ALL SELECT referrer_id, 1 FROM public.product_referral_binding WHERE referred_id=$1
                )
                SELECT grant_row.organization_id, saved.display_name, saved.logo, grant_row.edition, grant_row.monthly_expires_at
                FROM person
                JOIN LATERAL ({ACCOUNT_BRAND.replace("$1", "person.user_id")}) saved ON true
                JOIN LATERAL (
                    SELECT active.organization_id, active.edition, active.monthly_expires_at
                    FROM public.product_oem_active_entitlement active WHERE active.administrator_id=person.user_id
                    ORDER BY (active.organization_id=saved.organization_id) DESC,
                             CASE active.edition WHEN 'TEAM' THEN 0 WHEN 'PERSONAL' THEN 1 ELSE 2 END,
                             active.organization_id
                    LIMIT 1
                ) grant_row ON true
                ORDER BY person.place LIMIT 1
                """, owner,
            )
        issued = datetime.now(timezone.utc)
        if brand is None or (brand["monthly_expires_at"] and brand["monthly_expires_at"] <= issued):
            return None
        return await to_thread(signer.runtime_envelope, owner, brand, issued)

    @router.get(PREFIX + "/{organization_id}/status")
    async def package_status(request: Request, response: Response, organization_id: UUID):
        """Software installed from an OEM package asks this without an account. It answers nothing else, and an
        unknown organization looks like an expired one. A benefit bought later by the same user counts too."""
        try:
            # One question at each start and one every half hour; an office shares one address.
            accounts.throttle("oem-status:" + request_address(request), limit=60)
        except AccountError as error:
            raise HTTPException(error.status, error.code) from None
        response.headers.update(headers)
        async with billing.connect() as connection:
            return {"active": bool(await connection.fetchval(
                "SELECT EXISTS(SELECT 1 FROM public.product_oem_entitlement packaged "
                "JOIN public.product_oem_active_entitlement active USING (administrator_id) "
                "WHERE packaged.organization_id=$1)", organization_id))}

    @router.get(PREFIX + "/{organization_id}/package-access")
    async def package_access(request: Request, response: Response, organization_id: UUID):
        # The 0.1.25 client uses this route to create its locally branded, permanent ZIP.
        await administrator(request, organization_id, permanent=True)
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

    @router.post(PREFIX + "/{organization_id}/package")
    async def package(request: Request, response: Response, organization_id: UUID, body: PackageInput):
        owner, _ = await administrator(request, organization_id)
        if packages is None:
            raise HTTPException(503, "OEM_INSTALLER_UNAVAILABLE")
        brand = await read(owner)
        if brand is None:
            raise HTTPException(409, "OEM_BRAND_REQUIRED")
        response.headers.update(headers)
        return await to_thread(packages.envelope, organization_id, brand, body.installer, body.installerSignature)

    @router.get(PREFIX + "/{organization_id}/package")
    async def retired_package(request: Request, organization_id: UUID):
        # Up to 0.1.91 the program was downloaded from here. Those versions show this code as a short message.
        await administrator(request, organization_id)
        raise HTTPException(503, "OEM_INSTALLER_UNAVAILABLE")

    return router
