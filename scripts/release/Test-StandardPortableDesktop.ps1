$ErrorActionPreference = 'Stop'
$test = Join-Path ([IO.Path]::GetTempPath()) ("yhc-standard-check-" + [Guid]::NewGuid().ToString("N"))
$null = New-Item -ItemType Directory -Path $test
$key = [Security.Cryptography.RSA]::Create(2048)
$utf8 = [Text.UTF8Encoding]::new($false)
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'

function Assert-True([bool]$Condition, [string]$Message) {
    if (!$Condition) { throw $Message }
}

function FileHash([string]$Path) {
    (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
}

try {
    $resources = Join-Path $test 'resources'
    $catalogue = Join-Path $test 'catalogue'
    $null = New-Item -ItemType Directory -Path $resources, $catalogue
    [IO.File]::WriteAllText((Join-Path $resources 'runtime.txt'), 'release runtime')
    $bundled = (New-Item -ItemType Directory -Path (Join-Path $resources 'first-release')).FullName
    [IO.File]::WriteAllText((Join-Path $bundled 'stale.txt'), 'previous catalog')
    [IO.File]::WriteAllText((Join-Path $catalogue 'seed.txt'), 'release data')
    $app = Join-Path $test 'DesktopFixture.exe'
    $appSource = Join-Path $test 'DesktopFixture.cs'
    [IO.File]::WriteAllText($appSource, @'
[assembly: System.Reflection.AssemblyInformationalVersion("1.2.3")]
internal static class App { private static void Main() {} }
'@, $utf8)
    & $csc /nologo "/out:$app" $appSource
    Assert-True ($LASTEXITCODE -eq 0) 'Could not compile the fixture desktop.'
    $appSignature = $app + '.minisig'
    [IO.File]::WriteAllText($appSignature, 'synthetic desktop signature', $utf8)
    $publicKey = Join-Path $test 'brand-public.xml'
    [IO.File]::WriteAllText($publicKey, $key.ToXmlString($false), $utf8)

    $official = Join-Path $test '官方 release'
    & (Join-Path $PSScriptRoot 'Build-PortableDesktop.ps1') -DesktopExe $app -Resources $resources -CatalogueSeed $catalogue -OutputDirectory $official -Staging -OemBrandPublicKey $publicKey | Out-Null
    $threeFiles = @(Get-ChildItem -LiteralPath $official -Force | Select-Object -ExpandProperty Name)
    Assert-True ($threeFiles.Count -eq 3 -and '双击绿色安装.exe' -cin $threeFiles -and
        '程序压缩包.zip' -cin $threeFiles -and '安装前阅读.txt' -cin $threeFiles) 'The official builder must produce the three standard files.'
    $installer = Join-Path $official '双击绿色安装.exe'
    # A concurrent change to the staged copy must not become a new trusted manifest.
    function Copy-Item {
        param([string]$LiteralPath,[string]$Destination,[switch]$Recurse)
        Microsoft.PowerShell.Management\Copy-Item @PSBoundParameters
        if($LiteralPath -eq $app -and [IO.Path]::GetFileName($Destination) -eq 'YHCPowerOS.exe') {
            $changed=[IO.File]::OpenWrite($Destination)
            try { $changed.WriteByte(88); $changed.WriteByte(88) } finally { $changed.Dispose() }
        }
    }
    try {
        $refused=$false
        $changedRelease=Join-Path $test 'changed staged copy'
        try {
            & (Join-Path $PSScriptRoot 'Build-PortableDesktop.ps1') -DesktopExe $app -Resources $resources -CatalogueSeed $catalogue -OutputDirectory $changedRelease -Staging -OemBrandPublicKey $publicKey -ExpectedDesktopSha256 (FileHash $app) | Out-Null
        } catch {
            if($_.Exception.Message -like '*Frozen desktop changed in staging*') {$refused=$true} else {throw}
        }
        Assert-True ($refused -and !(Test-Path -LiteralPath (Join-Path $changedRelease '双击绿色安装.exe'))) 'A changed staged executable was accepted.'
    } finally {Remove-Item -LiteralPath Function:Copy-Item}
    Assert-True ([Diagnostics.FileVersionInfo]::GetVersionInfo($installer).ProductVersion -ceq '1.2.3') 'The real installer must carry the exact payload product version before Windows signing.'
    $payload = Join-Path $official '程序压缩包.zip'
    Assert-True ((FileHash (Join-Path $official '安装前阅读.txt')) -ceq (FileHash (Join-Path $PSScriptRoot '安装前阅读.txt'))) 'The release changed the approved instructions.'

    $brandDir = Join-Path $test 'brand assets'
    $null = New-Item -ItemType Directory -Path $brandDir
    $logo = Join-Path $brandDir 'oem-logo.png'
    [IO.File]::WriteAllBytes($logo, [Convert]::FromBase64String(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jKx0AAAAASUVORK5CYII='))
    $installerSignature = Join-Path $brandDir 'installer.minisig'
    [IO.File]::WriteAllText($installerSignature, 'synthetic installer signature', $utf8)
    $descriptor = [ordered]@{
        schemaVersion = 1
        organizationId = '00000000-0000-4000-8000-000000000001'
        displayName = '衡阳验收团队'
        environment = 'staging'
        logoSha256 = (FileHash $logo)
        installerSha256 = (FileHash $installer)
        installerSignatureSha256 = (FileHash $installerSignature)
    }
    $descriptorBytes = $utf8.GetBytes(($descriptor | ConvertTo-Json -Compress))
    [IO.File]::WriteAllBytes((Join-Path $brandDir 'oem-brand.json'), $descriptorBytes)
    [IO.File]::WriteAllBytes((Join-Path $brandDir 'oem-brand.sig'), $key.SignData(
        $descriptorBytes, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1))

    function Copy-Package([string]$Name) {
        $path = Join-Path $test $Name
        Copy-Item -LiteralPath $official -Destination $path -Recurse
        $path
    }
    function Update-Zip([string]$Folder, [scriptblock]$Update) {
        $zip = [IO.Compression.ZipFile]::Open((Join-Path $Folder '程序压缩包.zip'), [IO.Compression.ZipArchiveMode]::Update)
        try { & $Update $zip }
        finally { $zip.Dispose() }
    }

    $oem = Copy-Package 'OEM release'
    Update-Zip $oem { param($zip)
        foreach ($file in Get-ChildItem -LiteralPath $brandDir) {
            $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, ('.oem/' + $file.Name))
        }
    }

    $invalidBrand = Join-Path $test 'Invalid OEM'
    Copy-Item -LiteralPath $oem -Destination $invalidBrand -Recurse
    Update-Zip $invalidBrand { param($zip) $zip.GetEntry('.oem/oem-brand.sig').Delete() }

    $tampered = Copy-Package 'Tampered'
    Update-Zip $tampered { param($zip)
        $zip.GetEntry('resources/runtime.txt').Delete()
        $entry = $zip.CreateEntry('resources/runtime.txt').Open()
        try { $entry.Write($utf8.GetBytes('altered runtime'), 0, 15) }
        finally { $entry.Dispose() }
    }

    $extra = Copy-Package 'Extra'
    Update-Zip $extra { param($zip) $null = $zip.CreateEntry('resources/unpublished.exe') }

    $duplicate = Copy-Package 'Duplicate'
    Update-Zip $duplicate { param($zip) $null = $zip.CreateEntry('resources/RUNTIME.TXT') }

    $manifestChanged = Copy-Package 'Manifest changed'
    Update-Zip $manifestChanged { param($zip)
        $zip.GetEntry('SHA256SUMS.txt').Delete()
        $null = $zip.CreateEntry('SHA256SUMS.txt')
    }

    $traversal = Copy-Package 'Traversal'
    Update-Zip $traversal { param($zip) $null = $zip.CreateEntry('resources/../../escaped.txt') }

    $missing = Copy-Package 'Missing'
    Remove-Item -LiteralPath (Join-Path $missing '程序压缩包.zip')
    $harness = Join-Path $test 'TestStandardPortable.exe'
    & $csc /nologo /codepage:65001 /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "/out:$harness" (Join-Path $PSScriptRoot 'Test-StandardPortableDesktop.cs')
    Assert-True ($LASTEXITCODE -eq 0) 'Could not compile the installation check.'
    & $harness $test (FileHash $app) (FileHash $appSignature)
    Assert-True ($LASTEXITCODE -eq 0) 'Standard package checks failed.'
}
finally {
    $key.Dispose()
    $resolved = (Resolve-Path -LiteralPath $test).Path
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if ($resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
        ([IO.Path]::GetFileName($resolved) -match '^yhc-standard-check-[0-9a-f]{32}$')) {
        Remove-Item -LiteralPath $resolved -Recurse
    }
}
