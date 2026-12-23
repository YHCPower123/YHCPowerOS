"""Build the offline Windows x64 bill reader ZIP from reviewed release inputs."""

import argparse
from hashlib import file_digest
import json
from pathlib import Path, PurePosixPath
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def sha256(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def build(wheels, models, output):
    here = Path(__file__).resolve().parent
    lock = json.loads((here / "bill-ocr-inputs.json").read_text(encoding="utf-8"))
    for group, root in (("wheels", wheels), ("models", models)):
        for name, digest in lock[group].items():
            if sha256(root / name) != digest:
                raise ValueError(f"Unexpected input digest: {name}")

    written = set()
    with ZipFile(output, "x", compression=ZIP_DEFLATED, compresslevel=5) as pack:
        def put(name, contents):
            if name.lower() in written:
                raise ValueError(f"Duplicate pack path: {name}")
            written.add(name.lower())
            pack.writestr(ZipInfo(name, (2026, 1, 1, 0, 0, 0)), contents,
                          compress_type=ZIP_DEFLATED, compresslevel=5)

        for name in sorted(lock["wheels"]):
            with ZipFile(wheels / name) as wheel:
                for member in sorted(wheel.namelist()):
                    if member.endswith("/") or member.endswith(".onnx"):
                        continue
                    parts = PurePosixPath(member).parts
                    if not parts or any(p in {"/", ".."} or ":" in p or "\\" in p for p in parts):
                        raise ValueError(f"Invalid wheel path: {member}")
                    if parts[0].endswith(".data"):
                        if parts[1] in {"purelib", "platlib"}:
                            parts = parts[2:]
                        elif parts[1] == "scripts":
                            continue
                    put("vendor/" + "/".join(parts), wheel.read(member))
        reader = here.parents[1] / "apps/desktop/load-engine/yhc_load/bill_pdf_reader.py"
        put("vendor/bill_pdf_reader.py", reader.read_bytes())
        for name in sorted(lock["models"]):
            put("models/" + name, (models / name).read_bytes())
    print(f"{sha256(output)}  {output.stat().st_size}  {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("wheels", type=Path)
    parser.add_argument("models", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    build(args.wheels, args.models, args.output)
