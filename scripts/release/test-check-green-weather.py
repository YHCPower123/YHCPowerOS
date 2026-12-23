import importlib.util
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("weather_guard", Path(__file__).with_name("check-green-weather.py"))
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class GreenWeather(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.weather = self.root / guard.WEATHER
        (self.weather / "annual").mkdir(parents=True)
        rows, lengths, metadata, descriptors = [], {}, {}, []
        for level, count in guard.ALL.items():
            for index in range(count):
                region = f"{level}-{index}"
                data = region.encode()
                digest = sha256(data).hexdigest()
                row = dict(regionObjectId=region, resourceVersion=digest, level=level, year=2024)
                descriptors.append(row)
                if level != "COUNTY":
                    rows.append(dict(row, artifactSha256=digest))
                    lengths[digest] = len(data)
                    metadata[region] = "{}"
                    (self.weather / "annual" / f"{digest}.json.gz").write_bytes(data)
        self.value = dict(contractVersion="1.0.0", countryCode="CN", sourceYear=2024, scope={
            "scopeType": "GLOBAL", "ownerOemId": None}, deliveryMode="BASE_WITH_ON_DEMAND_COUNTIES_V1",
            objectManifestSha256="a"*64, baseResources=rows, resources=descriptors,
            artifactByteLengths=lengths, baseMetadataCanonicalJson=metadata)
        self.digest = self.write_manifest()

    def write_manifest(self):
        body = json.dumps(self.value).encode()
        (self.weather / "manifest.json").write_bytes(body)
        return sha256(body).hexdigest()

    def test_exact_slim_seed(self):
        self.assertEqual(guard.verify(self.root, self.digest), {
            "packaged": True, "baseAnnualCount": 426, "countyDescriptorCount": 3209, "countyAnnualCount": 0,
        })

    def test_refuses_old_full_delivery(self):
        self.value.pop("deliveryMode")
        with self.assertRaisesRegex(ValueError, "slim"):
            guard.verify(self.root, self.write_manifest())

    def test_refuses_county_payload_even_outside_seed(self):
        body = b"COUNTY-0"
        extra = self.root / "unexpected"
        extra.mkdir()
        (extra / f"{sha256(body).hexdigest()}.json.gz").write_bytes(body)
        with self.assertRaisesRegex(ValueError, "unexpected"):
            guard.verify(self.root, self.digest)

    def test_refuses_seed_mismatch_and_corrupt_annual(self):
        with self.assertRaisesRegex(ValueError, "desktop build"):
            guard.verify(self.root, "b"*64)
        item = next((self.weather / "annual").iterdir())
        item.write_bytes(b"z"*item.stat().st_size)
        with self.assertRaisesRegex(ValueError, "integrity"):
            guard.verify(self.root, self.digest)

    def test_refuses_missing_county_navigation(self):
        self.value["resources"].pop()
        with self.assertRaisesRegex(ValueError, "descriptors"):
            guard.verify(self.root, self.write_manifest())

    def test_no_weather_fixture_is_allowed_without_compile_hash(self):
        empty = self.root / "empty"
        empty.mkdir()
        self.assertEqual(guard.verify(empty, ""), {"packaged": False})
        with self.assertRaises(FileNotFoundError):
            guard.verify(empty, self.digest)


if __name__ == "__main__":
    unittest.main()
