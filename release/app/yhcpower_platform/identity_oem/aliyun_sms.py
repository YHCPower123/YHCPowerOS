"""Staging PNVS adapter. Aliyun generates and verifies the one-time code."""

from datetime import datetime, timezone
from hashlib import sha256
import hmac
import http.client
import json
import re
import secrets
from urllib.parse import quote, urlencode

from .wechat_identity import STAGING_WECHAT_CREDENTIALS_DIR, read_staging_credential


class SmsError(ValueError):
    """A sanitized failure suitable for the login workflow."""


def _signed_request(host, version, action, parameters, key_id, secret, date, nonce):
    query = urlencode(sorted(parameters.items()), quote_via=quote, safe="~")
    payload_hash = sha256(b"").hexdigest()
    headers = {
        "host": host, "x-acs-action": action, "x-acs-content-sha256": payload_hash,
        "x-acs-date": date, "x-acs-signature-nonce": nonce, "x-acs-version": version,
    }
    names = ";".join(sorted(headers))
    canonical_headers = "".join(f"{name}:{headers[name]}\n" for name in sorted(headers))
    canonical = "\n".join(("POST", "/", query, canonical_headers, names, payload_hash))
    to_sign = "ACS3-HMAC-SHA256\n" + sha256(canonical.encode()).hexdigest()
    signature = hmac.digest(secret.encode(), to_sign.encode(), "sha256").hex()
    headers["authorization"] = (
        f"ACS3-HMAC-SHA256 Credential={key_id},SignedHeaders={names},Signature={signature}"
    )
    headers["accept"] = "application/json"
    return "/?" + query, headers


class AliyunSms:
    def __init__(self, directory=STAGING_WECHAT_CREDENTIALS_DIR):
        self.path = directory / "aliyun-sms.json"

    def _credential(self):
        try:
            value = read_staging_credential(self.path)
            if (isinstance(value, dict) and {"accessKeyId", "accessKeySecret"} <= set(value) <= {"accessKeyId", "accessKeySecret", "signName", "templateCode"}
                    and all(isinstance(text, str) and text for text in value.values())
                    and re.fullmatch(r"[A-Za-z0-9]{12,128}", value["accessKeyId"])
                    and re.fullmatch(r"[A-Za-z0-9]{16,128}", value["accessKeySecret"])):
                return value
        except (OSError, ValueError):
            pass
        raise SmsError("SMS_NOT_CONFIGURED")

    def configured(self):
        try:
            self._credential()
        except SmsError:
            return False
        return True

    def _call(self, action, parameters):
        credential = self._credential()
        key_id, secret = credential["accessKeyId"], credential["accessKeySecret"]
        host = "dypnsapi.aliyuncs.com"
        path, headers = _signed_request(
            host, "2017-05-25", action, parameters, key_id, secret,
            datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), secrets.token_hex(16),
        )
        connection = http.client.HTTPSConnection(host, timeout=10)
        try:
            connection.request("POST", path, body=b"", headers=headers)
            response = connection.getresponse()
            data = response.read(16385)
            if response.status >= 500 or len(data) > 16384:
                raise ValueError()
            result = json.loads(data)
        except (OSError, ValueError, http.client.HTTPException):
            raise SmsError("SMS_UPSTREAM_FAILED") from None
        finally:
            connection.close()
        if not isinstance(result, dict):
            raise SmsError("SMS_UPSTREAM_FAILED")
        return result

    def send(self, phone, request_id):
        # Signature and template belong to the Aliyun account. Files without them are from before they could be set.
        credential = self._credential()
        result = self._call("SendSmsVerifyCode", {
            "CountryCode": "86", "PhoneNumber": phone, "OutId": request_id,
            "SignName": credential.get("signName", "恒创联众"), "TemplateCode": credential.get("templateCode", "100001"),
            "TemplateParam": '{"code":"##code##","min":"5"}',
            "CodeType": "1",
            "ValidTime": "300", "Interval": "60", "CodeLength": "6",
            "DuplicatePolicy": "1", "ReturnVerifyCode": "false",
        })
        if result.get("Success") is not True or result.get("Code") != "OK":
            raise SmsError("SMS_SEND_REJECTED")

    def verify(self, phone, request_id, code):
        result = self._call("CheckSmsVerifyCode", {
            "CountryCode": "86", "PhoneNumber": phone, "OutId": request_id, "VerifyCode": code,
        })
        model = result.get("Model")
        return (result.get("Success") is True and result.get("Code") == "OK"
                and isinstance(model, dict) and model.get("VerifyResult") == "PASS"
                and model.get("OutId") == request_id)
