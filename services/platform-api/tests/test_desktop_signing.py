"""代码签名: the desktop installer is signed with the site's own certificate, by a stand-in for Certum's cloud."""
from datetime import datetime, timedelta, timezone
import hashlib
from io import BytesIO
import json
import struct
import sys
from zipfile import ZipFile

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs7
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
import pytest

from test_client_programs import Site
from test_site_config import admin, save
from yhcpower_platform import desktop_signing
from yhcpower_platform.client_programs import PREFIX
from yhcpower_platform.site_config import Store
from yhcpower_platform.site_config_routes import PREFIX as CONFIG

EMAIL, SECRET = "sign@example.com", "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
TOOL = '''#!{python}
import json, os, struct, sys
seen = {{**os.environ, "arguments": sys.argv[1:]}}
open({calls!r}, "a").write(json.dumps(seen) + "\\n")
if os.path.exists({fail!r}):
    os.unlink({fail!r}); sys.exit("Error: signing failed: no authorization code after login — wrong e-mail or OTP?")
if sys.argv[1] == "--list-certs":
    print(open({listed!r}).read()); sys.exit()
data = bytearray(open(sys.argv[1], "rb").read())
blob = open({blob!r}, "rb").read()
struct.pack_into("<II", data, 64 + 24 + 144, len(data), len(blob) + 8)
open(sys.argv[1], "wb").write(bytes(data) + struct.pack("<IHH", len(blob) + 8, 0x200, 2) + blob)
'''


def windows_program(content: bytes) -> bytes:
    """As much of a Windows program as holds a signature."""
    head = bytearray(400)
    head[:2] = b"MZ"
    struct.pack_into("<I", head, 60, 64)
    struct.pack_into("<H", head, 64 + 24, 0x20B)
    return bytes(head) + content


def certificate(days: int) -> bytes:
    key, now = rsa.generate_private_key(65537, 2048), datetime.now(timezone.utc)
    name = lambda text: x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, text)])
    make = lambda subject, ca, usage: (x509.CertificateBuilder().subject_name(name(subject)).issuer_name(name("CA")).public_key(key.public_key())
                                       .serial_number(5).not_valid_before(now - timedelta(400)).not_valid_after(now + timedelta(days))
                                       .add_extension(x509.BasicConstraints(ca, None), True).add_extension(x509.ExtendedKeyUsage([usage]), False).sign(key, hashes.SHA256()))
    both = [make("中间证书", True, ExtendedKeyUsageOID.CODE_SIGNING), make("晴天能源有限公司", False, ExtendedKeyUsageOID.CODE_SIGNING)]
    return pkcs7.serialize_certificates(both, serialization.Encoding.DER)


class SigningSite(Site):
    def __init__(self, base, monkeypatch):
        super().__init__(base, monkeypatch)
        (base / "config").mkdir()
        (base / "key").write_text("ab" * 32)
        self.environment = {"YHCPOWER_SITE_CONFIG_DIR": str(base / "config"), "YHCPOWER_SITE_CONFIG_KEY_FILE": str(base / "key"),
                            "YHCPOWER_UPDATER_DIR": str(self.updater), "YHCPOWER_ENVIRONMENT": "staging"}
        for name, value in self.environment.items():
            monkeypatch.setenv(name, value)
        monkeypatch.setattr(desktop_signing, "CODE_SECONDS", .01)
        monkeypatch.setattr(desktop_signing.time, "sleep", lambda _: None)
        self.calls, self.fail, self.listed, self.blob = base / "calls", base / "fail", base / "listed", base / "blob"
        self.blob.write_bytes(certificate(200))
        self.report()

    def program(self, version="0.2.33", release="a" * 7, tool=True):
        super().program(version, release)
        folder = self.updater / "desktop"
        old, new = (folder / "program/YHCPowerOS.exe").read_bytes(), windows_program(version.encode())
        manifest = (folder / "manifest.txt").read_bytes().replace(f"{hashlib.sha256(old).hexdigest()}\t{len(old)}".encode(), f"{hashlib.sha256(new).hexdigest()}\t{len(new)}".encode())
        (folder / "program/YHCPowerOS.exe").write_bytes(new)
        (folder / "manifest.txt").write_bytes(manifest)
        (folder / "installer.exe").write_bytes(windows_program(b"list " + hashlib.sha256(manifest).hexdigest().encode() + b" end"))
        if tool:
            (folder / "signer").mkdir(exist_ok=True)
            (folder / "signer/ssign").write_text(TOOL.format(python=sys.executable, calls=str(self.calls), fail=str(self.fail), listed=str(self.listed), blob=str(self.blob)))

    def certificate(self):
        Store.from_environment(self.environment).change(0, "signing", lambda _: {"email": EMAIL, "secret": SECRET})

    def asked(self):
        return [json.loads(line) for line in self.calls.read_text().splitlines()] if self.calls.exists() else []

    def content(self, package):
        link = self.client.post(f"{PREFIX}/desktop/packages/{package['id']}/link").json()["url"]
        outer = ZipFile(BytesIO(self.client.get(link).content))
        return outer.read("双击绿色安装.exe"), ZipFile(BytesIO(outer.read("程序压缩包.zip")))


@pytest.fixture
def site(tmp_path, monkeypatch):
    return SigningSite(tmp_path, monkeypatch)


def test_program_and_installer_are_signed_and_still_belong_together(site, monkeypatch):
    monkeypatch.setenv("YHCPOWER_DATABASE_PASSWORD", "private")
    site.program()
    plain = site.generate()
    assert plain["signing"] == {"ready": False, "publisher": None} and plain["package"]["signedBy"] is None and not site.asked()
    site.certificate()
    assert site.view()["desktop"]["outdated"] == "SIGNATURE"
    done = site.generate()
    assert (done["job"]["state"], done["package"]["signedBy"], done["outdated"]) == ("DONE", "晴天能源有限公司", None)
    assert done["signing"]["publisher"]["name"] == "晴天能源有限公司"

    installer, inner = site.content(done["package"])
    manifest, program = inner.read("SHA256SUMS.txt"), inner.read("YHCPowerOS.exe")
    assert hashlib.sha256(manifest).hexdigest().encode() in installer and b"\x30\x82" in installer
    listed = {name: (sha, int(size)) for sha, size, name in (line.split("\t") for line in manifest.decode().splitlines())}
    assert {name: (hashlib.sha256(inner.read(name)).hexdigest(), len(inner.read(name))) for name in listed} == listed and len(program) > 1000
    assert site.packages.issued(hashlib.sha256(installer).hexdigest())  # so users can make OEM packages with it

    # The secret goes to the tool alone, and nothing of ours goes along.
    first, second = site.asked()
    assert first["CERTUM_EMAIL"] == EMAIL and first["CERTUM_OTP"] == SECRET and SECRET not in " ".join(first["arguments"])
    assert first["HOME"] == second["HOME"] and "YHCPOWER_DATABASE_PASSWORD" not in first
    assert SECRET not in "".join(path.read_text(errors="replace") for path in site.desktop.rglob("*") if path.is_file())

    # Another package of this version carries the very same files.
    assert site.content(site.generate()["package"])[0] == installer and len(site.asked()) == 2
    site.program("0.2.34", "b" * 7)
    assert site.content(site.generate()["package"])[0] != installer and len(site.asked()) == 4


def test_without_a_signature_nothing_is_made(site):
    site.certificate()
    site.program(tool=False)
    failed = lambda: (value := site.generate())["job"]["message"] + str(len(value["packages"]))
    assert failed() == "SIGN_PROGRAM_MISSING0"
    site.program()
    site.fail.touch()  # A code that was just used: the next one works.
    assert site.generate()["job"]["state"] == "DONE"
    site.program("0.2.34", "b" * 7)
    site.blob.write_bytes(certificate(-1))
    assert failed() == "SIGN_EXPIRED1"
    site.blob.write_bytes(b"nothing")
    assert failed() == "SIGN_FAILED1"
    (site.desktop.parent / "key").write_text("cd" * 32)
    assert failed() == "SIGN_SETTINGS_UNREADABLE1"
    assert not list(site.desktop.glob("*.new"))


@pytest.mark.parametrize("secret, taken", [
    (SECRET, True), (f"otpauth://totp/SimplySign:sign%40example.com?secret={SECRET}&issuer=SimplySign&algorithm=SHA256&digits=6&period=30", True),
    ("123456", False), ("ABCDEFGH23456777", False), ("otpauth://totp/SimplySign?issuer=x", False), ("https://example.com/?secret=" + SECRET, False)])
def test_the_secret_of_the_qr_code_is_told_from_other_codes(site, secret, taken):
    answer = save(admin(site.environment), "signing", {"email": EMAIL, "secret": secret}, 0)
    assert answer.status_code == (200 if taken else 422) and SECRET not in answer.text
    if not taken:
        assert answer.json()["detail"] == "SITE_CONFIG_INPUT:secret"


def test_the_owner_can_ask_certum(site):
    client = admin(site.environment)
    ask = lambda: client.post(CONFIG + "/signing/validate").json()
    assert ask()["detail"] == "SITE_CONFIG_NOT_SET"
    site.certificate()
    assert ask()["result"] == "SIGN_PROGRAM_MISSING"
    site.program()
    row = "card: 1\n  valid:     2026-01-01T00:00:00Z .. {}-01-01T00:00:00Z\n  code-sign: {}\n"
    for text, result in ((row.format(2090, "yes"), "SIGN_OK"), (row.format(2026, "yes"), "SIGN_EXPIRED"), (row.format(2090, "no"), "SIGN_NO_CERTIFICATE")):
        site.listed.write_text(text)
        assert ask()["result"] == result
