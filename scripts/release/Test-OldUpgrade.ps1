# 装上真正的旧版本，在里面新建一个项目，再直接升级到新版，中间的版本都跳过。看项目、数据和签名。
# 旧版本怎样下载和拼成安装包，照 0.1.99 到 0.2.36 的 site_software_update.rs 做：只认识更新列表的第一种格式，
# 没有差异可用，变了的文件整个下载。只在 GitHub 的制作机上运行。
param(
    [Parameter(Mandatory)][string]$Old,
    [Parameter(Mandatory)][string]$Version,
    [Parameter(Mandatory)][string]$Desktop,
    [Parameter(Mandatory)][string]$Output
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$Old = (Resolve-Path -LiteralPath $Old).Path
$Desktop = (Resolve-Path -LiteralPath $Desktop).Path
$Output = (New-Item -ItemType Directory -Force -Path $Output).FullName
$work = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) "yhc-old-$Version-$PID")).FullName
$installed = Join-Path $work 'installed'
$origin = "https://old-$($Version.Replace('.', '-')).example.com"
$env:PYTHONUTF8 = '1'
$sha = { param($file) (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() }

# 网站后来填写了代码签名证书：旧版本没有签名，新版有。
$signing = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=YHC signing test' -CertStoreLocation Cert:\CurrentUser\My
Export-Certificate -Cert $signing -FilePath (Join-Path $work 'signing.cer') | Out-Null
Import-Certificate -FilePath (Join-Path $work 'signing.cer') -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
Set-Content -LiteralPath (Join-Path $work 'sign.ps1') -Value @'
param([string]$File, [string]$Thumbprint)
Import-Module Microsoft.PowerShell.Security
$result = Set-AuthenticodeSignature -LiteralPath $File -Certificate (Get-Item "Cert:\CurrentUser\My\$Thumbprint") -HashAlgorithm SHA256
if ($result.Status -ne 'Valid') { $result | Format-List | Out-String; exit 1 }
'@

@'
import json, subprocess, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from desktop_package import pack, signed_program, update_files
old, desktop, work, logo = map(Path, sys.argv[2:6])
site = {"schemaVersion": 1, "origin": sys.argv[6], "environment": "staging", "name": "试装网站"}
site = {".oem/site.json": json.dumps(site, ensure_ascii=False).encode(), ".oem/logo.png": logo.read_bytes()}
(work / "old.txt").write_text("old", encoding="utf-8")
pack(old, site, work / "package.zip", {"catalog/old.txt": work / "old.txt"})
signed_program(desktop, work / "signed", lambda file: subprocess.run(["pwsh.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(work / "sign.ps1"), str(file), sys.argv[7]], check=True))
pack(desktop, site, work / "update.zip", signed=work / "signed")
(work / "list.json").write_text(json.dumps(update_files(work / "update.zip", "99.0.0")), encoding="utf-8")
'@ | Set-Content -LiteralPath (Join-Path $work 'packages.py')
Add-Type -AssemblyName System.Drawing
$icon = [Drawing.Icon]::new((Join-Path $repo 'apps/desktop/src-tauri/icons/icon.ico'), 256, 256)
$logo = Join-Path $work 'logo.png'
$picture = $icon.ToBitmap(); $picture.Save($logo, [Drawing.Imaging.ImageFormat]::Png); $picture.Dispose(); $icon.Dispose()
python (Join-Path $work 'packages.py') (Join-Path $repo 'services/platform-api/src/yhcpower_platform') $Old $Desktop $work $logo $origin $signing.Thumbprint
if ($LASTEXITCODE) { throw '没有做成安装包' }
Expand-Archive -LiteralPath (Join-Path $work 'package.zip') -DestinationPath (Join-Path $work 'package')

Set-Content -LiteralPath (Join-Path $work 'install.ps1') -Encoding utf8BOM -Value @'
param([string]$Installer, [string]$Destination)
$ErrorActionPreference = 'Stop'
$flags = [Reflection.BindingFlags]'Instance,Static,NonPublic,Public'
$type = [Reflection.Assembly]::LoadFrom($Installer).GetType('StandardPortablePayload')
$payload = $type.GetConstructor($flags, $null, [Type[]]@([string]), $null).Invoke(@($Installer))
try {
    "装上旧版本：" + $type.GetField('Version', $flags).GetValue($payload)
    $type.GetMethod('Install', $flags).Invoke($payload, @($Destination, $null, [Action[int]]{ param($done) }, [Threading.CancellationToken]::None))
}
finally { $payload.Dispose() }
'@
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $work 'install.ps1') (Join-Path $work 'package/双击绿色安装.exe') $installed
if ($LASTEXITCODE) { throw '旧版本没有安装成功' }

# 从软件的页面里新建项目，和用户点按钮时用的是同一个命令。
Set-Content -LiteralPath (Join-Path $work 'project.mjs') -Value @'
const end = Date.now() + 60000;
let page;
while (!page) {
  page = await fetch('http://127.0.0.1:9333/json').then(answer => answer.json()).then(all => all.find(one => one.type === 'page' && one.url.includes('tauri.localhost'))).catch(() => undefined);
  if (!page && Date.now() > end) throw Error('没有连上软件的页面');
  if (!page) await new Promise(done => setTimeout(done, 1000));
}
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((done, failed) => { socket.onopen = done; socket.onerror = failed; });
const answer = new Promise(done => { socket.onmessage = event => done(JSON.parse(event.data)); });
await new Promise(done => setTimeout(done, 10000));  // 等软件准备好数据库
socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { awaitPromise: true, returnByValue: true,
  expression: `window.__TAURI_INTERNALS__.invoke('create_local_project', { projectKind: 'SINGLE_ENTERPRISE' })` } }));
const { result } = await answer;
if (!result?.result?.value?.projectId) throw Error('没有建成项目：' + JSON.stringify(result));
console.log(result.result.value.projectId);
socket.close();
'@
# 用户数据里和这个项目有关的每一行。
Set-Content -LiteralPath (Join-Path $work 'rows.py') -Value @'
import hashlib, json, sqlite3, sys
from pathlib import Path
db = sqlite3.connect(Path(sys.argv[1]).as_uri() + "?mode=ro", uri=True)
found = {}
for table, in db.execute("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'").fetchall():
    cursor = db.execute(f'select * from "{table}"')
    names = [column[0] for column in cursor.description]
    rows = [dict(zip(names, row)) for row in cursor if sys.argv[2] in map(str, row)]
    if rows:
        found[table] = rows
if len(sys.argv) > 4:
    before = json.loads(Path(sys.argv[4]).read_text(encoding="utf-8"))
    for table, rows in before.items():
        now = [{key: str(value) for key, value in row.items()} for row in found.get(table, [])]
        for row in rows:
            if not any(all(other.get(key) == value for key, value in row.items() if key in other) and other for other in now):
                raise SystemExit(f"升级后 {table} 里的项目内容变了：{row}")
if not found:
    raise SystemExit("数据库里没有这个项目")
Path(sys.argv[3]).write_text(json.dumps({table: [{key: str(value) for key, value in row.items()} for row in rows] for table, rows in found.items()}, ensure_ascii=False), encoding="utf-8")
print("、".join(f"{table} {len(rows)} 行" for table, rows in found.items()))
'@

function Save-Screen([string]$File) {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $area = [Windows.Forms.Screen]::PrimaryScreen.Bounds
    $picture = [Drawing.Bitmap]::new($area.Width, $area.Height)
    $canvas = [Drawing.Graphics]::FromImage($picture)
    $canvas.CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size)
    $picture.Save((Join-Path $Output $File))
    $canvas.Dispose(); $picture.Dispose()
}

# 制作机用管理员身份运行，页面组件这时不看环境变量，只看电脑的策略。
$policy = 'HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
New-Item -Path $policy -Force | Out-Null
Set-ItemProperty -Path $policy -Name 'YHCPowerOS.exe' -Value '--remote-debugging-port=9333'
$program = Start-Process -FilePath (Join-Path $installed 'YHCPowerOS.exe') -WorkingDirectory $installed -PassThru
try {
    $project = node (Join-Path $work 'project.mjs')
    if ($LASTEXITCODE) {
        Save-Screen "$Version-old.png"
        "窗口标题 $((Get-Process -Id $program.Id -ErrorAction SilentlyContinue).MainWindowTitle)"
        Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | Where-Object CommandLine -NotMatch '--type=' | ForEach-Object CommandLine
        throw '旧版本里没有建成项目'
    }
    Remove-Item -Path $policy
    Start-Sleep -Seconds 5
    try { Save-Screen "$Version-old.png" } catch { "没有截到图：$_" }
    $identity = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($origin))).Substring(0, 16).ToLowerInvariant()
    $database = Join-Path $env:LOCALAPPDATA "com.yhcpoweros.product.site.$identity/desktop-local.sqlite3"
    "旧版本里的项目：$(python (Join-Path $work 'rows.py') $database $project (Join-Path $work 'before.json'))"
    if ($LASTEXITCODE) { throw '旧版本没有保存项目' }
    Set-Content -LiteralPath (Join-Path $installed '我的文件.txt') -Value '用户自己放的文件'

    # 旧版本的下载：自己有的文件不下载，其余从更新列表给的位置取，核对后拼成新的安装包。
    $job = (New-Item -ItemType Directory -Path (Join-Path $work 'job')).FullName
    Set-Content -LiteralPath (Join-Path $work 'download.py') -Value @'
import hashlib, json, sys, zlib
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile
work, root, job = map(Path, sys.argv[1:4])
listed = json.loads((work / "list.json").read_text(encoding="utf-8"))["files"]
here = {sha: root / name for sha, _, name in (line.split("\t") for line in (root / "SHA256SUMS.txt").read_text(encoding="utf-8").splitlines())}
fetched = 0
with open(work / "update.zip", "rb") as package, ZipFile(job / "程序压缩包.zip", "w", ZIP_STORED) as archive:
    for row in listed:
        own = here.get(row["sha256"])
        if own and own.is_file() and hashlib.sha256(own.read_bytes()).hexdigest() == row["sha256"]:
            content = own.read_bytes()
        else:
            package.seek(row["start"])
            content = package.read(row["packedBytes"])
            fetched += len(content)
            content = zlib.decompress(content, -15) if row["packed"] else content
        assert hashlib.sha256(content).hexdigest() == row["sha256"] and len(content) == row["sizeBytes"], row["name"]
        if row["name"] == "installer.exe":
            (job / "installer.exe").write_bytes(content)
        else:
            archive.writestr(row["name"], content)
print(f"旧版本要下载 {fetched / 1e6:.1f} MB，程序全部重新下载是 {sum(row['packedBytes'] for row in listed) / 1e6:.1f} MB")
'@
    python (Join-Path $work 'download.py') $work $installed $job
    if ($LASTEXITCODE) { throw '旧版本不能拼成新的安装包' }

    $before = $program.Id
    $upgrade = Start-Process -FilePath (Join-Path $job 'installer.exe') -ArgumentList '--upgrade', "`"$installed`"", $before -PassThru
    Start-Sleep -Seconds 3
    if ($upgrade.HasExited) { throw "新的安装程序自己关闭了，退出码 $($upgrade.ExitCode)" }
    $program.CloseMainWindow() | Out-Null
    if (!$program.WaitForExit(20000)) { & taskkill.exe /PID $before /T /F | Out-Null }
    $program = $null
    for ($second = 0; $second -lt 120 -and !$program; $second++) {
        Start-Sleep -Seconds 1
        $program = Get-Process -Name YHCPowerOS -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $before -and $_.Path -eq (Join-Path $installed 'YHCPowerOS.exe') } | Select-Object -First 1
    }
    if (!$program) { Save-Screen "$Version-new.png"; throw '升级后软件没有自己打开' }
    Start-Sleep -Seconds 15
    try { Save-Screen "$Version-new.png" } catch { "没有截到图：$_" }
    $program.Refresh()
    if ($program.HasExited -or !$program.MainWindowTitle) { throw '升级后的软件没有出现窗口' }

    if ((& $sha (Join-Path $installed 'YHCPowerOS.exe')) -ne (& $sha (Join-Path $work 'signed/program/YHCPowerOS.exe'))) { throw '升级后不是新版的程序' }
    foreach ($file in 'YHCPowerOS.exe', 'installation-kit/installer.exe') {
        $found = Get-AuthenticodeSignature -LiteralPath (Join-Path $installed $file)
        if ($found.Status -ne 'Valid' -or $found.SignerCertificate.Thumbprint -ne $signing.Thumbprint) { throw "签名无效（$($found.Status)）：$file" }
    }
    foreach ($file in 'site-data/catalog/old.txt', '我的文件.txt', 'resources/bill-reader/bill-reader.zip') {
        if (!(Test-Path -LiteralPath (Join-Path $installed $file))) { throw "升级后缺少 $file" }
    }
    "升级后的项目：$(python (Join-Path $work 'rows.py') $database $project (Join-Path $work 'after.json') (Join-Path $work 'before.json'))"
    if ($LASTEXITCODE) { throw '升级后项目不完整' }
    & (Join-Path $installed 'resources/load-runtime/python.exe') -B -X utf8 -c "import ctypes, sys, yhc_load.yhc_pv_formal, yhc_load.yhc_coupled_formal; ctypes.CDLL(sys.argv[1])" (Join-Path $installed 'resources/load-runtime/coupled_kernel.dll')
    if ($LASTEXITCODE) { throw '升级后测算运行环境不能使用' }
    "$Version 直接升级到新版成功：项目、数据、自己放的文件和电费单识别组件都在，签名有效。"
}
finally {
    if ($program -and !$program.HasExited) { & taskkill.exe /PID $program.Id /T /F | Out-Null }
}
