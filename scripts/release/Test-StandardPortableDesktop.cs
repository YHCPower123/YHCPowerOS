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
                if (Directory.Exists(Path.Combine(target, "brand")) || Directory.Exists(Path.Combine(target, ".oem")))
                    throw new Exception("OEM wizard data persisted in the installed application.");
                string oemDesktop = Path.Combine(root, "oem test oemDesktop");
                Directory.CreateDirectory(oemDesktop);
                string stem = "衡阳验收团队 YHCPowerOS 测试版 (00000000)";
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
            return 0;
        }
        catch (Exception failure)
        {
            Console.Error.WriteLine(failure);
            return 1;
        }
    }

    private static IDisposable Open(Type type, string root, string folder)
    {
        return (IDisposable)Activator.CreateInstance(type, Members, null,
            new object[] { Path.Combine(root, folder, Installer) }, null);
    }

    private static void Install(Type type, IDisposable payload, string destination, CancellationToken cancellation, Action<int> progress)
    {
        type.GetMethod("Install", Members).Invoke(payload, new object[] {
            destination, progress ?? delegate {}, cancellation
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
            if (copy.Contains("重新生成品牌安装文件夹") != warning)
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

    private static string AllText(Control control)
    {
        string copy = control.Text;
        foreach (Control child in control.Controls)
            copy += "\n" + AllText(child);
        return copy;
    }

    private static string Sha(string file)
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

    private static void Equal(string expected, string actual, string description)
    {
        if (expected != actual)
            throw new Exception(description + " Expected \"" + expected + "\"; got \"" + actual + "\".");
    }

    private static void Expect<T>(Action action) where T : Exception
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
