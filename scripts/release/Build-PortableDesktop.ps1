param(
    [Parameter(Mandatory)][string]$DesktopExe,
    [Parameter(Mandatory)][string]$Resources,
    [Parameter(Mandatory)][string]$CatalogueSeed,
    [Parameter(Mandatory)][string]$OutputDirectory,
    [switch]$Staging,
    [string]$OemBrandPublicKey,
    [string]$DesktopSignature,
    [string]$ExpectedDesktopSha256,
    [string]$ExpectedPortableWeatherManifestSha256 = $env:YHC_PORTABLE_WEATHER_MANIFEST_SHA256,
    [string]$WeatherPython = 'python',
    [switch]$LegacyEmbedded
)

$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
$DesktopExe = (Resolve-Path -LiteralPath $DesktopExe).Path
$Resources = (Resolve-Path -LiteralPath $Resources).Path
$CatalogueSeed = (Resolve-Path -LiteralPath $CatalogueSeed).Path
if (!$LegacyEmbedded) {
    if (!$ExpectedDesktopSha256) { $ExpectedDesktopSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $DesktopExe).Hash.ToLowerInvariant() }
    if ($ExpectedDesktopSha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'Supply the exact frozen desktop SHA-256.' }
    if (!$DesktopSignature) { $DesktopSignature = "$DesktopExe.minisig" }
    $signature = Get-Item -LiteralPath $DesktopSignature
    if ($signature.PSIsContainer -or $signature.Length -lt 1 -or $signature.Length -gt 4096) {
        throw 'Supply the release signature for the desktop executable.'
    }
    $version = [Diagnostics.FileVersionInfo]::GetVersionInfo($DesktopExe).ProductVersion
    if ($version -cnotmatch '^[0-9]+(?:\.[0-9]+){2,3}(?:[-+][0-9A-Za-z.+-]+)?$' -or $version.Length -gt 80) {
        throw 'The desktop executable must contain a product version.'
    }
}

if ($OemBrandPublicKey) {
    $keyFile = Get-Item -LiteralPath $OemBrandPublicKey
    if ($keyFile.Length -gt 4096 -or $keyFile.Length -lt 1) { throw 'Invalid OEM public key file.' }
    $keyXml = (Get-Content -Raw -LiteralPath $keyFile.FullName).Trim()
    if ($keyXml -cnotmatch '^<RSAKeyValue><Modulus>[A-Za-z0-9+/=]+</Modulus><Exponent>[A-Za-z0-9+/=]+</Exponent></RSAKeyValue>$') {
        throw 'Supply only the OEM publisher RSA public key XML.'
    }
    $key = [Security.Cryptography.RSA]::Create()
    try {
        $key.FromXmlString($keyXml)
        if ($key.KeySize -lt 2048 -or $key.KeySize -gt 4096) { throw 'Invalid OEM public key size.' }
    }
    finally { $key.Dispose() }
}

if (Test-Path -LiteralPath $OutputDirectory) {
    throw 'Choose a new portable release output directory.'
}
$OutputDirectory = (New-Item -ItemType Directory -Path $OutputDirectory).FullName
$work = $OutputDirectory
if (!$LegacyEmbedded) {
    $work = (New-Item -ItemType Directory -Path (Join-Path $OutputDirectory ('.build-' + [Guid]::NewGuid().ToString('N')))).FullName
}
try {
    $compilerArgs = @()
    if ($Staging) { $compilerArgs += '/define:YHC_STAGING' }
    if ($OemBrandPublicKey) {
        $publicKeyPath = Join-Path $work 'oem-brand-public.xml'
        [IO.File]::WriteAllText($publicKeyPath, $keyXml, $utf8)
        $compilerArgs += "/resource:$publicKeyPath,YHCPowerOS.OemBrandPublicKey"
    }

    $payload = (New-Item -ItemType Directory -Path (Join-Path $work 'payload')).FullName
    Copy-Item -LiteralPath $DesktopExe -Destination (Join-Path $payload 'YHCPowerOS.exe')
    $runtime = Join-Path $payload 'resources'
    # Legacy install roots may still contain retired catalog photos.
    $null = New-Item -ItemType Directory -Path $runtime
    foreach ($resource in (Get-ChildItem -LiteralPath $Resources -Force)) {
        if ($resource.Name -eq 'product-images') { continue }
        if ($LegacyEmbedded -or $resource.Name -ne 'first-release') {
            Copy-Item -LiteralPath $resource.FullName -Destination $runtime -Recurse
        }
    }
    Copy-Item -LiteralPath $CatalogueSeed -Destination (Join-Path $payload 'resources/first-release') -Recurse
    if (!$LegacyEmbedded) {
        Copy-Item -LiteralPath $signature.FullName -Destination (Join-Path $payload 'YHCPowerOS.exe.minisig')
    }

    # Verify the staged bytes, not just the source folder. Never strip weather
    # after the desktop embeds its manifest hash. Use the approved slim seed before compiling.
    if (!$LegacyEmbedded) {
        $weather = Join-Path $runtime 'first-release/weather'
        $hasWeather = (Test-Path -LiteralPath $weather) -or
            (@(Get-ChildItem -LiteralPath $runtime -File -Recurse -Force -Filter '*.json.gz' | Where-Object {
                $_.Name -match '^[a-fA-F0-9]{64}\.json\.gz$'
            }).Count -gt 0)
        if ($hasWeather -or $ExpectedPortableWeatherManifestSha256) {
            if ($ExpectedPortableWeatherManifestSha256 -cnotmatch '^[a-f0-9]{64}$') {
                throw 'Supply the exact slim weather manifest SHA-256 used to build this desktop executable.'
            }
            $weatherCheck = & $WeatherPython (Join-Path $PSScriptRoot 'check-green-weather.py') $runtime --manifest-sha256 $ExpectedPortableWeatherManifestSha256
            if ($LASTEXITCODE -ne 0) { throw 'Standard green weather payload verification failed; no installer produced.' }
            Write-Verbose ($weatherCheck -join [Environment]::NewLine)
        }
    }

    $files = @(Get-ChildItem -LiteralPath $payload -File -Recurse -Force | Sort-Object FullName)
    $hashes = foreach ($file in $files) {
        $name = [IO.Path]::GetRelativePath($payload, $file.FullName).Replace('\','/')
        $sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName).Hash.ToLowerInvariant()
        if (!$LegacyEmbedded -and $name -ceq 'YHCPowerOS.exe' -and $sha -cne $ExpectedDesktopSha256) {
            throw 'Frozen desktop changed in staging; no installer may be produced.'
        }
        if (!$LegacyEmbedded -and $name -ceq 'YHCPowerOS.exe') {
            $version = [Diagnostics.FileVersionInfo]::GetVersionInfo($file.FullName).ProductVersion
            if ($version -cnotmatch '^[0-9]+(?:\.[0-9]+){2,3}(?:[-+][0-9A-Za-z.+-]+)?$' -or $version.Length -gt 80) {
                throw 'The staged desktop must contain a product version.'
            }
        }
        if ($LegacyEmbedded) { "$sha  $name" }
        else { [string]::Join([char]9, @($sha, $file.Length.ToString([Globalization.CultureInfo]::InvariantCulture), $name)) }
    }
    $manifest = Join-Path $payload 'SHA256SUMS.txt'
    [IO.File]::WriteAllLines($manifest, $hashes, $utf8)

    $source = @(
        (Join-Path $PSScriptRoot 'PortableDesktop.cs')
        (Join-Path $PSScriptRoot 'OemDesktopPackage.cs')
    )
    $icon = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../apps/desktop/src-tauri/icons/icon.ico')).Path
    if ($LegacyEmbedded) {
        $zip = Join-Path $work 'portable-payload.zip'
        [IO.Compression.ZipFile]::CreateFromDirectory($payload, $zip, [IO.Compression.CompressionLevel]::Optimal, $false)
        $name = if ($Staging) { 'YHCPowerOS-测试版-绿色解压.exe' } else { 'YHCPowerOS-正式版-绿色解压.exe' }
        $compilerArgs += '/define:YHC_LEGACY_EMBEDDED', "/resource:$zip,YHCPowerOS.PortablePayload"
    } else {
        $name = '双击绿色安装.exe'
        $zip = Join-Path $work '程序压缩包.zip'
        $archive = [IO.Compression.ZipFile]::Open($zip, [IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($file in ($files + (Get-Item -LiteralPath $manifest))) {
                $entry = [IO.Path]::GetRelativePath($payload, $file.FullName).Replace('\','/')
                $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                    $archive, $file.FullName, $entry, [IO.Compression.CompressionLevel]::Optimal)
            }
        }
        finally { $archive.Dispose() }
        $release = Join-Path $work 'release.txt'
        $manifestHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $manifest).Hash.ToLowerInvariant()
        [IO.File]::WriteAllLines($release, @($version, $manifestHash), $utf8)
        $compilerArgs += "/resource:$release,YHCPowerOS.PortableRelease", "/resource:$icon,YHCPowerOS.OfficialIcon"
        $source += (Join-Path $PSScriptRoot 'StandardPortableDesktop.cs'), (Join-Path $PSScriptRoot 'StandardPortablePayload.cs'), (Join-Path $PSScriptRoot 'InstalledCopy.cs')
        $metadata = Join-Path $work 'PortableAssemblyInfo.cs'
        $fileVersion = ($version -split '[-+]')[0]
        [IO.File]::WriteAllText($metadata, @"
using System.Reflection;
[assembly: AssemblyTitle("源和储绿色安装")]
[assembly: AssemblyProduct("源和储 YHCPowerOS")]
[assembly: AssemblyCompany("深圳市源和储新能源科技有限公司")]
[assembly: AssemblyFileVersion("$fileVersion")]
[assembly: AssemblyInformationalVersion("$version")]
"@, $utf8)
        $source += $metadata
        $compilerArgs += "/win32manifest:$(Join-Path $PSScriptRoot 'StandardPortableDesktop.manifest')"
    }

    $extractor = Join-Path $work $name
    $csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $compilerArgs += '/nologo', '/codepage:65001', '/target:winexe', '/optimize+',
        '/reference:System.IO.Compression.dll', '/reference:System.Windows.Forms.dll',
        '/reference:System.Drawing.dll', '/reference:System.Web.Extensions.dll', '/reference:System.Security.dll', '/reference:System.Management.dll',
        "/win32icon:$icon", "/out:$extractor"
    & $csc @compilerArgs @source
    if ($LASTEXITCODE -ne 0) {
        throw 'Failed to compile the green release extractor.'
    }
    if (!$LegacyEmbedded) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot '安装前阅读.txt') -Destination $OutputDirectory
        Move-Item -LiteralPath $zip, $extractor -Destination $OutputDirectory
    }
    Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $OutputDirectory $name)
}
finally {
    if (!$LegacyEmbedded) {
        $resolved = (Resolve-Path -LiteralPath $work).Path
        if ((Split-Path -LiteralPath $resolved) -eq $OutputDirectory -and
            ([IO.Path]::GetFileName($resolved) -match '^\.build-[0-9a-f]{32}$')) {
            Remove-Item -LiteralPath $resolved -Recurse
        }
    }
}
