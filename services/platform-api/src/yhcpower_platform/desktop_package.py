"""Pack the installer of one site from the general desktop program (scripts/release/build-site-desktop.py).

Only the standard library: the build of the general program uses this file as well, to install the result once.
"""
import hashlib
import struct
from pathlib import Path
from typing import Callable
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

DATA, DATA_LIST = "site-data/", ".oem/data.txt"  # StandardPortablePayload.cs
INSTALLER, README, ARCHIVE = "双击绿色安装.exe", "安装前阅读.txt", "程序压缩包.zip"
PROGRAM = "YHCPowerOS.exe"
PACKED = (".zip", ".gz", ".png", ".jpg", ".webp", ".glbz")  # Packing these again only costs time.


class Problem(Exception):
    """A reason for the owner, by its code."""


def _parts(source: Path) -> list[Path]:
    """Gitee takes files up to 50 MB, so big ones come in parts."""
    return [source] if source.is_file() else sorted(source.parent.glob(source.name + ".part[0-9][0-9]"))


def signed_program(program: Path, target: Path, sign: Callable[[Path], None]) -> None:
    """Writes the program, its list and the installer to `target`, both programs signed by `sign`.

    The installer holds the checksum of the list. Signing changes the program, so the list and then that checksum have
    to follow before the installer is signed itself."""
    (target / "program").mkdir(parents=True)
    file, manifest = target / "program" / PROGRAM, (program / "manifest.txt").read_bytes()
    with open(file, "wb") as output:
        for part in _parts(program / "program" / PROGRAM):
            output.write(part.read_bytes())
    lines = manifest.decode("utf-8").splitlines()
    index = next(index for index, line in enumerate(lines) if line.split("\t")[2] == PROGRAM)
    describe = lambda: f"{hashlib.sha256(file.read_bytes()).hexdigest()}\t{file.stat().st_size}\t{PROGRAM}"
    if lines[index] != describe():
        raise Problem("DESKTOP_PROGRAM_DAMAGED")
    sign(file)
    lines[index] = describe()
    changed = "".join(line + "\r\n" for line in lines).encode()
    before, after = (hashlib.sha256(text).hexdigest().encode() for text in (manifest, changed))
    installer = (program / "installer.exe").read_bytes()
    if installer.count(before) != 1:
        raise Problem("DESKTOP_PROGRAM_DAMAGED")
    (target / "manifest.txt").write_bytes(changed)
    (target / "installer.exe").write_bytes(installer.replace(before, after))
    sign(target / "installer.exe")


def pack(program: Path, site: dict[str, bytes], target: Path, data: dict[str, Path] | None = None, signed: Path | None = None) -> tuple[int, str]:
    """The installer package: every program file is compared with the list that the installer itself trusts.

    `data` is what the site adds of its own, by the name below `site-data`; it gets a list of its own.
    `signed`: the folder that `signed_program` filled; its files take the place of the general ones."""
    def place(name: str) -> Path:
        return signed / name if signed and (signed / name).is_file() else program / name
    manifest = place("manifest.txt").read_bytes()
    inner = target.with_suffix(".inner")
    try:
        with ZipFile(inner, "w", ZIP_DEFLATED, compresslevel=6) as archive:
            for line in manifest.decode("utf-8").splitlines():
                sha, size, name = line.split("\t")
                value, written = hashlib.sha256(), 0
                with archive.open(_entry(name), "w") as output:
                    for part in _parts(place(f"program/{name}")):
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
            listed = []
            for name, source in (data or {}).items():
                content = source.read_bytes()
                archive.writestr(_entry(DATA + name), content)
                listed.append(f"{hashlib.sha256(content).hexdigest()}\t{len(content)}\t{DATA}{name}\r\n")
            if listed:
                archive.writestr(DATA_LIST, "".join(listed))
        with ZipFile(target, "w", ZIP_STORED) as package:
            for source, name in ((place("installer.exe"), INSTALLER), (program / "readme.txt", README), (inner, ARCHIVE)):
                package.write(source, name)
    finally:
        inner.unlink(missing_ok=True)
    with open(target, "rb") as file:
        return target.stat().st_size, hashlib.file_digest(file, "sha256").hexdigest()


def update_files(package: Path, version: str) -> dict:
    """What an installed program needs to become this version, and where it lies in the package.

    An installed copy fetches only the files that it does not have (`site_software_update.rs`). The data of the site
    stays out: installed copies get changes of it by themselves."""
    files = []

    def start(offset: int) -> int:  # of the content behind the header at this place
        whole.seek(offset + 26)
        return offset + 30 + sum(struct.unpack("<HH", whole.read(4)))

    with ZipFile(package) as outer, open(package, "rb") as whole:
        inner = start(outer.getinfo(ARCHIVE).header_offset)
        with outer.open(ARCHIVE) as file, ZipFile(file) as archive:
            for archived, base, entry in ((outer, 0, outer.getinfo(INSTALLER)), *((archive, inner, entry) for entry in archive.infolist())):
                if entry.filename == DATA_LIST or entry.filename.startswith(DATA):
                    continue
                with archived.open(entry) as content:
                    sha = hashlib.file_digest(content, "sha256").hexdigest()
                files.append({"name": "installer.exe" if archived is outer else entry.filename, "sha256": sha, "sizeBytes": entry.file_size,
                              "packedBytes": entry.compress_size, "packed": entry.compress_type == ZIP_DEFLATED,
                              "start": start(base + entry.header_offset)})
    return {"version": version, "files": files}


def _entry(name: str):
    entry = ZipInfo(name)
    entry.compress_type = ZIP_STORED if name.endswith(PACKED) else ZIP_DEFLATED
    return entry
