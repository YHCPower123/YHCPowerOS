"""The signature of the site is put back on a program that was made from a difference (site_patch.rs does it)."""
from base64 import b64decode
import hashlib
import importlib.util
import json
from pathlib import Path
import struct

import pytest

from yhcpower_platform.desktop_package import Problem, patches

CHANGE = b"difference"


def general(text: bytes, kind: int) -> bytes:
    content = bytearray(400) + text
    content[:2] = b"MZ"
    struct.pack_into("<I", content, 60, 64)
    struct.pack_into("<H", content, 88, kind)
    return bytes(content)


def form(content: bytes) -> dict:
    return {"sha256": hashlib.sha256(content).hexdigest(), "sizeBytes": len(content), "head": "00" * 12}


@pytest.mark.parametrize("kind, directory", [(0x20B, 144), (0x10B, 128)])
def test_the_seal_makes_the_signed_program(tmp_path, kind, directory):
    new = general(b"new program", kind)
    signed = bytearray(new) + b"signature"
    signed[88 + 64:88 + 68], signed[88 + directory:88 + directory + 8] = b"SUM.", b"PLACE..."
    row = {"name": "YHCPowerOS.exe", "sha256": hashlib.sha256(CHANGE).hexdigest(), "packedBytes": len(CHANGE), "from": form(general(b"old", kind)), "to": form(new)}
    program, own = tmp_path / "desktop", tmp_path / "signed/program"
    (program / "patches").mkdir(parents=True)
    own.mkdir(parents=True)
    (own / "YHCPowerOS.exe").write_bytes(signed)
    (program / "patches/index.json").write_text(json.dumps({"patches": [row]}))
    (program / "patches" / row["sha256"]).write_bytes(CHANGE)
    listed = {"files": [{"name": "YHCPowerOS.exe", "sha256": hashlib.sha256(signed).hexdigest(), "packedBytes": 5000}]}
    found, = patches(program, listed, own.parent, tmp_path / "parts")
    made, head = bytearray(new), bytes.fromhex(found["seal"]["head"])
    made[88 + 64:88 + 68], made[88 + directory:88 + directory + 8] = head[:4], head[4:]
    assert made + b64decode(found["seal"]["tail"]) == signed
    assert (tmp_path / "parts" / row["sha256"]).read_bytes() == CHANGE

    assert patches(program, listed, None, tmp_path / "parts") == []  # another program than the one compared
    signed[300] ^= 1
    (own / "YHCPowerOS.exe").write_bytes(signed)
    assert patches(program, listed, own.parent, tmp_path / "parts") == []
    listed["files"][0]["sha256"] = row["to"]["sha256"]  # a site without a certificate
    assert patches(program, listed, None, tmp_path / "parts")[0]["seal"] is None
    (program / "patches" / row["sha256"]).write_bytes(b"damaged...")
    with pytest.raises(Problem):
        patches(program, listed, None, tmp_path / "parts")


def test_the_stable_version_is_always_compared():
    """0.2.47 had no difference from 0.2.41, the version that everybody used, because testing was four versions ahead."""
    file = Path(__file__).resolve().parents[3] / "scripts/release/desktop-patches.py"
    spec = importlib.util.spec_from_file_location("compared", file)
    script = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(script)
    testing = {f"r{number}": (f"2026-12-{number}", f"t{number}") for number in range(24, 30)}
    stable = {"r20": ("2026-12-20", "s20"), "r21": ("2026-12-21", "s21"), "r22": ("2026-12-22", "s22")}
    assert script.chosen({"desktop-testing": testing, "desktop": stable}) == ["t29", "t28", "t27", "t26", "t25", "t24", "s22", "s21"]
    assert script.chosen({"desktop-testing": testing, "desktop": {"r28": ("2026-12-28", "s28")}}) == ["t29", "s28", "t27", "t26", "t25", "t24"]
    assert script.chosen({"desktop": stable}) == ["s22", "s21", "s20"]
