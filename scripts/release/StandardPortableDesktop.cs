using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

internal static class StandardPortableDesktop
{
    private const string OfficialName = "源和储";

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 0)
            return 1;

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            using (var payload = new StandardPortablePayload(Assembly.GetExecutingAssembly().Location))
            using (var dialog = new Wizard(payload))
                Application.Run(dialog);
            return 0;
        }
        catch (FileNotFoundException)
        {
            MessageBox.Show("找不到「程序压缩包.zip」。请将它与安装程序放在同一文件夹。",
                "源和储 · 安装未开始", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        catch (InvalidDataException)
        {
            MessageBox.Show("程序压缩包校验失败。请重新获取完整的安装文件夹。",
                "源和储 · 安装未开始", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        catch (Exception error)
        {
            MessageBox.Show("无法开始安装。" + Environment.NewLine + error.Message,
                "源和储 · 安装未开始", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        return 1;
    }

    private static void Launch(string destination)
    {
        Process.Start(new ProcessStartInfo {
            FileName = Path.Combine(destination, PortableDesktop.AppFileName),
            WorkingDirectory = destination,
            UseShellExecute = true
        });
    }

    internal static void CreateOfficialShortcut(string destination, string desktop)
    {
        CreateInstallationShortcut(destination, desktop, null);
    }

    internal static void CreateInstallationShortcut(string destination, string desktop, OemDesktopPackage brand)
    {
        string app = Path.Combine(destination, PortableDesktop.AppFileName);
        string name = brand == null ? Path.GetFileNameWithoutExtension(PortableDesktop.ShortcutName) :
            string.Join("_", brand.Name.Split(Path.GetInvalidFileNameChars())) + " YHCPowerOS " +
            PortableDesktop.EditionName + " (" + brand.OrganizationId.ToString("N").Substring(0, 8) + ")";
        string icon = brand == null ? app : Path.Combine(destination, "installation-source", "icon.ico");
        if (!File.Exists(icon) || (File.GetAttributes(icon) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("安装图标不存在或路径无效。");
        string temporary = Path.Combine(desktop, ".yhcpower-" + Guid.NewGuid().ToString("N") + ".lnk");
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        try
        {
            dynamic shortcut = shell.CreateShortcut(temporary);
            try
            {
                shortcut.TargetPath = app;
                shortcut.WorkingDirectory = destination;
                shortcut.IconLocation = icon + ",0";
                shortcut.Save();
            }
            finally { Marshal.FinalReleaseComObject(shortcut); }

            for (int attempt = 1; attempt <= 100; attempt++)
            {
                string suffix = attempt == 1 ? "" : " (" + attempt + ")";
                string candidate = Path.Combine(desktop, name + suffix + ".lnk");
                if (File.Exists(candidate))
                {
                    if ((File.GetAttributes(candidate) & FileAttributes.ReparsePoint) == 0)
                    {
                        try
                        {
                            dynamic existing = shell.CreateShortcut(candidate);
                            try
                            {
                                if (string.Equals((string)existing.TargetPath, app, StringComparison.OrdinalIgnoreCase))
                                    return;
                            }
                            finally { Marshal.FinalReleaseComObject(existing); }
                        }
                        catch (COMException) { }
                    }
                    continue;
                }
                try
                {
                    File.Move(temporary, candidate);
                    return;
                }
                catch (IOException)
                {
                    if (!File.Exists(candidate) && !Directory.Exists(candidate))
                        throw;
                }
            }
            throw new IOException("找不到可用的桌面快捷方式名称。");
        }
        finally
        {
            Marshal.FinalReleaseComObject(shell);
            if (File.Exists(temporary))
                File.Delete(temporary);
        }
    }

    private sealed class Wizard : Form
    {
        private readonly StandardPortablePayload payload;
        private readonly Icon windowIcon;
        private readonly Image welcomeLogo;
        private readonly Font headingFont;
        private readonly Panel page;
        private readonly Button primary;
        private readonly Button secondary;
        private readonly Button cancel;
        private Action primaryAction;
        private Action secondaryAction;
        private string selectedPath;
        private CancellationTokenSource installing;
        private Label progressText;

        internal Wizard(StandardPortablePayload payload)
        {
            this.payload = payload;
            string brand = payload.Brand == null ? OfficialName : payload.Brand.Name;
            Text = brand + "· 绿色安装";
            if (payload.Brand == null)
            {
                using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("YHCPowerOS.OfficialIcon"))
                using (var icon = new Icon(resource, new Size(128, 128)))
                    windowIcon = (Icon)icon.Clone();
                // Use the Windows-decoded handle for the PNG frames inside the official ICO.
                using (var rendered = Icon.FromHandle(windowIcon.Handle))
                    welcomeLogo = rendered.ToBitmap();
            }
            else
            {
                windowIcon = payload.Brand.CreateIcon();
                welcomeLogo = payload.Brand.CreateLogo();
            }
            Icon = windowIcon;
            Font = new Font("Microsoft YaHei UI", 10F);
            headingFont = new Font(Font.FontFamily, 18F, FontStyle.Bold);
            ClientSize = new Size(620, 416);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            BackColor = Color.White;

            var footer = new FlowLayoutPanel {
                Dock = DockStyle.Bottom, Height = 66, FlowDirection = FlowDirection.RightToLeft,
                Padding = new Padding(16, 14, 20, 6), WrapContents = false,
                BackColor = Color.FromArgb(242, 246, 249)
            };
            primary = new Button { AutoSize = true, MinimumSize = new Size(108, 34) };
            secondary = new Button { AutoSize = true, MinimumSize = new Size(84, 34) };
            cancel = new Button { AutoSize = true, MinimumSize = new Size(84, 34), Text = "取消" };
            primary.Click += delegate { if (primaryAction != null) primaryAction(); };
            secondary.Click += delegate { if (secondaryAction != null) secondaryAction(); };
            cancel.Click += delegate { Close(); };
            footer.Controls.AddRange(new Control[] { primary, secondary, cancel });
            AcceptButton = primary;
            CancelButton = cancel;

            page = new Panel { Dock = DockStyle.Fill };
            Controls.Add(page);
            Controls.Add(footer);
            selectedPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "YHCPowerOS", payload.Brand == null ? PortableDesktop.EditionName :
                PortableDesktop.EditionName + "-OEM-" + payload.Brand.OrganizationId.ToString("N"));
            ShowWelcome();
        }

        private void ClearPage()
        {
            while (page.Controls.Count > 0)
                page.Controls[0].Dispose();
        }

        private Label AddText(string text, int top, int width, int height, bool heading = false)
        {
            var label = new Label {
                Text = text, Left = 32, Top = top, Width = width, Height = height,
                ForeColor = Color.FromArgb(24, 41, 54), AutoEllipsis = true
            };
            if (heading)
                label.Font = headingFont;
            page.Controls.Add(label);
            return label;
        }

        private void Buttons(string mainText, Action main, string otherText, Action other)
        {
            primary.Text = mainText;
            primary.Visible = main != null;
            primaryAction = main;
            secondary.Text = otherText;
            secondary.Visible = other != null;
            secondaryAction = other;
            cancel.Enabled = true;
            cancel.Text = "取消";
        }

        private void ShowWelcome()
        {
            ClearPage();
            var logo = new PictureBox {
                Image = welcomeLogo, SizeMode = PictureBoxSizeMode.Zoom,
                Left = 506, Top = 23, Width = 82, Height = 82
            };
            page.Controls.Add(logo);
            AddText(Text, 28, 456, 54, true);
            AddText("版本 " + payload.Version + "  ·  " + PortableDesktop.EditionName, 84, 460, 24);
            AddText("新能源项目管理\n光伏及储能方案测算\n运行仿真\n投资分析\n方案输出",
                132, 522, 132);
            if (payload.InvalidBrand)
                AddText("品牌资料校验失败，当前显示源和储。如需展示专属品牌，请重新生成品牌安装文件夹。",
                    278, 556, 58).ForeColor = Color.FromArgb(140, 64, 22);
            Buttons("下一步", () => ShowLocation(), "", null);
        }

        private void ShowLocation(string message = "", string existing = null)
        {
            ClearPage();
            AddText("选择安装位置", 28, 556, 46, true);
            AddText("请选择当前 Windows 用户可写入的目录。", 87, 556, 36);
            var location = new TextBox { Left = 32, Top = 130, Width = 432, Text = selectedPath };
            var browse = new Button { Text = "更改目录", Left = 478, Top = 128, Width = 110, Height = 31 };
            browse.Click += delegate
            {
                using (var chooser = new FolderBrowserDialog())
                {
                    chooser.Description = "选择放置源和储软件文件夹的位置";
                    chooser.ShowNewFolderButton = true;
                    if (chooser.ShowDialog(this) == DialogResult.OK)
                        location.Text = Path.Combine(chooser.SelectedPath, "YHCPowerOS " + PortableDesktop.EditionName);
                }
            };
            page.Controls.AddRange(new Control[] { location, browse });
            if (message.Length > 0)
                AddText(message, 178, 556, 75);
            if (existing != null)
            {
                var open = new Button { Text = "打开已有程序", Left = 32, Top = 255, AutoSize = true };
                open.Click += delegate { TryLaunch(existing); };
                page.Controls.Add(open);
            }
            Buttons("开始安装", () => {
                selectedPath = location.Text;
                RunInstallation();
            }, "上一步", () => {
                selectedPath = location.Text;
                ShowWelcome();
            });
        }

        private async void RunInstallation()
        {
            string destination;
            try
            {
                destination = StandardPortablePayload.DestinationPath(selectedPath);
                if (File.Exists(Path.Combine(destination, PortableDesktop.AppFileName)))
                {
                    ShowLocation("该位置已有源和储。可打开原程序并使用「检查软件更新」，或选择其他安装位置。", destination);
                    return;
                }
                if (Directory.Exists(destination) || File.Exists(destination))
                {
                    ShowLocation("该位置已存在。请选择一个尚未使用的安装目录。");
                    return;
                }
            }
            catch (Exception error)
            {
                ShowLocation(error.Message);
                return;
            }

            ClearPage();
            AddText("正在安装", 28, 556, 46, true);
            progressText = AddText("正在校验并安装程序文件。", 88, 556, 37);
            var progress = new ProgressBar { Left = 32, Top = 140, Width = 556, Height = 22 };
            page.Controls.Add(progress);
            Buttons("", null, "", null);
            var report = new Progress<int>(value => {
                if (!progress.IsDisposed)
                    progress.Value = value;
            });

            using (var cancellation = new CancellationTokenSource())
            {
                installing = cancellation;
                try
                {
                    await Task.Run(() => payload.Install(destination, ((IProgress<int>)report).Report, cancellation.Token));
                }
                catch (OperationCanceledException)
                {
                    ShowLocation("已取消安装。");
                    return;
                }
                catch (UnauthorizedAccessException)
                {
                    ShowLocation("当前 Windows 用户没有权限写入此位置。请使用默认目录或选择其他可写入的位置。");
                    return;
                }
                catch (Exception error)
                {
                    ShowLocation(error.Message);
                    return;
                }
                finally { installing = null; }
            }

            bool shortcutCreated = false;
            try
            {
                CreateInstallationShortcut(destination, Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), payload.Brand);
                shortcutCreated = true;
            }
            catch (Exception) { }

            ClearPage();
            AddText("安装完成", 28, 556, 46, true);
            AddText(shortcutCreated ? "已创建" + (payload.Brand == null ? OfficialName : payload.Brand.Name) + "桌面快捷方式。" :
                "桌面快捷方式创建失败，可从下方直接启动软件。", 88, 556, 42);
            AddText("安装位置\n" + destination, 151, 556, 108);
            Buttons("启动软件", () => TryLaunch(destination), "", null);
            cancel.Text = "完成";
        }

        private void TryLaunch(string destination)
        {
            try
            {
                Launch(destination);
                Close();
            }
            catch (Exception error)
            {
                MessageBox.Show(this, error.Message, "无法启动软件", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (installing != null)
            {
                installing.Cancel();
                cancel.Enabled = false;
                progressText.Text = "正在取消安装…";
                e.Cancel = true;
            }
            base.OnFormClosing(e);
        }

        protected override void Dispose(bool disposing)
        {
            base.Dispose(disposing);
            if (disposing)
            {
                windowIcon.Dispose();
                welcomeLogo.Dispose();
                headingFont.Dispose();
            }
        }
    }
}
