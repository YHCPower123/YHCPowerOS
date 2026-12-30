# 用刚做好的通用程序，按服务器的做法放入一个网站的信息，装到临时文件夹，再打开软件看能不能正常启动。
# 只在 GitHub 的制作机上运行。界面截图放在 $Output，可以在运行记录里下载查看。
param(
    [Parameter(Mandatory)][string]$Desktop,
    [Parameter(Mandatory)][string]$Output,
    [string]$Origin = 'https://example.com',
    [ValidateSet('staging', 'production')][string]$Environment = 'staging'
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$Desktop = (Resolve-Path -LiteralPath $Desktop).Path
$Output = (New-Item -ItemType Directory -Force -Path $Output).FullName
$work = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) "yhc-site-$PID")).FullName
$name = '试装网站'

Add-Type -AssemblyName System.Drawing
$icon = [Drawing.Icon]::new((Join-Path $repo 'apps/desktop/src-tauri/icons/icon.ico'), 256, 256)
$logo = Join-Path $work 'logo.png'
$picture = $icon.ToBitmap(); $picture.Save($logo, [Drawing.Imaging.ImageFormat]::Png); $picture.Dispose(); $icon.Dispose()

# 专属（OEM）安装包：用户用装好的软件自己做，品牌由网站的密钥签名。这里临时建一把密钥。
$brand = '试装品牌'
$oem = (New-Item -ItemType Directory -Path (Join-Path $work 'oem')).FullName
$key = [Security.Cryptography.RSA]::Create(2048)
$sha = { param($file) (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() }

# 网站填写了代码签名证书时，服务器给软件和安装程序签名。这里用临时的证书按同样的步骤签一份：
# 第一个安装包没有签名，更新包和专属安装包有，正好是网站后来才填写证书的情况。
$signing = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=YHC signing test' -CertStoreLocation Cert:\CurrentUser\My
Export-Certificate -Cert $signing -FilePath (Join-Path $work 'signing.cer') | Out-Null
Import-Certificate -FilePath (Join-Path $work 'signing.cer') -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
Set-Content -LiteralPath (Join-Path $work 'sign.ps1') -Value @'
param([string]$File, [string]$Thumbprint)
Import-Module Microsoft.PowerShell.Security
$result = Set-AuthenticodeSignature -LiteralPath $File -Certificate (Get-Item "Cert:\CurrentUser\My\$Thumbprint") -HashAlgorithm SHA256
if ($result.Status -ne 'Valid') { $result | Format-List | Out-String; exit 1 }
'@
$signed = Join-Path $work 'signed'
$env:PYTHONUTF8 = '1'
@"
import subprocess, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from desktop_package import signed_program
signed_program(Path(sys.argv[2]), Path(sys.argv[3]), lambda file: subprocess.run(["pwsh.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", sys.argv[4], str(file), sys.argv[5]], check=True))
"@ | python - (Join-Path $repo 'services/platform-api/src/yhcpower_platform') $Desktop $signed (Join-Path $work 'sign.ps1') $signing.Thumbprint
if ($LASTEXITCODE) { throw '软件和安装程序没有签上名' }
$valid = { param($file) $found = Get-AuthenticodeSignature -LiteralPath $file; if ($found.Status -ne 'Valid' -or $found.SignerCertificate.Thumbprint -ne $signing.Thumbprint) { throw "签名无效（$($found.Status)）：$file" } }

$description = [ordered]@{ schemaVersion = 1; organizationId = '6b0f2a52-6f0c-4c36-9f0e-0d5b7f0f3c11'; environment = $Environment; displayName = $brand; logoSha256 = & $sha $logo
    installerSha256 = & $sha (Join-Path $signed 'installer.exe'); installerSignatureSha256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' } | ConvertTo-Json -Compress
$description = [Text.UTF8Encoding]::new($false).GetBytes($description)
[IO.File]::WriteAllBytes((Join-Path $oem 'oem-brand.json'), $description)
[IO.File]::WriteAllBytes((Join-Path $oem 'oem-brand.sig'), $key.SignData($description, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1))
Copy-Item -LiteralPath $logo -Destination (Join-Path $oem 'oem-logo.png')

@"
import base64, hashlib, importlib.util, json, shutil, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from desktop_package import pack, patches, starter, update_files
logo = Path(sys.argv[2]).read_bytes()
site = {"schemaVersion": 1, "origin": sys.argv[5], "environment": sys.argv[6], "name": sys.argv[7], "brandKey": sys.argv[8]}
site = {".oem/site.json": json.dumps(site, ensure_ascii=False).encode(), ".oem/logo.png": logo}
work = Path(sys.argv[4])
# 第一个安装包带数据，更新包不带。这里没有真的基础数据，放三个小文件，看安装和升级是否保留它们。
for name in ("old.txt", "curves.txt", "model.glbz"):
    (work / name).write_text(name, encoding="utf-8")
# 0.2.36 以前，电费单识别组件在程序文件里。第一个安装包按那时的样子做，升级后组件要留着。
desktop, old, reader = Path(sys.argv[3]), work / "old", work / "bill-reader.zip"
reader.write_bytes(b"".join(part.read_bytes() for part in sorted((desktop / "components").glob("bill-reader.zip*"))))
shutil.copytree(desktop, old)
shutil.copyfile(reader, old / "program/resources/bill-reader/bill-reader.zip")
before = (desktop / "manifest.txt").read_bytes()
lines = [line for line in before.decode().splitlines() if not line.endswith("bill-reader.txt")]
lines.append(f"{hashlib.sha256(reader.read_bytes()).hexdigest()}\t{reader.stat().st_size}\tresources/bill-reader/bill-reader.zip")
after = "".join(line + "\r\n" for line in lines).encode()
(old / "manifest.txt").write_bytes(after)
installer, (first, second) = (desktop / "installer.exe").read_bytes(), (hashlib.sha256(text).hexdigest().encode() for text in (before, after))
assert installer.count(first) == 1
(old / "installer.exe").write_bytes(installer.replace(first, second))
print(pack(old, site, work / "package.zip", {"catalog/old.txt": work / "old.txt", "energy-sample/curves.txt": work / "curves.txt", "content/web/models3d/files/model.glbz": work / "model.glbz"}))
print(pack(desktop, site, work / "update.zip", signed=work / "signed"))
# 差异升级先合成没有签名的软件，再放上网站的签名，结果要和网站签好的完全一样。
found = importlib.util.spec_from_file_location("compared", Path(sys.argv[9]) / "desktop-patches.py")
compared = importlib.util.module_from_spec(found)
found.loader.exec_module(compared)
program = compared.new_file(desktop, "YHCPowerOS.exe")
form = {**compared.describe(program), "head": compared.header(program)}
# 小安装程序：正式的一份签名，试装的一份连到这台电脑上的小网站，从那里下载更新包。
site_text = {"origin": sys.argv[5], "name": sys.argv[7], "environment": "staging"}
(work / "starter.exe").write_bytes(starter(desktop, site_text)[0])
(work / "starter-local.exe").write_bytes(starter(desktop, {**site_text, "origin": "http://127.0.0.1:18766"})[0])
content = (work / "update.zip").read_bytes()
served = work / "web/api/v2"
(served / "desktop-update").mkdir(parents=True)
(served / "desktop-update" / hashlib.sha256(content).hexdigest()).write_bytes(content)
(served / "desktop-package").write_text(json.dumps({"sha256": hashlib.sha256(content).hexdigest(), "sizeBytes": len(content)}))
(work / "compared/patches").mkdir(parents=True)
name = hashlib.sha256(b"x").hexdigest()
(work / "compared/patches" / name).write_bytes(b"x")
(work / "compared/patches/index.json").write_text(json.dumps({"patches": [{"name": "YHCPowerOS.exe", "sha256": name, "packedBytes": 1, "from": form, "to": form}]}))
(row,) = patches(work / "compared", update_files(work / "update.zip", "1"), work / "signed", work / "parts")
optional = int.from_bytes(program[60:64], "little") + 24
place, head, made = optional + (128 if program[optional:optional + 2] == b"\x0b\x01" else 144), bytes.fromhex(row["seal"]["head"]), bytearray(program)
made[optional + 64:optional + 68], made[place:place + 8] = head[:4], head[4:]
assert made + base64.b64decode(row["seal"]["tail"]) == (work / "signed/program/YHCPowerOS.exe").read_bytes(), "放上签名后和签好的软件不同"
site |= {".oem/" + file.name: file.read_bytes() for file in (work / "oem").iterdir()}
print(pack(desktop, site, work / "branded.zip", {"catalog/old.txt": work / "old.txt", "components/bill-reader.zip": reader}, work / "signed"))
"@ | python - (Join-Path $repo 'services/platform-api/src/yhcpower_platform') $logo $Desktop $work $Origin $Environment $name ([Convert]::ToBase64String($key.ExportRSAPublicKey())) $PSScriptRoot
if ($LASTEXITCODE) { throw '没有做成安装包' }
Expand-Archive -LiteralPath (Join-Path $work 'package.zip') -DestinationPath (Join-Path $work 'package')
Expand-Archive -LiteralPath (Join-Path $work 'update.zip') -DestinationPath (Join-Path $work 'update')
Expand-Archive -LiteralPath (Join-Path $work 'branded.zip') -DestinationPath (Join-Path $work 'branded')

# 安装程序是 .NET Framework 程序，用 Windows PowerShell 直接调用它安装的那一步，不用点按钮。
$install = Join-Path $work 'install.ps1'
Set-Content -LiteralPath $install -Encoding utf8BOM -Value @'
param([string]$Installer, [string]$Programs, [string]$Name, [string]$Existing, [string]$Destination, [switch]$InUse)
$ErrorActionPreference = 'Stop'
$flags = [Reflection.BindingFlags]'Instance,Static,NonPublic,Public'
$assembly = [Reflection.Assembly]::LoadFrom($Installer)
$type = $assembly.GetType('StandardPortablePayload')
$payload = $type.GetConstructor($flags, $null, [Type[]]@([string]), $null).Invoke(@($Installer))
try {
    $brand = $type.GetField('Brand', $flags).GetValue($payload)
    "网站名称：" + $brand.GetType().GetField('Name', $flags).GetValue($brand)
    # 安装界面默认填写的文件夹要用看得懂的名称；已经装好的软件要能找到，不论它的文件夹叫什么。
    $wizard = $assembly.GetType('StandardPortableDesktop').GetNestedType('Wizard', $flags)
    $wizard.GetField('Programs', $flags).SetValue($null, $Programs)
    $wizard.GetField('Desktop', $flags).SetValue($null, $Programs)
    $window = $wizard.GetConstructors($flags)[0].Invoke(@($payload.PSObject.BaseObject))
    try {
        $default = $wizard.GetField('selectedPath', $flags).GetValue($window)
        $copies = @($wizard.GetField('installed', $flags).GetValue($window).Result | ForEach-Object { $_.GetType().GetField('Folder', $flags).GetValue($_) })
    }
    finally { $window.Dispose() }
    "默认安装位置：$default"
    "已经装好的：$($copies -join '、')"
    if ($default -ne (Join-Path $Programs $Name)) { throw "默认文件夹名称应该是 $Name" }
    if (($(if ($copies) { $copies -join '|' } else { '无' })) -ne $Existing) { throw "找到的已安装软件应该是：$Existing" }
    "版本：" + $type.GetField('Version', $flags).GetValue($payload)
    # 有的安全软件会一直占用刚解压的文件，这时 Windows 不让移动整个文件夹（2026-12-30 有用户因此装不上）。
    $script:held = $null
    $progress = [Action[int]]{ param($done)
        if ($InUse -and !$script:held) {
            $file = Get-ChildItem -LiteralPath (Split-Path $Destination) -Directory -Filter '.yhcpower-extract-*' | Get-ChildItem -Recurse -File | Select-Object -First 1
            $script:held = New-Object IO.FileStream $file.FullName, 'Open', 'Read', 'ReadWrite'
        }
    }
    if ($Destination) { $type.GetMethod('Install', $flags).Invoke($payload, @($Destination, $null, $progress, [Threading.CancellationToken]::None)) }
    if ($InUse -and !$script:held) { throw '没有占用到文件，这项检查无效' }
}
finally { if ($script:held) { $script:held.Dispose() }; $payload.Dispose() }
'@
function Save-Screen([string]$File) {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $area = [Windows.Forms.Screen]::PrimaryScreen.Bounds
    $picture = [Drawing.Bitmap]::new($area.Width, $area.Height)
    $canvas = [Drawing.Graphics]::FromImage($picture)
    $canvas.CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size)
    $picture.Save($File)
    $canvas.Dispose(); $picture.Dispose()
}

# 小安装程序：先单独试下载、断点续传和各种出错的情况，再从界面走一遍，直到打开安装程序。
$starter = Join-Path $work 'starter.exe'
& pwsh.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $work 'sign.ps1') $starter $signing.Thumbprint
if ($LASTEXITCODE) { throw '小安装程序没有签上名' }
& $valid $starter
$parts = 'System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll', 'System.Web.Extensions.dll' | ForEach-Object { "/reference:$_" }
& (Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe') /nologo /codepage:65001 /main:TestSiteStarter "/out:$(Join-Path $work 'test-starter.exe')" @parts (Join-Path $PSScriptRoot 'SiteStarter.cs') (Join-Path $PSScriptRoot 'Test-SiteStarter.cs')
if ($LASTEXITCODE) { throw '小安装程序的检查没有编译成功' }
& (Join-Path $work 'test-starter.exe') $work $(if ($Environment -eq 'staging' -and $Origin -eq 'https://example.com') { $starter })
if ($LASTEXITCODE) { throw '小安装程序没有通过检查' }
$web = Start-Process -FilePath python -ArgumentList '-m', 'http.server', '18766', '--bind', '127.0.0.1', '--directory', "`"$(Join-Path $work 'web')`"" -PassThru -WindowStyle Hidden
$small = $wizard = $null
try {
    Start-Sleep -Seconds 2
    $small = Start-Process -FilePath (Join-Path $work 'starter-local.exe') -PassThru
    for ($second = 0; $second -lt 60 -and !$wizard; $second++) {
        Start-Sleep -Seconds 1
        if ($small.HasExited) { throw "小安装程序自己关闭了，退出码 $($small.ExitCode)" }
        $wizard = Get-Process -Name '双击绿色安装' -ErrorAction SilentlyContinue | Where-Object MainWindowTitle | Select-Object -First 1
    }
    try { Save-Screen (Join-Path $Output 'starter.png') } catch { "没有截到图：$_" }
    if (!$wizard) { throw '小安装程序下载后没有打开安装程序' }
    $wizard.CloseMainWindow() | Out-Null
    if (!$small.WaitForExit(30000)) { throw '安装程序关闭后，小安装程序没有关闭' }
    if (Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'YHCPowerOS-安装下载') -File -Recurse -ErrorAction SilentlyContinue) { throw '小安装程序没有删除下载的文件' }
    "小安装程序 $((Get-Item -LiteralPath $starter).Length) 字节，可以下载、打开安装程序，关闭后清理干净。"
}
finally { $wizard, $small, $web | Where-Object { $_ -and !$_.HasExited } | ForEach-Object { & taskkill.exe /PID $_.Id /T /F | Out-Null } }

$programs = (New-Item -ItemType Directory -Path (Join-Path $work 'programs')).FullName
$suffix = if ($Environment -eq 'staging') { ' 测试版' } else { '' }
# 0.2.24 以前的文件夹是一串编号，新的安装程序要继续在原来的位置升级。
$installed = Join-Path $programs 'site-0123456789abcdef0123456789abcdef'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $install (Join-Path $work 'package/双击绿色安装.exe') $programs "$name$suffix" '无' $installed
if ($LASTEXITCODE) { throw '没有安装成功' }
$data = 'site-data/catalog/old.txt', 'site-data/energy-sample/curves.txt', 'site-data/content/web/models3d/files/model.glbz' | ForEach-Object { Join-Path $installed $_ }
if ($data | Where-Object { !(Test-Path -LiteralPath $_) }) { throw '安装包里的数据没有装上' }
Get-ChildItem -LiteralPath $installed -Recurse -File | ForEach-Object { "$($_.Length) $([IO.Path]::GetRelativePath($installed, $_.FullName))" } | Set-Content (Join-Path $Output 'files.txt')
$busy = Join-Path (New-Item -ItemType Directory -Path (Join-Path $work 'busy')).FullName '占用'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $install (Join-Path $work 'package/双击绿色安装.exe') (Split-Path $busy) "$name$suffix" '无' $busy -InUse
if ($LASTEXITCODE) { throw '解压的文件被占用时，没有安装成功' }
$copied = Get-ChildItem -LiteralPath $busy -Recurse -File | ForEach-Object { "$($_.Length) $([IO.Path]::GetRelativePath($busy, $_.FullName))" }
if (Compare-Object (Get-Content (Join-Path $Output 'files.txt')) $copied) { throw '解压的文件被占用时，安装的文件不完整' }

# 测算用的 Python 和内核能在这台电脑上运行。
& (Join-Path $installed 'resources/load-runtime/python.exe') -B -X utf8 -c "import ctypes, sys, yhc_load.yhc_pv_formal, yhc_load.yhc_coupled_formal; ctypes.CDLL(sys.argv[1]); print('测算运行环境正常')" (Join-Path $installed 'resources/load-runtime/coupled_kernel.dll')
if ($LASTEXITCODE) { throw '测算运行环境不能使用' }

$waited = 0
$program = Start-Process -FilePath (Join-Path $installed 'YHCPowerOS.exe') -WorkingDirectory $installed -PassThru
try {
    foreach ($seconds in 10, 20, 40) {
        Start-Sleep -Seconds ($seconds - $waited)
        $waited = $seconds
        try { Save-Screen (Join-Path $Output "$seconds.png") } catch { "没有截到图：$_" }
        $program.Refresh()
        if ($program.HasExited) { throw "软件打开后自己关闭了，退出码 $($program.ExitCode)" }
        "$seconds 秒：窗口标题 $($program.MainWindowTitle)"
    }
    if (!$program.MainWindowTitle) { throw '软件没有出现窗口' }

    # 软件内升级：软件启动新的安装程序后自己关闭，安装程序换好程序文件，再打开软件。
    $before = $program.Id
    Set-Content -LiteralPath (Join-Path $installed '我的文件.txt') -Value '用户自己放的文件'
    Remove-Item -LiteralPath (Join-Path $installed 'resources/load-runtime/coupled_kernel.dll') -ErrorAction SilentlyContinue
    $upgrade = Start-Process -FilePath (Join-Path $work 'update/双击绿色安装.exe') -ArgumentList '--upgrade', "`"$installed`"", $before -PassThru
    Start-Sleep -Seconds 3
    if (!$program.CloseMainWindow()) { throw '软件不能正常关闭' }
    if (!$program.WaitForExit(20000)) { & taskkill.exe /PID $before /T /F | Out-Null }
    $program = $null
    for ($second = 0; $second -lt 120 -and !$program; $second++) {
        Start-Sleep -Seconds 1
        if ($second -in 5, 60) { try { Save-Screen (Join-Path $Output "upgrade-$second.png") } catch { "没有截到图：$_" } }
        $program = Get-Process -Name YHCPowerOS -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $before -and $_.Path -eq (Join-Path $installed 'YHCPowerOS.exe') } | Select-Object -First 1
    }
    if (!$program) { throw '升级后软件没有自己打开' }
    Start-Sleep -Seconds 15
    try { Save-Screen (Join-Path $Output 'upgraded.png') } catch { "没有截到图：$_" }
    $program.Refresh()
    if ($program.HasExited -or !$program.MainWindowTitle) { throw '升级后的软件没有出现窗口' }
    if (!$upgrade.HasExited) { throw '升级完成后安装程序没有关闭' }
    foreach ($file in $data + (Join-Path $installed '我的文件.txt') + (Join-Path $installed 'resources/load-runtime/coupled_kernel.dll')) {
        if (!(Test-Path -LiteralPath $file)) { throw "升级后缺少 $file" }
    }
    $reader = Join-Path $installed 'resources/bill-reader'
    if (!(Test-Path -LiteralPath (Join-Path $reader 'bill-reader.zip')) -or !(Test-Path -LiteralPath (Join-Path $reader 'bill-reader.txt'))) { throw '旧版本升级后，电费单识别组件没有留下' }
    '软件内升级成功，数据和电费单识别组件都保留。'
    if ((& $sha (Join-Path $installed 'installation-kit/installer.exe')) -ne (& $sha (Join-Path $signed 'installer.exe'))) { throw '装好的软件里没有留下安装程序，用户不能做专属安装包' }
    & $valid (Join-Path $installed 'YHCPowerOS.exe')
    & $valid (Join-Path $installed 'installation-kit/installer.exe')
    & $valid (Join-Path $work 'branded/双击绿色安装.exe')
    '没有签名的旧软件升级后带有签名，用它做的专属安装包也有。'

    & taskkill.exe /PID $program.Id /T /F | Out-Null
    $program = $null
    $own = Join-Path $programs "$brand$suffix"
    # 同名的文件夹已经被别的东西占用时，默认名称后面加编号。
    $taken = New-Item -ItemType Directory -Path (Join-Path $programs "$name$suffix")
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $install (Join-Path $work 'update/双击绿色安装.exe') $programs "$name$suffix (2)" $installed
    if ($LASTEXITCODE) { throw '安装程序没有找到原来的软件' }
    Remove-Item -LiteralPath $taken.FullName
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $install (Join-Path $work 'branded/双击绿色安装.exe') $programs "$brand$suffix" '无' $own
    if ($LASTEXITCODE) { throw '专属安装包没有安装成功' }
    if (!(Test-Path -LiteralPath (Join-Path $own 'site-data/catalog/old.txt'))) { throw '专属安装包里的数据没有装上' }
    if (Test-Path -LiteralPath (Join-Path $own 'resources/bill-reader/bill-reader.zip')) { throw '程序文件里不应该再有电费单识别组件' }
    if (!(Test-Path -LiteralPath (Join-Path $own 'site-data/components/bill-reader.zip'))) { throw '选择放进安装包的电费单识别组件没有装上' }
    $program = Start-Process -FilePath (Join-Path $own 'YHCPowerOS.exe') -WorkingDirectory $own -PassThru
    Start-Sleep -Seconds 20
    try { Save-Screen (Join-Path $Output 'branded.png') } catch { "没有截到图：$_" }
    $program.Refresh()
    if ($program.HasExited) { throw "专属软件打开后自己关闭了，退出码 $($program.ExitCode)" }
    if ($program.MainWindowTitle -notlike "*$brand*") { throw "专属软件没有显示自己的名称，窗口标题是 $($program.MainWindowTitle)" }
    & $valid (Join-Path $own 'YHCPowerOS.exe')
    '专属安装包可以安装，打开后显示自己的名称。'
}
finally {
    if ($program -and !$program.HasExited) { & taskkill.exe /PID $program.Id /T /F | Out-Null }
    Get-ChildItem -LiteralPath $env:APPDATA, $env:LOCALAPPDATA -Directory -Filter 'com.yhcpoweros*' | ForEach-Object {
        $folder = $_
        Get-ChildItem -LiteralPath $folder.FullName -Recurse -File -Force -ErrorAction SilentlyContinue | Where-Object FullName -NotMatch 'EBWebView' | ForEach-Object { "$($_.Length) $($folder.Name)\$([IO.Path]::GetRelativePath($folder.FullName, $_.FullName))" }
    } | Set-Content (Join-Path $Output 'data.txt')
}
'软件可以安装，可以打开，可以升级。'
