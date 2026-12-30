"""Windows code signing of the desktop installer with the site's own Certum certificate (系统配置 → 代码签名).

The private key never leaves Certum's cloud (SimplySign). `signer/ssign` signs there: an independent program, not made
by Certum, built from a fixed state of its source together with the general desktop program (publish-desktop.yml).
The secret behind the activation QR code is as good as the certificate, so it is kept like the other secrets of
site_config.py and handed only to that program, in its environment.
"""
from __future__ import annotations

from collections.abc import Mapping
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import time

import certifi

from .desktop_package import Problem, signed_program
from .site_config import ConfigError, Store

SIGNER, SECONDS = "signer/ssign", 5 * 60
CODE_SECONDS = 30  # Certum takes each code only once.


def settings() -> dict[str, str]:
    """Empty: this site has no certificate. An unreadable store must not lead to packages without a signature."""
    store = Store.from_environment()
    try:
        return store.read()[1].get("signing", {}) if store else {}
    except ConfigError:
        raise Problem("SIGN_SETTINGS_UNREADABLE") from None


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _reason(message: str) -> str:
    if "wrong e-mail or OTP" in message or "invalid TOTP seed" in message:
        return "SIGN_LOGIN"
    if any(text in message for text in ("no card", "no certificate", "code-signing certificate")):
        return "SIGN_NO_CERTIFICATE"
    return "SIGN_NO_ANSWER"


class Signer:
    """One sign-in at Certum; it serves every call until the end of the block."""

    def __init__(self, program: Path, value: Mapping[str, str]):
        self.program, self.value = program / SIGNER, value

    def __enter__(self) -> "Signer":
        if not self.program.is_file():
            raise Problem("SIGN_PROGRAM_MISSING")
        self.folder = tempfile.TemporaryDirectory(prefix="sign-")
        self.tool = Path(self.folder.name) / "ssign"
        shutil.copyfile(self.program, self.tool)
        self.tool.chmod(0o700)
        # Other people's code: it gets none of this program's settings.
        self.environment = {"PATH": "/usr/bin:/bin", "HOME": self.folder.name, "TMPDIR": self.folder.name, "SSL_CERT_FILE": certifi.where(),
                            "CERTUM_EMAIL": self.value["email"], "CERTUM_OTP": self.value["secret"],
                            **{name: os.environ[name] for name in ("https_proxy", "HTTPS_PROXY", "no_proxy", "NO_PROXY") if name in os.environ}}
        return self

    def __exit__(self, *_) -> None:
        self.folder.cleanup()

    def _run(self, *arguments) -> str:
        for last in (False, True):
            try:
                done = subprocess.run([self.tool, *arguments], cwd=self.folder.name, env=self.environment, stdin=subprocess.DEVNULL,
                                      capture_output=True, text=True, errors="replace", timeout=SECONDS)
            except (OSError, subprocess.TimeoutExpired):
                raise Problem("SIGN_NO_ANSWER") from None
            if not done.returncode:
                return done.stdout
            reason = _reason(done.stderr)
            if reason != "SIGN_LOGIN" or last:
                # Its messages name the account at most, never the secret.
                logging.getLogger(__name__).warning("signing failed: %s", done.stderr.replace(self.value["email"], "…")[-1000:])
                raise Problem(reason)
            time.sleep(CODE_SECONDS - time.time() % CODE_SECONDS + 1)  # The code may just have been used, also by another site.

    def sign(self, file: Path) -> None:
        self._run(file)

    def check(self) -> None:
        """Signs in and looks for a certificate for programs, without signing."""
        rows = [block for block in self._run("--list-certs").split("\n\n") if "code-sign: yes" in block]
        if not rows:
            raise Problem("SIGN_NO_CERTIFICATE")
        until = [found[1] for row in rows if (found := re.search(r"valid: .*\.\. (\S+)", row))]
        if until and max(until) < _now():
            raise Problem("SIGN_EXPIRED")


def publisher(file: Path) -> dict[str, str]:
    """Whose name Windows will show, and until when that certificate can sign."""
    from cryptography.hazmat.primitives.serialization import pkcs7
    from cryptography.x509 import ExtendedKeyUsage, ExtensionNotFound
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
    data = file.read_bytes()
    try:
        optional = struct.unpack_from("<I", data, 60)[0] + 24
        directory = optional + (128 if struct.unpack_from("<H", data, optional)[0] == 0x10B else 144)
        place, length = struct.unpack_from("<II", data, directory)
        entry = struct.unpack_from("<I", data, place)[0]
        if not place or not length:
            raise ValueError
        for certificate in pkcs7.load_der_pkcs7_certificates(data[place + 8:place + entry]):
            try:
                usage = certificate.extensions.get_extension_for_class(ExtendedKeyUsage).value
            except ExtensionNotFound:
                continue
            names = certificate.subject.get_attributes_for_oid(NameOID.COMMON_NAME)
            if ExtendedKeyUsageOID.CODE_SIGNING in usage and names and certificate.subject != certificate.issuer and not _authority(certificate):
                return {"name": str(names[0].value), "until": certificate.not_valid_after_utc.strftime("%Y-%m-%dT%H:%M:%SZ")}
    except (ValueError, struct.error):
        pass
    raise Problem("SIGN_FAILED")


def _authority(certificate) -> bool:
    from cryptography.x509 import BasicConstraints, ExtensionNotFound
    try:
        return certificate.extensions.get_extension_for_class(BasicConstraints).value.ca
    except ExtensionNotFound:
        return False


def last(base: Path | None) -> dict[str, str] | None:
    """The certificate of the newest signature."""
    try:
        return json.loads((base / "signed/about.json").read_text(encoding="utf-8"))["publisher"]
    except (OSError, ValueError, TypeError, KeyError):
        return None


def sign(program: Path, value: Mapping[str, str], base: Path) -> tuple[Path, dict[str, str]]:
    """The signed files of the general program in `base`/signed. Each version is signed once; packages with other
    data use the same files, so installed programs do not fetch them again."""
    folder, new = base / "signed", base / "signed.new"
    mark = hashlib.sha256(value["email"].lower().encode() + b"\0" + (program / "installer.exe").read_bytes()).hexdigest()
    try:
        about = json.loads((folder / "about.json").read_text(encoding="utf-8"))
        if about["mark"] == mark:
            return folder, about["publisher"]
    except (OSError, ValueError, KeyError):
        pass
    shutil.rmtree(new, ignore_errors=True)
    try:
        with Signer(program, value) as signer:
            signed_program(program, new, signer.sign)
        found = publisher(new / "installer.exe")
        publisher(new / "program/YHCPowerOS.exe")
        if found["until"] < _now():  # ssign uses such a certificate when there is no other.
            raise Problem("SIGN_EXPIRED")
        (new / "about.json").write_text(json.dumps({"mark": mark, "publisher": found}, ensure_ascii=False), encoding="utf-8")
        shutil.rmtree(folder, ignore_errors=True)
        os.replace(new, folder)
    finally:
        shutil.rmtree(new, ignore_errors=True)
    return folder, found


def sign_file(program: Path, value: Mapping[str, str], file: Path) -> dict[str, str]:
    """Signs one more file in its place, and says whose name it shows."""
    with Signer(program, value) as signer:
        signer.sign(file)
    found = publisher(file)
    if found["until"] < _now():
        raise Problem("SIGN_EXPIRED")
    return found


def check(program: Path | None, value: Mapping[str, str]) -> str:
    """For the button in 系统配置."""
    try:
        if program is None:
            raise Problem("SIGN_PROGRAM_MISSING")
        with Signer(program, value) as signer:
            signer.check()
    except Problem as problem:
        return str(problem)
    return "SIGN_OK"
