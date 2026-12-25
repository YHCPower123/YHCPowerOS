"""Pack the installer of one site from the general desktop program (scripts/release/build-site-desktop.py).

Only the standard library: the build of the general program uses this file as well, to install the result once.
"""
import hashlib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

INSTALLER, README, ARCHIVE = "双击绿色安装.exe", "安装前阅读.txt", "程序压缩包.zip"
PACKED = (".zip", ".gz", ".png", ".jpg", ".webp")  # Packing these again only costs time.


class Problem(Exception):
    """A reason for the owner, by its code."""


def pack(program: Path, site: dict[str, bytes], target: Path) -> tuple[int, str]:
    """The installer package: every program file is compared with the list that the installer itself trusts."""
    manifest = (program / "manifest.txt").read_bytes()
    inner = target.with_suffix(".inner")
    try:
        with ZipFile(inner, "w", ZIP_DEFLATED, compresslevel=6) as archive:
            for line in manifest.decode("utf-8").splitlines():
                sha, size, name = line.split("\t")
                source = program / "program" / name
                # Gitee takes files up to 50 MB, so big ones come in parts.
                parts = [source] if source.is_file() else sorted(source.parent.glob(source.name + ".part[0-9][0-9]"))
                value, written = hashlib.sha256(), 0
                with archive.open(_entry(name), "w") as output:
                    for part in parts:
                        with open(part, "rb") as file:
                            while block := file.read(1 << 20):
                                value.update(block)
                                written += len(block)
                                output.write(block)
                if value.hexdigest() != sha or written != int(size):
                    raise Problem("DESKTOP_PROGRAM_DAMAGED")
            archive.writestr("SHA256SUMS.txt", manifest)
            for name, content in site.items():
                archive.writestr(name, content)
        with ZipFile(target, "w", ZIP_STORED) as package:
            for source, name in ((program / "installer.exe", INSTALLER), (program / "readme.txt", README), (inner, ARCHIVE)):
                package.write(source, name)
    finally:
        inner.unlink(missing_ok=True)
    with open(target, "rb") as file:
        return target.stat().st_size, hashlib.file_digest(file, "sha256").hexdigest()


def _entry(name: str):
    entry = ZipInfo(name)
    entry.compress_type = ZIP_STORED if name.endswith(PACKED) else ZIP_DEFLATED
    return entry
