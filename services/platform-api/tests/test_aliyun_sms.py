from unittest.mock import patch

from yhcpower_platform.identity_oem.aliyun_sms import AliyunSms, _signed_request


def test_acs3_signature_matches_aliyun_reference_vector():
    _, headers = _signed_request(
        "ecs.cn-shanghai.aliyuncs.com", "2014-05-26", "RunInstances",
        {"ImageId": "win2019_1809_x64_dtc_zh-cn_40G_alibase_20230811.vhd", "RegionId": "cn-shanghai"},
        "YourAccessKeyId", "YourAccessKeySecret", "2023-10-26T10:22:32Z",
        "3156853299f313e23d1673dc12e1703d",
    )
    assert headers["authorization"].endswith(
        "Signature=06563a9e1b43f5dfe96b81484da74bceab24a1d853912eee15083a6f0f3283c0"
    )


def test_sms_verification_requires_a_pass_for_the_same_attempt():
    service = AliyunSms()
    with patch.object(service, "_call") as call:
        call.return_value = {"Success": True, "Code": "OK", "Model": {"OutId": "other", "VerifyResult": "PASS"}}
        assert not service.verify("19900000000", "attempt", "000000")
        call.return_value["Model"].update(OutId="attempt", VerifyResult="UNKNOWN")
        assert not service.verify("19900000000", "attempt", "000000")
        call.return_value["Model"]["VerifyResult"] = "PASS"
        assert service.verify("19900000000", "attempt", "000000")


def test_send_requests_a_provider_generated_code_and_never_returns_it():
    service = AliyunSms()
    with (patch.object(service, "_credential", return_value={"accessKeyId": "I" * 16, "accessKeySecret": "K" * 30}),
          patch.object(service, "_call", return_value={"Success": True, "Code": "OK"}) as call):
        assert service.send("19900000000", "attempt") is None
        action, fields = call.call_args.args
        assert action == "SendSmsVerifyCode"
        assert fields["TemplateCode"] == "100001"
        assert fields["OutId"] == "attempt"
        assert fields["ReturnVerifyCode"] == "false"
        assert "##code##" in fields["TemplateParam"]
