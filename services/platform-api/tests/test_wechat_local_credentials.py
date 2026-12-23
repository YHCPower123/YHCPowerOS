import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from yhcpower_platform.settings import Settings


class LocalWechatCredentialsTests(unittest.TestCase):
    @unittest.skipUnless(os.name == "posix", "Linux Docker secret-file permissions")
    def test_reads_private_pair_only_for_local_development_and_prefers_env(self):
        with TemporaryDirectory() as directory:
            credentials = Path(directory) / "credentials.json"
            credentials.write_text(json.dumps({"appId": "wx0123456789abcdef", "appSecret": "b" * 32}), encoding="utf-8")
            credentials.chmod(0o600)
            values = {
                "YHCPOWER_ENVIRONMENT": "dev",
                "YHCPOWER_VERSION_MANIFEST": "unused.json",
                "YHCPOWER_ACCEPTANCE_PROFILE": "local",
                "YHCPOWER_ACCEPTANCE_REGISTRY_FILE": "unused-registry.json",
            }
            with patch("yhcpower_platform.settings.LOCAL_WECHAT_CREDENTIALS_FILE", credentials, create=True):
                actual = Settings.from_environment(values)
                self.assertEqual(actual.wechat_app_id, "wx0123456789abcdef")
                self.assertEqual(actual.wechat_app_secret.get_secret_value(), "b" * 32)
                self.assertIsNone(Settings.from_environment(values | {
                    "YHCPOWER_ENVIRONMENT": "staging", "YHCPOWER_ACCEPTANCE_PROFILE": "staging",
                }).wechat_app_secret)
                self.assertIsNone(Settings.from_environment(values | {
                    "YHCPOWER_KNOWLEDGE_WECHAT_APP_ID": "explicit-only",
                }).wechat_app_secret)
                self.assertEqual(Settings.from_environment(values | {
                    "YHCPOWER_KNOWLEDGE_WECHAT_APP_ID": "explicit-id",
                    "YHCPOWER_KNOWLEDGE_WECHAT_APP_SECRET": "explicit-secret",
                }).wechat_app_secret.get_secret_value(), "explicit-secret")
                credentials.chmod(0o644)
                self.assertIsNone(Settings.from_environment(values).wechat_app_secret)
                credentials.chmod(0o600)
                alias = Path(directory) / "alias.json"
                alias.symlink_to(credentials)
                with patch("yhcpower_platform.settings.LOCAL_WECHAT_CREDENTIALS_FILE", alias):
                    self.assertIsNone(Settings.from_environment(values).wechat_app_secret)
