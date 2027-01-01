#!/usr/bin/env python3
"""更新助手：在服务器上单独运行（系统服务 yhc-updater），替总后台「系统更新」页面下载、核对和安装新版本。

新版本来自固定的两个公开仓库（GitHub 和 Gitee），用 git 取，只下载有变化的文件。先比较两条线路的速度，走快的那条，不通就换另一条。
网站程序没有控制服务器的权限，只能在 data/updater/requests 里留一张申请；能装什么由签名决定，不由申请决定。
只用服务器自带的 python3、openssl 和 git，没有 git 时自动安装。

    updater.py run        由系统服务运行
    updater.py install    第一次安装时由 install.sh 运行：下载并核对最新版本，放在 updater/work/unpacked
    updater.py selftest   更换助手自己以前先试运行

/srv/yhcpower/updater        release-key.pub（签名公钥）、route.json（选用的线路）、keep（旧版本留几个）、config.json（可以没有；lines 可改仓库地址）
/srv/yhcpower/data/updater   status.json 由助手写、网站只读；requests/ 由总后台写

仓库里的分支：site-testing（测试服）和 site（正式服）是做好的程序，latest.json 写明版本并签名；
site-testing-info 和 site-info 只有这份发布信息和文件清单，检查新版本时只取它，几十 KB；site-runtime 是运行环境，很少变化；site-speed 是测速用的 1 MB 文件。
desktop-testing 和 desktop 是通用的桌面程序，同样各有一个 -info 分支；-small 分支只有和前几版的差异，由服务器上的旧版本合成完整的程序，合成不了时才取完整的。总后台「多端生成管理」要用时才下载，放进 data/updater/desktop，由网站程序加上本站的网址、名称和 LOGO 做成安装包。
"""
import hashlib
import json
import os
import re
import select
import shutil
import signal
import stat
import struct
import subprocess
import sys
import threading
import time
import zlib

ROOT = os.environ.get("YHC_ROOT", "/srv/yhcpower")
HOME = ROOT + "/updater"
SHARED = ROOT + "/data/updater"
WORK = HOME + "/work"
PRODUCT = "yhcpoweros-site"
LINES = {"gitee": "https://gitee.com/yhcpower/YHCPowerOS.git", "github": "https://github.com/YHCPower123/YHCPowerOS.git"}
NAMES = {"gitee": "Gitee", "github": "GitHub"}
BRANCH = {"testing": "site-testing", "stable": "site"}
DESKTOP = {"testing": "desktop-testing", "stable": "desktop"}
DESKTOP_PRODUCT = "yhcpoweros-desktop"
DESKTOP_PART = 40 * 1024 * 1024  # 大文件每段这么大（build-site-desktop.py）
SPEED_KEPT = 1800
CHECK_EVERY = 3600
DESKTOP_EVERY = 600  # 桌面程序比网站晚做好约半小时，所以查得勤一些；没有新版本时只问一下编号
LOOK = 12  # 秒。连接、测速各最多等这么久，两条线路同时进行
RETRIES = (10, 30, 60)  # 秒。桌面程序下载断了，隔这么久再接着下载；中间有进展就重新算
STALLED = 45  # 秒。下载时这么久没有任何进展就换线路
POLL = 2
KEEP, MEASURE_EVERY = 5, 600  # 没有设定时留几个旧版本；多久看一次硬盘占用
ROOM = 2 * 1024 ** 3  # 更新时至少要有这么多剩余空间
FILES_SHOWN = 300  # 页面上最多列出这么多个文件名
HEX64 = re.compile(r"[0-9a-f]{64}\Z")
RELEASE = re.compile(r"[0-9a-f]{7,40}\Z")
VERSION = re.compile(r"[0-9]{1,4}(\.[0-9]{1,4}){2}\Z")
MOMENT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z\Z")
PART = re.compile(r"runtime-[0-9a-f]{12}\.[0-9]{2}\Z")
COMMIT = re.compile(r"[0-9a-f]{40}([0-9a-f]{24})?\Z")
# site.sh 的输出对应页面上的哪一步
STEPS = (("装入新版本", "BACKUP"), ("已备份数据库", "SWITCH"), ("旧版本已停", "CHECK"), ("新版本检查没有通过", "RESTORE"))


def environment():
    try:
        with open(ROOT + "/site.env", encoding="utf-8") as file:
            return dict(line.strip().split("=", 1) for line in file if "=" in line and not line.startswith("#")).get("YHC_ENVIRONMENT", "").strip("'\"")
    except OSError:
        return ""


class Refused(Exception):
    """说给总后台看的原因。"""


def now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def write(path, text, mode):
    temporary = path + ".new"
    with open(temporary, "w", encoding="utf-8") as file:
        file.write(text)
        file.flush()
        os.fsync(file.fileno())
    os.chmod(temporary, mode)
    os.replace(temporary, path)


def load(path, otherwise):
    try:
        with open(path, encoding="utf-8") as file:
            return json.load(file)
    except (OSError, ValueError):
        return otherwise


class Unreachable(Exception):
    """这条线路现在走不通，可以换另一条。"""


class Stopped(Exception):
    """有人在总后台点了“停止”。"""


def git(*arguments, folder=None, tree=None, limit=60, progress=None, stopped=None):
    """不读服务器上别的 git 设置，不询问密码；15 秒内几乎没有数据就放弃，好换另一条线路。"""
    environment = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": HOME, "LC_ALL": "C", "GIT_TERMINAL_PROMPT": "0", "GIT_CONFIG_NOSYSTEM": "1",
                   "GIT_CONFIG_GLOBAL": "/dev/null"}
    environment.update({key: value for key, value in os.environ.items() if key.lower() in ("https_proxy", "no_proxy", "git_ssl_cainfo")})
    command = ["git", "-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "http.lowSpeedLimit=5000", "-c", "http.lowSpeedTime=15",
               "-c", "core.autocrlf=false", "-c", "core.hooksPath=/dev/null", "-c", "gc.auto=0"]
    if folder:
        command += ["--git-dir", folder]
    if tree:
        command += ["--work-tree", tree]
    process = subprocess.Popen(command + list(arguments), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environment,
                               cwd=tree or HOME, start_new_session=True)

    def stop():
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    timer = threading.Timer(limit, stop)
    timer.start()
    try:
        tail = b""
        if progress:
            quiet = time.time()
            while True:
                if not select.select([process.stderr], [], [], 1)[0]:
                    if stopped and stopped():
                        stop()
                        raise Stopped
                    if time.time() - quiet > STALLED:
                        stop()
                    continue
                quiet = time.time()
                piece = os.read(process.stderr.fileno(), 4096)
                if not piece:
                    break
                tail = (tail + piece)[-4096:]
                found = re.findall(rb"Receiving objects:\s+(\d+)%", tail)
                if found:
                    size = re.findall(rb"\), ([0-9.]+ [KMG]?i?B)", tail)
                    progress(int(found[-1]), size[-1].decode() if size else None)
                if stopped and stopped():
                    stop()
                    raise Stopped
        output = process.communicate()[0]
    except Stopped:
        process.communicate()
        raise
    finally:
        timer.cancel()
    if process.returncode:
        raise Unreachable(" ".join(arguments[:1]))
    return output


def ensure_git():
    if shutil.which("git"):
        return True
    for command in (["apt-get", "install", "-y", "git"], ["dnf", "install", "-y", "git"], ["yum", "install", "-y", "git"]):
        if shutil.which(command[0]):
            environment = {**os.environ, "DEBIAN_FRONTEND": "noninteractive"}
            try:
                if command[0] == "apt-get":
                    subprocess.run(["apt-get", "update"], env=environment, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=300)
                subprocess.run(command, env=environment, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=600)
            except (OSError, subprocess.TimeoutExpired):
                pass
            break
    return bool(shutil.which("git"))


def signed(data, signature):
    """RSA + SHA-256。用服务器自带的 openssl 核对，不依赖网站程序。"""
    paths = [WORK + "/latest.json", WORK + "/latest.json.sig"]
    for path, content in zip(paths, (data, signature)):
        with open(path, "wb") as file:
            file.write(content)
    result = subprocess.run(["openssl", "dgst", "-sha256", "-verify", HOME + "/release-key.pub", "-signature", paths[1], paths[0]],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return result.returncode == 0


def descriptor(data, channel):
    """签名对了还要看内容：是不是给这类服务器的，写法对不对。"""
    try:
        value = json.loads(data.decode("utf-8"))
        runtime = value["runtime"]
        good = (value["format"] == 2 and value["product"] == PRODUCT and VERSION.match(value["version"]) and RELEASE.match(value["release"])
                and MOMENT.match(value["builtAt"]) and MOMENT.match(value["publishedAt"]) and HEX64.match(value["files"])
                and isinstance(value["notes"], list) and len(value["notes"]) <= 30 and all(isinstance(line, str) and len(line) <= 300 for line in value["notes"])
                and re.match(r"[0-9a-f]{12}\Z", runtime["id"]) and 0 < len(runtime["parts"]) <= 20
                and all(PART.match(part["file"]) and HEX64.match(part["sha256"]) for part in runtime["parts"]))
    except (KeyError, TypeError, ValueError):
        good = False
    if not good:
        raise Refused("发布信息不正常，没有采用")
    if value["channel"] != channel:
        raise Refused("这个版本不是发给这台服务器的，没有采用")
    return value


def desktop_descriptor(data, channel):
    try:
        value = json.loads(data.decode("utf-8"))
        good = (value["format"] == 1 and value["product"] == DESKTOP_PRODUCT and value["channel"] == channel and VERSION.match(value["version"])
                and RELEASE.match(value["release"]) and MOMENT.match(value["builtAt"]) and MOMENT.match(value["publishedAt"]) and HEX64.match(value["files"])
                and type(value["sizeBytes"]) is int and 0 < value["sizeBytes"] < 2 ** 30)
    except (KeyError, TypeError, ValueError):
        good = False
    if not good:
        raise Refused("桌面程序的发布信息不正常，没有采用")
    return value


def digest(path):
    value = hashlib.sha256()
    with open(path, "rb") as file:
        for block in iter(lambda: file.read(1 << 20), b""):
            value.update(block)
    return value.hexdigest()


def contents(folder, commit):
    """一个版本里的全部文件。只接受普通文件：链接可以指到别处，不要。"""
    names = []
    for line in git("ls-tree", "-r", "-z", commit, folder=folder).split(b"\0")[:-1]:
        head, name = line.split(b"\t", 1)
        if head.split()[0] not in (b"100644", b"100755"):
            raise Refused("更新里有不正常的文件，没有采用")
        names.append(name.decode("utf-8"))
    return names


def sums(text):
    """SHA256SUMS 里的文件和指纹。"""
    listed = {}
    for line in text.splitlines():
        value, name = line.split("  ", 1)
        listed[name[2:] if name.startswith("./") else name] = value
    return listed


def blocks(data):
    """差异文件解开后的三段（desktop-patches.py）。"""
    if data[:8] != b"YHCP\x01\0\0\0":
        raise ValueError("patch")
    place, found = 32, []
    for length in struct.unpack_from("<3Q", data, 8):
        found.append(zlib.decompress(data[place:place + length], -15))
        place += length
    return found


def combined(old, data):
    """旧文件加上差异，得出新文件。结果由调用的地方核对。"""
    control, added, extra = blocks(data)
    count, position, taken, copied, output = len(control) // 12, 0, 0, 0, bytearray()
    numbers = struct.unpack("<%di" % (3 * count), control)
    for index in range(count):
        add, copy, move = numbers[index], numbers[count + index], numbers[2 * count + index]
        if min(add, copy, position) < 0 or position + add > len(old):
            raise ValueError("patch")
        for at in range(0, add, 1 << 20):  # 每个字节各自相加，不进位；分段做，少占内存
            size = min(1 << 20, add - at)
            low, high = (int.from_bytes(byte * size, "little") for byte in (b"\x7f", b"\x80"))
            a, b = (int.from_bytes(text[start + at:start + at + size], "little") for text, start in ((old, position), (added, taken)))
            output += (((a & low) + (b & low)) ^ ((a ^ b) & high)).to_bytes(size, "little")
        output += extra[copied:copied + copy]
        taken, copied, position = taken + add, copied + copy, position + add + move
    return bytes(output)


def whole(folder, name):
    """程序里的一个文件；大文件分成了几段。"""
    place, base = os.path.split(folder + "/program/" + name)
    names = sorted(row for row in (os.listdir(place) if os.path.isdir(place) else ()) if row == base or re.fullmatch(re.escape(base) + r"\.part\d\d", row))
    data = b""
    for row in names:
        with open(place + "/" + row, "rb") as file:
            data += file.read()
    return data


def assemble(folder, old, listed):
    """把没有下载的文件由旧版本和差异合成。folder 里已有的都核对过，这里合成的由 listed 核对。"""
    def read(name):
        with open(folder + "/patches/" + name, "rb") as file:
            return file.read()

    def keep(name, data):
        if hashlib.sha256(data).hexdigest() != listed.get(name):
            raise ValueError("differs")
        os.makedirs(os.path.dirname(folder + "/" + name), exist_ok=True)
        with open(folder + "/" + name, "wb") as file:
            file.write(data)
    index, small = (json.loads(read(name)) for name in ("index.json", "small.json"))
    for row in small["patches"]:
        plain = blocks(read(row["from"]))
        plain = combined(struct.pack("<3Q", *map(len, plain)) + b"".join(plain), read(row["patch"]))
        place, packed = 24, []
        for length in struct.unpack_from("<3Q", plain):
            maker = zlib.compressobj(9, zlib.DEFLATED, -15)
            packed.append(maker.compress(plain[place:place + length]) + maker.flush())
            place += length
        keep("patches/" + row["sha256"], b"YHCP\x01\0\0\0" + struct.pack("<3Q", *map(len, packed)) + b"".join(packed))
    for name in {row["name"] for row in index["patches"]}:
        before = whole(old, name)
        same = hashlib.sha256(before).hexdigest()
        row = next((row for row in index["patches"] if row["name"] == name and row["from"]["sha256"] == same), None)
        if row:
            data = combined(before, read(row["sha256"]))
        elif same == next(row["to"]["sha256"] for row in index["patches"] if row["name"] == name):
            data = before
        else:
            raise ValueError("no patch")  # 隔了太多版
        path = "program/" + name
        parts = [path] if path in listed else sorted(key for key in listed if re.fullmatch(re.escape(path) + r"\.part\d\d", key))
        for at, part in enumerate(parts):
            keep(part, data[at * DESKTOP_PART:(at + 1) * DESKTOP_PART] if len(parts) > 1 else data)


def group(name):
    """页面上按这几类显示。"""
    parts = name.split("/")
    return parts[1] if parts[0] == "release" and len(parts) > 2 and parts[1] in ("web", "admin", "app", "migrations") else "tools"


class Updater:
    def __init__(self):
        config = load(HOME + "/config.json", {})
        self.channel = "testing" if environment() == "staging" else "stable"
        self.addresses = {key: url for key, url in {**LINES, **(config.get("lines") or {})}.items() if key in LINES}
        saved = load(SHARED + "/status.json", {})
        self.job = saved.get("job")
        self.history = saved.get("history", [])[:10]
        self.checked, self.error, self.offer, self.commit, self.head = saved.get("checkedAt"), None, None, None, None
        self.route = load(HOME + "/route.json", {}).get("route", "auto")
        self.lines = {key: {"key": key, "name": NAMES[key], "state": "UNKNOWN", "speed": None, "measuredAt": None} for key in LINES}
        self.heads, self.measured, self.using, self.checking = {}, 0, None, False
        self.next_check = self.next_desktop = 0
        self.listed, self.plan, self.planned = None, None, None
        self.desktop_heads, self.desktop_head, self.desktop_commit, self.desktop_offer, self.desktop_job, self.desktop_small = {}, None, None, None, None, None
        self.kept, self.versions, self.space, self.sized = None, None, None, 0
        self.written, self.status, self.writing = 0, None, threading.Lock()

    # 页面看到的内容
    def installed(self, name):
        try:
            result = subprocess.run(["docker", "container", "inspect", "-f", '{{index .Config.Labels "yhc.release"}}', name],
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
        except (OSError, subprocess.TimeoutExpired):
            return None
        release = result.stdout.decode().strip()
        if result.returncode or not RELEASE.match(release):
            return None
        return self.about(release)

    @staticmethod
    def about(release):
        manifest = load("%s/releases/%s/manifest.json" % (ROOT, release), {})
        return {"release": release, "version": manifest.get("applicationVersion"), "builtAt": manifest.get("builtAt")}

    def keep(self):
        """旧版本留几个，由总后台设定。site.sh 读的是同一个文件。"""
        try:
            with open(HOME + "/keep") as file:
                count = int(file.read(8))
        except (OSError, ValueError):
            return KEEP
        return count if 1 <= count <= 100 else KEEP

    def look_back(self, current, previous):
        """留着的旧版本和硬盘占用。能不能退回由 site.sh 判断，它退回时用的是同一个办法。"""
        try:
            folders = sorted(name for name in os.listdir(ROOT + "/releases") if RELEASE.match(name))
        except OSError:
            folders = []
        state = (current and current["release"], previous and previous["release"], folders)
        if state != self.kept:
            try:
                answer = subprocess.run(["bash", ROOT + "/current/site.sh", "versions"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60)
                rows = [row.split() for row in answer.stdout.decode().splitlines()]
                self.versions = None if answer.returncode else [{**self.about(row[0]), "safe": row[1] == "yes"} for row in rows if len(row) == 2 and row[0] in folders]
            except (OSError, ValueError, subprocess.SubprocessError):
                self.versions = None
        if state != self.kept or time.time() - self.sized > MEASURE_EVERY:
            # own 里的文件用硬链接放进每个版本，先算它，后面就不会重复算
            parts = [path for path in ["own", *("releases/" + name for name in folders), "data/desktop", "backups"] if os.path.isdir(ROOT + "/" + path)]
            try:
                rows = subprocess.run(["du", "-sk", "--", *parts], cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=120).stdout.decode().splitlines()
                sizes = {name: int(size) * 1024 for size, name in (row.split("\t") for row in rows)}
            except (OSError, ValueError, subprocess.SubprocessError):
                sizes = {}
            programs = [size for name, size in sizes.items() if name.startswith("releases/")]
            self.space, self.sized = {"versions": sum(programs), "each": max(programs, default=0), "desktop": sizes.get("data/desktop", 0), "backups": sizes.get("backups", 0)}, time.time()
        self.kept = state

    def publish(self):
        current, previous = self.installed("yhc-site"), self.installed("yhc-site-previous")
        if not (self.job and self.job["state"] == "RUNNING"):
            self.look_back(current, previous)
        disk = shutil.disk_usage(ROOT)
        offer = self.offer
        if offer and current and (offer["release"].startswith(current["release"]) or (current["builtAt"] or "") >= offer["builtAt"]):
            offer = None
        self.current = current
        self.newer = offer
        status = {"format": 1, "channel": self.channel, "current": current, "previous": previous,
                  "versions": self.versions, "keep": self.keep(), "space": self.space and {**self.space, "free": disk.free, "total": disk.total, "needed": ROOM},
                  "available": offer and {**{key: offer[key] for key in ("version", "release", "builtAt", "publishedAt", "notes")}, "files": self.preview(offer, current)},
                  "lines": [self.lines[key] for key in LINES], "route": self.route, "using": self.using, "checking": self.checking,
                  "checkedAt": self.checked, "checkError": self.error, "job": self.job, "history": self.history,
                  "desktop": {"available": self.desktop_offer, "loaded": load(SHARED + "/desktop/latest.json", None), "job": self.desktop_job}}
        self.say(status)

    def files(self, listed, current):
        """新版本有哪些文件，哪些和正在运行的不一样。服务器自有的内容会放在程序上面，不算。"""
        base = "%s/releases/%s/" % (ROOT, current["release"]) if current else None
        groups, changes = {}, []
        for name in sorted(listed):
            row = groups.setdefault(group(name), {"key": group(name), "total": 0, "changed": 0})
            row["total"] += 1
            mine = base + name[len("release/"):] if base and name.startswith("release/") else None
            if not mine or os.path.isfile(ROOT + "/own/" + name[len("release/"):]):
                continue
            try:
                change = None if digest(mine) == listed[name] else "CHANGED"
            except OSError:
                change = "NEW"
            if change:
                row["changed"] += 1
                changes.append({"name": name[len("release/"):], "change": change})
        return {"total": len(listed), "changed": len(changes), "groups": list(groups.values()), "list": changes[:FILES_SHOWN]}

    def preview(self, offer, current):
        """更新前就能看到要换哪些文件。清单的指纹在签名里，对不上就不显示。"""
        key = (offer["files"], current and current["release"])
        if self.planned != key:
            listed = self.listed if self.listed and self.listed[0] == offer["files"] else None
            self.plan, self.planned = listed and self.files(listed[1], current), key
        return self.plan

    def say(self, status):
        with self.writing:
            self.status = status or self.status
            write(SHARED + "/status.json", json.dumps({**self.status, "agentAt": now()}, ensure_ascii=False), 0o644)
            self.written = time.time()

    def alive(self):
        """下载和检查可能要等很久。这期间也按时报到，页面才不会以为助手没有运行。"""
        while True:
            time.sleep(5)
            if self.status and time.time() - self.written > 25:
                try:
                    self.say(None)
                except OSError:
                    pass

    # 线路
    def store(self):
        """下载过的版本留在这里，下次只取有变化的文件。"""
        folder = HOME + "/versions.git"
        if not os.path.isfile(folder + "/HEAD"):
            shutil.rmtree(folder, ignore_errors=True)
            git("init", "-q", "--bare", folder)
        # 中途停掉的下载会留下锁文件，不清掉以后都下载不了。只有助手使用这个文件夹，一次只做一件事
        for place, _, names in os.walk(folder):
            for name in names:
                if name.endswith(".lock"):
                    os.unlink(place + "/" + name)
        return folder

    def look(self, key):
        """这条线路上最新的版本是哪一个，顺便知道通不通。"""
        line, branch, desktop = self.lines[key], "refs/heads/" + BRANCH[self.channel], "refs/heads/%s-info" % DESKTOP[self.channel]
        try:
            answer = dict(reversed(row.split("\t")) for row in git("ls-remote", self.addresses[key], branch, branch + "-info", desktop, limit=LOOK).decode().splitlines())
        except (Unreachable, OSError):
            line.update(state="DOWN", speed=None)
            self.heads.pop(key, None)
            self.desktop_heads.pop(key, None)
            return
        self.desktop_heads[key] = answer[desktop] if COMMIT.match(answer.get(desktop, "")) else None
        line["state"] = "READY"
        # 有发布信息分支就只看它
        self.heads[key] = next(((name, answer[name]) for name in (branch + "-info", branch) if COMMIT.match(answer.get(name, ""))), None)

    def measure(self, key):
        """下载 1 MB 的文件，看速度。0 是在限定的时间里没有下载完。"""
        if self.lines[key]["state"] != "READY":
            return
        folder = WORK + "/speed-%s.git" % key
        shutil.rmtree(folder, ignore_errors=True)
        started, speed = time.time(), None
        try:
            git("init", "-q", "--bare", folder)
            git("fetch", "-q", "--depth", "1", self.addresses[key], "refs/heads/site-speed", folder=folder, limit=LOOK)
            speed = int(1048576 / max(time.time() - started, 0.01))
        except (Unreachable, OSError):
            speed = 0 if time.time() - started >= LOOK else None
        shutil.rmtree(folder, ignore_errors=True)
        self.lines[key].update(speed=speed, measuredAt=now())

    def both(self, work):
        """两条线路同时进行，一条不通不耽误另一条。"""
        threads = [threading.Thread(target=work, args=(key,), daemon=True) for key in LINES]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.publish()

    def order(self):
        """先走哪一条。选了自动就按速度；选定一条时先走它，不通仍会换另一条。"""
        keys = [key for key in LINES if self.lines[key]["state"] == "READY"]
        keys.sort(key=lambda key: (key != self.route, -(self.lines[key]["speed"] or 0)))
        return keys

    def fetch(self, folder, keys, branch, commit=None, progress=None, limit=3600):
        """依次试各条线路，返回取到的提交。"""
        for key in keys:
            self.using = key
            try:
                git("fetch", "--progress", "--depth", "1", "--no-tags", "--force", self.addresses[key], "refs/heads/%s:refs/heads/%s" % (branch, branch),
                    folder=folder, limit=limit, progress=progress or (lambda percent, size: None))
                found = git("rev-parse", "refs/heads/" + branch, folder=folder).decode().strip()
            except (Unreachable, OSError):
                self.lines[key]["state"] = "DOWN"
                continue
            if commit is None or found == commit:
                return found
        raise Unreachable("fetch")

    # 检查新版本
    def check(self, measure=False):
        self.check_site(measure)
        self.desktop_news()

    def desktop_news(self):
        """线路看过以后，再看桌面程序有没有新的。"""
        self.next_desktop = time.time() + DESKTOP_EVERY
        keys = self.order()
        before = {key: dict(self.lines[key]) for key in keys}
        self.check_desktop(keys)
        for key in keys:
            self.lines[key].update(before[key])  # 只有桌面程序取不到时，不说这条线路连不上

    def check_site(self, measure=False):
        self.next_check = time.time() + CHECK_EVERY
        self.error, self.checked = None, now()
        if not ensure_git():
            self.error = "服务器上没有 git，也没有装上，请联系维护人员"
            return
        self.both(self.look)
        if measure or time.time() - self.measured > SPEED_KEPT and set(self.heads.values()) - {None, self.head}:
            self.both(self.measure)
            self.measured = time.time()
        keys = self.order()
        if not keys:
            self.error = "GitHub 和 Gitee 都暂时连不上"
            return
        found, reasons = [], []
        # 两边不一样时（一边还没有同步到）都看，采用新的那个
        for head in dict.fromkeys(self.heads.get(key) for key in keys):
            if head is None:
                continue
            try:
                found.append((self.read(head, [key for key in keys if self.heads.get(key) == head]), head))
            except Refused as reason:
                reasons.append(str(reason))
            except (Unreachable, OSError, ValueError, subprocess.SubprocessError):
                reasons.append("下载没有成功，请稍后再试")
        if not found:
            self.error = reasons[0] if reasons else "还没有发布版本"
            return
        (value, self.commit), self.head = max(found, key=lambda pair: pair[0][0]["publishedAt"])
        self.offer = value
        seen = load(HOME + "/accepted.json", {})
        write(HOME + "/accepted.json", json.dumps({**seen, self.channel: max(value["publishedAt"], seen.get(self.channel, ""))}), 0o600)

    def read(self, head, keys):
        """读这条线路给出的发布信息，核对签名。没有单独的信息分支时，要取下整个版本才能读到。"""
        folder, (branch, commit) = self.store(), head
        info = branch.endswith("-info")
        if head != self.head or not self.offer:
            self.fetch(folder, keys, branch[len("refs/heads/"):], commit, limit=30 if info else 3600)
        data, signature = (git("cat-file", "blob", "%s:%s" % (commit, name), folder=folder) for name in ("latest.json", "latest.json.sig"))
        if not signed(data, signature):
            raise Refused("签名不对，没有采用")
        value = descriptor(data, self.channel)
        current = self.installed("yhc-site")
        if value["publishedAt"] < load(HOME + "/accepted.json", {}).get(self.channel, "") and not (current and current["release"] == value["release"]):
            raise Refused("给出的版本比以前见过的旧，没有采用")
        if info:
            try:
                text = git("cat-file", "blob", commit + ":SHA256SUMS", folder=folder)
                if hashlib.sha256(text).hexdigest() == value["files"]:
                    self.listed, self.planned = (value["files"], sums(text.decode("utf-8"))), None
            except (Unreachable, ValueError):
                pass  # 早先发布的没有清单，下载后照样逐个核对
            # 内容是不是这个版本，由签名里的清单决定，不由这个编号决定
            commit = git("cat-file", "blob", commit + ":commit", folder=folder).decode("ascii", "replace").strip()
            if not COMMIT.match(commit):
                raise Refused("发布信息不正常，没有采用")
        return value, commit

    # 桌面程序
    def desktop_store(self):
        folder = HOME + "/desktop.git"
        if not os.path.isfile(folder + "/HEAD"):
            shutil.rmtree(folder, ignore_errors=True)
            git("init", "-q", "--bare", folder)
        for place, _, names in os.walk(folder):
            for name in names:
                if name.endswith(".lock") or name.startswith("tmp_"):  # 上次中断时没有收完的
                    os.unlink(place + "/" + name)
        return folder

    def stopped(self):
        """总后台要停下正在进行的这一次。网站能改这个文件，所以只当作普通文字来读，编号对上才算。"""
        try:
            with os.fdopen(os.open(SHARED + "/requests/stop", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as file:
                return stat.S_ISREG(os.fstat(file.fileno()).st_mode) and file.read(100).decode("ascii", "replace").strip() == self.desktop_job["id"]
        except OSError:
            return False

    def fetch_desktop(self, folder, keys, branch, commit, progress, fits=None):
        """先取文件目录，再把还缺的文件一批一批取来，小文件在前。断了只丢正在下载的那一批，已经取到的不再下载。"""
        def take(*wanted, refs=(), told=None):
            for key in keys:
                self.using = key
                self.desktop_job["line"] = NAMES[key]
                self.publish()
                try:
                    # 说明这个仓库可以缺文件，git 才肯只取一部分
                    git("-c", "remote.line.url=" + self.addresses[key], "-c", "remote.line.promisor=true", "-c", "remote.line.partialclonefilter=blob:none",
                        *(("-c", "fetch.negotiationAlgorithm=noop") if wanted else ()), "fetch", "--progress", "--no-tags", "--force", "--no-write-fetch-head",
                        "--filter=blob:none", *(() if wanted else ("--depth", "1")), "line", *wanted, *refs, folder=folder, limit=3600, progress=told or (lambda percent, size: None), stopped=self.stopped)
                except (Unreachable, OSError):
                    self.lines[key]["state"] = "DOWN"
                    continue
                if wanted or git("rev-parse", "refs/next/desktop", folder=folder).decode().strip() == commit:
                    return
            raise Unreachable("fetch")

        def missing():
            return {row[1:] for row in git("rev-list", "--objects", "--no-object-names", "--missing=print", commit, folder=folder).decode().split() if row.startswith("?")}

        known = re.search(rb"(\d+)\.(\d+)", git("--version"))
        if not known or (int(known[1]), int(known[2])) < (2, 30):  # 太旧的 git 不会分批，只能整个取
            return self.fetch(folder, keys, branch, commit, progress=progress)
        def patient(*wanted, **options):
            for pause in (*RETRIES, None):
                try:
                    return take(*wanted, **options)
                except Unreachable:
                    if pause is None:
                        raise
                    for _ in range(pause):
                        if self.stopped():
                            raise Stopped
                        time.sleep(1)

        # 按提交号取：分支上可能已经有更新的版本，而它的发布信息还没有到
        patient(refs=(commit + ":refs/next/desktop",))
        wanted, large, small = missing(), [], []
        for line in git("ls-tree", "-r", "-z", commit, folder=folder).split(b"\0")[:-1]:
            head, name = line.split(b"\t", 1)
            identity = head.split()[2].decode()
            if identity in wanted:
                wanted.remove(identity)
                (large if b".part" in name or name.startswith(b"patches/") and not name.endswith(b".json") else small).append(identity)
        batches = [small[at:at + 12] for at in range(0, len(small), 12)] + [[identity] for identity in large]
        first = len(batches) - len(large)
        for index, batch in enumerate(batches):
            if index == first and fits:
                fits()  # 合不成时，不白白下载大文件
            patient(*batch, told=lambda percent, size: progress((index * 100 + percent) // len(batches), None))
        if missing():
            raise Unreachable("fetch")
        git("update-ref", "refs/heads/" + branch, commit, folder=folder)
        git("update-ref", "-d", "refs/next/desktop", folder=folder)
        return commit

    def check_desktop(self, keys):
        """只看有没有新的桌面程序。看不到不影响网站的更新。"""
        found, name = [], "desktop-" + self.channel  # 见过的发布时间和网站分开记
        for head in dict.fromkeys(self.desktop_heads.get(key) for key in keys):
            if head is None or head == self.desktop_head:
                continue
            try:
                folder, branch = self.desktop_store(), DESKTOP[self.channel] + "-info"
                self.fetch(folder, [key for key in keys if self.desktop_heads.get(key) == head], branch, head, limit=30)
                data, signature, commit = (git("cat-file", "blob", "%s:%s" % (head, name), folder=folder) for name in ("latest.json", "latest.json.sig", "commit"))
                commit = commit.decode().strip()
                try:
                    small = git("cat-file", "blob", head + ":small", folder=folder).decode("ascii", "replace").strip()
                except Unreachable:
                    small = ""  # 以前的版本没有
                if not signed(data, signature) or not COMMIT.match(commit):
                    raise Refused("签名不对")
                found.append((desktop_descriptor(data, self.channel), head, commit, small if COMMIT.match(small) else None))
            except (Refused, Unreachable, OSError, ValueError, subprocess.SubprocessError):
                continue
        if not found:
            return
        value, head, commit, small = max(found, key=lambda row: row[0]["publishedAt"])
        seen = load(HOME + "/accepted.json", {})
        if value["publishedAt"] >= seen.get(name, ""):
            self.desktop_offer, self.desktop_head, self.desktop_commit, self.desktop_small = value, head, commit, small
            write(HOME + "/accepted.json", json.dumps({**seen, name: value["publishedAt"]}), 0o600)

    def unfold(self, store, commit, folder, offer, old=None):
        """把取到的版本放进文件夹，和签名里的清单逐个核对。写明旧版本时，缺的文件先由它合成。"""
        names = contents(store, commit)
        shutil.rmtree(folder, ignore_errors=True)
        os.mkdir(folder, 0o700)
        if os.path.exists(store + "/index"):
            os.unlink(store + "/index")
        git("checkout", "-q", "-f", commit, "--", ".", folder=store, tree=folder, limit=600)
        if digest(folder + "/SHA256SUMS") != offer["files"]:
            raise Refused("下载的桌面程序和发布的不一样，没有采用。请先点“检查新版本”，再试一次")
        with open(folder + "/SHA256SUMS", encoding="utf-8") as file:
            listed = sums(file.read())
        wrong = lambda rows: any(not os.path.isfile(folder + "/" + name) or digest(folder + "/" + name) != value for name, value in rows.items())
        strange = set(names) - set(listed) - {"SHA256SUMS", "latest.json", "latest.json.sig"}
        if old and not strange and not wrong({name: listed[name] for name in names if name in listed}):
            assemble(folder, old, listed)
        if strange or wrong(listed):
            raise Refused("桌面程序没有下载完整，没有采用，请再试一次")

    def from_differences(self, store, keys, folder, progress):
        """只下载差异，由服务器上的旧版本合成。任何一步不成就返回 False，改为下载完整的文件；已经取到的那里还用得上。"""
        old, branch = SHARED + "/desktop", DESKTOP[self.channel]
        if not self.desktop_small or not os.path.isfile(old + "/latest.json"):
            return False
        before, wanted = {key: dict(row) for key, row in self.lines.items()}, self.desktop_small

        def fits():
            rows, has = json.loads(git("cat-file", "blob", wanted + ":patches/index.json", folder=store))["patches"], {}
            for name in {row["name"] for row in rows}:
                has[name] = hashlib.sha256(whole(old, name)).hexdigest()
                if not any(row["name"] == name and has[name] in (row["from"]["sha256"], row["to"]["sha256"]) for row in rows):
                    raise ValueError("no patch")
        self.desktop_job.update(phase="DIFFERENCE", percent=None)
        try:
            commit = self.fetch_desktop(store, keys, branch + "-small", wanted, progress, fits)
            self.desktop_job.update(phase="CHECK", percent=None)
            self.publish()
            self.unfold(store, commit, folder, self.desktop_offer, old)
            git("update-ref", "-d", "refs/heads/" + branch, folder=store)
            return True
        except (Refused, Unreachable, OSError, ValueError, KeyError, TypeError, StopIteration, struct.error, zlib.error, MemoryError, subprocess.SubprocessError):
            return False
        finally:
            for key, row in before.items():
                self.lines[key].update(row)

    def load_desktop(self, request):
        """下载桌面程序，逐个文件和签名里的清单核对，再整个换上。以后只下载有变化的文件。"""
        offer, message = self.desktop_offer, None
        self.desktop_job = job = {"id": request["id"], "release": request["release"], "version": None, "state": "RUNNING", "phase": "LOOK", "line": None, "percent": None, "received": None, "message": None}

        def progress(percent, size):
            job.update(percent=percent, received=size)
            if time.time() - self.written > 1:
                self.publish()
        self.publish()
        folder, new = WORK + "/desktop", SHARED + "/desktop.new"
        try:
            # 发布分支只留最新的一份。页面打开以后可能又发布了新版本，所以先看一次，下载现在最新的
            self.both(self.look)
            self.desktop_news()
            if not self.desktop_offer:
                raise Refused("还没有可用的桌面程序，请先点“检查新版本”")
            if shutil.disk_usage(ROOT).free < 3 * 1024 ** 3:
                raise Refused("服务器硬盘空间不够，至少要留出 3 GB")
            store, branch, commit = self.desktop_store(), DESKTOP[self.channel], None
            while commit is None:
                offer, wanted = self.desktop_offer, self.desktop_commit
                job.update(release=offer["release"], version=offer["version"], percent=None, received=None)
                self.publish()
                # 先走已经有这个版本的线路：另一边可能还没有同步到
                keys, before = sorted(self.order(), key=lambda key: self.desktop_heads.get(key) != self.desktop_head), {key: dict(row) for key, row in self.lines.items()}
                try:
                    if self.from_differences(store, keys, folder, progress):
                        break
                    job.update(phase="WHOLE", percent=None)
                    self.publish()
                    commit = self.fetch_desktop(store, keys, branch, wanted, progress)
                except Unreachable:
                    # 刚好又发布了新版本时，原来那一份已经取不到，改为下载新的
                    self.both(self.look)
                    before = {key: dict(row) for key, row in self.lines.items()}
                    self.desktop_news()
                    if self.desktop_commit == wanted:
                        raise
                finally:
                    for key, row in before.items():
                        self.lines[key].update(row)
            job.update(phase="CHECK", percent=None, received=None)
            self.publish()
            if commit:
                self.unfold(store, commit, folder, offer)
                git("update-ref", "-d", "refs/heads/" + branch + "-small", folder=store)
            write(folder + "/latest.json", json.dumps(offer, ensure_ascii=False), 0o644)
            os.chmod(folder, 0o755)
            shutil.rmtree(new, ignore_errors=True)
            shutil.move(folder, new)
            shutil.rmtree(SHARED + "/desktop", ignore_errors=True)
            os.rename(new, SHARED + "/desktop")
        except Refused as reason:
            message = str(reason)
        except Stopped:
            message = "已停止下载，已经下载好的部分都留着"
        except Unreachable:
            message = "桌面程序下载中断了，已经下载好的部分都留着"
            if job["phase"] == "WHOLE":
                message += "。这次要下载完整的程序，Gitee 上可能还没有传好，GitHub 现在又连不稳"
            elif self.desktop_heads.get("gitee") != self.desktop_head:
                message += "。Gitee 还没有同步到这个版本，现在只能从 GitHub 下载"
        except (OSError, ValueError, subprocess.SubprocessError) as reason:
            message = "更新助手没有完成：%s" % type(reason).__name__
        shutil.rmtree(folder, ignore_errors=True)
        if not message:
            try:
                git("-c", "pack.window=0", "gc", "-q", "--prune=now", folder=store, limit=600)  # 旧版本的文件不再留着
            except (Unreachable, OSError):
                pass
        job.update(state="FAILED" if message else "DONE", percent=None, received=None, message=message)
        self.publish()

    # 执行
    def step(self, name, percent=None):
        self.job.update(step=name, percent=percent)
        if name != "DOWNLOAD":
            self.job.pop("received", None)
        self.publish()

    def unpack(self, offer):
        """取出这个版本的文件，逐个和签名里的清单核对。"""
        if shutil.disk_usage(ROOT).free < ROOM:
            raise Refused("服务器硬盘空间不够，至少要留出 2 GB。什么都没有改动。可以先减少保留的旧版本或安装包")
        store, folder = self.store(), WORK + "/unpacked"
        # 下载中断时，可能只留下这个版本的一部分。分支在全部收完以后才指过来，所以看分支，不看文件在不在
        try:
            whole = git("rev-parse", "--verify", "-q", "refs/heads/" + BRANCH[self.channel], folder=store).decode().strip() == self.commit
        except Unreachable:
            whole = False
        if not whole:
            self.step("DOWNLOAD", 0)
            self.fetch(store, self.order(), BRANCH[self.channel], self.commit, progress=self.percent)
        self.step("VERIFY")
        names = contents(store, self.commit)
        os.mkdir(folder, 0o700)
        if os.path.exists(store + "/index"):
            os.unlink(store + "/index")
        git("checkout", "-q", "-f", self.commit, "--", ".", folder=store, tree=folder, limit=600)
        wrong = Refused("下载的文件和发布的不一样，什么都没有改动")
        if digest(folder + "/SHA256SUMS") != offer["files"]:
            raise wrong
        with open(folder + "/SHA256SUMS", encoding="utf-8") as file:
            listed = sums(file.read())
        report = {**self.files(listed, self.current), "checked": 0, "wrong": []}
        self.job["files"] = report
        bad = {name: "EXTRA" for name in set(names) - set(listed) - {"SHA256SUMS", "latest.json", "latest.json.sig"}}
        for name, value in listed.items():
            path = folder + "/" + name
            if not os.path.isfile(path):
                bad[name] = "MISSING"
            elif digest(path) != value:
                bad[name] = "DIFFERENT"
            else:
                report["checked"] += 1
            if time.time() - self.written > 1:
                self.step("VERIFY", 100 * (report["checked"] + len(bad)) // len(listed))
        report["wrong"] = [{"name": name, "problem": bad[name]} for name in sorted(bad)][:FILES_SHOWN]
        if bad:
            raise Refused("有 %d 个文件没有下载完整，或者和发布的不一样。什么都没有改动，网站继续用现在的版本" % len(bad))
        self.step("VERIFY")
        manifest = load(folder + "/release/manifest.json", {})
        with open(folder + "/RELEASE") as file, open(folder + "/RUNTIME") as runtime:
            matching = file.read().strip() == offer["release"] and runtime.read().strip() == offer["runtime"]["id"]
        if not matching or manifest.get("builtAt") != offer["builtAt"] or manifest.get("applicationVersion") != offer["version"]:
            raise Refused("更新的内容和发布信息对不上，什么都没有改动")
        return folder

    def runtime(self, offer):
        """运行环境很少变化，服务器上已经有就不下载。"""
        runtime = offer["runtime"]
        image = "yhc-platform:runtime-" + runtime["id"]
        if subprocess.run(["docker", "image", "inspect", image], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
            return
        self.step("DOWNLOAD", 0)
        store, whole = WORK + "/runtime.git", WORK + "/runtime.tar.gz"
        git("init", "-q", "--bare", store)
        self.fetch(store, self.order(), "site-runtime", progress=self.percent)
        with open(whole, "wb") as file:
            for part in runtime["parts"]:
                path = WORK + "/part"
                with open(path, "wb") as piece:
                    piece.write(git("cat-file", "blob", "refs/heads/site-runtime:" + part["file"], folder=store, limit=300))
                if digest(path) != part["sha256"]:
                    raise Refused("下载的运行环境和发布的不一样，什么都没有改动")
                with open(path, "rb") as piece:
                    shutil.copyfileobj(piece, file)
        shutil.rmtree(store, ignore_errors=True)
        if subprocess.run(["docker", "load", "-qi", whole], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode or subprocess.run(
                ["docker", "image", "inspect", image], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
            raise Refused("运行环境装不上，什么都没有改动")

    def percent(self, value, size):
        if (value, size) != (self.job.get("percent"), self.job.get("received")) and time.time() - self.written > 1:
            self.job["received"] = size
            self.step("DOWNLOAD", value)

    def site(self, script, *arguments):
        """运行 site.sh，把进行到哪一步告诉页面。输出直接写进文件：助手中途重启时，它照样能做完。"""
        with open(HOME + "/last.log", "wb") as log:
            process = subprocess.Popen(["bash", script] + list(arguments), stdin=subprocess.DEVNULL, stdout=log, stderr=log)
        with open(HOME + "/last.log", "rb") as log:
            while True:
                ended = process.poll() is not None
                text = log.read().decode("utf-8", "replace")
                for words, name in STEPS:
                    if words in text:
                        self.job["step"] = name
                if ended:
                    return
                if text or time.time() - self.written > 20:
                    self.publish()
                time.sleep(1)

    def finish(self, message):
        """以真正在运行的版本为准，不看脚本说了什么。"""
        current, target = self.installed("yhc-site"), self.job["release"]
        done = bool(current) and current["release"] == target
        if not done and message is None:
            message = ("新版本检查没有通过，已自动换回原来的版本，网站可以照常使用" if current and current["release"] == self.job["from"]
                       else "没有完成，请把服务器上 /srv/yhcpower/updater/last.log 的内容发给维护人员")
        self.job.update(state="DONE" if done else "FAILED", step=None, percent=None, finishedAt=now(), message=None if done else message)
        files = self.job.get("files")
        self.history = [{**self.job, "files": files and {key: files[key] for key in ("total", "changed", "checked")}}] + self.history[:9]
        shutil.rmtree(WORK, ignore_errors=True)
        os.makedirs(WORK, 0o700, exist_ok=True)
        self.next_desktop = 0  # 网站换了版本，接着看桌面程序有没有跟上
        if done and self.job["action"] == "update":
            try:
                git("gc", "-q", "--prune=now", folder=self.store(), limit=600)  # 旧版本的文件不再留着
            except (Unreachable, OSError):
                pass
        self.publish()

    def run(self, request):
        action, release = request["action"], request.get("release")
        if action == "route":
            self.route = request["route"]
            write(HOME + "/route.json", json.dumps({"route": self.route}), 0o600)
        if action == "keep":
            write(HOME + "/keep", str(request["count"]), 0o600)
            subprocess.run(["bash", ROOT + "/current/site.sh", "prune"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return self.publish()
        if action in ("check", "route"):
            self.checking = True
            self.publish()
            self.check(measure=action == "check")
            self.checking = False
            return self.publish()
        if action == "desktop":
            return self.load_desktop(request)
        self.job = {"id": request["id"], "action": action, "release": release, "version": None, "from": self.current and self.current["release"],
                    "fromVersion": self.current and self.current["version"], "by": request["by"], "state": "RUNNING", "step": "START", "percent": None,
                    "startedAt": now(), "finishedAt": None, "message": None}
        message = None
        try:
            if action == "update":
                self.step("DOWNLOAD")
                self.check_site()  # 点击以后再核对一次，页面上看到的可能已经换了
                self.publish()
                if not self.newer or self.newer["release"] != release:
                    raise Refused(self.error or "这个版本已经不是最新的，请刷新页面再选。什么都没有改动")
                offer = self.newer
                self.job["version"] = offer["version"]
                self.runtime(offer)
                folder = self.unpack(offer)
                self.site(folder + "/release/site.sh", "update", folder)
            else:
                previous = self.installed("yhc-site-previous")
                if release not in [row["release"] for row in [previous, *(self.versions or [])] if row and row.get("safe", True)]:
                    raise Refused("这个版本不能退回，什么都没有改动")
                self.job["version"] = self.about(release)["version"]
                self.step("SWITCH")
                self.site(ROOT + "/current/site.sh", "rollback", release)
        except Refused as reason:
            message = str(reason)
        except Unreachable:
            message = "文件没有下载完整，没有更新。网站继续用现在的版本，请稍后再试"
        except (OSError, ValueError, subprocess.SubprocessError) as reason:
            message = "更新助手没有完成：%s" % type(reason).__name__
        self.finish(message)

    def request(self):
        """申请写在网站能改的文件夹里，所以只当作普通文字来读：不跟随链接，限制大小，逐项核对。"""
        path = SHARED + "/requests/request.json"
        try:
            handle = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        except FileNotFoundError:
            return None
        except OSError:
            handle = None
        data = b""
        if handle is not None:
            with os.fdopen(handle, "rb") as file:
                if stat.S_ISREG(os.fstat(handle).st_mode):
                    data = file.read(4097)
        try:
            os.unlink(path)
        except IsADirectoryError:
            shutil.rmtree(path, ignore_errors=True)
        try:
            value = json.loads(data.decode("utf-8"))
            good = (value["action"] in ("check", "route", "update", "rollback", "desktop", "keep") and re.match(r"[0-9a-f-]{36}\Z", value["id"])
                    and isinstance(value["by"], str) and len(value["by"]) <= 80
                    and (value["action"] != "route" or value.get("route") in ("auto",) + tuple(LINES))
                    and (value["action"] != "keep" or type(value.get("count")) is int and 1 <= value["count"] <= 100)
                    and (value["action"] in ("check", "route", "keep") or RELEASE.match(value["release"])))
        except (KeyError, TypeError, ValueError):
            good = False
        return value if good else None

    def renew(self):
        """更新后换上新版本自带的助手。新的先试运行，不行就继续用现在的。"""
        mine, new = os.path.realpath(__file__), ROOT + "/current/updater.py"
        try:
            with open(mine, "rb") as one, open(new, "rb") as two:
                wanted = two.read()
                if one.read() == wanted:
                    return False
        except OSError:
            return False
        if getattr(self, "refused", None) == wanted:
            return False
        if subprocess.run([sys.executable, "-I", new, "selftest"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60).returncode:
            self.refused = wanted
            return False
        with open(mine + ".new", "wb") as file:
            file.write(wanted)
        os.replace(mine + ".new", mine)
        return True

    def serve(self):
        os.makedirs(WORK, 0o700, exist_ok=True)
        self.publish()
        threading.Thread(target=self.alive, daemon=True).start()
        if self.job and self.job["state"] == "RUNNING":
            # 上次没有做完服务器就重启了。site.sh 自己会等还在运行的那一次结束。
            self.site(ROOT + "/current/site.sh", "recover")
            self.finish("更新中途中断，已恢复原来的版本，网站可以照常使用" if self.installed("yhc-site") else None)
        while True:
            request = self.request()
            if request:
                self.run(request)
            elif time.time() > self.next_check:
                self.check()
                self.publish()
            elif time.time() > self.next_desktop:
                self.both(self.look)
                self.desktop_news()
                self.publish()
            elif time.time() - self.written > 20:
                self.publish()
            if self.renew():
                return
            time.sleep(POLL)


class Installer(Updater):
    """第一次安装：和平时更新用同样的下载和核对，只是把进度写在屏幕上。"""
    WORDS = {"DOWNLOAD": "正在下载", "VERIFY": "正在逐个核对文件"}
    shown = None

    def step(self, name, percent=None):
        super().step(name, percent)
        words = self.WORDS[name] + ("" if percent is None else " %d%%" % (percent // 10 * 10))
        if words != self.shown:
            print("   " + words, flush=True)
            self.shown = words

    def first(self):
        os.makedirs(WORK, 0o700, exist_ok=True)
        self.job = {"id": None, "action": "update", "release": None, "version": None, "from": None, "fromVersion": None, "by": "install.sh", "state": "RUNNING",
                    "step": "START", "percent": None, "startedAt": now(), "finishedAt": None, "message": None}
        try:
            self.check_site(measure=True)
            if not self.offer:
                raise Refused(self.error)
            print("   版本 %s，从 %s 下载" % (self.offer["version"], "、".join(NAMES[key] for key in self.order()[:1])), flush=True)
            self.runtime(self.offer)
            self.unpack(self.offer)
        except Unreachable:
            sys.exit("文件没有下载完整。请再运行一次安装命令，会接着做")
        except Refused as reason:
            sys.exit(str(reason))
        finally:
            self.job = None
            self.publish()


if __name__ == "__main__":
    os.umask(0o022)
    if sys.argv[1:] == ["run"]:
        Updater().serve()
    elif sys.argv[1:] == ["install"]:
        Installer().first()
    elif sys.argv[1:] == ["selftest"]:
        subprocess.run(["openssl", "version"], check=True)
    else:
        sys.exit(__doc__)
