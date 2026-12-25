using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

// Part of Test-StandardPortableDesktop: upgrades of an installed copy, in throwaway folders only.
internal sealed class TestInstalledCopy
{
    private static readonly BindingFlags Any = BindingFlags.Instance | BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public;
    private const string App = "YHCPowerOS.exe";
    // Each version carries its own file list, so its code comes from its own installer.
    private readonly Assembly first, next;
    private readonly string root;
    private int number;
    private string programs, desktop, data;

    internal TestInstalledCopy(Assembly assembly, string root)
    {
        this.root = root;
        first = assembly;
        next = Assembly.LoadFile(Path.Combine(root, "Next release", "双击绿色安装.exe"));
    }

    private Type Get(string package, string name)
    {
        return (package.StartsWith("Next") || package.StartsWith("Other") ? next : first).GetType(name, true);
    }

    private void UseFolders(string programs, string desktop, string data)
    {
        foreach (Assembly version in new[] { first, next })
            UseFolders(version.GetType("StandardPortableDesktop+Wizard", true), programs, desktop, data);
    }

    internal static void UseFolders(Type wizard, string programs, string desktop, string data)
    {
        wizard.GetField("Programs", Any).SetValue(null, programs);
        wizard.GetField("Desktop", Any).SetValue(null, desktop);
        wizard.GetField("Data", Any).SetValue(null, data);
    }

    private void Start()
    {
        string folder = Path.Combine(root, "upgrade " + ++number);
        programs = Path.Combine(folder, "programs");
        desktop = Path.Combine(folder, "desktop");
        data = Path.Combine(folder, "data");
        Directory.CreateDirectory(programs);
        Directory.CreateDirectory(desktop);
        Directory.CreateDirectory(data);
        UseFolders(programs, desktop, data);
    }

    internal void Run()
    {
        Recognition();
        Replacement();
        OldVersionSurvives();
        RunningProgram();
        Shortcuts();
        Pages();
        UseFolders(Path.Combine(root, "no programs"), Path.Combine(root, "no desktop"), Path.Combine(root, "no data"));
    }

    private void Recognition()
    {
        Start();
        string standard = Put("官方 release", "standard"), oem = Put("OEM release", "oem"), other = Put("Other OEM", "other");
        Check(Found("Next release"), standard);
        Check(Found("Next OEM"), oem);
        Check(Found("Other OEM"), other);

        string production = Put("官方 release", "production");
        File.Copy(Path.Combine(root, "ProductionFixture.exe"), Path.Combine(production, App), true);
        string unknown = Put("官方 release", "unknown");
        File.AppendAllText(Path.Combine(unknown, "SHA256SUMS.txt"), "changed");
        string legacy = Put("官方 release", "legacy");
        Directory.CreateDirectory(Path.Combine(legacy, "brand"));
        string icons = Put("官方 release", "icons");
        Directory.CreateDirectory(Path.Combine(icons, "installation-source"));
        string forged = Put("OEM release", "forged");
        File.WriteAllText(Path.Combine(forged, "installation-source", "oem-brand.json"),
            File.ReadAllText(Path.Combine(forged, "installation-source", "oem-brand.json")).Replace("衡阳", "冒用"));
        Directory.CreateDirectory(Path.Combine(programs, "EnergyLabV1"));
        Check(Found("Next release"), standard);
        Check(Found("Next OEM"), oem);

        // A place chosen by the user is known from its desktop shortcut.
        string elsewhere = Path.Combine(Path.GetDirectoryName(programs), "用户 选择", "软件");
        Install("Next release", elsewhere, null);
        Link("我的软件", elsewhere, null);
        Link("gone", Path.Combine(programs, "deleted"), null);
        File.WriteAllText(Path.Combine(desktop, "broken.lnk"), "not a shortcut");
        Check(Found("Next release"), elsewhere, standard);

        // The copy with a deployed brand comes first.
        string id;
        using (var sha = SHA256.Create())
            id = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(Path.Combine(standard, App).ToLowerInvariant())))
                .Replace("-", "").ToLowerInvariant();
        string state = Path.Combine(data, "oem-installations", id);
        Directory.CreateDirectory(state);
        File.WriteAllText(Path.Combine(state, "active-brand.json"), "{}");
        Check(Found("Next release"), standard, elsewhere);
    }

    private void Replacement()
    {
        Start();
        string folder = Put("官方 release", "测试版");
        File.WriteAllText(Path.Combine(folder, "我的说明.txt"), "mine");
        Directory.CreateDirectory(Path.Combine(folder, "resources", "我的"));
        File.WriteAllText(Path.Combine(folder, "resources", "我的", "数据.txt"), "mine too");
        File.SetAttributes(Path.Combine(folder, "resources", "我的", "数据.txt"), FileAttributes.ReadOnly);
        Directory.CreateDirectory(Path.Combine(folder, "resources", "__pycache__"));
        File.WriteAllText(Path.Combine(folder, "resources", "__pycache__", "old.pyc"), "cache");
        Directory.CreateDirectory(Path.Combine(folder, ".updates"));
        File.WriteAllText(Path.Combine(folder, ".updates", "app.lock"), "");
        string leftover = Path.Combine(programs, ".yhcpower-remove-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(leftover);
        string notOurs = Path.Combine(programs, ".yhcpower-remove-mine");
        Directory.CreateDirectory(notOurs);

        Install("Next release", folder, Found("Next release")[0]);
        Same(folder, "Next release", "NextFixture.exe");
        True(!File.Exists(Path.Combine(folder, "resources", "runtime.txt")), "A file of the old version stayed.");
        True(File.ReadAllText(Path.Combine(folder, "我的说明.txt")) == "mine" &&
            File.ReadAllText(Path.Combine(folder, "resources", "我的", "数据.txt")) == "mine too", "The user's files are gone.");
        True(!Directory.Exists(Path.Combine(folder, "resources", "__pycache__")) && !Directory.Exists(Path.Combine(folder, ".updates")), "Old working files stayed.");
        True(!Directory.Exists(leftover) && Directory.Exists(notOurs), "Leftovers were not handled correctly.");
        Clean(2);

        // The same version again, and an older one: both only after the user chose it on the page.
        Install("Next release", folder, Found("Next release")[0]);
        Same(folder, "Next release", "NextFixture.exe");
        Install("官方 release", folder, Found("官方 release")[0]);
        Same(folder, "官方 release", "DesktopFixture.exe");
        Clean(2);

        // A package keeps its brand organisation and may bring a new name.
        string oem = Put("OEM release", "oem");
        Install("Next OEM", oem, Found("Next OEM")[0]);
        TestStandardPortableDesktop.Equal(
            TestStandardPortableDesktop.Sha(Path.Combine(root, "Next OEM files", "oem-brand.json")),
            TestStandardPortableDesktop.Sha(Path.Combine(oem, "installation-source", "oem-brand.json")), "The brand was not replaced.");
        TestStandardPortableDesktop.Equal("5", Directory.GetFiles(Path.Combine(oem, "installation-source")).Length.ToString(), "Unexpected brand files.");
    }

    private void OldVersionSurvives()
    {
        Start();
        string folder = Put("官方 release", "测试版");
        object copy = Found("Next release")[0];

        TestStandardPortableDesktop.Expect<InvalidDataException>(() => Install("Next tampered", folder, copy));
        Same(folder, "官方 release", "DesktopFixture.exe");
        Clean(1);

        using (var request = new CancellationTokenSource())
        using (IDisposable payload = Open("Next release"))
            TestStandardPortableDesktop.Expect<OperationCanceledException>(() => TestStandardPortableDesktop.Install(
                Get("Next release", "StandardPortablePayload"), payload, folder, request.Token, progress => request.Cancel(), copy));
        Same(folder, "官方 release", "DesktopFixture.exe");
        Clean(1);

        // Something else holds a file: Windows refuses the last step.
        using (File.OpenRead(Path.Combine(folder, "resources", "runtime.txt")))
            Fails("还有文件正在使用", () => Install("Next release", folder, copy));
        Same(folder, "官方 release", "DesktopFixture.exe");
        Clean(1);

        // The second rename fails: the first one must not remain. This is also what a power failure leaves.
        MethodInfo swap = Get("Next release", "InstalledCopy").GetMethod("Swap", Any);
        string retired = Path.Combine(programs, "retired");
        TestStandardPortableDesktop.Expect<System.ComponentModel.Win32Exception>(() =>
            swap.Invoke(null, new object[] { folder, retired, Path.Combine(programs, "missing") }));
        True(!Directory.Exists(retired), "Half of the replacement remained.");
        Same(folder, "官方 release", "DesktopFixture.exe");

        // Links could lead anywhere, so such a folder is not upgraded.
        string target = Path.Combine(root, "link target " + number);
        Directory.CreateDirectory(target);
        File.WriteAllText(Path.Combine(target, "keep.txt"), "keep");
        string link = Path.Combine(folder, "linked");
        using (Process make = Process.Start(new ProcessStartInfo("cmd.exe", "/d /c mklink /J \"" + link + "\" \"" + target + "\"") { UseShellExecute = false, RedirectStandardOutput = true }))
            make.WaitForExit();
        True(Directory.Exists(link), "The test link was not made.");
        Fails("链接", () => Install("Next release", folder, copy));
        Same(folder, "官方 release", "DesktopFixture.exe");
        True(File.Exists(Path.Combine(target, "keep.txt")), "A linked folder was changed.");
        Directory.Delete(link);

        Directory.Move(folder, folder + " moved");
        Fails("已经不在这个位置", () => Install("Next release", folder, copy));
        True(!Directory.Exists(folder), "A removed copy came back.");
    }

    private void RunningProgram()
    {
        Start();
        string folder = Put("官方 release", "测试版");
        object copy = Found("Next release")[0];
        using (Process program = Run(Path.Combine(folder, App), "wait"))
        {
            Fails("正在运行", () => Install("Next release", folder, copy));
            True(!program.HasExited, "The running program was stopped.");
            Same(folder, "官方 release", "DesktopFixture.exe");
            program.Kill();
            program.WaitForExit();
        }
        Directory.CreateDirectory(Path.Combine(folder, ".updates"));
        using (new FileStream(Path.Combine(folder, ".updates", "app.lock"), FileMode.Create, FileAccess.ReadWrite, FileShare.None))
            Fails("正在运行", () => Install("Next release", folder, copy));

        // The reader of example data is asked to finish and is never stopped.
        string lab = Path.Combine(data, "EnergyLabV1", "0123");
        Directory.CreateDirectory(lab);
        File.WriteAllText(Path.Combine(lab, "plant-viewer"), "1");
        string reader = Path.Combine(folder, "resources", "pythonw.exe");
        File.Copy(Path.Combine(root, "DesktopFixture.exe"), reader);
        using (Process helper = Run(reader, "\"" + Path.Combine(lab, "plant-reader-" + new string('a', 64) + ".py") + "\" 1"))
        {
            Install("Next release", folder, copy);
            True(helper.HasExited && helper.ExitCode == 0, "The reader did not finish by itself.");
        }
        Same(folder, "Next release", "NextFixture.exe");
    }

    private void Shortcuts()
    {
        Start();
        string standard = Put("官方 release", "测试版"), oem = Put("OEM release", "oem"), other = Put("Other OEM", "other");
        Link("用户改的名字", standard, "deployed.ico");
        Link("源和储 YHCPowerOS 测试版", other, null);
        string before = Hashes();
        Update(standard, "Next release", null);
        TestStandardPortableDesktop.Equal(before, Hashes(), "An upgrade changed a shortcut or added a second one.");

        File.Delete(Path.Combine(desktop, "用户改的名字.lnk"));
        Update(standard, "Next release", null);
        True(File.Exists(Path.Combine(desktop, "源和储 YHCPowerOS 测试版 (2).lnk")), "A missing shortcut was not made.");

        Link("衡阳验收团队 测试版", oem, null);
        Update(oem, "Next OEM", "衡阳验收团队");
        True(File.Exists(Path.Combine(desktop, "衡阳新名称 测试版.lnk")) && !File.Exists(Path.Combine(desktop, "衡阳验收团队 测试版.lnk")),
            "The shortcut did not follow the new brand name.");
        File.Move(Path.Combine(desktop, "衡阳新名称 测试版.lnk"), Path.Combine(desktop, "我的 OEM.lnk"));
        before = Hashes();
        Update(oem, "Next OEM", "衡阳验收团队");
        TestStandardPortableDesktop.Equal(before, Hashes(), "A name chosen by the user was changed.");
    }

    private void Pages()
    {
        Start();
        Page("Next release", "选择安装位置", "开始安装", null);
        string first = Put("官方 release", "测试版");
        Page("Next release", "已安装 1.2.3，将升级到 1.2.10", "升级", "安装到其他位置");
        Page("Next OEM", "选择安装位置", "开始安装", null);
        Install("Next release", first, Found("Next release")[0]);
        Page("Next release", "已安装这个版本", "重新安装", "安装到其他位置");
        Page("官方 release", "要换成旧版本吗", "保留现在的版本", "换成旧版本");
        Put("官方 release", "测试版 (2)");
        Page("Next release", "电脑上有多份", "重新安装", "安装到其他位置");
    }

    private void Page(string package, string text, string main, string button)
    {
        using (IDisposable payload = Open(package))
        using (var form = (Form)Activator.CreateInstance(Get(package, "StandardPortableDesktop+Wizard"), Any, null, new object[] { payload }, null))
        {
            IntPtr handle = form.Handle;
            True(handle != IntPtr.Zero, "No window.");
            Get(package, "StandardPortableDesktop+Wizard").GetMethod("LookForInstalled", Any).Invoke(form, null);
            var primary = (Button)Get(package, "StandardPortableDesktop+Wizard").GetField("primary", Any).GetValue(form);
            for (int wait = 0; wait < 200 && !primary.Enabled; wait++)
            {
                Application.DoEvents();
                Thread.Sleep(50);
            }
            string all = TestStandardPortableDesktop.AllText(form);
            True(form.ActiveControl == primary, "The Enter key does not press " + primary.Text + ".");
            True(all.Contains(text) && primary.Text == main && (button == null || all.Contains(button)),
                "Unexpected page for " + package + ": " + all);
        }
    }

    private string Put(string package, string name)
    {
        string folder = Path.Combine(programs, name);
        Install(package, folder, null);
        return folder;
    }

    private IDisposable Open(string package)
    {
        return TestStandardPortableDesktop.Open(Get(package, "StandardPortablePayload"), root, package);
    }

    private void Install(string package, string folder, object previous)
    {
        using (IDisposable payload = Open(package))
            TestStandardPortableDesktop.Install(Get(package, "StandardPortablePayload"), payload, folder, CancellationToken.None, null, previous);
    }

    private IList Found(string package)
    {
        using (IDisposable payload = Open(package))
            return (IList)Get(package, "InstalledCopy").GetMethod("Find", Any).Invoke(null, new[] {
                Get(package, "StandardPortablePayload").GetField("Brand", Any).GetValue(payload), programs, desktop, data });
    }

    private void Check(IList copies, params string[] folders)
    {
        var found = new List<string>();
        foreach (object copy in copies)
            found.Add((string)copy.GetType().GetField("Folder", Any).GetValue(copy));
        TestStandardPortableDesktop.Equal(string.Join("|", folders), string.Join("|", found.ToArray()), "Wrong copies recognised.");
    }

    private void Update(string folder, string package, string oldBrand)
    {
        using (IDisposable payload = Open(package))
            Get(package, "DesktopLinks").GetMethod("Update", Any).Invoke(null, new[] {
                folder, desktop, Get(package, "StandardPortablePayload").GetField("Brand", Any).GetValue(payload), oldBrand });
    }

    private void Link(string name, string folder, string icon)
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        dynamic link = shell.CreateShortcut(Path.Combine(desktop, name + ".lnk"));
        link.TargetPath = Path.Combine(folder, App);
        link.WorkingDirectory = folder;
        if (icon != null)
            link.IconLocation = Path.Combine(data, icon) + ",0";
        link.Save();
        Marshal.FinalReleaseComObject(link);
        Marshal.FinalReleaseComObject(shell);
    }

    private string Hashes()
    {
        string[] files = Directory.GetFiles(desktop);
        Array.Sort(files, StringComparer.Ordinal);
        return string.Join("|", Array.ConvertAll(files, file => Path.GetFileName(file) + TestStandardPortableDesktop.Sha(file)));
    }

    private void Same(string folder, string package, string program)
    {
        TestStandardPortableDesktop.Equal(TestStandardPortableDesktop.Sha(Path.Combine(root, program)),
            TestStandardPortableDesktop.Sha(Path.Combine(folder, App)), "Wrong program in the folder.");
        TestStandardPortableDesktop.Equal(TestStandardPortableDesktop.Sha(Path.Combine(root, package, "双击绿色安装.exe")),
            TestStandardPortableDesktop.Sha(Path.Combine(folder, "installation-kit", "installer.exe")), "Wrong installer in the folder.");
        True(File.Exists(Path.Combine(folder, "resources", package == "官方 release" ? "runtime.txt" : "next.txt")), "The folder is not complete.");
    }

    private void Clean(int folders)
    {
        TestStandardPortableDesktop.Equal(folders.ToString(), Directory.GetDirectories(programs).Length.ToString(), "Working folders stayed behind.");
    }

    private static Process Run(string program, string arguments)
    {
        Process process = Process.Start(new ProcessStartInfo(program, arguments) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetTempPath() });
        Thread.Sleep(500);
        return process;
    }

    private static void Fails(string message, Action action)
    {
        try { action(); }
        catch (TargetInvocationException failure)
        {
            True(failure.InnerException.Message.Contains(message), "Unexpected message: " + failure.InnerException);
            return;
        }
        throw new Exception("Expected: " + message);
    }

    private static void True(bool condition, string message)
    {
        if (!condition)
            throw new Exception(message);
    }
}
