using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

internal sealed class OemDesktopPackage
{
    internal const string InstallerFile = "YHCPowerOS-Setup.exe";
    internal const string InstallerSignatureFile = InstallerFile + ".minisig";
#if YHC_SITE
    // The website that made the package adds its address, name and logo. The program reads both files (site.rs).
    private const string SiteFile = "site.json";
    private const string SiteLogoFile = "logo.png";
#endif
    private const string DescriptorFile = "oem-brand.json";
    private const string LogoFile = "oem-logo.png";
    private const string SignatureFile = "oem-brand.sig";
    private const string PublicKeyResource = "YHCPowerOS.OemBrandPublicKey";
    private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

    private readonly byte[] descriptor;
    private readonly byte[] signature;
    private readonly byte[] logo;
#if YHC_SITE
    private readonly byte[] site;
    private readonly byte[] siteLogo;
    // Made by a website for tests: its folder says so.
    internal readonly bool Testing;
#endif
    private readonly byte[] icon;
    private readonly byte[] installerSignature;
    internal readonly Guid OrganizationId;
    internal readonly string Name;

    private OemDesktopPackage(Func<string, int, byte[]> readFile, Stream installer)
    {
#if YHC_SITE
        site = readFile(SiteFile, 4096);
        siteLogo = readFile(SiteLogoFile, 4 * 1024 * 1024);
        // An OEM user made this package from an installed program: their name and logo come first.
        descriptor = readFile(DescriptorFile, 4096);
        Dictionary<string, object> values = ReadSite(site, descriptor, out OrganizationId, out Name, out Testing);
        logo = siteLogo;
        if (descriptor != null)
        {
            signature = readFile(SignatureFile, 512);
            logo = readFile(LogoFile, 4 * 1024 * 1024);
            using (var sha = SHA256.Create())
                CheckHash(sha.ComputeHash(logo), ReadString(values, "logoSha256"));
        }
#else
        descriptor = readFile(DescriptorFile, 4096);
        signature = readFile(SignatureFile, 512);
        Dictionary<string, object> values = ReadDescriptor(descriptor, signature, out OrganizationId, out Name);

        logo = readFile(LogoFile, 4 * 1024 * 1024);
        installerSignature = readFile(InstallerSignatureFile, 4096);
        using (var sha = SHA256.Create())
        {
            CheckHash(sha.ComputeHash(logo), ReadString(values, "logoSha256"));
            CheckHash(sha.ComputeHash(installerSignature), ReadString(values, "installerSignatureSha256"));
            CheckHash(sha.ComputeHash(installer), ReadString(values, "installerSha256"));
        }
#endif
        icon = MakeIcon(logo);
    }

#if YHC_SITE
    // The program checks the signature of an OEM brand with the key of its website (oem_source.rs).
    private static Dictionary<string, object> ReadSite(byte[] site, byte[] descriptor, out Guid organizationId, out string name, out bool testing)
    {
        var values = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(Utf8.GetString(site));
        Uri origin;
        if (values == null || !Uri.TryCreate(ReadString(values, "origin"), UriKind.Absolute, out origin) || origin.Scheme != Uri.UriSchemeHttps)
            throw Invalid();
        string identity = ReadString(values, "origin");
        name = ReadString(values, "name");
        testing = ReadString(values, "environment") == "staging";
        if (descriptor != null)
        {
            values = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(Utf8.GetString(descriptor));
            Guid organization;
            if (values == null || !Guid.TryParseExact(ReadString(values, "organizationId"), "D", out organization))
                throw Invalid();
            identity += "\n" + organization.ToString("D");
            name = ReadString(values, "displayName");
        }
        // The address and the brand tell packages apart: an upgrade never crosses from one to another.
        using (var sha = SHA256.Create())
        {
            var id = new byte[16];
            Array.Copy(sha.ComputeHash(Utf8.GetBytes(identity)), id, id.Length);
            organizationId = new Guid(id);
        }
        CheckName(name);
        return values;
    }
#else
    private static Dictionary<string, object> ReadDescriptor(byte[] descriptor, byte[] signature, out Guid organizationId, out string name)
    {
        VerifyDescriptor(descriptor, signature);
        var values = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(Utf8.GetString(descriptor));
        object schema;
        if (values == null || values.Count != 7 || !values.TryGetValue("schemaVersion", out schema) ||
            !(schema is int) || (int)schema != 1 ||
            !Guid.TryParseExact(ReadString(values, "organizationId"), "D", out organizationId) || organizationId == Guid.Empty ||
            ReadString(values, "environment") != PortableDesktop.EnvironmentName)
            throw Invalid();

        name = ReadString(values, "displayName");
        CheckName(name);
        return values;
    }
#endif

    private static void CheckName(string name)
    {
        if (name.Length > 80 || string.IsNullOrWhiteSpace(name) || name != name.Trim() || Array.Exists(name.ToCharArray(), char.IsControl))
            throw Invalid();
    }

#if !YHC_LEGACY_EMBEDDED
    internal const string InstallerSignatureEntry = ".oem/installer.minisig";

    // The organisation of the package that made an installation, from its installation-source folder.
    internal static Guid ReadInstalled(string folder, out string name)
    {
        Guid organizationId;
#if YHC_SITE
        byte[] brand = File.Exists(Path.Combine(folder, DescriptorFile)) ? ReadFile(folder, DescriptorFile, 4096) : null;
        bool testing;
        ReadSite(ReadFile(folder, SiteFile, 4096), brand, out organizationId, out name, out testing);
#else
        ReadDescriptor(ReadFile(folder, DescriptorFile, 4096), ReadFile(folder, SignatureFile, 512), out organizationId, out name);
#endif
        return organizationId;
    }

    internal static bool IsDisplayEntry(string name)
    {
#if YHC_SITE
        if (name == ".oem/" + SiteFile || name == ".oem/" + SiteLogoFile)
            return true;
#endif
        return name == ".oem/" + DescriptorFile || name == ".oem/" + SignatureFile ||
            name == ".oem/" + LogoFile || name == InstallerSignatureEntry;
    }

    internal static byte[] ReadInstallerSignature(ZipArchiveEntry entry)
    {
        using (var stream = entry.Open())
            return ReadBytes(stream, entry.Length, 4096);
    }

    internal static OemDesktopPackage ReadDisplayEntries(string installerPath, IDictionary<string, ZipArchiveEntry> entries)
    {
#if YHC_SITE
        if (entries.Count != 2 && entries.Count != 5)
#else
        if (entries.Count != 4)
#endif
            throw Invalid();
        using (var installer = File.OpenRead(installerPath))
        {
            return new OemDesktopPackage((name, limit) => {
                string key = name == InstallerSignatureFile ? InstallerSignatureEntry : ".oem/" + name;
                ZipArchiveEntry entry;
                if (!entries.TryGetValue(key, out entry))
                {
#if YHC_SITE
                    if (name == DescriptorFile && entries.Count == 2)
                        return null;
#endif
                    throw Invalid();
                }
                using (var stream = entry.Open())
                    return ReadBytes(stream, entry.Length, limit);
            }, installer);
        }
    }

    internal Image CreateLogo()
    {
        using (var stream = new MemoryStream(logo, false))
        using (var image = Image.FromStream(stream, false, true))
            return new Bitmap(image);
    }

    internal Icon CreateIcon()
    {
        using (var stream = new MemoryStream(icon, false))
        using (var image = new Icon(stream))
            return (Icon)image.Clone();
    }

    // The installed program verifies these files again (oem_source.rs). They choose the name and
    // logo shown without an account brand and never grant an account anything.
    internal void WriteInstallationSource(string root, string installedApp)
    {
        string folder = Path.Combine(root, "installation-source");
        Directory.CreateDirectory(folder);
        WriteNew(folder, "icon.ico", icon);
#if YHC_SITE
        WriteNew(folder, SiteFile, site);
        WriteNew(folder, SiteLogoFile, siteLogo);
        if (descriptor == null)
            return;
#endif
        WriteNew(folder, DescriptorFile, descriptor);
        WriteNew(folder, LogoFile, logo);
        WriteNew(folder, SignatureFile, signature);
        // Ties the files to this folder on this computer, so that a copy elsewhere shows no brand.
        string package;
        using (var sha = SHA256.Create())
            package = BitConverter.ToString(sha.ComputeHash(descriptor)).Replace("-", "").ToLowerInvariant();
        WriteNew(folder, "installation.dat", ProtectedData.Protect(Utf8.GetBytes(package + "\n" + installedApp),
            Utf8.GetBytes("YHCPowerOS:installation-source:v1"), DataProtectionScope.LocalMachine));
    }
#else
    internal static OemDesktopPackage ReadAdjacent(string installerPath)
    {
        string folder = Path.GetDirectoryName(installerPath);
        if (!File.Exists(Path.Combine(folder, DescriptorFile)) &&
            !File.Exists(Path.Combine(folder, SignatureFile)) &&
            !File.Exists(Path.Combine(folder, LogoFile)))
            return null;

        using (var installer = File.OpenRead(installerPath))
            return new OemDesktopPackage((name, limit) => ReadFile(folder, name, limit), installer);
    }

    internal static void CreateZip(string installerPath, string brandFolder, string outputPath)
    {
        if (!Path.IsPathRooted(brandFolder) || Path.GetPathRoot(brandFolder).Length <= 2 ||
            !Path.IsPathRooted(outputPath) || Path.GetPathRoot(outputPath).Length <= 2 ||
            !string.Equals(Path.GetExtension(outputPath), ".zip", StringComparison.OrdinalIgnoreCase))
            throw Invalid();

        string output = Path.GetFullPath(outputPath);
        string temp = Path.Combine(Path.GetDirectoryName(output), ".yhc-oem-" + Guid.NewGuid().ToString("N") + ".tmp");
        bool created = false;
        try
        {
            using (var installer = File.OpenRead(installerPath))
            {
                var brand = new OemDesktopPackage((name, limit) => ReadFile(brandFolder, name, limit), installer);
                installer.Position = 0;
                using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    created = true;
                    using (var zip = new ZipArchive(stream, ZipArchiveMode.Create))
                    {
                        using (var entry = zip.CreateEntry(InstallerFile, CompressionLevel.NoCompression).Open())
                            installer.CopyTo(entry);
                        Add(zip, InstallerSignatureFile, brand.installerSignature);
                        Add(zip, DescriptorFile, brand.descriptor);
                        Add(zip, SignatureFile, brand.signature);
                        Add(zip, LogoFile, brand.logo);
                    }
                }
            }
            File.Move(temp, output);
        }
        finally
        {
            if (created && File.Exists(temp))
                File.Delete(temp);
        }
    }

    internal void WriteInstalledBrand(string root)
    {
        string folder = Path.Combine(root, "brand");
        Directory.CreateDirectory(folder);
        var config = new JavaScriptSerializer().Serialize(new {
            name = Name, logo = "logo.png", icon = "icon.ico", testBrand = PortableDesktop.EnvironmentName == "staging"
        });
        WriteNew(folder, "config.json", Utf8.GetBytes(config));
        WriteNew(folder, "logo.png", logo);
        WriteNew(folder, "icon.ico", icon);
    }

    internal string ShortcutName(string editionName)
    {
        string name = string.Join("_", Name.Split(Path.GetInvalidFileNameChars()));
        return name + " YHCPowerOS " + editionName + " (" + OrganizationId.ToString("N").Substring(0, 8) + ").lnk";
    }

#endif

    private static void VerifyDescriptor(byte[] body, byte[] signature)
    {
        using (var keyFile = Assembly.GetExecutingAssembly().GetManifestResourceStream(PublicKeyResource))
        {
            if (keyFile == null)
                throw Invalid();
            using (var reader = new StreamReader(keyFile, Utf8))
            using (var key = new RSACryptoServiceProvider())
            {
                key.PersistKeyInCsp = false;
                key.FromXmlString(reader.ReadToEnd());
                if (signature.Length != key.KeySize / 8 ||
                    !key.VerifyData(body, CryptoConfig.MapNameToOID("SHA256"), signature))
                    throw Invalid();
            }
        }
    }

    private static byte[] MakeIcon(byte[] png)
    {
        byte[] magic = { 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82 };
        if (png.Length < 33)
            throw Invalid();
        for (int index = 0; index < magic.Length; index++)
            if (png[index] != magic[index])
                throw Invalid();

        int width = ReadDimension(png, 16), height = ReadDimension(png, 20);
        const int size = 128;
        using (var stream = new MemoryStream(png, false))
        using (var image = Image.FromStream(stream, false, true))
        using (var canvas = new Bitmap(size, size, PixelFormat.Format32bppArgb))
        using (var resized = new MemoryStream())
        using (var iconFile = new MemoryStream())
        {
            if (image.Width != width || image.Height != height || image.RawFormat.Guid != ImageFormat.Png.Guid)
                throw Invalid();
            double scale = (double)size / Math.Max(width, height);
            int scaledWidth = Math.Max(1, (int)Math.Round(width * scale));
            int scaledHeight = Math.Max(1, (int)Math.Round(height * scale));
            using (var graphics = Graphics.FromImage(canvas))
            {
                graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                graphics.DrawImage(image, (size - scaledWidth) / 2, (size - scaledHeight) / 2, scaledWidth, scaledHeight);
            }
            canvas.Save(resized, ImageFormat.Png);
            using (var writer = new BinaryWriter(iconFile))
            {
                writer.Write((ushort)0);
                writer.Write((ushort)1);
                writer.Write((ushort)1);
                writer.Write((byte)size);
                writer.Write((byte)size);
                writer.Write((ushort)0);
                writer.Write((ushort)1);
                writer.Write((ushort)32);
                writer.Write((uint)resized.Length);
                writer.Write((uint)22);
                writer.Write(resized.ToArray());
            }
            return iconFile.ToArray();
        }
    }

    private static int ReadDimension(byte[] data, int offset)
    {
        if (data[offset] != 0 || data[offset + 1] != 0)
            throw Invalid();
        int value = (data[offset + 2] << 8) | data[offset + 3];
        if (value < 1 || value > 1024)
            throw Invalid();
        return value;
    }

    private static byte[] ReadFile(string folder, string name, int maxBytes)
    {
        string path = Path.Combine(folder, name);
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw Invalid();
        using (var stream = File.OpenRead(path))
            return ReadBytes(stream, stream.Length, maxBytes);
    }

    private static byte[] ReadBytes(Stream stream, long length, int maxBytes)
    {
        if (length < 1 || length > maxBytes)
            throw Invalid();
        using (var reader = new BinaryReader(stream))
        {
            byte[] bytes = reader.ReadBytes((int)length);
            if (bytes.Length != length || stream.ReadByte() != -1)
                throw Invalid();
            return bytes;
        }
    }

    private static string ReadString(Dictionary<string, object> values, string key)
    {
        object value;
        if (!values.TryGetValue(key, out value) || !(value is string))
            throw Invalid();
        return (string)value;
    }

    private static void CheckHash(byte[] actual, string expected)
    {
        string digest = BitConverter.ToString(actual).Replace("-", "").ToLowerInvariant();
        if (digest != expected)
            throw Invalid();
    }

#if YHC_LEGACY_EMBEDDED
    private static void Add(ZipArchive archive, string name, byte[] bytes)
    {
        using (var output = archive.CreateEntry(name).Open())
            output.Write(bytes, 0, bytes.Length);
    }

#endif

    private static void WriteNew(string directory, string name, byte[] bytes)
    {
        using (var output = new FileStream(Path.Combine(directory, name), FileMode.CreateNew, FileAccess.Write))
            output.Write(bytes, 0, bytes.Length);
    }

    private static InvalidDataException Invalid()
    {
        return new InvalidDataException("无法验证 OEM 品牌资料。请重新获取安装包。");
    }
}
