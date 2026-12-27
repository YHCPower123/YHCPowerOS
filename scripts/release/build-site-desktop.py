"""把通用桌面程序和安装程序做成可以发布的文件夹。各网站的服务器再放入自己的网址、名称和 LOGO（client_programs.py）。

用法：python build-site-desktop.py <桌面程序 exe> <resources 文件夹> <C# 编译器> <空的输出文件夹>
C# 编译器用 Windows 自带的 csc.exe；在 Linux 上检查代码时可以用 mcs。

输出：installer.exe 安装程序，readme.txt 安装说明，icon.ico 没有设置 LOGO 时用的图标，manifest.txt 安装程序核对用的文件清单，
program/ 程序文件原样存放，更新时只传有变化的。components/ 是软件用到时才下载的组件，不在安装包里，程序里只有它的校验值。
starter/ 是小安装程序，自己不带软件，打开后从网站下载；各网站写入自己的网址和名称后再签名。
超过 40 MB 的分成 .part00、.part01，因为 Gitee 每个文件最多 50 MB。
"""
from hashlib import file_digest, sha256
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
ICON = REPO / "apps/desktop/src-tauri/icons/icon.ico"
SOURCES = ("PortableDesktop.cs", "OemDesktopPackage.cs", "StandardPortableDesktop.cs", "StandardPortablePayload.cs", "InstalledCopy.cs")
REFERENCES = ("System.IO.Compression.dll", "System.Windows.Forms.dll", "System.Drawing.dll", "System.Web.Extensions.dll", "System.Security.dll", "System.Management.dll")
PART = 40 * 1024 * 1024
STARTER, STARTER_ROOM = "SiteStarter.cs", 4096
READER = "bill-reader/bill-reader"  # 电费单识别，bill_reader.rs
# 基础数据、价格和经验数值只由网站在登录后提供，绝不能进入公开的通用程序。
PRIVATE = ("first-release", "bundled-projects", "weather", "catalog", "site-data", "energy-sample")


def installer(compiler: str, version: str, manifest: bytes, output: Path) -> None:
    with tempfile.TemporaryDirectory() as work:
        work = Path(work)
        (work / "release.txt").write_text(f"{version}\n{sha256(manifest).hexdigest()}\n", encoding="utf-8")
        (work / "AssemblyInfo.cs").write_text(f"""using System.Reflection;
[assembly: AssemblyTitle("桌面版绿色安装")]
[assembly: AssemblyProduct("YHCPowerOS")]
[assembly: AssemblyFileVersion("{version}")]
[assembly: AssemblyInformationalVersion("{version}")]
""", encoding="utf-8")
        windows = Path(compiler).name.lower() == "csc.exe"
        subprocess.run([compiler, "/nologo", "/codepage:65001", "/target:winexe", "/optimize+", "/define:YHC_SITE",
                        *([] if windows else ["/sdk:4.8-api", "/reference:System.Core.dll", "/reference:Microsoft.CSharp.dll"]),
                        *(f"/reference:{name}" for name in REFERENCES), f"/resource:{work / 'release.txt'},YHCPowerOS.PortableRelease",
                        f"/resource:{ICON},YHCPowerOS.OfficialIcon", f"/win32icon:{ICON}",
                        *([f"/win32manifest:{HERE / 'StandardPortableDesktop.manifest'}"] if windows else []),
                        f"/out:{output}", *(str(HERE / name) for name in SOURCES), str(work / "AssemblyInfo.cs")], check=True)


def starter(compiler: str, output: Path) -> None:
    """小安装程序不随版本变化。id.txt 由源码算出：没有变时，各网站继续用已经签过名的那一份。"""
    output.mkdir()
    with tempfile.TemporaryDirectory() as work:
        room = Path(work) / "site.txt"
        room.write_bytes(b"YHC-STARTER".ljust(STARTER_ROOM))
        windows = Path(compiler).name.lower() == "csc.exe"
        subprocess.run([compiler, "/nologo", "/codepage:65001", "/target:winexe", "/optimize+", *([] if windows else ["/sdk:4.8-api"]),
                        *(f"/reference:{name}" for name in ("System.IO.Compression.dll", "System.IO.Compression.FileSystem.dll", "System.Windows.Forms.dll", "System.Drawing.dll", "System.Web.Extensions.dll")),
                        f"/resource:{room},YHCPowerOS.Starter", f"/win32icon:{ICON}",
                        *([f"/win32manifest:{HERE / 'StandardPortableDesktop.manifest'}"] if windows else []),
                        f"/out:{output / 'starter.exe'}", str(HERE / STARTER)], check=True)
    (output / "id.txt").write_text(sha256((HERE / STARTER).read_bytes() + ICON.read_bytes()).hexdigest(), encoding="utf-8")


def place(source: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    if source.stat().st_size <= PART:
        shutil.copyfile(source, target)
        return
    with open(source, "rb") as file:
        for index, block in enumerate(iter(lambda: file.read(PART), b"")):
            target.with_name(f"{target.name}.part{index:02d}").write_bytes(block)


def component(source: Path, note: Path, output: Path) -> None:
    """程序只带一行说明：校验值和大小。"""
    with open(source, "rb") as file:
        note.write_text(f"{file_digest(file, 'sha256').hexdigest()}\t{source.stat().st_size}\n", encoding="utf-8", newline="")
    place(source, output / "components" / source.name)


def build(program: Path, resources: Path, compiler: str, output: Path) -> None:
    version = json.loads((REPO / "package.json").read_text(encoding="utf-8"))["version"]
    reader = resources / f"{READER}.zip"
    component(reader, resources / f"{READER}.txt", output)
    files = {"YHCPowerOS.exe": program, **{f"resources/{path.relative_to(resources).as_posix()}": path for path in resources.rglob("*") if path.is_file() and path != reader}}
    found = [name for name in files if any(part.startswith(PRIVATE) for part in name.lower().split("/")[1:-1])]
    if found:
        raise SystemExit("通用程序里不能带有基础数据：" + "、".join(found[:5]))
    lines = []
    for name, source in sorted(files.items()):
        with open(source, "rb") as file:
            lines.append(f"{file_digest(file, 'sha256').hexdigest()}\t{source.stat().st_size}\t{name}\r\n")
        place(source, output / "program" / name)
    manifest = "".join(lines).encode()
    (output / "manifest.txt").write_bytes(manifest)
    installer(compiler, version, manifest, output / "installer.exe")
    starter(compiler, output / "starter")
    shutil.copyfile(ICON, output / "icon.ico")
    shutil.copyfile(HERE / "站点安装前阅读.txt", output / "readme.txt")


if __name__ == "__main__":
    if len(sys.argv) != 5 or Path(sys.argv[4]).exists():
        raise SystemExit(__doc__)
    build(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], Path(sys.argv[4]))
