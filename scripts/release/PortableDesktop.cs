using System;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal static class PortableDesktop
{
    internal const string AppFileName = "YHCPowerOS.exe";
    internal const string PackageResource = "YHCPowerOS.PortablePayload";
#if YHC_SITE
    // One program for every self-hosted website; the website's name takes the place of the shortcut name.
    internal const string EnvironmentName = "site";
    internal const string EditionName = "桌面版";
    internal const string ShortcutName = "桌面版.lnk";
#elif YHC_STAGING
    internal const string EnvironmentName = "staging";
    internal const string EditionName = "测试版";
    internal const string ShortcutName = "源和储 YHCPowerOS 测试版.lnk";
#else
    internal const string EnvironmentName = "production";
    internal const string EditionName = "正式版";
    internal const string ShortcutName = "源和储 YHCPowerOS.lnk";
#endif

#if YHC_LEGACY_EMBEDDED
    [STAThread]
    private static int Main(string[] args)
    {
        string installer = Assembly.GetExecutingAssembly().Location;
        if (args.Length != 0)
        {
            if (args.Length != 3 || args[0] != "--package-oem")
                return 1;
            try { OemDesktopPackage.CreateZip(installer, args[1], args[2]); return 0; }
            catch { return 1; }
        }

        Application.EnableVisualStyles();
        OemDesktopPackage brand;
        try { brand = OemDesktopPackage.ReadAdjacent(installer); }
        catch
        {
            MessageBox.Show("无法验证 OEM 品牌资料。请重新获取安装包。", "安装未完成",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        string defaultPath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "YHCPowerOS", brand == null ? EditionName : EditionName + "-OEM-" + brand.OrganizationId.ToString("N"));
        using (var dialog = new ExtractDialog(defaultPath, brand))
            Application.Run(dialog);
        return 0;
    }

    internal static void Extract(Stream payload, string destination)
    {
        ExtractWithBrand(payload, destination, null);
    }

    internal static void ExtractWithBrand(Stream payload, string destination, OemDesktopPackage brand)
    {
        string target = Path.GetFullPath(destination).TrimEnd(Path.DirectorySeparatorChar);
        string parent = Path.GetDirectoryName(target);
        if (string.IsNullOrEmpty(parent) || Directory.Exists(target) || File.Exists(target))
            throw new IOException("请选择一个尚未使用的解压目录。");

        Directory.CreateDirectory(parent);
        string staging = Path.Combine(parent, ".yhcpower-extract-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(staging);
        try
        {
            string prefix = staging + Path.DirectorySeparatorChar;
            using (var archive = new ZipArchive(payload, ZipArchiveMode.Read, true))
            {
                foreach (var entry in archive.Entries)
                {
                    string path = Path.GetFullPath(Path.Combine(staging, entry.FullName));
                    if (!path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) || path.IndexOf(':', 2) >= 0)
                        throw new InvalidDataException("发布包包含无效路径。");
                    if (string.IsNullOrEmpty(entry.Name))
                    {
                        Directory.CreateDirectory(path);
                        continue;
                    }

                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    using (var input = entry.Open())
                    using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write))
                        input.CopyTo(output);
                }
            }
            if (!File.Exists(Path.Combine(staging, AppFileName)))
                throw new InvalidDataException("发布包缺少桌面程序。");
            if (brand != null)
                brand.WriteInstalledBrand(staging);
            Directory.Move(staging, target);
        }
        finally
        {
            if (Directory.Exists(staging))
                Directory.Delete(staging, true);
        }
    }

    internal static void CreateShortcut(string destination, string desktop, OemDesktopPackage brand)
    {
        Type shellType = Type.GetTypeFromProgID("WScript.Shell", true);
        dynamic shell = Activator.CreateInstance(shellType);
        try
        {
            string shortcutPath = Path.Combine(desktop, brand == null ? ShortcutName : brand.ShortcutName(EditionName));
            dynamic shortcut = shell.CreateShortcut(shortcutPath);
            try
            {
                string app = Path.Combine(destination, AppFileName);
                shortcut.TargetPath = app;
                shortcut.WorkingDirectory = destination;
                shortcut.IconLocation = (brand == null ? app : Path.Combine(destination, "brand", "icon.ico")) + ",0";
                shortcut.Save();
            }
            finally { Marshal.FinalReleaseComObject(shortcut); }
        }
        finally { Marshal.FinalReleaseComObject(shell); }
    }

    private sealed class ExtractDialog : Form
    {
        private readonly TextBox location;
        private readonly OemDesktopPackage brand;

        internal ExtractDialog(string defaultPath, OemDesktopPackage brand)
        {
            this.brand = brand;
            Text = (brand == null ? "源和储" : brand.Name) + " YHCPowerOS " + EditionName;
            ClientSize = new Size(588, 160);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.Dpi;
            var label = new Label {
                Left = 20, Top = 20, AutoSize = true, Text = "选择解压目录。完成后会在桌面创建快捷方式。"
            };
            location = new TextBox { Left = 20, Top = 52, Width = 445, Text = defaultPath };
            var browse = new Button { Left = 476, Top = 50, Width = 92, Text = "浏览…" };
            var extract = new Button { Left = 369, Top = 106, Width = 96, Text = "解压" };
            var cancel = new Button { Left = 476, Top = 106, Width = 92, Text = "取消", DialogResult = DialogResult.Cancel };
            browse.Click += ChooseFolder;
            extract.Click += RunExtraction;
            Controls.AddRange(new Control[] { label, location, browse, extract, cancel });
            AcceptButton = extract;
            CancelButton = cancel;
        }

        private void ChooseFolder(object sender, EventArgs args)
        {
            using (var chooser = new FolderBrowserDialog())
            {
                chooser.Description = "选择放置源和储" + EditionName + "文件夹的位置";
                chooser.ShowNewFolderButton = true;
                if (chooser.ShowDialog(this) == DialogResult.OK)
                    location.Text = Path.Combine(chooser.SelectedPath,
                        brand == null ? "源和储 YHCPowerOS " + EditionName : "YHCPowerOS-OEM-" + brand.OrganizationId.ToString("N"));
            }
        }

        private void RunExtraction(object sender, EventArgs args)
        {
            string destination;
            try
            {
                string selected = location.Text.Trim();
                if (string.IsNullOrEmpty(selected) || !Path.IsPathRooted(selected))
                    throw new IOException("请选择绝对解压路径。");
                destination = Path.GetFullPath(selected);
                UseWaitCursor = true;
                using (var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream(PackageResource))
                {
                    if (payload == null)
                        throw new InvalidDataException("无法读取发布包。");
                    ExtractWithBrand(payload, destination, brand);
                }
            }
            catch (Exception error)
            {
                MessageBox.Show(this, error.Message, "解压未完成", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            finally { UseWaitCursor = false; }

            try
            {
                CreateShortcut(destination, Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), brand);
                string shortcut = brand == null ? ShortcutName : brand.ShortcutName(EditionName);
                MessageBox.Show(this, "解压完成。请使用桌面的「" + Path.GetFileNameWithoutExtension(shortcut) + "」快捷方式。", Text);
            }
            catch (Exception error)
            {
                MessageBox.Show(this, "文件已解压到 " + destination + "。桌面快捷方式创建失败。" +
                    Environment.NewLine + error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            Close();
        }
    }
#endif
}
