"""算出从最近几版桌面程序升级到新版的差异，用户升级时只下载差异（site_software_update.rs 合成新文件）。

    python desktop-patches.py <build-site-desktop.py 的输出> <空的输出文件夹>

在公开仓库的文件夹里运行，旧版本从 desktop-testing-kept 和 desktop-kept 两个分支取（还没有时从 desktop-testing 和 desktop），YHC_REMOTE 默认 origin。需要 git 和 bsdiff4。
这一步用到别人写的程序，所以和签名分开，接触不到密钥。

输出：index.json 和以校验值命名的差异文件。比较的都是没有签名的通用程序。各网站给软件签名后，桌面端先把自己的软件还原成
通用程序，合成新的通用程序，再放上网站给的签名（desktop_package.py 的 seal）；每一步都核对校验值，对不上就下载整个文件。

差异文件：YHCP 1，三段压缩后的长度（各 8 字节），然后三段 deflate：
控制（每列都是 4 字节整数：相加的长度、照抄的长度、旧文件位置的移动）、相加的内容、照抄的内容。整数都是低位在前。

small.json：从不同旧版本来的差异，内容大半相同。这里写明其余几个怎样从第一个得出（两边都先解开三段，再算差异），
传到 Gitee 的那一份只带第一个（site-publish.py 的 slim），服务器的更新助手把其余的和完整的程序补出来。
"""
from array import array
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import zlib

REMOTE = os.environ.get("YHC_REMOTE", "origin")
BRANCHES = ("desktop-testing", "desktop")
VERSIONS, STABLE = 6, 2  # 最近几版，和 site-publish.py 的 DESKTOP_KEPT 一样多：一天发布好几版时，网站可能还停在较早的一版。正式通道的最近几版总是算上，测试通道走得再快，正式用户也只下载差异
# 0.2.41 在正式服用了一段时间，0.2.47 发布时却从记录里清空了（当时满 3 次就清空）。还取得到时也比较
MISSED = ("2f5c7b99072d41096e44dd405900c3f566ec785d",)
SMALL = 256 * 1024  # 更小的文件直接整个下载
MAGIC = b"YHCP\x01\0\0\0"


def git(*arguments, check=True):
    result = subprocess.run(["git", *arguments], stdout=subprocess.PIPE, check=False)
    if result.returncode and check:
        raise SystemExit(f"git {arguments[0]} 没有成功")
    return b"" if result.returncode else result.stdout


def entries(manifest):
    return {name: sha for sha, _, name in (line.split("\t") for line in manifest.decode("utf-8").splitlines())}


def old_file(commit, name):
    """大文件在分支里分成几段。"""
    names = sorted(line for line in git("ls-tree", "-r", "--name-only", "-z", commit).decode("utf-8").split("\0")
                   if line == f"program/{name}" or line.startswith(f"program/{name}.part"))
    return b"".join(git("cat-file", "blob", f"{commit}:{path}") for path in names)


def new_file(folder, name):
    path = folder / "program" / name
    parts = [path] if path.is_file() else sorted(path.parent.glob(path.name + ".part[0-9][0-9]"))
    return b"".join(part.read_bytes() for part in parts)


def header(content):
    """签名会改动程序开头的两处：校验和、签名的位置和长度。返回它们原来的内容；不是 Windows 程序时为空。"""
    try:
        if content[:2] != b"MZ":
            return ""
        start = struct.unpack_from("<I", content, 60)[0]
        if content[start:start + 4] != b"PE\0\0":
            return ""
        optional = start + 24
        directory = optional + (128 if struct.unpack_from("<H", content, optional)[0] == 0x10B else 144)
        return (content[optional + 64:optional + 68] + content[directory:directory + 8]).hex()
    except struct.error:
        return ""


def pack(data):
    maker = zlib.compressobj(9, zlib.DEFLATED, -15)
    return maker.compress(data) + maker.flush()


def patch(old, new):
    import bsdiff4.core
    control, added, extra = bsdiff4.core.diff(old, new)
    signed = lambda value: -(value & ~(1 << 63)) if value >> 63 else value
    numbers = [signed(value) for value, in struct.iter_unpack("<Q", control)]
    columns = b"".join(struct.pack(f"<{len(numbers) // 3}i", *numbers[index::3]) for index in range(3))
    parts = [pack(part) for part in (columns, added, extra)]
    return MAGIC + struct.pack("<3Q", *map(len, parts)) + b"".join(parts)


def apply(old, data, size):
    """和桌面端相同的做法，用来核对刚算好的差异。"""
    lengths = struct.unpack_from("<3Q", data, 8)
    place, parts = 32, []
    for length in lengths:
        parts.append(zlib.decompress(data[place:place + length], -15))
        place += length
    numbers = array("i", parts[0])
    count, position, output, offsets = len(numbers) // 3, 0, bytearray(), [0, 0]
    for index in range(count):
        add, copy, move = numbers[index], numbers[count + index], numbers[2 * count + index]
        if add:
            width = (1 << (8 * add)) - 1
            mask = int.from_bytes(b"\x7f" * add, "little")
            a, b = int.from_bytes(old[position:position + add], "little"), int.from_bytes(parts[1][offsets[0]:offsets[0] + add], "little")
            output += ((((a & mask) + (b & mask)) ^ ((a ^ b) & (width ^ mask))) & width).to_bytes(add, "little")
        output += parts[2][offsets[1]:offsets[1] + copy]
        offsets[0] += add
        offsets[1] += copy
        position += add + move
    if len(output) != size:
        raise ValueError("差异文件不对")
    return bytes(output)


def parts(data):
    """差异文件解开后的三段，前面加上各段的长度。"""
    lengths, place, found = struct.unpack_from("<3Q", data, 8), 32, []
    for length in lengths:
        found.append(zlib.decompress(data[place:place + length], -15))
        place += length
    return struct.pack("<3Q", *map(len, found)) + b"".join(found)


def join(plain):
    lengths, place, found = struct.unpack_from("<3Q", plain), 24, []
    for length in lengths:
        found.append(pack(plain[place:place + length]))
        place += length
    return MAGIC + struct.pack("<3Q", *map(len, found)) + b"".join(found)


def derive(work):
    output, base, name = Path(work[0]), work[1], work[2]
    wanted = (output / name).read_bytes()
    old, new = parts((output / base).read_bytes()), parts(wanted)
    data = patch(old, new)
    if join(apply(old, data, len(new))) != wanted or len(data) > len(wanted) / 2:
        return None
    identity = sha256(data).hexdigest()
    (output / identity).write_bytes(data)
    return {"sha256": name, "from": base, "patch": identity, "sizeBytes": len(new)}


def describe(content):
    return {"sha256": sha256(content).hexdigest(), "sizeBytes": len(content)}


def make(work):
    commit, name, folder, output = work
    old, new = old_file(commit, name), new_file(Path(folder), name)
    data = patch(old, new)
    if apply(old, data, len(new)) != new:
        raise SystemExit(f"{name} 的差异合成后和新文件不同")
    if len(data) >= len(pack(new)) * 0.9:
        return None
    identity = sha256(data).hexdigest()
    (Path(output) / identity).write_bytes(data)
    return {"name": name, "sha256": identity, "packedBytes": len(data), "from": {**describe(old), "head": header(old)}, "to": {**describe(new), "head": header(new)}}


def chosen(found):
    """每个发布分支里的版本：{提交: (制作时间, 发布分支的提交)}。返回要比较的发布分支提交，同一版只算一次。"""
    newest = lambda versions, count: sorted(versions.items(), key=lambda item: item[1], reverse=True)[:count]
    every = {release: value for versions in found.values() for release, value in versions.items()}
    return [value[1] for value in dict([*newest(every, VERSIONS), *newest(found.get("desktop", {}), STABLE)]).values()]


def main(folder, output):
    folder, output = Path(folder).resolve(), Path(output).resolve()
    new, found = entries((folder / "manifest.txt").read_bytes()), {}
    for branch in BRANCHES:
        source = next((name for name in (branch + "-kept", branch) if git("ls-remote", REMOTE, f"refs/heads/{name}").strip()), None)
        if not source:
            continue
        found[branch] = {}
        git("fetch", "-q", "--force", f"--depth={VERSIONS}", REMOTE, f"refs/heads/{source}:refs/patches/{branch}")
        for commit in git("rev-list", f"refs/patches/{branch}").decode().split():
            value = git("cat-file", "blob", f"{commit}:latest.json", check=False)
            if value:
                value = json.loads(value)
                found[branch][value["release"]] = (value["builtAt"], commit)
    for commit in MISSED:
        git("fetch", "-q", "--depth=1", REMOTE, commit, check=False)
        value = git("cat-file", "blob", f"{commit}:latest.json", check=False)
        if value:
            value = json.loads(value)
            found.setdefault("desktop", {}).setdefault(value["release"], (value["builtAt"], commit))
    work, seen = [], set()
    for commit in chosen(found):
        for name, sha in entries(git("cat-file", "blob", f"{commit}:manifest.txt")).items():
            if name not in new or new[name] == sha or (name, sha) in seen or len(new_file(folder, name)) < SMALL:
                continue
            seen.add((name, sha))
            work.append((commit, name, str(folder), str(output)))
    output.mkdir(parents=True)
    with ProcessPoolExecutor(min(3, os.cpu_count() or 1)) as pool:  # 每个约用 800 MB 内存
        found = [row for row in pool.map(make, work) if row]
        base, others = {}, []
        for row in found:
            if row["packedBytes"] >= SMALL and base.setdefault(row["name"], row["sha256"]) != row["sha256"]:
                others.append((str(output), base[row["name"]], row["sha256"]))
        small = [row for row in pool.map(derive, others) if row]
    (output / "small.json").write_text(json.dumps({"format": 1, "patches": small}, indent=1), encoding="utf-8")
    (output / "index.json").write_text(json.dumps({"format": 1, "patches": found}, indent=1), encoding="utf-8")
    for row in found:
        print(f"{row['name']} {row['from']['sha256'][:12]}：{row['packedBytes'] / 1e6:.2f} MB")
    for row in small:
        print(f"{row['sha256'][:12]} 由 {row['from'][:12]} 得出：{(output / row['patch']).stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    if len(sys.argv) != 3 or Path(sys.argv[2]).exists():
        raise SystemExit(__doc__)
    main(sys.argv[1], sys.argv[2])
