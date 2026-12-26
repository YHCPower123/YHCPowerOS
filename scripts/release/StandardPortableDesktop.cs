using System;
using System.Collections.Generic;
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
#if YHC_SITE
    private const string NotStarted = "安装未开始";
#else
    private const string NotStarted = "源和储 · 安装未开始";
#endif

    [STAThread]
    private static int Main(string[] args)
    {
#if YHC_SITE
        // The program itself starts its update: --upgrade <its folder> <its process>.
        int program = 0;
        if (args.Length != 0 && (args.Length != 3 || args[0] != "--upgrade" || !int.TryParse(args[2], out program)))
            return 1;
#else
        if (args.Length != 0)
            return 1;
#endif

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            using (var payload = new StandardPortablePayload(Assembly.GetExecutingAssembly().Location))
            using (var dialog = new Wizard(payload))
            {
#if YHC_SITE
                if (args.Length != 0)
                    dialog.UpgradeFrom(args[1], program);
#endif
                Application.Run(dialog);
            }
            return 0;
        }
        catch (FileNotFoundException)
        {
            MessageBox.Show("找不到「程序压缩包.zip」。请将它与安装程序放在同一文件夹。",
                NotStarted, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        catch (InvalidDataException)
        {
            MessageBox.Show("安装文件不完整。请重新下载安装包。",
                NotStarted, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        catch (Exception error)
        {
            MessageBox.Show("无法开始安装。" + Environment.NewLine + error.Message,
                NotStarted, MessageBoxButtons.OK, MessageBoxIcon.Error);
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

    internal static string ShortcutName(string brand)
    {
        string name = string.Join("_", brand.Split(Path.GetInvalidFileNameChars()));
#if YHC_STAGING
        name += " " + PortableDesktop.EditionName;
#endif
        return name;
    }

#if YHC_SITE
    // The folder has the name that the user knows. Which package it belongs to is read from its files
    // (InstalledCopy), never from this name, so older folders with other names keep being upgraded.
    internal static string FolderName(string brand, bool testing)
    {
        string name = ShortcutName(brand);
        // Long names would make the paths of the program files too long.
        if (name.Length > 40)
            name = name.Substring(0, char.IsHighSurrogate(name[39]) ? 39 : 40);
        name = name.TrimEnd('.', ' ');
        if (testing && !name.EndsWith("测试版", StringComparison.Ordinal))
            name = (name + " 测试版").TrimStart();
        return StandardPortablePayload.IsSafeRelativePath(name) ? name : "YHCPowerOS";
    }

#endif
    internal static void CreateInstallationShortcut(string destination, string desktop, OemDesktopPackage brand)
    {
        string app = Path.Combine(destination, PortableDesktop.AppFileName);
        string name = brand == null ? Path.GetFileNameWithoutExtension(PortableDesktop.ShortcutName) : ShortcutName(brand.Name);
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
        // Where installations are looked for. The checks use folders of their own.
        internal static string Programs = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YHCPowerOS");
        internal static string Desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        internal static string Data = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "com.yhcpoweros.product." + PortableDesktop.EnvironmentName);

        private readonly Task<List<InstalledCopy>> installed;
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
            installed = Task.Run(() => InstalledCopy.Find(payload.Brand, Programs, Desktop, Data));
            selectedPath = Path.Combine(Programs, payload.Brand == null ? PortableDesktop.EditionName :
#if YHC_SITE
                FolderName(payload.Brand.Name, payload.Brand.Testing));
#else
                PortableDesktop.EditionName + "-OEM-" + payload.Brand.OrganizationId.ToString("N"));
#endif
            // A folder that is taken by something else, or a second copy wanted by the user.
            string first = selectedPath;
            for (int number = 2; number <= 100 && (Directory.Exists(selectedPath) || File.Exists(selectedPath)); number++)
                selectedPath = first + " (" + number + ")";
            ShowWelcome();
        }

#if YHC_SITE
        private bool startAfterwards;

        // Without any question: the user has just clicked it in the program.
        internal void UpgradeFrom(string folder, int program)
        {
            InstalledCopy copy = InstalledCopy.Read(folder, payload.Brand);
            if (copy == null)
                return;
            startAfterwards = true;
            Shown += async delegate {
                ClearPage();
                AddText("正在升级", 28, 556, 46, true);
                AddText("正在等待软件关闭，请稍候。", 88, 556, 37);
                Buttons("", null, "", null);
                cancel.Enabled = false;
                await Task.Run(() => {
                    try
                    {
                        using (Process process = Process.GetProcessById(program))
                            process.WaitForExit(60 * 1000);
                    }
                    catch (ArgumentException) { }
                    catch (InvalidOperationException) { }
                });
                RunInstallation(copy.Folder, copy);
            };
        }
#endif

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
            // Otherwise the focus stays on 取消 and the Enter key cancels.
            if (main != null)
                ActiveControl = primary;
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
                AddText("专属名称和 LOGO 没有通过检查，这次按源和储安装。请重新生成专属安装包。",
                    278, 556, 58).ForeColor = Color.FromArgb(140, 64, 22);
            Buttons("下一步", LookForInstalled, "", null);
        }

        private async void LookForInstalled()
        {
            primary.Enabled = false;
            var copies = new List<InstalledCopy>();
            try { copies = await installed; }
            catch (Exception) { /* Without an answer this is a normal installation. */ }
            if (IsDisposed)
                return;
            primary.Enabled = true;
            if (copies.Count > 0)
                ShowUpgrade(copies[0]);
            else
                ShowLocation();
        }

        private void ShowUpgrade(InstalledCopy copy, string message = "")
        {
            ClearPage();
            int order = InstalledCopy.Compare(payload.Version, copy.Version);
            AddText(order > 0 ? "升级已安装的软件" : order == 0 ? "已安装这个版本" : "已安装更新的版本", 28, 556, 46, true);
            AddText(order > 0 ? "已安装 " + copy.Version + "，将升级到 " + payload.Version + "。原来的桌面图标会打开新版本，项目、设置和登录都会保留。" :
                order == 0 ? "电脑上已经是 " + copy.Version + "。如果软件不能正常使用，可以重新安装，项目、设置和登录都会保留。" :
                "已安装 " + copy.Version + "，这个安装包是较旧的 " + payload.Version + "。要换成旧版本吗？", 87, 556, 56);

            List<InstalledCopy> copies = installed.Status == TaskStatus.RanToCompletion ? installed.Result : new List<InstalledCopy>();
            if (copies.Count > 1 && copies.Contains(copy))
            {
                AddText("电脑上有多份，请选择：", 150, 556, 24);
                var choice = new ComboBox { Left = 32, Top = 178, Width = 556, DropDownStyle = ComboBoxStyle.DropDownList };
                foreach (InstalledCopy item in copies)
                    choice.Items.Add(item.Version + "　" + item.Folder);
                choice.SelectedIndex = copies.IndexOf(copy);
                choice.SelectionChangeCommitted += delegate {
                    int index = choice.SelectedIndex;
                    BeginInvoke(new Action(() => ShowUpgrade(copies[index])));
                };
                page.Controls.Add(choice);
            }
            else
                AddText("安装位置\n" + copy.Folder, 150, 556, 62);
            if (message.Length > 0)
                AddText(message, 218, 556, 52).ForeColor = Color.FromArgb(140, 64, 22);
            var other = new Button { Text = "安装到其他位置", Left = 32, Top = 278, AutoSize = true };
            other.Click += delegate { ShowLocation(); };
            page.Controls.Add(other);

            Action install = () => RunInstallation(copy.Folder, copy);
            if (order > 0)
                Buttons("升级", install, "上一步", ShowWelcome);
            else if (order == 0)
                Buttons("重新安装", install, "上一步", ShowWelcome);
            else
                Buttons("保留现在的版本", Close, "换成旧版本", install);
        }

        private void ShowLocation(string message = "")
        {
            ClearPage();
            AddText("选择安装位置", 28, 556, 46, true);
            AddText("可以直接使用默认位置，也可以自己选择。", 87, 556, 36);
            var location = new TextBox { Left = 32, Top = 130, Width = 432, Text = selectedPath };
            var browse = new Button { Text = "更改位置", Left = 478, Top = 128, Width = 110, Height = 31 };
            browse.Click += delegate
            {
                using (var chooser = new FolderBrowserDialog())
                {
                    chooser.Description = "选择放置" + (payload.Brand == null ? OfficialName : payload.Brand.Name) + "软件文件夹的位置";
                    chooser.ShowNewFolderButton = true;
                    if (chooser.ShowDialog(this) == DialogResult.OK)
                        location.Text = Path.Combine(chooser.SelectedPath,
#if YHC_SITE
                            FolderName(payload.Brand.Name, payload.Brand.Testing));
#else
                            "YHCPowerOS " + PortableDesktop.EditionName);
#endif
                }
            };
            page.Controls.AddRange(new Control[] { location, browse });
            if (message.Length > 0)
                AddText(message, 178, 556, 75);
            Buttons("开始安装", () => {
                selectedPath = location.Text;
                InstallSelected();
            }, "上一步", () => {
                selectedPath = location.Text;
                ShowWelcome();
            });
        }

        private void InstallSelected()
        {
            string destination;
            try
            {
                destination = StandardPortablePayload.DestinationPath(selectedPath);
                if (Directory.Exists(destination) || File.Exists(destination))
                {
                    InstalledCopy copy = InstalledCopy.Read(destination, payload.Brand);
                    if (copy != null)
                        ShowUpgrade(copy);
                    else
                        ShowLocation("该位置已存在，不能覆盖。请选择一个还没有使用的位置。");
                    return;
                }
            }
            catch (Exception error)
            {
                ShowLocation(error.Message);
                return;
            }
            RunInstallation(destination, null);
        }

        private async void RunInstallation(string destination, InstalledCopy previous)
        {
            Action<string> back = message => {
                if (previous == null)
                    ShowLocation(message);
                else
                    ShowUpgrade(previous, message);
            };

            ClearPage();
            string work = previous == null || InstalledCopy.Compare(payload.Version, previous.Version) == 0 ? "安装" : "升级";
            if (previous != null && InstalledCopy.Compare(payload.Version, previous.Version) < 0)
                work = "更换";
            AddText("正在" + work, 28, 556, 46, true);
            progressText = AddText("正在" + work + "，请稍候。", 88, 556, 37);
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
                    await Task.Run(() => payload.Install(destination, previous, ((IProgress<int>)report).Report, cancellation.Token));
                }
                catch (OperationCanceledException)
                {
                    back(previous == null ? "已取消安装。" : "已取消，原来的软件没有改动。");
                    return;
                }
                catch (UnauthorizedAccessException)
                {
                    back("没有权限安装到这个位置。请使用默认位置，或选择其他位置。");
                    return;
                }
                catch (Exception error)
                {
                    back(error.Message);
                    return;
                }
                finally { installing = null; }
            }

            bool shortcutCreated = false;
            try
            {
                DesktopLinks.Update(destination, Desktop, payload.Brand, previous == null ? null : previous.BrandName);
                shortcutCreated = true;
            }
            catch (Exception) { }

#if YHC_SITE
            if (startAfterwards)
            {
                TryLaunch(destination);
                if (IsDisposed || Disposing)
                    return;
            }
#endif
            ClearPage();
            AddText(work + "完成", 28, 556, 46, true);
            AddText(shortcutCreated && previous != null ? "从桌面图标打开，就是 " + payload.Version + "。" :
                shortcutCreated ? "已创建" + (payload.Brand == null ? OfficialName : payload.Brand.Name) + "桌面快捷方式。" :
                "桌面快捷方式创建失败，可从下方直接启动软件。", 88, 556, 42);
            AddText("安装位置\n" + destination, 151, 556, 108);
            if (previous != null && installed.Status == TaskStatus.RanToCompletion &&
                installed.Result.Exists(copy => !string.Equals(copy.Folder, destination, StringComparison.OrdinalIgnoreCase)))
                AddText("电脑上还有另一份软件，它的桌面图标打开的仍是原来的版本。", 262, 556, 48).ForeColor = Color.FromArgb(140, 64, 22);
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
