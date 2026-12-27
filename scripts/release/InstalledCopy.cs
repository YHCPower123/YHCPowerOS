using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

// A copy of this software that is already on the computer and that this package may upgrade: the
// same edition (测试版 or 正式版) and the same brand organisation, or both without one. Anything
// that is not certain gives no copy, and the installer then leaves it alone.
internal sealed class InstalledCopy
{
    internal const string ManifestFile = "SHA256SUMS.txt";
    private const string Identifier = "com.yhcpoweros.product.";
#if YHC_SITE
    private const string OtherEnvironment = null;
#elif YHC_STAGING
    private const string OtherEnvironment = "production";
#else
    private const string OtherEnvironment = "staging";
#endif
    // Folders that the installer or the program made. An upgrade makes them new.
    private static readonly string[] OwnFolders = { ".updates", "installation-kit", "installation-source" };

    internal readonly string Folder;
    internal readonly string Version;
    internal readonly string BrandName;
    private readonly Guid organization;
    private readonly HashSet<string> releaseFiles;

    private InstalledCopy(string folder, string version, Guid organization, string brandName, HashSet<string> releaseFiles)
    {
        Folder = folder;
        Version = version;
        BrandName = brandName;
        this.organization = organization;
        this.releaseFiles = releaseFiles;
    }

    // Every upgradable copy, the best one first: it has a deployed brand, then the newest version.
    internal static List<InstalledCopy> Find(OemDesktopPackage brand, string programs, string desktop, string data)
    {
        var folders = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
        if (Directory.Exists(programs))
            foreach (string folder in Directory.GetDirectories(programs))
                folders.Add(folder);
        foreach (KeyValuePair<string, string> link in DesktopLinks.Read(desktop))
            if (string.Equals(Path.GetFileName(link.Value), PortableDesktop.AppFileName, StringComparison.OrdinalIgnoreCase))
                folders.Add(Path.GetDirectoryName(link.Value));

        var found = new List<InstalledCopy>();
        foreach (string folder in folders)
        {
            InstalledCopy copy = Read(folder, brand);
            if (copy != null)
                found.Add(copy);
        }
        found.Sort((left, right) => {
            int order = right.HasDeployedBrand(data).CompareTo(left.HasDeployedBrand(data));
            if (order == 0)
                order = Compare(right.Version, left.Version);
            return order != 0 ? order : string.Compare(left.Folder, right.Folder, StringComparison.OrdinalIgnoreCase);
        });
        return found;
    }

    internal static InstalledCopy Read(string folder, OemDesktopPackage brand)
    {
        try
        {
            string app = Path.Combine(folder, PortableDesktop.AppFileName);
            string manifest = Path.Combine(folder, ManifestFile);
#if YHC_SITE
            foreach (string file in new[] { app, manifest })
#else
            foreach (string file in new[] { app, app + ".minisig", manifest })
#endif
                if (!File.Exists(file) || IsLink(file))
                    return null;
            for (string current = folder; current != null; current = Path.GetDirectoryName(current))
                if (IsLink(current))
                    return null;
            // Packages of the earlier OEM format carry their brand in the program folder.
            if (Directory.Exists(Path.Combine(folder, "brand")))
                return null;

            Guid organization = Guid.Empty;
            string brandName = null;
            string source = Path.Combine(folder, "installation-source");
            if (Directory.Exists(source))
                organization = OemDesktopPackage.ReadInstalled(source, out brandName);
            if (organization != (brand == null ? Guid.Empty : brand.OrganizationId))
                return null;

            string version = FileVersionInfo.GetVersionInfo(app).ProductVersion;
            HashSet<string> files = ReadManifest(manifest);
            if (Number(version) == null || !files.Contains(PortableDesktop.AppFileName) || !IsThisEdition(app))
                return null;
            return new InstalledCopy(folder, version, organization, brandName, files);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        catch (InvalidDataException) { }
        catch (ArgumentException) { }
        catch (InvalidOperationException) { }
        catch (CryptographicException) { }
        return null;
    }

    internal static int Compare(string left, string right)
    {
        return Number(left).CompareTo(Number(right));
    }

    private static Version Number(string version)
    {
        Match number = Regex.Match(version ?? "", @"^([0-9]{1,6}(?:\.[0-9]{1,6}){2,3})(?:[-+][0-9A-Za-z.+-]+)?$");
        return number.Success ? new Version(number.Groups[1].Value) : null;
    }

    private static HashSet<string> ReadManifest(string path)
    {
        if (new FileInfo(path).Length > 32 * 1024 * 1024)
            throw new InvalidDataException();
        var files = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string line in File.ReadAllLines(path, new UTF8Encoding(false, true)))
        {
            string[] parts = line.Split('\t');
            if (parts.Length != 3 || !Regex.IsMatch(parts[0], "^[0-9a-f]{64}$"))
                throw new InvalidDataException();
            files.Add(parts[2]);
        }
        return files;
    }

    // The program is built for one edition, and its identifier names it.
    private static bool IsThisEdition(string app)
    {
        string own = Identifier + PortableDesktop.EnvironmentName;
        string other = Identifier + OtherEnvironment;
        bool found = false;
        Encoding ascii = Encoding.GetEncoding(28591);
        var buffer = new byte[1024 * 1024];
        int kept = 0;
        using (var input = new FileStream(app, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            int read;
            while ((read = input.Read(buffer, kept, buffer.Length - kept)) != 0)
            {
                string text = ascii.GetString(buffer, 0, kept + read);
                if (OtherEnvironment != null && text.IndexOf(other, StringComparison.Ordinal) >= 0)
                    return false;
                found |= text.IndexOf(own, StringComparison.Ordinal) >= 0;
                int end = kept + read;
                kept = Math.Min(64, end);
                Buffer.BlockCopy(buffer, end - kept, buffer, 0, kept);
            }
        }
        return found;
    }

    private bool HasDeployedBrand(string data)
    {
        string app = Path.Combine(Folder, PortableDesktop.AppFileName).ToLowerInvariant();
        using (var sha = SHA256.Create())
        {
            string id = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(app))).Replace("-", "").ToLowerInvariant();
            return File.Exists(Path.Combine(data, "oem-installations", id, "active-brand.json"));
        }
    }

    internal static bool IsLink(string path)
    {
        return (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;
    }

    // Files that somebody else put into the program folder stay with it.
    internal void CopyOtherFiles(string source, string staging, CancellationToken cancellation)
    {
        CopyOtherFiles(source, staging, "", cancellation);
    }

    private void CopyOtherFiles(string source, string staging, string relative, CancellationToken cancellation)
    {
        foreach (string path in Directory.GetFileSystemEntries(source))
        {
            cancellation.ThrowIfCancellationRequested();
            string name = relative + Path.GetFileName(path);
            FileAttributes attributes = File.GetAttributes(path);
            if ((attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("原来的软件文件夹里有指向其他位置的链接，不能直接升级。请安装到其他位置。");
            if ((attributes & FileAttributes.Directory) != 0)
            {
#if YHC_SITE
                // Data that comes with this package replaces the same kind of data; the rest stays, as after an
                // update inside the program, which brings none.
                if (string.Equals(relative, StandardPortablePayload.DataFolder + "/", StringComparison.OrdinalIgnoreCase) &&
                    Directory.Exists(Path.Combine(staging, name.Replace('/', Path.DirectorySeparatorChar))))
                    continue;
#endif
                bool own = relative.Length == 0 && Array.Exists(OwnFolders, item => string.Equals(item, name, StringComparison.OrdinalIgnoreCase));
                if (!own && !string.Equals(Path.GetFileName(path), "__pycache__", StringComparison.OrdinalIgnoreCase))
                    CopyOtherFiles(path, staging, name + "/", cancellation);
                continue;
            }
            string target = Path.Combine(staging, name.Replace('/', Path.DirectorySeparatorChar));
            bool dropped = releaseFiles.Contains(name);
#if YHC_SITE
            // Up to 0.2.36 the reader of electricity bills was a program file; now it is fetched when it is first used.
            // A copy that has it keeps it.
            if (string.Equals(name, "resources/bill-reader/bill-reader.zip", StringComparison.OrdinalIgnoreCase))
                dropped = false;
#endif
            if (dropped || string.Equals(name, ManifestFile, StringComparison.OrdinalIgnoreCase) ||
                File.Exists(target) || Directory.Exists(target))
                continue;
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            File.Copy(path, target);
        }
    }

    // Nothing is ever stopped here. A reader of example data stays for some minutes after the window
    // is closed; it leaves by itself as soon as nobody is said to be watching (factory_receiver.py).
    internal void WaitUntilClosed(CancellationToken cancellation)
    {
        for (int attempt = 0; ; attempt++)
        {
            bool program = IsLocked("app.lock") || IsLocked("worker.lock");
            bool helper = false;
            foreach (KeyValuePair<int, string> process in RunningPrograms())
            {
                if (string.Equals(process.Value, Path.Combine(Folder, PortableDesktop.AppFileName), StringComparison.OrdinalIgnoreCase))
                    program = true;
                else
                {
                    helper = true;
                    if (attempt == 0)
                        ReleaseReader(process.Key);
                }
            }
            if (program)
                throw new StillRunningException("软件正在运行。请先保存项目并关闭软件，再继续。");
            if (!helper)
                return;
            if (attempt == 60)
                throw new StillRunningException("软件刚刚关闭，还有后台任务没有结束。请过几分钟再继续。");
            if (cancellation.WaitHandle.WaitOne(500))
                throw new OperationCanceledException();
        }
    }

    private bool IsLocked(string name)
    {
        string path = Path.Combine(Folder, ".updates", name);
        if (!File.Exists(path))
            return false;
        try
        {
            using (new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                return false;
        }
        catch (IOException) { return true; }
    }

    private List<KeyValuePair<int, string>> RunningPrograms()
    {
        var running = new List<KeyValuePair<int, string>>();
        string prefix = Folder + Path.DirectorySeparatorChar;
        foreach (Process process in Process.GetProcesses())
            using (process)
            {
                IntPtr handle = OpenProcess(0x1000, false, process.Id);
                if (handle == IntPtr.Zero)
                    continue;
                try
                {
                    var name = new StringBuilder(32768);
                    int length = name.Capacity;
                    if (QueryFullProcessImageName(handle, 0, name, ref length) &&
                        name.ToString().StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                        running.Add(new KeyValuePair<int, string>(process.Id, name.ToString()));
                }
                finally { CloseHandle(handle); }
            }
        return running;
    }

    private static void ReleaseReader(int process)
    {
        try
        {
            using (var search = new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE ProcessId=" + process))
                foreach (ManagementBaseObject item in search.Get())
                    using (item)
                    {
                        Match script = Regex.Match(item["CommandLine"] as string ?? "", @"([A-Za-z]:\\[^""*?<>|]*)\\plant-reader-[0-9a-f]{64}\.py");
                        string viewer = script.Success ? Path.Combine(script.Groups[1].Value, "plant-viewer") : null;
                        if (viewer != null && File.Exists(viewer) && !IsLink(viewer))
                            File.SetLastWriteTimeUtc(viewer, DateTime.UtcNow.AddHours(-1));
                    }
        }
        catch (Exception error)
        {
            if (!(error is ManagementException || error is IOException || error is UnauthorizedAccessException || error is COMException))
                throw;
        }
    }

    // Both renames happen or neither does, also when the power fails in between.
    internal static void Swap(string current, string retired, string next)
    {
        IntPtr transaction = CreateTransaction(IntPtr.Zero, IntPtr.Zero, 0, 0, 0, 0, null);
        if (transaction == new IntPtr(-1))
            throw new Win32Exception();
        try
        {
            if (!MoveFileTransacted(current, retired, IntPtr.Zero, IntPtr.Zero, 0, transaction) ||
                !MoveFileTransacted(next, current, IntPtr.Zero, IntPtr.Zero, 0, transaction) ||
                !CommitTransaction(transaction))
                throw new Win32Exception();
        }
        finally { CloseHandle(transaction); }
    }

    [DllImport("ktmw32.dll", SetLastError = true)]
    private static extern IntPtr CreateTransaction(IntPtr security, IntPtr unit, int options, int isolation, int flags, int timeout, string description);
    [DllImport("ktmw32.dll", SetLastError = true)]
    private static extern bool CommitTransaction(IntPtr transaction);
    [DllImport("kernel32.dll", EntryPoint = "MoveFileTransactedW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool MoveFileTransacted(string from, string to, IntPtr progress, IntPtr data, int flags, IntPtr transaction);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")]
    private static extern IntPtr OpenProcess(int access, bool inherit, int process);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder name, ref int length);
}

internal sealed class StillRunningException : Exception
{
    internal StillRunningException(string message) : base(message) { }
}

internal static class DesktopLinks
{
    // Shortcut file and the program it opens. A shortcut that cannot be read is left out.
    internal static List<KeyValuePair<string, string>> Read(string desktop)
    {
        var links = new List<KeyValuePair<string, string>>();
        if (!Directory.Exists(desktop))
            return links;
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        try
        {
            foreach (string path in Directory.GetFiles(desktop, "*.lnk"))
            {
                try
                {
                    if (InstalledCopy.IsLink(path))
                        continue;
                    dynamic link = shell.CreateShortcut(path);
                    try
                    {
                        string target = (string)link.TargetPath;
                        if (target.Length > 3 && Path.IsPathRooted(target))
                            links.Add(new KeyValuePair<string, string>(path, target));
                    }
                    finally { Marshal.FinalReleaseComObject(link); }
                }
                catch (COMException) { }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                catch (ArgumentException) { }
            }
        }
        finally { Marshal.FinalReleaseComObject(shell); }
        return links;
    }

    // An upgraded installation keeps its shortcuts as they are, also with a name chosen by the user
    // or a deployed brand. Only a package whose brand has a new name renames the shortcut it made.
    internal static void Update(string destination, string desktop, OemDesktopPackage brand, string oldBrand)
    {
        string app = Path.Combine(destination, PortableDesktop.AppFileName);
        List<KeyValuePair<string, string>> own = Read(desktop).FindAll(
            link => string.Equals(link.Value, app, StringComparison.OrdinalIgnoreCase));
        if (own.Count == 0)
        {
            StandardPortableDesktop.CreateInstallationShortcut(destination, desktop, brand);
            return;
        }
        foreach (KeyValuePair<string, string> link in own)
        {
            string path = link.Key;
            if (brand != null && oldBrand != null && oldBrand != brand.Name &&
                Path.GetFileNameWithoutExtension(path) == StandardPortableDesktop.ShortcutName(oldBrand))
            {
                string renamed = Path.Combine(desktop, StandardPortableDesktop.ShortcutName(brand.Name) + ".lnk");
                if (!File.Exists(renamed) && !Directory.Exists(renamed))
                {
                    File.Move(path, renamed);
                    path = renamed;
                }
            }
            SHChangeNotify(0x2000, 5, path, IntPtr.Zero);
        }
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern void SHChangeNotify(int change, int flags, string item, IntPtr other);
}
