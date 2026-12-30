using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

internal sealed class StandardPortablePayload : IDisposable
{
    private const string PackageFile = "程序压缩包.zip";
    private const string ManifestFile = "SHA256SUMS.txt";
    private const int MaxManifestBytes = 32 * 1024 * 1024;
    private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    private static readonly Regex ReservedDevice = new Regex(
        @"^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    internal readonly string Version;
    internal readonly OemDesktopPackage Brand;
    internal readonly bool InvalidBrand;
    // The installed program needs these two to make a package for its user (oem_package.rs).
    private const string KitFolder = "installation-kit";
#if YHC_SITE
    // Base data and example curves of the website that made the package, with a list of their own.
    internal const string DataFolder = "site-data";
    private const string DataList = ".oem/data.txt";
#endif
    private readonly string installer;
    private readonly byte[] installerSignature;
    private readonly FileStream stream;
    private readonly ZipArchive archive;
    private readonly Dictionary<string, ReleaseFile> files;
    private readonly byte[] manifest;
    private long totalBytes;

    internal StandardPortablePayload(string installerPath)
    {
        string manifestSha;
        using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("YHCPowerOS.PortableRelease"))
        using (var reader = new StreamReader(resource, Utf8))
        {
            Version = reader.ReadLine();
            manifestSha = reader.ReadLine();

        }

        installer = installerPath;
        stream = File.OpenRead(Path.Combine(Path.GetDirectoryName(installerPath), PackageFile));
        try
        {
            archive = new ZipArchive(stream, ZipArchiveMode.Read, true);
            ZipArchiveEntry manifestEntry = archive.GetEntry(ManifestFile);
            if (manifestEntry == null || manifestEntry.Length < 1 || manifestEntry.Length > MaxManifestBytes)
                throw InvalidPackage();

            manifest = ReadList(manifestEntry);
            using (var sha = SHA256.Create())
                if (Hex(sha.ComputeHash(manifest)) != manifestSha)
                    throw InvalidPackage();

            files = ReadManifest();
#if YHC_SITE
            ZipArchiveEntry dataList = archive.GetEntry(DataList);
            if (dataList != null)
            {
                if (dataList.Length > MaxManifestBytes)
                    throw InvalidPackage();
                ReadFiles(ReadList(dataList), files, true);
            }
#endif
            var brandEntries = new Dictionary<string, ZipArchiveEntry>(StringComparer.Ordinal);
            bool duplicateBrand = false;
            bool foundManifest = false;
            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                string name = entry.FullName;
                if (name == ManifestFile && !foundManifest)
                    foundManifest = true;
#if YHC_SITE
                else if (entry == dataList)
                    continue;
#endif
                else if (OemDesktopPackage.IsDisplayEntry(name))
                {
                    if (brandEntries.ContainsKey(name))
                        duplicateBrand = true;
                    else
                        brandEntries.Add(name, entry);
                }
                else
                {
                    ReleaseFile file;
                    if (!files.TryGetValue(name, out file) || file.Entry != null || file.Length != entry.Length)
                        throw InvalidPackage();
                    file.Entry = entry;
                }
            }
            foreach (ReleaseFile file in files.Values)
                if (file.Entry == null)
                    throw InvalidPackage();

            ZipArchiveEntry signatureEntry;
            if (brandEntries.TryGetValue(OemDesktopPackage.InstallerSignatureEntry, out signatureEntry))
            {
                try { installerSignature = OemDesktopPackage.ReadInstallerSignature(signatureEntry); }
                catch (InvalidDataException) { }
            }

            // Every package carries the installer's signature; the other three files make a brand.
            InvalidBrand = duplicateBrand;
            if (!InvalidBrand && brandEntries.Count != (signatureEntry == null ? 0 : 1))
            {
                try { Brand = OemDesktopPackage.ReadDisplayEntries(installerPath, brandEntries); }
                catch (IOException) { InvalidBrand = true; }
                catch (InvalidDataException) { InvalidBrand = true; }
                catch (ArgumentException) { InvalidBrand = true; }
                catch (InvalidOperationException) { InvalidBrand = true; }
                catch (CryptographicException) { InvalidBrand = true; }
            }
#if YHC_SITE
            // Without the website's files the program would not know where to connect.
            if (Brand == null)
                throw InvalidPackage();
#endif
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    private static byte[] ReadList(ZipArchiveEntry entry)
    {
        using (var input = entry.Open())
        using (var reader = new BinaryReader(input))
        {
            byte[] list = reader.ReadBytes((int)entry.Length);
            if (list.Length != entry.Length || input.ReadByte() != -1)
                throw InvalidPackage();
            return list;
        }
    }

    private Dictionary<string, ReleaseFile> ReadManifest()
    {
        var releaseFiles = new Dictionary<string, ReleaseFile>(StringComparer.Ordinal);
        ReadFiles(manifest, releaseFiles, false);
        if (!releaseFiles.ContainsKey(PortableDesktop.AppFileName))
            throw InvalidPackage();
#if !YHC_SITE
        if (!releaseFiles.ContainsKey(PortableDesktop.AppFileName + ".minisig"))
            throw InvalidPackage();
#endif
        return releaseFiles;
    }

    // Program files and data are kept apart: neither list can name a file of the other.
    private void ReadFiles(byte[] list, Dictionary<string, ReleaseFile> releaseFiles, bool data)
    {
        var windowsNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { ManifestFile };
        using (var input = new StringReader(Utf8.GetString(list)))
        {
            string line;
            while ((line = input.ReadLine()) != null)
            {
                string[] parts = line.Split('\t');
                long length;
                if (parts.Length != 3 || !Regex.IsMatch(parts[0], "^[0-9a-f]{64}$") ||
                    !long.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out length) ||
                    !IsSafeRelativePath(parts[2]) || IsData(parts[2]) != data || !windowsNames.Add(parts[2]))
                    throw InvalidPackage();

                totalBytes = checked(totalBytes + length);
                releaseFiles.Add(parts[2], new ReleaseFile(parts[0], length));
            }
        }
    }

    private static bool IsData(string name)
    {
#if YHC_SITE
        return name.StartsWith(DataFolder + "/", StringComparison.OrdinalIgnoreCase);
#else
        return false;
#endif
    }

    internal static bool IsSafeRelativePath(string name)
    {
        string[] parts = name.Split('/');
        if (string.Equals(parts[0], ".oem", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(parts[0], "installation-source", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(parts[0], KitFolder, StringComparison.OrdinalIgnoreCase))
            return false;
        foreach (string part in parts)
        {
            if (part.Length == 0 || part.EndsWith(".") || part.EndsWith(" ") ||
                part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                ReservedDevice.IsMatch(part.Split('.')[0].TrimEnd(' ')))
                return false;
        }
        return true;
    }

    internal static string DestinationPath(string selected)
    {
        string path = selected.Trim();
        if (!Path.IsPathRooted(path) || Path.GetPathRoot(path).Length <= 2 ||
            path.StartsWith(@"\\?\") || path.StartsWith(@"\\.\"))
            throw new IOException("请选择有效的绝对安装路径。");
        string target = Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        if (string.IsNullOrEmpty(Path.GetDirectoryName(target)))
            throw new IOException("请选择磁盘中的文件夹。");
        return target;
    }

    // Explicit extended paths work even when Windows long paths are disabled for other apps.
    private static string WindowsFilePath(string path)
    {
        return path.StartsWith(@"\\", StringComparison.Ordinal)
            ? @"\\?\UNC\" + path.Substring(2)
            : @"\\?\" + path;
    }

    // With an installed copy, its folder gets the new program. Until the very last step the old one
    // is complete and works; that step replaces the whole folder at once.
    internal void Install(string destination, InstalledCopy previous, Action<int> report, CancellationToken cancellation)
    {
        string target = WindowsFilePath(DestinationPath(destination));
        if (previous == null && (Directory.Exists(target) || File.Exists(target)))
            throw new IOException("请选择一个还没有使用的位置。");
        if (previous != null && !File.Exists(Path.Combine(target, PortableDesktop.AppFileName)))
            throw new IOException("原来的软件已经不在这个位置。请关闭安装程序，再重新打开。");
        if (previous != null)
            previous.WaitUntilClosed(cancellation);

        string parent = Path.GetDirectoryName(target);
        for (string current = parent; current != null; current = Path.GetDirectoryName(current))
            if (Directory.Exists(current) && (File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("这个位置不能使用。请选择其他位置。");
        Directory.CreateDirectory(parent);
        RemoveLeftovers(parent);
        string staging = Path.Combine(parent, StagingPrefix + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(staging);
        try
        {
            // Only manifest-listed entries can reach disk, and the destination is promoted once all match.
            string prefix = staging + Path.DirectorySeparatorChar;
            var buffer = new byte[128 * 1024];
            long processed = 0;
            int percent = 0;
            foreach (KeyValuePair<string, ReleaseFile> item in files)
            {
                cancellation.ThrowIfCancellationRequested();
                string path = Path.GetFullPath(Path.Combine(staging, item.Key.Replace('/', Path.DirectorySeparatorChar)));
                if (!path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    throw InvalidPackage();
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                ReleaseFile expected = item.Value;
                using (var sha = SHA256.Create())
                using (var input = expected.Entry.Open())
                using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write))
                using (var validated = new CryptoStream(output, sha, CryptoStreamMode.Write))
                {
                    long written = 0;
                    int read;
                    while ((read = input.Read(buffer, 0, buffer.Length)) != 0)
                    {
                        cancellation.ThrowIfCancellationRequested();
                        written += read;
                        if (written > expected.Length)
                            throw InvalidPackage();
                        validated.Write(buffer, 0, read);
                        processed += read;
                        int progress = (int)(processed * 100.0 / totalBytes);
                        if (progress > percent)
                        {
                            percent = progress;
                            report(progress);
                        }
                    }
                    validated.FlushFinalBlock();
                    if (previous != null)
                        output.Flush(true);
                    if (written != expected.Length || Hex(sha.Hash) != expected.Hash)
                        throw InvalidPackage();
                }
            }
            File.WriteAllBytes(Path.Combine(staging, ManifestFile), manifest);
#if YHC_SITE
            // The website that made this installer recognises it by its checksum.
            Directory.CreateDirectory(Path.Combine(staging, KitFolder));
            File.Copy(installer, Path.Combine(staging, KitFolder, "installer.exe"));
#endif
            if (installerSignature != null)
            {
                string kit = Path.Combine(staging, KitFolder);
                Directory.CreateDirectory(kit);
                File.Copy(installer, Path.Combine(kit, "installer.exe"));
                File.WriteAllBytes(Path.Combine(kit, "installer.exe.minisig"), installerSignature);
            }
            if (Brand != null)
                Brand.WriteInstallationSource(staging, Path.Combine(DestinationPath(destination), PortableDesktop.AppFileName));
            if (previous != null)
            {
                previous.CopyOtherFiles(target, staging, cancellation);
                previous.WaitUntilClosed(cancellation);
            }
            cancellation.ThrowIfCancellationRequested();
            MoveIntoPlace(staging, target, previous != null, cancellation);
        }
        finally
        {
            // What is still in use is deleted by a later installation; it never hides how this one ended.
            try
            {
                if (Directory.Exists(staging))
                    DeleteFolder(staging);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
        RemoveLeftovers(parent);
    }

    private const string RetiredPrefix = ".yhcpower-remove-", StagingPrefix = ".yhcpower-extract-";

    // Replaced program folders, and unpacked ones of an installation that ended long ago. What cannot be deleted now is
    // deleted by the next installation.
    private static void RemoveLeftovers(string parent)
    {
        try
        {
            foreach (string folder in Directory.GetDirectories(parent, RetiredPrefix + "*"))
            {
                Guid id;
                if (!InstalledCopy.IsLink(folder) && Guid.TryParseExact(Path.GetFileName(folder).Substring(RetiredPrefix.Length), "N", out id))
                    DeleteFolder(folder);
            }
            foreach (string folder in Directory.GetDirectories(parent, StagingPrefix + "*"))
            {
                Guid id;
                if (!InstalledCopy.IsLink(folder) && Guid.TryParseExact(Path.GetFileName(folder).Substring(StagingPrefix.Length), "N", out id) &&
                    Directory.GetLastWriteTimeUtc(folder) < DateTime.UtcNow.AddDays(-1))
                    DeleteFolder(folder);
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static void DeleteFolder(string folder)
    {
        foreach (string file in Directory.GetFiles(folder, "*", SearchOption.AllDirectories))
            if ((File.GetAttributes(file) & FileAttributes.ReadOnly) != 0)
                File.SetAttributes(file, FileAttributes.Normal);
        Directory.Delete(folder, true);
    }

    // Virus scanners open new programs, some for a long time, and Windows then refuses to move their folder.
    private void MoveIntoPlace(string staging, string target, bool replace, CancellationToken cancellation)
    {
        for (int attempt = 1; ; attempt++)
        {
            try
            {
                if (replace)
                    InstalledCopy.Swap(target, Path.Combine(Path.GetDirectoryName(target), RetiredPrefix + Guid.NewGuid().ToString("N")), staging);
                else
                    Directory.Move(staging, target);
                return;
            }
            catch (Win32Exception error)
            {
                // Access denied and sharing violations: something still uses a file.
                if (error.NativeErrorCode != 5 && error.NativeErrorCode != 32 && error.NativeErrorCode != 33)
                    throw new IOException("这个位置不能直接升级，原来的软件没有改动。请安装到其他位置。");
                if (attempt == 120)
                    throw new StillRunningException("原来的软件还有文件正在使用，没有改动。请关闭正在使用它的程序，再继续。");
            }
            catch (Exception error)
            {
                if (!(error is IOException || error is UnauthorizedAccessException) || Directory.Exists(target))
                    throw;
                if (attempt == 20)
                {
                    CopyIntoPlace(staging, target, cancellation);
                    return;
                }
            }
            if (cancellation.WaitHandle.WaitOne(250))
                throw new OperationCanceledException();
        }
    }

    // For a first installation when the folder cannot be moved: its files can still be read. The list comes last, so that
    // a copy that was cut off is never taken for an installed program (InstalledCopy.Read).
    private void CopyIntoPlace(string staging, string target, CancellationToken cancellation)
    {
        string list = Path.Combine(staging, ManifestFile);
        bool complete = false;
        Directory.CreateDirectory(target);
        try
        {
            foreach (string folder in Directory.GetDirectories(staging, "*", SearchOption.AllDirectories))
                Directory.CreateDirectory(target + folder.Substring(staging.Length));
            foreach (string file in Directory.GetFiles(staging, "*", SearchOption.AllDirectories))
                if (file != list)
                    CopyFile(file, target + file.Substring(staging.Length), cancellation);
            foreach (KeyValuePair<string, ReleaseFile> item in files)
            {
                cancellation.ThrowIfCancellationRequested();
                using (var sha = SHA256.Create())
                using (var copy = File.OpenRead(Path.Combine(target, item.Key.Replace('/', Path.DirectorySeparatorChar))))
                    if (Hex(sha.ComputeHash(copy)) != item.Value.Hash)
                        throw new IOException("安装文件没有写完整。请重试，或安装到其他位置。");
            }
            CopyFile(list, Path.Combine(target, ManifestFile), cancellation);
            complete = true;
        }
        catch (Exception error)
        {
            int code = error.HResult & 0xFFFF;
            if (error is UnauthorizedAccessException || error is IOException && (code == 5 || code == 32 || code == 33))
                throw new IOException("安装文件被其他程序拦住了，可能是安全软件正在检查。请稍等几分钟再试，或在安全软件里允许后重试。");
            throw;
        }
        finally
        {
            try
            {
                if (!complete)
                    DeleteFolder(target);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }

    private static void CopyFile(string from, string to, CancellationToken cancellation)
    {
        for (int attempt = 1; ; attempt++)
        {
            cancellation.ThrowIfCancellationRequested();
            try
            {
                File.Copy(from, to, true);
                return;
            }
            catch (Exception error)
            {
                int code = error.HResult & 0xFFFF;
                if (attempt == 40 || !(error is UnauthorizedAccessException || error is IOException && (code == 32 || code == 33)))
                    throw;
            }
            if (cancellation.WaitHandle.WaitOne(250))
                throw new OperationCanceledException();
        }
    }

    public void Dispose()
    {
        if (archive != null)
            archive.Dispose();
        stream.Dispose();
    }

    private static string Hex(byte[] value)
    {
        return BitConverter.ToString(value).Replace("-", "").ToLowerInvariant();
    }

    private static InvalidDataException InvalidPackage()
    {
        return new InvalidDataException("程序压缩包校验失败。请重新获取完整的安装文件夹。");
    }

    private sealed class ReleaseFile
    {
        internal readonly string Hash;
        internal readonly long Length;
        internal ZipArchiveEntry Entry;

        internal ReleaseFile(string hash, long length)
        {
            Hash = hash;
            Length = length;
        }
    }
}
