$ErrorActionPreference = 'Stop'
$test = Join-Path ([IO.Path]::GetTempPath()) ("yhc-oem-check-" + [Guid]::NewGuid().ToString("N"))
$null = New-Item -ItemType Directory -Path $test
$key = [Security.Cryptography.RSA]::Create(2048)
$utf8 = [Text.UTF8Encoding]::new($false)
function Assert-True([bool]$Condition, [string]$Message) {
    if (!$Condition) { throw $Message }
}
function FileHash([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

try {
    $privateDir = Join-Path $test 'test-inputs'
    $brandDir = Join-Path $test 'brand-inputs'
    $null = New-Item -ItemType Directory -Path $privateDir, $brandDir, (Join-Path $test 'resources'), (Join-Path $test 'catalogue')
    $app = Join-Path $privateDir 'YHCPowerOS.exe'
    [IO.File]::WriteAllText($app, 'synthetic application', $utf8)
    $publicKey = Join-Path $test 'brand-public.xml'
    [IO.File]::WriteAllText($publicKey, $key.ToXmlString($false), $utf8)
    $build = Join-Path $test 'build'
    & (Join-Path $PSScriptRoot 'Build-PortableDesktop.ps1') -DesktopExe $app -Resources (Join-Path $test 'resources') `
        -CatalogueSeed (Join-Path $test 'catalogue') -OutputDirectory $build -Staging -OemBrandPublicKey $publicKey -LegacyEmbedded | Out-Null
    $installer = (Get-ChildItem -LiteralPath $build -Filter '*.exe').FullName
    $installerSignature = Join-Path $brandDir 'YHCPowerOS-Setup.exe.minisig'
    [IO.File]::WriteAllText($installerSignature, 'synthetic signature asset for a pinned installer', $utf8)
    $logo = Join-Path $brandDir 'oem-logo.png'
    [IO.File]::WriteAllBytes($logo, [Convert]::FromBase64String(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jKx0AAAAASUVORK5CYII='))
    $descriptor = [ordered]@{
        schemaVersion = 1
        organizationId = '00000000-0000-4000-8000-000000000001'
        displayName = '衡阳测试团队'
        environment = 'staging'
        logoSha256 = (FileHash $logo)
        installerSha256 = (FileHash $installer)
        installerSignatureSha256 = (FileHash $installerSignature)
    }
    $descriptorPath = Join-Path $brandDir 'oem-brand.json'
    $brandSignature = Join-Path $brandDir 'oem-brand.sig'
    function Sign-Descriptor {
        $descriptorBytes = $utf8.GetBytes(($descriptor | ConvertTo-Json -Compress))
        [IO.File]::WriteAllBytes($descriptorPath, $descriptorBytes)
        [IO.File]::WriteAllBytes($brandSignature, $key.SignData(
            $descriptorBytes, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1))
    }
    function Build-Oem([string]$OutputZip) {
        $process = Start-Process -FilePath $installer `
            -ArgumentList ('--package-oem "{0}" "{1}"' -f $brandDir, $OutputZip) -Wait -PassThru -WindowStyle Hidden
        return $process.ExitCode
    }
    Sign-Descriptor
    $package = Join-Path $test 'OEM.zip'
    Assert-True ((Build-Oem $package) -eq 0) 'The approved OEM package did not build.'
    $extracted = Join-Path $test 'extracted'
    [IO.Compression.ZipFile]::ExtractToDirectory($package, $extracted)
    $names = @(Get-ChildItem -LiteralPath $extracted -File | Sort-Object Name | ForEach-Object Name)
    Assert-True (($names -join ',') -ceq 'oem-brand.json,oem-brand.sig,oem-logo.png,YHCPowerOS-Setup.exe,YHCPowerOS-Setup.exe.minisig') 'Unexpected files in OEM package.'
    Assert-True ((FileHash (Join-Path $extracted 'YHCPowerOS-Setup.exe')) -ceq (FileHash $installer)) 'The package changed the installer.'
    $installCheck = Join-Path $test 'CheckInstalledBrand.cs'
    [IO.File]::WriteAllText($installCheck, @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;

internal static class CheckInstalledBrand
{
    [STAThread]
    private static int Main(string[] args)
    {
        try { Check(args); return 0; }
        catch (Exception error)
        {
            while (error != null)
            {
                Console.Error.WriteLine(error.GetType().FullName + ": " + error.Message);
                error = error.InnerException;
            }
            return 1;
        }
    }

    private static void Check(string[] args)
    {
        var assembly = Assembly.LoadFrom(args[0]);
        var portable = assembly.GetType("PortableDesktop", true);
        var oem = assembly.GetType("OemDesktopPackage", true);
        const BindingFlags flags = BindingFlags.NonPublic | BindingFlags.Static;
        var brand = oem.GetMethod("ReadAdjacent", flags).Invoke(null, new object[] { args[0] });
        if (brand == null)
            throw new Exception("No organization brand was read from the package.");
        if (oem.GetMethod("ReadAdjacent", flags).Invoke(null, new object[] { args[2] }) != null)
            throw new Exception("The same installer without a brand descriptor must stay unbranded.");
        var install = Path.Combine(args[1], "installation");
        var desktop = Path.Combine(args[1], "desktop");
        Directory.CreateDirectory(desktop);
        using (var payload = assembly.GetManifestResourceStream("YHCPowerOS.PortablePayload"))
            portable.GetMethod("ExtractWithBrand", flags).Invoke(null, new object[] { payload, install, brand });
        portable.GetMethod("CreateShortcut", flags).Invoke(null, new object[] { install, desktop, brand });
        var config = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(
            File.ReadAllText(Path.Combine(install, "brand/config.json")));
        if ((string)config["name"] != "衡阳测试团队" || !(bool)config["testBrand"])
            throw new Exception("Brand configuration was not installed.");
        var shortcut = Directory.GetFiles(desktop, "*.lnk").Single();
        var iconPath = Path.Combine(install, "brand", "icon.ico");
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        try
        {
            dynamic link = shell.CreateShortcut(shortcut);
            try
            {
                if (link.TargetPath != Path.Combine(install, "YHCPowerOS.exe"))
                    throw new Exception("Unexpected shortcut target: " + link.TargetPath);
                if (((string)link.IconLocation).Replace(" ", "") != (iconPath + ",0").Replace(" ", ""))
                    throw new Exception("Unexpected shortcut icon: " + link.IconLocation);
                if (!Path.GetFileName(shortcut).StartsWith("衡阳测试团队 ", StringComparison.Ordinal))
                    throw new Exception("Unexpected shortcut name: " + shortcut);
            }
            finally { Marshal.FinalReleaseComObject(link); }
        }
        finally { Marshal.FinalReleaseComObject(shell); }
        if (!File.ReadAllBytes(Path.Combine(install, "brand/logo.png")).SequenceEqual(
            File.ReadAllBytes(Path.Combine(Path.GetDirectoryName(args[0]), "oem-logo.png"))))
            throw new Exception("Installed logo differs.");
        using (var icon = new Icon(iconPath))
            if (icon.Width != 128 || icon.Height != 128)
                throw new Exception("Invalid organization icon.");
    }
}
'@, $utf8)
    $installTestExe = Join-Path $test 'check-installed-brand.exe'
    & "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /codepage:65001 `
        /reference:System.Drawing.dll /reference:System.Web.Extensions.dll "/out:$installTestExe" $installCheck
    Assert-True ($LASTEXITCODE -eq 0) 'Could not compile the installation check.'
    & $installTestExe (Join-Path $extracted 'YHCPowerOS-Setup.exe') $test $installer
    Assert-True ($LASTEXITCODE -eq 0) 'Offline installation and shortcut checks failed.'
    Assert-True ((Build-Oem $package) -ne 0) 'The packager overwrote an existing file.'
    $bad = Join-Path $test 'tampered.zip'
    [IO.File]::AppendAllText($installerSignature, 'changed', $utf8)
    Assert-True ((Build-Oem $bad) -ne 0 -and !(Test-Path -LiteralPath $bad)) 'A changed installer signature passed.'
    [IO.File]::WriteAllText($installerSignature, 'synthetic signature asset for a pinned installer', $utf8)
    [IO.File]::AppendAllText($installer, 'changed', $utf8)
    Assert-True ((Build-Oem $bad) -ne 0 -and !(Test-Path -LiteralPath $bad)) 'A changed installer passed.'
    Copy-Item -LiteralPath (Join-Path $extracted 'YHCPowerOS-Setup.exe') -Destination $installer -Force
    [IO.File]::AppendAllText($descriptorPath, ' ', $utf8)
    Assert-True ((Build-Oem $bad) -ne 0 -and !(Test-Path -LiteralPath $bad)) 'A changed descriptor passed.'
    Sign-Descriptor
    [IO.File]::AppendAllText($logo, 'changed', $utf8)
    Assert-True ((Build-Oem $bad) -ne 0 -and !(Test-Path -LiteralPath $bad)) 'A changed logo passed.'
    $descriptor.logoSha256 = FileHash $logo
    $descriptor.environment = 'production'
    Sign-Descriptor
    Assert-True ((Build-Oem $bad) -ne 0 -and !(Test-Path -LiteralPath $bad)) 'Production branding passed on a staging installer.'
    'OEM package checks passed.'
}
finally {
    $key.Dispose()
    $resolved = (Resolve-Path -LiteralPath $test).Path
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if ($resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
        ([IO.Path]::GetFileName($resolved) -match '^yhc-oem-check-[0-9a-f]{32}$')) {
        Remove-Item -LiteralPath $resolved -Recurse
    }
}
