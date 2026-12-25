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

$env:PYTHONUTF8 = '1'
@"
import json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from desktop_package import pack
logo = Path(sys.argv[2]).read_bytes()
site = {"schemaVersion": 1, "origin": sys.argv[5], "environment": sys.argv[6], "name": sys.argv[7]}
print(pack(Path(sys.argv[3]), {".oem/site.json": json.dumps(site, ensure_ascii=False).encode(), ".oem/logo.png": logo}, Path(sys.argv[4])))
"@ | python - (Join-Path $repo 'services/platform-api/src/yhcpower_platform') $logo $Desktop (Join-Path $work 'package.zip') $Origin $Environment $name
if ($LASTEXITCODE) { throw '没有做成安装包' }
Expand-Archive -LiteralPath (Join-Path $work 'package.zip') -DestinationPath (Join-Path $work 'package')

# 安装程序是 .NET Framework 程序，用 Windows PowerShell 直接调用它安装的那一步，不用点按钮。
$install = Join-Path $work 'install.ps1'
Set-Content -LiteralPath $install -Encoding utf8BOM -Value @'
param([string]$Installer, [string]$Destination)
$ErrorActionPreference = 'Stop'
$flags = [Reflection.BindingFlags]'Instance,Static,NonPublic,Public'
$assembly = [Reflection.Assembly]::LoadFrom($Installer)
$type = $assembly.GetType('StandardPortablePayload')
$payload = $type.GetConstructor($flags, $null, [Type[]]@([string]), $null).Invoke(@($Installer))
try {
    $brand = $type.GetField('Brand', $flags).GetValue($payload)
    "网站名称：" + $brand.GetType().GetField('Name', $flags).GetValue($brand)
    "版本：" + $type.GetField('Version', $flags).GetValue($payload)
    $type.GetMethod('Install', $flags).Invoke($payload, @($Destination, $null, [Action[int]]{ param($done) }, [Threading.CancellationToken]::None))
}
finally { $payload.Dispose() }
'@
$installed = Join-Path $work '试装'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $install (Join-Path $work 'package/双击绿色安装.exe') $installed
if ($LASTEXITCODE) { throw '没有安装成功' }
Get-ChildItem -LiteralPath $installed -Recurse -File | ForEach-Object { "$($_.Length) $([IO.Path]::GetRelativePath($installed, $_.FullName))" } | Set-Content (Join-Path $Output 'files.txt')

# 测算用的 Python 和内核能在这台电脑上运行。
& (Join-Path $installed 'resources/load-runtime/python.exe') -B -X utf8 -c "import ctypes, sys, yhc_load.yhc_pv_formal, yhc_load.yhc_coupled_formal; ctypes.CDLL(sys.argv[1]); print('测算运行环境正常')" (Join-Path $installed 'resources/load-runtime/coupled_kernel.dll')
if ($LASTEXITCODE) { throw '测算运行环境不能使用' }

function Save-Screen([string]$File) {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $area = [Windows.Forms.Screen]::PrimaryScreen.Bounds
    $picture = [Drawing.Bitmap]::new($area.Width, $area.Height)
    $canvas = [Drawing.Graphics]::FromImage($picture)
    $canvas.CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size)
    $picture.Save($File)
    $canvas.Dispose(); $picture.Dispose()
}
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
}
finally {
    if (!$program.HasExited) { & taskkill.exe /PID $program.Id /T /F | Out-Null }
    Get-ChildItem -LiteralPath $env:APPDATA, $env:LOCALAPPDATA -Directory -Filter 'com.yhcpoweros*' | ForEach-Object {
        $folder = $_
        Get-ChildItem -LiteralPath $folder.FullName -Recurse -File -Force -ErrorAction SilentlyContinue | Where-Object FullName -NotMatch 'EBWebView' | ForEach-Object { "$($_.Length) $($folder.Name)\$([IO.Path]::GetRelativePath($folder.FullName, $_.FullName))" }
    } | Set-Content (Join-Path $Output 'data.txt')
}
'软件可以安装，可以打开。'
