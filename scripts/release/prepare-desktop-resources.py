"""把桌面端运行需要的文件放好：官方 Python 运行环境、测算代码、测算内核、现货分析。只用公开的来源和仓库里的代码。

用法：python prepare-desktop-resources.py <Python 压缩包> <编译好的 coupled_kernel.dll> <空的输出文件夹>
输出文件夹先给编译用（apps/desktop/src-tauri/resources），再原样放进安装包。版本和文件清单在 desktop-runtimes.json。
"""
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import sys
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
ENGINE = REPO / "apps/desktop/load-engine"
# 桌面端的 spot_worker.py 比服务器多一个项目电价预览，所以先找桌面端自己的。
SPOT = (REPO / "apps/desktop/spot-price", REPO / "services/platform-api/src/yhcpower_platform/catalog_runtime")


def digest(data: bytes) -> str:
    return sha256(data).hexdigest()


def write(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


def kernel_source() -> str:
    """和 web-kernel/build.mjs 的算法相同：桌面端和网页端的内核来自同一份代码时，两边的校验值相同。"""
    folder = ENGINE / "native/coupled-kernel"
    names = re.search(r"const names=\['Cargo.toml','Cargo.lock',\.\.\.\[([^\]]+)\]", (ENGINE / "native/web-kernel/build.mjs").read_text(encoding="utf-8")).group(1)
    files = ["Cargo.toml", "Cargo.lock", *(f"src/{name}.rs" for name in re.findall(r"\w+", names))]
    return digest(json.dumps([{"name": name, "sha256": digest((folder / name).read_bytes())} for name in files], separators=(",", ":")).encode())


def prepare(archive: Path, kernel: Path, output: Path) -> None:
    plan = json.loads((HERE / "desktop-runtimes.json").read_text(encoding="utf-8"))
    if digest(archive.read_bytes()) != plan["python"]["zipSha256"]:
        raise SystemExit("Python 压缩包和登记的不一致")
    runtime, engine, spot = output / "load-runtime", output / "load-engine/yhc_load", output / "spot-price"
    runtime.mkdir(parents=True)
    with ZipFile(archive) as package:
        package.extractall(runtime)
    if digest((runtime / "python.exe").read_bytes()) != plan["python"]["executableSha256"]:
        raise SystemExit("Python 程序和登记的不一致")
    (runtime / "python313._pth").write_bytes(b"python313.zip\n.\n../load-engine\n")
    write(runtime / "manifest.json", plan["python"])

    data = kernel.read_bytes()
    compiled = {**plan["kernel"], "sizeBytes": len(data), "sha256": digest(data), "sourceIdentity": kernel_source()}
    (runtime / compiled["file"]).write_bytes(data)
    write(runtime / "coupled-kernel.json", compiled)

    shutil.copytree(ENGINE / "yhc_load", engine, ignore=lambda folder, names: [name for name in names if not (name.endswith(".py") or (Path(folder) / name).is_dir()) or name == "__pycache__"])

    def described(folder: Path, names: list[str]) -> list[dict]:
        return [{"name": name, "sizeBytes": len(content), "sha256": digest(content)} for name in names for content in [(folder / name).read_bytes()]]

    for name, value in plan["calculations"].items():
        # 主测算清单的文件名相对 yhc_load，其他清单相对各自的计算包。
        folder = engine if name == "formal-runtime" else engine / value["module"].removeprefix("yhc_load.")
        value = {**value, **{key: described(folder, value[key]) for key in ("files", "dependencies") if key in value}}
        if name == "formal-runtime":
            value["compiledKernel"] = compiled
        write(runtime / name / "manifest.json", value)

    spot.mkdir()
    for name in plan["spotPrice"]["files"]:
        shutil.copyfile(next(folder / name for folder in SPOT if (folder / name).is_file()), spot / name)
    write(spot / "manifest.json", {**plan["spotPrice"], "files": {name: digest((spot / name).read_bytes()) for name in plan["spotPrice"]["files"]},
                                   "runtimeFiles": {name: digest((runtime / name).read_bytes()) for name in plan["spotPrice"]["runtimeFiles"]}})


if __name__ == "__main__":
    if len(sys.argv) != 4 or Path(sys.argv[3]).exists():
        raise SystemExit(__doc__)
    prepare(*map(Path, sys.argv[1:]))
