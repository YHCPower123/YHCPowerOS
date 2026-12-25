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
internal static class App {
    // "wait" stands for the open program, a path to a script for the reader of example data.
    private static void Main(string[] args) {
        if (args.Length == 0) return;
        if (args[0] == "wait") { System.Threading.Thread.Sleep(60000); return; }
        string viewer = System.IO.Path.Combine(System.IO.Path.GetDirectoryName(args[0]), "plant-viewer");
        for (int i = 0; i < 600 && System.IO.File.GetLastWriteTimeUtc(viewer) > System.DateTime.UtcNow.AddMinutes(-5); i++)
            System.Threading.Thread.Sleep(100);
    }
}
'@, $utf8)
    function New-App([string]$Path, [string]$Version, [string]$Channel) {
        $source = Join-Path $test "App-$Version.cs"
        [IO.File]::WriteAllText($source, [IO.File]::ReadAllText($appSource).Replace('1.2.3', $Version), $utf8)
        & $csc /nologo "/out:$Path" $source
        Assert-True ($LASTEXITCODE -eq 0) 'Could not compile the fixture desktop.'
        $bytes = [IO.File]::ReadAllBytes($Path) + $utf8.GetBytes("com.yhcpoweros.product.$Channel")
        [IO.File]::WriteAllBytes($Path, $bytes)
    }
    New-App $app '1.2.3' 'staging'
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
    function Write-Brand([string]$Folder, [string]$Installer, [string]$Name, [int]$Organization) {
        $descriptor = [ordered]@{
            schemaVersion = 1
            organizationId = "00000000-0000-4000-8000-00000000000$Organization"
            displayName = $Name
            environment = 'staging'
            logoSha256 = (FileHash $logo)
            installerSha256 = (FileHash $Installer)
            installerSignatureSha256 = (FileHash $installerSignature)
        }
        $descriptorBytes = $utf8.GetBytes(($descriptor | ConvertTo-Json -Compress))
        [IO.File]::WriteAllBytes((Join-Path $Folder 'oem-brand.json'), $descriptorBytes)
        [IO.File]::WriteAllBytes((Join-Path $Folder 'oem-brand.sig'), $key.SignData(
            $descriptorBytes, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1))
    }
    Write-Brand $brandDir $installer '衡阳验收团队' 1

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

    $null = Copy-Package 'Unsigned'
    # What every published package carries.
    & (Join-Path $PSScriptRoot 'Add-InstallerSignature.ps1') -Folder $official -Signature $installerSignature
    $refused = $false
    try { & (Join-Path $PSScriptRoot 'Add-InstallerSignature.ps1') -Folder $official -Signature $installerSignature } catch { $refused = $true }
    Assert-True $refused 'A second installer signature was accepted.'

    $oem = Copy-Package 'OEM release'
    Update-Zip $oem { param($zip)
        foreach ($file in Get-ChildItem -LiteralPath $brandDir -Exclude 'installer.minisig') {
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

    # The next version, for upgrades: a standard package, the same brand under a new name, another brand.
    $next = Join-Path $test 'NextFixture.exe'
    New-App $next '1.2.10' 'staging'
    [IO.File]::WriteAllText("$next.minisig", 'synthetic desktop signature', $utf8)
    Remove-Item -LiteralPath (Join-Path $resources 'runtime.txt')
    [IO.File]::WriteAllText((Join-Path $resources 'next.txt'), 'next runtime')
    $nextRelease = Join-Path $test 'Next release'
    & (Join-Path $PSScriptRoot 'Build-PortableDesktop.ps1') -DesktopExe $next -Resources $resources -CatalogueSeed $catalogue -OutputDirectory $nextRelease -Staging -OemBrandPublicKey $publicKey | Out-Null
    & (Join-Path $PSScriptRoot 'Add-InstallerSignature.ps1') -Folder $nextRelease -Signature $installerSignature
    foreach ($brand in @{ Folder = 'Next OEM'; Name = '衡阳新名称'; Id = 1 }, @{ Folder = 'Other OEM'; Name = '另一品牌'; Id = 2 }) {
        $folder = Join-Path $test $brand.Folder
        Copy-Item -LiteralPath $nextRelease -Destination $folder -Recurse
        $files = (New-Item -ItemType Directory -Path (Join-Path $test "$($brand.Folder) files")).FullName
        Copy-Item -LiteralPath $logo -Destination $files
        Write-Brand $files (Join-Path $folder '双击绿色安装.exe') $brand.Name $brand.Id
        Update-Zip $folder { param($zip)
            foreach ($file in Get-ChildItem -LiteralPath $files) {
                $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, ('.oem/' + $file.Name))
            }
        }
    }
    $broken = Join-Path $test 'Next tampered'
    Copy-Item -LiteralPath $nextRelease -Destination $broken -Recurse
    Update-Zip $broken { param($zip)
        $zip.GetEntry('resources/next.txt').Delete()
        $entry = $zip.CreateEntry('resources/next.txt').Open()
        try { $entry.Write($utf8.GetBytes('NEXT RUNTIME'), 0, 12) } finally { $entry.Dispose() }
    }
    # The same files, but a program of the other edition.
    New-App (Join-Path $test 'ProductionFixture.exe') '1.2.3' 'production'

    $harness = Join-Path $test 'TestStandardPortable.exe'
    & $csc /nologo /codepage:65001 /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Security.dll "/out:$harness" (Join-Path $PSScriptRoot 'Test-StandardPortableDesktop.cs') (Join-Path $PSScriptRoot 'Test-InstalledCopy.cs')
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
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
