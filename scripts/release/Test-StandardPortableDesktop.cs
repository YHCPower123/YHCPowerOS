using System;
using System.IO;
using System.Drawing;
using System.Reflection;
using System.Security.Cryptography;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

internal static class TestStandardPortableDesktop
{
    private static readonly BindingFlags Members = BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public;
    private const string Installer = "双击绿色安装.exe";

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            string root = args[0];
            Assembly assembly = Assembly.LoadFile(Path.Combine(root, "官方 release", Installer));
            Type payloadType = assembly.GetType("StandardPortablePayload", true);
            Type wizardType = assembly.GetType("StandardPortableDesktop+Wizard", true);
            // Never look at the installations of the person who runs the checks.
            TestInstalledCopy.UseFolders(wizardType, Path.Combine(root, "no programs"), Path.Combine(root, "no desktop"), Path.Combine(root, "no data"));
            string destination = Path.Combine(root, "installed", new string('A', 113), "解压 后目录");

            using (IDisposable official = Open(payloadType, root, "官方 release"))
            {
                CheckWelcome(wizardType, official, "源和储", false);
                Install(payloadType, official, destination, CancellationToken.None, null);
                Equal(args[1], Sha(Path.Combine(destination, "YHCPowerOS.exe")), "Installed executable changed.");
                Equal(args[2], Sha(Path.Combine(destination, "YHCPowerOS.exe.minisig")), "Release signature changed.");
                Equal("release runtime", File.ReadAllText(Path.Combine(destination, "resources/runtime.txt")), "Runtime data missing.");
                Equal("release data", File.ReadAllText(Path.Combine(destination, "resources/first-release/seed.txt")), "Catalog data missing.");
                if (File.Exists(Path.Combine(destination, "resources/first-release/stale.txt")))
                    throw new Exception("An older bundled catalog escaped the explicitly supplied release catalog.");
                CheckKit(destination, root, "官方 release");
                if (Directory.Exists(Path.Combine(destination, "installation-source")))
                    throw new Exception("A standard installation must not carry a package brand.");
                Expect<IOException>(() => Install(payloadType, official, destination, CancellationToken.None, null));
                Equal(args[1], Sha(Path.Combine(destination, "YHCPowerOS.exe")), "Existing install was overwritten.");
            }

            using (IDisposable oem = Open(payloadType, root, "OEM release"))
            {
                CheckWelcome(wizardType, oem, "衡阳验收团队", false);
                string target = Path.Combine(root, "installed", "OEM");
                Install(payloadType, oem, target, CancellationToken.None, null);
                Equal(args[1], Sha(Path.Combine(target, "YHCPowerOS.exe")), "OEM executable changed.");
                if (!File.Exists(Path.Combine(target, "installation-source", "icon.ico")))
                    throw new Exception("The verified OEM installation-source icon must persist independently of runtime entitlement.");
                CheckSource(target, Path.Combine(root, "brand assets"));
                CheckKit(target, root, "OEM release");
                if (Directory.Exists(Path.Combine(target, "brand")) || Directory.Exists(Path.Combine(target, ".oem")))
                    throw new Exception("OEM wizard data persisted in the installed application.");
                string oemDesktop = Path.Combine(root, "oem test oemDesktop");
                Directory.CreateDirectory(oemDesktop);
                string stem = "衡阳验收团队 测试版";
                string other = Path.Combine(oemDesktop, stem + ".lnk");
                File.WriteAllText(other, "unrelated user link");
                MethodInfo create = assembly.GetType("StandardPortableDesktop", true).GetMethod(
                    "CreateInstallationShortcut", BindingFlags.Static | BindingFlags.NonPublic);
                object brand = payloadType.GetField("Brand", Members).GetValue(oem);
                create.Invoke(null, new object[] { target, oemDesktop, brand });
                string link = Path.Combine(oemDesktop, stem + " (2).lnk");
                string linkHash = Sha(link);
                create.Invoke(null, new object[] { target, oemDesktop, brand });
                Equal(linkHash, Sha(link), "Repeated installation changed the existing source shortcut.");
                Equal("unrelated user link", File.ReadAllText(other), "OEM installation overwrote another shortcut.");
                dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
                try
                {
                    dynamic shortcut = shell.CreateShortcut(link);
                    try
                    {
                        Equal(Path.Combine(target, "YHCPowerOS.exe"), (string)shortcut.TargetPath, "OEM shortcut target changed.");
                        Equal(target, (string)shortcut.WorkingDirectory, "OEM shortcut working directory changed.");
                        Equal(Path.Combine(target, "installation-source", "icon.ico") + ",0",
                            ((string)shortcut.IconLocation).Replace(", 0", ",0"), "OEM shortcut did not use its verified Logo.");
                    }
                    finally { Marshal.FinalReleaseComObject(shortcut); }
                }
                finally { Marshal.FinalReleaseComObject(shell); }
            }

            using (IDisposable badBrand = Open(payloadType, root, "Invalid OEM"))
                CheckWelcome(wizardType, badBrand, "源和储", true);

            // An earlier package has no installer signature; it installs without the kit.
            using (IDisposable unsigned = Open(payloadType, root, "Unsigned"))
            {
                CheckWelcome(wizardType, unsigned, "源和储", false);
                string target = Path.Combine(root, "installed", "Unsigned");
                Install(payloadType, unsigned, target, CancellationToken.None, null);
                if (Directory.Exists(Path.Combine(target, "installation-kit")))
                    throw new Exception("An unsigned installer must not be kept.");
            }

            foreach (string package in new[] { "Extra", "Duplicate", "Manifest changed", "Traversal" })
                Expect<InvalidDataException>(() => Open(payloadType, root, package).Dispose());
            Expect<FileNotFoundException>(() => Open(payloadType, root, "Missing").Dispose());

            string invalidTarget = Path.Combine(root, "installed", "Tampered");
            using (IDisposable tampered = Open(payloadType, root, "Tampered"))
                Expect<InvalidDataException>(() => Install(payloadType, tampered, invalidTarget, CancellationToken.None, null));
            CheckAbsent(invalidTarget);

            string cancelled = Path.Combine(root, "installed", "Cancelled");
            using (IDisposable official = Open(payloadType, root, "官方 release"))
            using (var request = new CancellationTokenSource())
                Expect<OperationCanceledException>(() => Install(payloadType, official, cancelled, request.Token, progress => request.Cancel()));
            CheckAbsent(cancelled);

            // A virus scanner that does not let go of a file: Windows refuses to move the unpacked folder.
            string busy = Path.Combine(root, "busy", "In use");
            FileStream held = null;
            using (IDisposable official = Open(payloadType, root, "官方 release"))
            {
                Install(payloadType, official, busy, CancellationToken.None, progress => {
                    if (held == null)
                        held = new FileStream(Directory.GetFiles(Directory.GetDirectories(Path.GetDirectoryName(busy), ".yhcpower-extract-*")[0],
                            "*", SearchOption.AllDirectories)[0], FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                });
                Equal(args[1], Sha(Path.Combine(busy, "YHCPowerOS.exe")), "The program was not installed while a file was in use.");
                CheckKit(busy, root, "官方 release");
                held.Dispose();
                string left = Directory.GetDirectories(Path.GetDirectoryName(busy), ".yhcpower-extract-*")[0];
                Directory.SetLastWriteTimeUtc(left, DateTime.UtcNow.AddDays(-2));
                Install(payloadType, official, busy + " 2", CancellationToken.None, null);
                CheckAbsent(busy + " 3");
            }

            string protectedParent = Path.Combine(root, "protected");
            Directory.CreateDirectory(protectedParent);
            DirectorySecurity original = Directory.GetAccessControl(protectedParent);
            DirectorySecurity restricted = Directory.GetAccessControl(protectedParent);
            using (WindowsIdentity user = WindowsIdentity.GetCurrent())
                restricted.AddAccessRule(new FileSystemAccessRule(user.User, FileSystemRights.CreateDirectories, AccessControlType.Deny));
            Directory.SetAccessControl(protectedParent, restricted);
            try
            {
                string writeDenied = Path.Combine(protectedParent, "write denied");
                using (IDisposable official = Open(payloadType, root, "官方 release"))
                    Expect<UnauthorizedAccessException>(() => Install(payloadType, official, writeDenied, CancellationToken.None, null));
                CheckAbsent(writeDenied);
            }
            finally { Directory.SetAccessControl(protectedParent, original); }

            string desktop = Path.Combine(root, "test desktop");
            Directory.CreateDirectory(desktop);
            CheckShortcut(assembly.GetType("StandardPortableDesktop", true), desktop, destination);
            Console.WriteLine("Standard package checks passed: Windows welcome, installation, shortcut, brand fallback, payload validation, permission and rollback.");
            new TestInstalledCopy(assembly, root).Run();
            Console.WriteLine("Upgrade checks passed: recognition, replacement, running program, failure, cancellation, own files, shortcuts and the wizard pages.");
            return 0;
        }
        catch (Exception failure)
        {
            Console.Error.WriteLine(failure);
            return 1;
        }
    }

    // The signed files unchanged, plus a record that only fits this folder on this computer.
    private static void CheckSource(string target, string assets)
    {
        string folder = Path.Combine(target, "installation-source");
        foreach (string name in new[] { "oem-brand.json", "oem-brand.sig", "oem-logo.png" })
            Equal(Sha(Path.Combine(assets, name)), Sha(Path.Combine(folder, name)), "The installed " + name + " changed.");
        string record = System.Text.Encoding.UTF8.GetString(ProtectedData.Unprotect(
            File.ReadAllBytes(Path.Combine(folder, "installation.dat")),
            System.Text.Encoding.UTF8.GetBytes("YHCPowerOS:installation-source:v1"), DataProtectionScope.LocalMachine));
        Equal(Sha(Path.Combine(assets, "oem-brand.json")) + "\n" + Path.Combine(target, "YHCPowerOS.exe"), record,
            "The installation record is wrong.");
        Equal("5", Directory.GetFiles(folder).Length.ToString(), "Unexpected files in installation-source.");
    }

    private static void CheckKit(string target, string root, string package)
    {
        string kit = Path.Combine(target, "installation-kit");
        Equal(Sha(Path.Combine(root, package, Installer)), Sha(Path.Combine(kit, "installer.exe")), "The kept installer changed.");
        Equal(Sha(Path.Combine(root, "brand assets", "installer.minisig")), Sha(Path.Combine(kit, "installer.exe.minisig")),
            "The kept installer signature changed.");
        Equal("2", Directory.GetFiles(kit).Length.ToString(), "Unexpected files in installation-kit.");
    }

    internal static IDisposable Open(Type type, string root, string folder)
    {
        return (IDisposable)Activator.CreateInstance(type, Members, null,
            new object[] { Path.Combine(root, folder, Installer) }, null);
    }

    internal static void Install(Type type, IDisposable payload, string destination, CancellationToken cancellation, Action<int> progress,
        object previous = null)
    {
        type.GetMethod("Install", Members).Invoke(payload, new object[] {
            destination, previous, progress ?? delegate {}, cancellation
        });
    }

    private static void CheckWelcome(Type type, IDisposable payload, string brand, bool warning)
    {
        using (var form = (Form)Activator.CreateInstance(type, Members, null, new object[] { payload }, null))
        {
            Equal(brand + "· 绿色安装", form.Text, "Unexpected window title.");
            string copy = AllText(form);
            foreach (string text in new[] { "1.2.3", "新能源项目管理", "光伏及储能方案测算", "运行仿真", "投资分析", "方案输出" })
                if (!copy.Contains(text))
                    throw new Exception("Missing welcome text: " + text);
            var logo = FindLogo(form);
            if (logo == null || form.Icon == null || (brand == "衡阳验收团队" ? logo.Width != 1 : logo.Width <= 1))
                throw new Exception("Welcome logo or icon did not load for " + brand + ".");
            if (copy.Contains("重新生成专属安装包") != warning)
                throw new Exception("Unexpected branding warning.");
        }
    }

    private static Image FindLogo(Control control)
    {
        var picture = control as PictureBox;
        if (picture != null)
            return picture.Image;
        foreach (Control child in control.Controls)
        {
            Image image = FindLogo(child);
            if (image != null)
                return image;
        }
        return null;
    }

    private static void CheckShortcut(Type installer, string desktop, string destination)
    {
        MethodInfo create = installer.GetMethod("CreateOfficialShortcut", BindingFlags.Static | BindingFlags.NonPublic);
        string existingDestination = Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(destination)), "OEM");
        create.Invoke(null, new object[] { existingDestination, desktop });
        string normal = Path.Combine(desktop, "源和储 YHCPowerOS 测试版.lnk");
        string originalHash = Sha(normal);
        create.Invoke(null, new object[] { destination, desktop });
        create.Invoke(null, new object[] { destination, desktop });
        Equal(originalHash, Sha(normal), "A shortcut belonging to a different installation was overwritten.");
        if (Directory.GetFiles(desktop, "*.lnk").Length != 2)
            throw new Exception("The shortcut was duplicated or a temporary link was left behind.");

        string link = Path.Combine(desktop, "源和储 YHCPowerOS 测试版 (2).lnk");
        string app = Path.Combine(destination, "YHCPowerOS.exe");
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        try
        {
            dynamic shortcut = shell.CreateShortcut(link);
            try
            {
                Equal(app, (string)shortcut.TargetPath, "The shortcut target is incorrect.");
                Equal(destination, (string)shortcut.WorkingDirectory, "The shortcut working directory is incorrect.");
                Equal(app + ",0", ((string)shortcut.IconLocation).Replace(", 0", ",0"), "The shortcut icon is incorrect.");
            }
            finally { Marshal.FinalReleaseComObject(shortcut); }
        }
        finally { Marshal.FinalReleaseComObject(shell); }
    }

    internal static string AllText(Control control)
    {
        string copy = control.Text;
        foreach (Control child in control.Controls)
            copy += "\n" + AllText(child);
        return copy;
    }

    internal static string Sha(string file)
    {
        using (var sha = SHA256.Create())
        using (var bytes = File.OpenRead(file))
            return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
    }

    private static void CheckAbsent(string path)
    {
        if (Directory.Exists(path) || Directory.GetDirectories(Path.GetDirectoryName(path), ".yhcpower-extract-*").Length != 0)
            throw new Exception("Failed or stopped installation left files behind.");
    }

    internal static void Equal(string expected, string actual, string description)
    {
        if (expected != actual)
            throw new Exception(description + " Expected \"" + expected + "\"; got \"" + actual + "\".");
    }

    internal static void Expect<T>(Action action) where T : Exception
    {
        try { action(); }
        catch (TargetInvocationException failure)
        {
            if (failure.InnerException is T)
                return;
            throw;
        }
        throw new Exception("Expected " + typeof(T).Name);
    }
}
