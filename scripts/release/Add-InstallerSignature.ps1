#requires -Version 7
<#
把安装程序的签名放进同一次打包的「程序压缩包.zip」。安装时会把安装程序和签名留在安装文件夹里，
用户就能在自己电脑上生成专属安装包，不用从服务器下载。每次打包、签好安装程序以后运行一次，再做成发给用户的压缩包。
正式版的签名由负责人用正式的软件签名密钥完成；这里只用签好的文件，不接触密钥。
#>
param(
    [Parameter(Mandatory)][string]$Folder,
    [Parameter(Mandatory)][string]$Signature
)
$ErrorActionPreference = 'Stop'
$file = Get-Item -LiteralPath $Signature
if ($file.Length -lt 1 -or $file.Length -gt 4096) { throw '安装程序的签名不正确' }
$archive = [IO.Compression.ZipFile]::Open((Join-Path (Resolve-Path -LiteralPath $Folder).Path '程序压缩包.zip'), [IO.Compression.ZipArchiveMode]::Update)
try {
    if ($archive.GetEntry('.oem/installer.minisig')) { throw '这个压缩包已经有安装程序的签名' }
    $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, '.oem/installer.minisig')
}
finally { $archive.Dispose() }
