"""Settings of this site that hold secrets, made by its owner in the admin (系统管理 → 系统配置).

They are kept in one encrypted file. The key lies apart from it, readable only on the server, so a copy of the
data folder tells nothing. The rest of the program keeps reading the same credential files as before: when a process
starts, `overlay` writes them to memory (/dev/shm) and names them in the environment. A section that was never set in
the admin keeps the file that was put on the server by hand. serve.py starts the processes again after a change.
"""
from __future__ import annotations

from base64 import b64decode, b64encode
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import threading
from typing import Callable, Mapping

FOLDER, KEY_FILE = "YHCPOWER_SITE_CONFIG_DIR", "YHCPOWER_SITE_CONFIG_KEY_FILE"
APPLIED, ON_SERVER = "YHCPOWER_SITE_CONFIG_REVISION", "YHCPOWER_SITE_CONFIG_ON_SERVER"
CREDENTIALS, VERIFICATION = "YHCPOWER_WECHAT_LOGIN_CREDENTIALS_DIR", "YHCPOWER_VERIFICATION_DIR"
PURPOSE = b"yhcpower-site-config-v1"
MAX_VALUE = 8192
VERIFICATION_FILE = re.compile(r"[A-Za-z0-9_-]{4,64}\.txt")


class ConfigError(Exception):
    """A reason the owner can act on; never holds a value."""


@dataclass(frozen=True)
class Field:
    name: str
    pattern: str
    secret: bool = False
    optional: bool = False
    pem: str | None = None  # "private" or "public": a key, pasted with or without its frame


WECHAT_APP = Field("appId", r"wx[0-9a-f]{16}")
WECHAT_SECRET = Field("appSecret", r"[A-Za-z0-9]{32}", secret=True)
SECTIONS: Mapping[str, tuple[Field, ...]] = {
    "official": (WECHAT_APP, WECHAT_SECRET, Field("token", r"[A-Za-z0-9]{3,32}", secret=True, optional=True),
                 Field("encodingAesKey", r"[A-Za-z0-9]{43}", secret=True, optional=True),
                 Field("profileUrl", r"https://mp\.weixin\.qq\.com/[!-~]{1,400}", optional=True)),
    "mini": (WECHAT_APP, WECHAT_SECRET),
    "loginCode": (Field("way", r"link|mini"),),  # what the sign-in pages show, see identity_oem/login_link.py
    "miniUpload": (Field("privateKey", "", secret=True, pem="private"),  # read by mini_program.py, never written to a file
                   Field("testOrigin", r"https://[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]{2,5})?/?", optional=True)),
    "sms": (Field("accessKeyId", r"[A-Za-z0-9]{12,128}"), Field("accessKeySecret", r"[A-Za-z0-9]{16,128}", secret=True),
            Field("signName", r"[^\s\"\\]{2,20}"), Field("templateCode", r"[A-Za-z0-9_]{3,32}")),
    "wechatPay": (Field("mchid", r"[0-9]{1,32}"), Field("appid", r"wx[0-9a-f]{16}"), Field("merchantSerial", r"[A-Fa-f0-9]{1,64}"),
                  Field("platformPublicKeyId", r"PUB_KEY_ID_[0-9]{1,64}"), Field("apiV3Key", r"[!-~]{32}", secret=True),
                  Field("merchantPrivateKey", "", secret=True, pem="private"), Field("platformPublicKey", "", secret=True, pem="public")),
    "alipay": (Field("appId", r"[0-9]{16,32}"), Field("sellerId", r"[0-9]{16,28}"),
               Field("appPrivateKey", "", secret=True, pem="private"), Field("alipayPublicKey", "", secret=True, pem="public")),
    "virtualPay": (Field("offerId", r"[0-9A-Za-z_-]{1,64}"), Field("appKey", r"[!-~]{16,128}", secret=True),
                   Field("environment", r"live|sandbox")),
    "voice": (Field("secretId", r"[A-Za-z0-9]{16,128}"), Field("secretKey", r"[A-Za-z0-9]{16,128}", secret=True)),
    "render": (Field("apiKey", r"[A-Za-z0-9_-]{16,512}", secret=True),),
    "storage": (Field("secretId", r"[A-Za-z0-9]{16,128}"), Field("secretKey", r"[A-Za-z0-9]{16,128}", secret=True),  # read by object_storage.py
                Field("bucket", r"[a-z0-9][a-z0-9-]{0,48}-[0-9]{8,12}"), Field("region", r"[a-z]{2,12}(-[a-z0-9]{1,20}){1,3}"),
                Field("downloadBucket", r"[a-z0-9][a-z0-9-]{0,48}-[0-9]{8,12}", optional=True),
                Field("cdnDomain", r"[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63}){1,5}", optional=True), Field("cdnKey", r"[A-Za-z0-9]{6,64}", secret=True, optional=True)),
    "signing": (Field("email", r"[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+"),  # read by desktop_signing.py
                # What the QR code says, or the secret in it. Shorter ones are Certum's codes for activating a phone.
                Field("secret", r"otpauth://totp/[ -~]*[?&]secret=[A-Za-z2-7]{26,256}(=|%3D)*(&[ -~]*)?|[A-Za-z2-7]{26,256}=*", secret=True)),
    "publish": (Field("token", r"github_pat_[A-Za-z0-9_]{40,300}", secret=True),),  # read by stable_publish.py, only on the author's test site
    "filing": (Field("number", r"[\u4e00-\u9fa5]ICP[备证][0-9]{6,12}号(-[0-9]{1,4})?"),),  # shown at the foot of the web pages, see site_brand.py
    "map": (Field("key", r"[0-9a-f]{32}"), Field("approval", r"GS[\u4e00-\u9fa5]{0,2}\([0-9]{4}\)[0-9]{1,6}号")),  # the base map of the programs, see system_settings/map_source.py
    "verification": (),  # File names and their contents, which are public anyway.
}


def pem(text: str, kind: str) -> str:
    """Payment platforms hand out keys as files with a frame, or as one bare line."""
    from cryptography.hazmat.primitives import serialization as s
    try:
        framed = "-----BEGIN" in text
        body = text.strip().encode("ascii") if framed else b64decode("".join(text.split()), validate=True)
        if kind == "public":
            key = (s.load_pem_public_key if framed else s.load_der_public_key)(body)
            return key.public_bytes(s.Encoding.PEM, s.PublicFormat.SubjectPublicKeyInfo).decode()
        key = (s.load_pem_private_key if framed else s.load_der_private_key)(body, None)
        return key.private_bytes(s.Encoding.PEM, s.PrivateFormat.PKCS8, s.NoEncryption()).decode()
    except Exception:  # The library names many; all mean that this is not such a key.
        raise ConfigError("KEY_UNREADABLE") from None


def clean(section: str, values: Mapping[str, str], before: Mapping[str, str]) -> dict[str, str]:
    """The complete section. A secret that was left empty stays as it is."""
    if section == "verification":
        if len(values) > 20 or any(not VERIFICATION_FILE.fullmatch(name) or not re.fullmatch(r"[!-~]{1,512}", text.strip())
                                   for name, text in values.items()):
            raise ConfigError("INPUT:verification")
        return {name: text.strip() for name, text in values.items()}
    fields = {field.name: field for field in SECTIONS[section]}
    if set(values) - set(fields):
        raise ConfigError("INPUT:" + sorted(set(values) - set(fields))[0])
    result = {}
    for name, field in fields.items():
        text = values.get(name, "").strip()
        if section == "map":  # People copy the number with wide brackets and spaces.
            text = "".join(text.split()).replace("（", "(").replace("）", ")")
        if not text and field.secret and name in before:
            result[name] = before[name]
            continue
        if not text and field.optional:
            continue
        if field.pem and text:
            try:
                result[name] = pem(text, field.pem)
            except ConfigError:
                raise ConfigError("INPUT:" + name) from None
        elif re.fullmatch(field.pattern, text) if text else False:
            result[name] = text
        else:
            raise ConfigError("INPUT:" + name)
    if "testOrigin" in result:
        result["testOrigin"] = result["testOrigin"].rstrip("/")
    if section == "official" and ("token" in result) != ("encodingAesKey" in result):
        raise ConfigError("INPUT:" + ("token" if "token" not in result else "encodingAesKey"))
    if section == "storage" and "cdnDomain" in result and "cdnKey" not in result:
        raise ConfigError("INPUT:cdnKey")
    # The backups lie in `bucket`: a CDN needs a bucket of its own.
    if section == "storage" and (result.get("downloadBucket") == result["bucket"] or "cdnDomain" in result and "downloadBucket" not in result):
        raise ConfigError("INPUT:downloadBucket")
    return result


# Reading and writing the encrypted file
class Store:
    def __init__(self, folder: Path, key_file: Path):
        self.path, self.key_file = folder / "store.json", key_file
        self.lock = threading.Lock()

    @classmethod
    def from_environment(cls, environment: Mapping[str, str] = os.environ) -> "Store | None":
        folder, key_file = environment.get(FOLDER), environment.get(KEY_FILE)
        return cls(Path(folder), Path(key_file)) if folder and key_file and Path(key_file).is_file() else None

    def _cipher(self):
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        return AESGCM(bytes.fromhex(self.key_file.read_text(encoding="ascii").strip()))

    def read(self) -> tuple[int, dict[str, dict[str, str]]]:
        """(revision, sections). An unreadable file is an error, so that nothing overwrites it."""
        try:
            sealed = json.loads(self.path.read_text(encoding="ascii"))
        except FileNotFoundError:
            return 0, {}
        except (OSError, ValueError):
            raise ConfigError("UNREADABLE") from None
        try:
            value = json.loads(self._cipher().decrypt(b64decode(sealed["nonce"]), b64decode(sealed["data"]), PURPOSE))
            return int(value["revision"]), {name: dict(fields) for name, fields in value["sections"].items() if name in SECTIONS}
        except Exception:  # A wrong key and a damaged file look alike.
            raise ConfigError("UNREADABLE") from None

    def change(self, expected: int, section: str, make: Callable[[dict[str, str]], dict[str, str] | None]) -> None:
        with self.lock:
            revision, sections = self.read()
            if revision != expected:
                raise ConfigError("REVISION")
            fields = make(sections.get(section, {}))
            if fields:
                sections[section] = fields
            else:
                sections.pop(section, None)
            nonce = os.urandom(12)
            data = self._cipher().encrypt(nonce, json.dumps({"revision": revision + 1, "sections": sections}).encode(), PURPOSE)
            temporary = self.path.with_suffix(".new")
            try:
                with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="ascii") as file:
                    json.dump({"format": 1, "nonce": b64encode(nonce).decode(), "data": b64encode(data).decode()}, file)
                    file.flush()
                    os.fsync(file.fileno())
                os.replace(temporary, self.path)
            except OSError:
                raise ConfigError("NOT_SAVED") from None


def verification_text(name: str, environment: Mapping[str, str] = os.environ) -> str | None:
    """One of the small public files by which WeChat checks who owns an address."""
    folder = environment.get(VERIFICATION)
    path = Path(folder) / name if folder and VERIFICATION_FILE.fullmatch(name) else None
    return path.read_text(encoding="utf-8") if path is not None and path.is_file() else None


# Handing the settings to the rest of the program
def put(folder: Path, name: str, content: str | dict) -> str:
    path = folder / name
    path.write_text(content if isinstance(content, str) else json.dumps(content), encoding="utf-8")
    path.chmod(0o640)
    return str(path)


def write_files(folder: Path, section: str, value: Mapping[str, str], environment: Mapping[str, str]) -> dict[str, str]:
    """The files of one section, as its reader expects them, and the variables that name them."""
    from .identity_oem.product_commerce import ALIPAY_NOTIFY_PATH, NOTIFY_PATH
    production = environment.get("YHCPOWER_ENVIRONMENT") == "production"
    origin = environment.get("YHCPOWER_PRODUCT_WEB_ORIGIN") or environment.get("YHCPOWER_WECHAT_LOGIN_ORIGIN") or ""
    if section == "official":
        put(folder, "official-account.json", {key: value[key] for key in ("appId", "appSecret")})
        if "token" in value:
            put(folder, "official-account-events.json", {key: value[key] for key in ("appId", "token", "encodingAesKey")})
        else:
            (folder / "official-account-events.json").unlink(missing_ok=True)
        return {"YHCPOWER_OFFICIAL_PROFILE_URL": value["profileUrl"]} if "profileUrl" in value else {}
    if section == "mini":
        put(folder, "mini-program.json", dict(value))
        switch = "YHCPOWER_PRODUCTION_MINI_PRODUCT" if production else "YHCPOWER_STAGING_MINI_PRODUCT"
        return {} if switch in environment else {switch: "1"}
    if section == "loginCode":
        # The released mini program belongs to the production site, and WeChat opens no other one by a link.
        return {"YHCPOWER_LOGIN_LINK": "1"} if production and value["way"] == "link" else {}
    if section == "filing":
        return {"YHCPOWER_ICP_NUMBER": value["number"]}
    if section == "map":
        return {"YHCPOWER_MAP_KEY": value["key"], "YHCPOWER_MAP_APPROVAL": value["approval"]}
    if section in ("miniUpload", "storage", "signing", "publish"):
        return {}
    if section == "sms":
        put(folder, "aliyun-sms.json", dict(value))
        return {}
    if section == "wechatPay":
        put(folder, "wechat-pay-merchant.pem", value["merchantPrivateKey"])
        put(folder, "wechat-pay-platform.pem", value["platformPublicKey"])
        result = {"YHCPOWER_WECHAT_PAY_CONFIG_FILE": put(folder, "wechat-pay.json", {
            **{key: value[key] for key in ("mchid", "appid", "merchantSerial", "platformPublicKeyId", "apiV3Key")},
            "merchantPrivateKeyFile": "wechat-pay-merchant.pem", "platformPublicKeyFile": "wechat-pay-platform.pem", "notifyUrl": origin + NOTIFY_PATH})}
        return result if "YHCPOWER_ENABLE_WECHAT_WALLET_RECHARGE" in environment else {**result, "YHCPOWER_ENABLE_WECHAT_WALLET_RECHARGE": "1"}
    if section == "alipay":
        put(folder, "alipay-app.pem", value["appPrivateKey"])
        put(folder, "alipay-platform.pem", value["alipayPublicKey"])
        return {"YHCPOWER_ALIPAY_PAY_CONFIG_FILE": put(folder, "alipay.json", {
            "mode": "production" if production else "sandbox", "appId": value["appId"], "sellerId": value["sellerId"],
            "appPrivateKeyFile": "alipay-app.pem", "alipayPublicKeyFile": "alipay-platform.pem", "notifyUrl": origin + ALIPAY_NOTIFY_PATH})}
    if section == "virtualPay":
        return {"YHCPOWER_WECHAT_VIRTUAL_PAY_CONFIG_FILE": put(folder, "wechat-virtual-pay.json", dict(value))}
    if section == "voice":
        return {"YHCPOWER_VOICE_ASR_CREDENTIAL_FILE": put(folder, "voice-asr.json", dict(value))}
    if section == "render":
        from .site_visual_ai import SEEDREAM_RENDER_MODEL
        return {"YHCPOWER_ARK_SITE_API_KEY_FILE": put(folder, "ark-site-api.key", value["apiKey"]), "YHCPOWER_SITE_RENDER_MODEL": SEEDREAM_RENDER_MODEL}
    (folder / "verification").mkdir(exist_ok=True)
    for name, text in value.items():
        put(folder / "verification", name, text)
    return {VERIFICATION: str(folder / "verification")}


def verify(section: str, value: Mapping[str, str], environment: Mapping[str, str]) -> None:
    """Reads the section back with the same code that will use it."""
    from .identity_oem.alipay_web_pay import AlipayWebPay
    from .identity_oem.aliyun_sms import AliyunSms
    from .identity_oem.wechat_identity import read_staging_credential
    from .identity_oem.wechat_native_pay import WechatNativePay
    from .identity_oem.wechat_virtual_pay import WechatVirtualPay
    with tempfile.TemporaryDirectory(dir="/dev/shm" if os.path.isdir("/dev/shm") else None) as name:
        folder = Path(name)
        try:
            names = write_files(folder, section, value, environment)
            if section == "official":
                read_staging_credential(folder / "official-account.json")
            elif section == "mini":
                read_staging_credential(folder / "mini-program.json")
            elif section == "sms":
                AliyunSms(folder)._credential()
            elif section == "wechatPay":
                WechatNativePay.from_file(names["YHCPOWER_WECHAT_PAY_CONFIG_FILE"])
            elif section == "alipay":
                AlipayWebPay.from_file(names["YHCPOWER_ALIPAY_PAY_CONFIG_FILE"], environment=environment.get("YHCPOWER_ENVIRONMENT", ""))
            elif section == "virtualPay":
                WechatVirtualPay.from_file(names["YHCPOWER_WECHAT_VIRTUAL_PAY_CONFIG_FILE"], None)
        except Exception:
            raise ConfigError("REFUSED") from None


def on_server(environment: Mapping[str, str]) -> list[str]:
    """Sections whose files were put on the server by hand."""
    credentials = Path(environment.get(CREDENTIALS) or "/nonexistent")
    files = {"official": credentials / "official-account.json", "mini": credentials / "mini-program.json", "sms": credentials / "aliyun-sms.json"}
    for section, variable in (("wechatPay", "YHCPOWER_WECHAT_PAY_CONFIG_FILE"), ("alipay", "YHCPOWER_ALIPAY_PAY_CONFIG_FILE"),
                              ("virtualPay", "YHCPOWER_WECHAT_VIRTUAL_PAY_CONFIG_FILE"), ("voice", "YHCPOWER_VOICE_ASR_CREDENTIAL_FILE"),
                              ("render", "YHCPOWER_ARK_SITE_API_KEY_FILE")):
        files[section] = Path(environment.get(variable) or "/nonexistent")
    return [section for section, path in files.items() if path.is_file()]


def overlay(folder: Path, environment: Mapping[str, str]) -> dict[str, str]:
    """Writes the credential files of this site to `folder`; returns the variables to start the program with."""
    store = Store.from_environment(environment)
    if store is None:
        return {}
    revision, sections = store.read()
    result = {APPLIED: str(revision), ON_SERVER: ",".join(on_server(environment))}
    base = Path(environment.get(CREDENTIALS) or "/nonexistent")
    for path in base.iterdir() if base.is_dir() else ():
        if path.is_file():
            shutil.copyfile(path, folder / path.name)
            (folder / path.name).chmod(0o640)
    result[CREDENTIALS] = str(folder)
    for section, value in sections.items():
        result |= write_files(folder, section, value, environment)
    return result


if __name__ == "__main__":
    # Started by serve.py. In a process of its own, so that the watching process stays small and never holds a secret.
    os.umask(0o027)
    try:
        print(json.dumps(overlay(Path(sys.argv[1]), os.environ)))
    except ConfigError as error:
        sys.exit(f"site-config: {error}")
