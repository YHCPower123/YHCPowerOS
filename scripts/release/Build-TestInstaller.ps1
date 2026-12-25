#requires -Version 7
<#
把编译好的测试版做成交付形式：
  源和储-绿色安装-测试版-<版本>.zip   发给用户的压缩包，里面是「双击绿色安装.exe」「程序压缩包.zip」「安装前阅读.txt」
  服务器-专属安装包\                  测试服务器用的软件公钥，很小；换了签名密钥才要更新（见 deploy/site/OEM安装包.md）
打包沿用正式版的 Build-PortableDesktop.ps1。-SigningDirectory 只放测试用的签名，必须在仓库以外。
-OemPublicDer 是品牌公钥，要和编译程序时用的是同一个文件。
#>
param(
    [Parameter(Mandatory)][string]$DesktopExe,
    [Parameter(Mandatory)][string]$Resources,
    [Parameter(Mandatory)][string]$SigningDirectory,
    [Parameter(Mandatory)][string]$OemPublicDer,
    [Parameter(Mandatory)][string]$WeatherManifestSha256,
    [Parameter(Mandatory)][string]$Python,
    [Parameter(Mandatory)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
if (Test-Path -LiteralPath $OutputDirectory) { throw "输出文件夹已存在：$OutputDirectory" }
$out = (New-Item -ItemType Directory -Path $OutputDirectory).FullName
$signer = Join-Path $PSScriptRoot 'test-signature.mjs'
$work = (New-Item -ItemType Directory -Path (Join-Path $out '.w')).FullName
try {
    $exe = Join-Path $work 'YHCPowerOS.exe'
    Copy-Item -LiteralPath $DesktopExe -Destination $exe
    & node $signer sign $SigningDirectory $exe
    if ($LASTEXITCODE) { throw '程序签名没有完成' }

    $rsa = [Security.Cryptography.RSA]::Create()
    try {
        $read = 0
        $rsa.ImportRSAPublicKey([IO.File]::ReadAllBytes($OemPublicDer), [ref]$read)
        $brandKey = Join-Path $work 'oem-public.xml'
        [IO.File]::WriteAllText($brandKey, $rsa.ToXmlString($false))
    } finally { $rsa.Dispose() }

    $version = [Diagnostics.FileVersionInfo]::GetVersionInfo($exe).ProductVersion
    $name = "源和储-绿色安装-测试版-$version"
    # 先用很短的文件夹名打包：天气文件名很长，路径超过 Windows 的长度限制会打包失败。
    $folder = Join-Path $work 'p'
    & (Join-Path $PSScriptRoot 'Build-PortableDesktop.ps1') -DesktopExe $exe -Resources $Resources `
        -CatalogueSeed (Join-Path $Resources 'first-release') -OutputDirectory $folder -Staging -OemBrandPublicKey $brandKey `
        -ExpectedPortableWeatherManifestSha256 $WeatherManifestSha256 -WeatherPython $Python | Out-Null

    $installer = Join-Path $work 'installer.exe'
    Copy-Item -LiteralPath (Join-Path $folder '双击绿色安装.exe') -Destination $installer
    & node $signer sign $SigningDirectory $installer
    if ($LASTEXITCODE) { throw '安装程序签名没有完成' }
    & (Join-Path $PSScriptRoot 'Add-InstallerSignature.ps1') -Folder $folder -Signature "$installer.minisig"

    $server = (New-Item -ItemType Directory -Path (Join-Path $out '服务器-专属安装包')).FullName
    Copy-Item -LiteralPath (Join-Path $SigningDirectory 'test-program-public.key') -Destination (Join-Path $server 'software-key.pub')
    [IO.File]::WriteAllText((Join-Path $server 'PUBLIC-KEY-SHA256'), "$((Get-FileHash -LiteralPath $OemPublicDer).Hash.ToLowerInvariant())`n")
    $sums = foreach ($file in 'software-key.pub', 'PUBLIC-KEY-SHA256') { "$((Get-FileHash -LiteralPath (Join-Path $server $file)).Hash.ToLowerInvariant())  $file`n" }
    [IO.File]::WriteAllText((Join-Path $server 'SHA256SUMS'), -join $sums)

    $zip = Join-Path $out "$name.zip"
    Rename-Item -LiteralPath $folder -NewName $name
    $folder = Join-Path $work $name
    # 程序压缩包已经压缩过，外层不再压缩。
    [IO.Compression.ZipFile]::CreateFromDirectory($folder, $zip, [IO.Compression.CompressionLevel]::NoCompression, $true, [Text.Encoding]::UTF8)
    Get-FileHash -Algorithm SHA256 -LiteralPath $zip
}
finally { Remove-Item -LiteralPath $work -Recurse -Force }
