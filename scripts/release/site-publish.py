"""给做好的网站程序和通用桌面程序签名，放进公开仓库的发布分支。服务器上的更新助手（deploy/site/updater.py）从这些分支取。

    site-publish.py testing <site-build.sh 的输出> <更新说明.txt> [运行环境镜像 runtime.tar.gz]
    site-publish.py desktop <build-site-desktop.py 的输出> <源码提交号>
    site-publish.py stable [版本号]
    site-publish.py desktop-stable [版本号]
    site-publish.py both-stable <版本号> <网站程序的源码提交号> <桌面程序的源码提交号>

在公开仓库的文件夹里运行。签名私钥从环境变量 SITE_SIGNING_KEY 读取（PEM，或电脑上的发布工具生成的 XML），
YHC_REMOTE 是要推送的仓库，默认 origin。YHC_HOLD=1 时先不推送，提交放在 refs/publish/ 下，由 desktop-release.sh 推送。需要 git、openssl 和 cryptography。

分支：site-testing 和 site 是做好的程序，latest.json 写明版本并签名；site-testing-info 和 site-info 只有这份发布信息、文件清单和版本所在的提交；site-runtime 是运行环境；site-speed 是测速用的 1 MB 文件。
desktop-testing 和 desktop 是通用桌面程序，也各有一个 -info；另有一个 -small，去掉了能由上一版和差异文件合成的大文件，
签名和文件清单同完整的一样。服务器先取它，合成后逐个核对，对不上就取完整的。
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from xml.etree import ElementTree

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

REMOTE = os.environ.get("YHC_REMOTE", "origin")
BRANCH = {"testing": "site-testing", "stable": "site"}
DESKTOP = {"testing": "desktop-testing", "stable": "desktop"}
DESKTOP_KEPT = 6  # 桌面程序大，少留几次，而且只留在 GitHub 的 -kept 分支：Gitee 一个仓库最多 1 GB，那边只放最新的一版。“发布到正式服”从这里找测试服正在用的那一版
PART = 40 * 1024 * 1024  # Gitee 每个文件最多 50 MB
KEPT = 30  # 发布分支保留最近这么多次记录，再多就去掉最旧的，仓库不会越来越大
AUTHOR = {"GIT_AUTHOR_NAME": "YHCPower", "GIT_AUTHOR_EMAIL": "369936909+YHCPower123@users.noreply.github.com",
          "GIT_COMMITTER_NAME": "YHCPower", "GIT_COMMITTER_EMAIL": "369936909+YHCPower123@users.noreply.github.com"}


def git(*arguments, **options):
    result = subprocess.run(["git", "-c", "core.autocrlf=false", *arguments], stdout=subprocess.PIPE, env={**os.environ, **AUTHOR, **options.pop("env", {})}, **options)
    if result.returncode:
        raise SystemExit(f"git {arguments[0]} 没有成功")
    return result.stdout


def signing_key():
    text = os.environ.get("SITE_SIGNING_KEY", "").strip().lstrip("\ufeff")
    if not text:
        raise SystemExit("还没有放入签名密钥：仓库 Settings → Secrets and variables → Actions → SITE_SIGNING_KEY")
    if not text.startswith("<"):
        return serialization.load_pem_private_key(text.encode(), None)
    part = {node.tag: int.from_bytes(base64.b64decode(node.text), "big") for node in ElementTree.fromstring(text)}
    public = rsa.RSAPublicNumbers(part["Exponent"], part["Modulus"])
    return rsa.RSAPrivateNumbers(part["P"], part["Q"], part["D"], part["DP"], part["DQ"], part["InverseQ"], public).private_key()


def sha256(path):
    with open(path, "rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def moment():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


class Branch:
    """仓库里的一个发布分支，现在的内容和新的提交。"""

    def __init__(self, name, history=KEPT + 1):
        self.name, self.ref = name, f"refs/remotes/{REMOTE}/{name}"
        self.old = None
        if git("ls-remote", REMOTE, f"refs/heads/{name}").strip():
            git("fetch", "-q", "--force", f"--depth={history}", REMOTE, f"refs/heads/{name}:{self.ref}")
            self.old = git("rev-parse", self.ref).decode().strip()

    def read(self, name):
        if not self.old:
            return None
        result = subprocess.run(["git", "cat-file", "blob", f"{self.old}:{name}"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        return result.stdout if result.returncode == 0 else None

    def push(self, folder, message, fresh=False):
        """把文件夹里的全部内容作为一次提交推上去。"""
        with tempfile.TemporaryDirectory() as scratch:
            place = {"GIT_INDEX_FILE": scratch + "/index", "GIT_WORK_TREE": str(folder)}
            place["GIT_DIR"] = os.path.abspath(git("rev-parse", "--absolute-git-dir").decode().strip())
            # 按原样存放，不受 .gitattributes 和 .gitignore 影响
            git("-c", "core.attributesFile=/dev/null", "add", "--all", "--force", ".", env=place, cwd=folder)
            tree = git("write-tree", env=place, cwd=folder).decode().strip()
        if self.name in DESKTOP.values():  # 以前几版另外记在 -kept，发布分支只有这一版，和 GitHub、Gitee 上的提交号都相同
            history(self.name).push(folder, message)
            fresh = True
        kept = DESKTOP_KEPT if self.name.endswith("-kept") else KEPT
        before = [] if fresh or not self.old else git("rev-list", "--first-parent", self.old).decode().split()
        parent, rewritten = before[0] if before else None, len(before) >= kept
        if rewritten:  # 去掉最旧的，其余的内容、说明和时间照原样重新连起来。以前整个清空，刚试过的版本就找不到了
            parent = None
            for old in reversed(before[:kept - 1]):
                source, when, title = git("show", "-s", "--format=%T%n%cI%n%s", old).decode().rstrip("\n").split("\n", 2)
                parent = git("commit-tree", source, *(["-p", parent] if parent else []), "-m", title,
                             env={"GIT_AUTHOR_DATE": when, "GIT_COMMITTER_DATE": when}).decode().strip()
        commit = git("commit-tree", tree, *(["-p", parent] if parent else []), "-m", message).decode().strip()
        if os.environ.get("YHC_HOLD"):
            git("update-ref", f"refs/publish/{self.name}", commit)
        else:
            git("push", "-q", *(["--force"] if self.old and (rewritten or not parent) else []), REMOTE, f"{commit}:refs/heads/{self.name}")
        print(f"{self.name}: {commit[:7]} {message}")
        return commit


def history(name):
    """发布分支以前的几版。桌面程序的记在 GitHub 的 -kept 分支，不传到 Gitee；还没有这个分支时在发布分支里。"""
    if name not in DESKTOP.values():
        return Branch(name)
    kept = Branch(name + "-kept")
    if not kept.old:
        kept.old = Branch(name).old
    return kept


def slim(folder, target):
    """把能由差异合成的文件去掉，其余照搬。没有 small.json 的旧版本返回 False。"""
    patches = folder / "patches"
    if not (patches / "small.json").is_file():
        return False
    left = {f"patches/{row['sha256']}" for row in json.loads((patches / "small.json").read_text(encoding="utf-8"))["patches"]}
    for name in {row["name"] for row in json.loads((patches / "index.json").read_text(encoding="utf-8"))["patches"]}:
        path = folder / "program" / name
        left.update(part.relative_to(folder).as_posix() for part in (path, *path.parent.glob(path.name + ".part[0-9][0-9]")))
    shutil.copytree(folder, target, dirs_exist_ok=True, copy_function=os.link,
                    ignore=lambda place, names: [name for name in names if (Path(place) / name).relative_to(folder).as_posix() in left])
    return True


def publish(branch, folder, value, key):
    text = json.dumps(value, ensure_ascii=False, indent=1).encode() + b"\n"
    (folder / "latest.json").write_bytes(text)
    (folder / "latest.json.sig").write_bytes(key.sign(text, padding.PKCS1v15(), hashes.SHA256()))
    title = f"{value['version']} {value['release']}"
    commit, small = branch.push(folder, title), None
    if branch.name in DESKTOP.values():
        with tempfile.TemporaryDirectory(dir=folder.parent) as place:
            if slim(folder, Path(place)):
                small = Branch(branch.name + "-small", 1).push(Path(place), title, fresh=True)
    # 服务器检查新版本时只取这一份，不用下载整个版本
    with tempfile.TemporaryDirectory() as info:
        for name in ("latest.json", "latest.json.sig", "SHA256SUMS"):  # 有文件清单，更新前就能看到要换哪些文件
            (Path(info) / name).write_bytes((folder / name).read_bytes())
        (Path(info) / "commit").write_text(commit + "\n")
        if small:
            (Path(info) / "small").write_text(small + "\n")
        Branch(branch.name + "-info", 1).push(info, title, fresh=True)


def signed(branch, key):
    """分支里现在的发布信息，只相信自己签过的。"""
    text, signature = branch.read("latest.json"), branch.read("latest.json.sig")
    if not text or not signature:
        return None
    try:
        key.public_key().verify(signature, text, padding.PKCS1v15(), hashes.SHA256())
    except InvalidSignature:
        return None
    return json.loads(text)


def runtime(identity, image, current):
    """运行环境没有变时用已经发布过的那一份。变了就换上新的，正式版还在用的那一份留着。"""
    for value in current:
        if value and value["runtime"]["id"] == identity:
            return value["runtime"]
    if not image:
        raise SystemExit(f"运行环境 {identity} 还没有发布过，需要先制作")
    branch = Branch("site-runtime", 1)
    with tempfile.TemporaryDirectory() as folder:
        folder = Path(folder)
        for value in current:
            for part in value["runtime"]["parts"] if value else ():
                (folder / part["file"]).write_bytes(branch.read(part["file"]))
        parts = []
        with open(image, "rb") as file:
            while block := file.read(PART):
                name = f"runtime-{identity}.{len(parts):02d}"
                (folder / name).write_bytes(block)
                parts.append({"file": name, "sha256": hashlib.sha256(block).hexdigest()})
        branch.push(folder, f"运行环境 {identity}", fresh=True)
    return {"id": identity, "parts": parts}


def list_files(folder):
    names = sorted(path.relative_to(folder).as_posix() for path in folder.rglob("*") if path.is_file())
    (folder / "SHA256SUMS").write_text("".join(f"{sha256(folder / name)}  ./{name}\n" for name in names if name != "SHA256SUMS"), encoding="utf-8")


def testing(folder, notes, image=None):
    key, branch = signing_key(), Branch(BRANCH["testing"])
    folder = Path(folder).resolve()
    if any(path.is_symlink() for path in folder.rglob("*")):
        raise SystemExit("不能带有链接")
    (folder / "release/release-key.pub").write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
    manifest = json.loads((folder / "release/manifest.json").read_text())
    identity = (folder / "RUNTIME").read_text().strip()
    if not re.fullmatch(r"[0-9a-f]{12}", identity):
        raise SystemExit("运行环境编号不对")
    list_files(folder)
    if not Branch("site-speed", 1).old:
        with tempfile.TemporaryDirectory() as speed:
            (Path(speed) / "speed.bin").write_bytes(os.urandom(1 << 20))
            Branch("site-speed", 1).push(speed, "测速用的文件")
    used = runtime(identity, image, (signed(branch, key), signed(Branch(BRANCH["stable"]), key)))
    lines = [line.strip()[:300] for line in Path(notes).read_text(encoding="utf-8").splitlines() if line.strip()][:30]
    publish(branch, folder, {"format": 2, "product": "yhcpoweros-site", "channel": "testing", "version": manifest["applicationVersion"],
                             "release": (folder / "RELEASE").read_text().strip(), "builtAt": manifest["builtAt"], "publishedAt": moment(), "notes": lines,
                             "files": sha256(folder / "SHA256SUMS"), "runtime": used}, key)


def desktop(folder, release):
    """通用桌面程序。版本号从安装程序核对用的同一处来：package.json。"""
    key, folder = signing_key(), Path(folder).resolve()
    if any(path.is_symlink() for path in folder.rglob("*")) or not (folder / "installer.exe").is_file():
        raise SystemExit("桌面程序的文件夹不对")
    size = sum(path.stat().st_size for path in folder.rglob("*") if path.is_file())
    list_files(folder)
    now = moment()
    publish(Branch(DESKTOP["testing"]), folder, {
        "format": 1, "product": "yhcpoweros-desktop", "channel": "testing", "version": json.loads(Path("package.json").read_text(encoding="utf-8"))["version"],
        "release": release, "builtAt": now, "publishedAt": now, "sizeBytes": size, "files": sha256(folder / "SHA256SUMS")}, key)


def tested(names, key, version=None, release=None):
    """测试服发布过的一版。写明版本号时，从发布分支的记录里取那一版，测试服可以已经是更新的版本。"""
    source = Branch(names["testing"])
    value = signed(source, key)
    if version:
        source = history(names["testing"])
        for source.old in git("rev-list", source.old).decode().split() if source.old else ():
            value = signed(source, key)
            if value and value["version"] == version and release in (None, value["release"]):
                break
        else:
            raise SystemExit(f"测试服的发布记录里没有 {version}{f'（{release}）' if release else ''}")
    if not value:
        raise SystemExit("还没有发布到测试服")
    return source, value


def promote(names, key, source, value):
    """测试服验收过的同一份内容，只重新签发布信息。"""
    with tempfile.TemporaryDirectory() as folder:
        archive = subprocess.Popen(["git", "archive", source.old], stdout=subprocess.PIPE)
        subprocess.run(["tar", "-x", "-C", folder], stdin=archive.stdout, check=True)
        if archive.wait():
            raise SystemExit("取不出测试服的版本")
        if sha256(folder + "/SHA256SUMS") != value["files"]:
            raise SystemExit("测试服的版本和签名对不上")
        publish(Branch(names["stable"]), Path(folder), {**value, "channel": "stable", "publishedAt": moment()}, key)


def both(version, site, desktop):
    """总后台“发布到正式服”：测试服正在用的那一版，网站和桌面程序一起。两样都找到了才开始，桌面程序在前。
    网站最后换：中途停下时，正式服看不到缺了桌面程序的新版本，再发布一次就会接着做完。"""
    key, ready = signing_key(), []
    for names, release in ((DESKTOP, desktop), (BRANCH, site)):
        source, value = tested(names, key, version, release)
        now = signed(Branch(names["stable"], 1), key)
        if now and now["builtAt"] > value["builtAt"]:
            raise SystemExit(f"正式服已经有更新的版本 {now['version']}（{now['release']}）")
        if not now or now["release"] != release:
            ready.append((names, source, value))
    for names, source, value in ready:
        promote(names, key, source, value)


if __name__ == "__main__":
    if sys.argv[1:2] == ["testing"] and len(sys.argv) in (4, 5):
        testing(*sys.argv[2:])
    elif sys.argv[1:2] == ["desktop"] and len(sys.argv) == 4:
        desktop(*sys.argv[2:])
    elif sys.argv[1:2] == ["stable"] and len(sys.argv) in (2, 3):
        promote(BRANCH, key := signing_key(), *tested(BRANCH, key, *sys.argv[2:]))
    elif sys.argv[1:2] == ["desktop-stable"] and len(sys.argv) in (2, 3):
        promote(DESKTOP, key := signing_key(), *tested(DESKTOP, key, *sys.argv[2:]))
    elif sys.argv[1:2] == ["both-stable"] and len(sys.argv) == 5:
        both(*sys.argv[2:])
    else:
        sys.exit(__doc__)
