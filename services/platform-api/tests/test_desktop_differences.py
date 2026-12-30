"""Gitee gets only the differences; the server puts the program together from its earlier version (updater.py)."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import struct
import sys
import types

import pytest

ROOT = Path(__file__).resolve().parents[3]


def script(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def diff(old, new):
    """The same form as bsdiff4: three rows, the last one goes back to the start of the old file."""
    half, both = min(len(old), len(new)) // 2, min(len(old), len(new))
    rows = [(half, 3, 3), (both - half - 8, 0, 8 - both), (5, len(new) - both, 0)]
    control, added, extra, place, at = b"", bytearray(), b"", 0, 0
    for add, copy, move in rows:
        added += bytes((new[at + i] - old[place + i]) % 256 for i in range(add))
        extra += new[at + add:at + add + copy]
        control += b"".join(struct.pack("<Q", (1 << 63) | -value if value < 0 else value) for value in (add, copy, move))
        at, place = at + add + copy, place + add + move
    return control, bytes(added), extra


@pytest.fixture
def made(tmp_path, monkeypatch):
    core = types.SimpleNamespace(diff=diff)
    monkeypatch.setitem(sys.modules, "bsdiff4", types.SimpleNamespace(core=core))
    monkeypatch.setitem(sys.modules, "bsdiff4.core", core)
    patches, publish, updater = script("p", "scripts/release/desktop-patches.py"), script("s", "scripts/release/site-publish.py"), script("u", "deploy/site/updater.py")
    monkeypatch.setattr(updater, "DESKTOP_PART", 3000)
    fresh = os.urandom(2500)
    texts = {number: os.urandom(40) + b"program" * 500 + bytes([number]) * 20 + (fresh if number == 3 else b"") for number in (1, 2, 3)}

    def lay(folder, content):
        (folder / "program/resources").mkdir(parents=True)
        for index in range(0, len(content), 3000):
            (folder / f"program/YHCPowerOS.exe.part{index // 3000:02d}").write_bytes(content[index:index + 3000])
        (folder / "program/resources/same.txt").write_text("same")
    full = tmp_path / "full"
    lay(full, texts[3])
    (full / "patches").mkdir()
    rows = []
    for number in (2, 1):
        data = patches.patch(texts[number], texts[3])
        name = hashlib.sha256(data).hexdigest()
        (full / "patches" / name).write_bytes(data)
        rows.append({"name": "YHCPowerOS.exe", "sha256": name, "from": patches.describe(texts[number]), "to": patches.describe(texts[3])})
    small = patches.derive((full / "patches", rows[0]["sha256"], rows[1]["sha256"]))
    assert small
    (full / "patches/index.json").write_text(json.dumps({"patches": rows}))
    (full / "patches/small.json").write_text(json.dumps({"patches": [small]}))
    publish.list_files(full)
    thin = tmp_path / "thin"
    thin.mkdir()
    assert publish.slim(full, thin)
    olds = {}
    for number in (1, 2, 3):
        lay(olds.setdefault(number, tmp_path / f"old{number}"), texts[number])
    listed = updater.sums((full / "SHA256SUMS").read_text())
    return types.SimpleNamespace(updater=updater, publish=publish, full=full, thin=thin, olds=olds, listed=listed, small=small)


def files(folder):
    return {path.relative_to(folder).as_posix(): path.read_bytes() for path in folder.rglob("*") if path.is_file()}


@pytest.mark.parametrize("number", [1, 2, 3])
def test_the_program_is_put_together(made, number):
    gone = set(files(made.full)) - set(files(made.thin))
    assert gone == {"program/YHCPowerOS.exe.part00", "program/YHCPowerOS.exe.part01", "program/YHCPowerOS.exe.part02", f"patches/{made.small['sha256']}"}
    made.updater.assemble(str(made.thin), str(made.olds[number]), made.listed)
    assert files(made.thin) == files(made.full)


def test_another_version_or_a_damaged_file_is_refused(made):
    part = made.olds[1] / "program/YHCPowerOS.exe.part00"
    part.write_bytes(b"?" + part.read_bytes()[1:])
    with pytest.raises(ValueError):
        made.updater.assemble(str(made.thin), str(made.olds[1]), made.listed)
    with pytest.raises(ValueError):
        made.updater.assemble(str(made.thin), str(made.thin.parent / "nothing"), made.listed)
    with pytest.raises(ValueError):
        made.updater.assemble(str(made.thin), str(made.olds[2]), {**made.listed, "program/YHCPowerOS.exe.part01": "0" * 64})


def test_a_version_without_differences_is_sent_whole(made, tmp_path):
    (made.full / "patches/small.json").unlink()
    assert not made.publish.slim(made.full, tmp_path / "other")
