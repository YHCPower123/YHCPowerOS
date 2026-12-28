using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]
// Shown in the properties of the file. The version is that of this small program, not of the desktop program.
[assembly: AssemblyTitle("桌面端安装程序")]
[assembly: AssemblyProduct("YHCPowerOS")]
[assembly: AssemblyVersion("1.1.0.0")]
[assembly: AssemblyFileVersion("1.1.0.0")]

// The small installer of a website: it fetches the program from that website and starts the installer inside.
// The website writes its address and name over the resource "YHCPowerOS.Starter" and then signs this file
// (desktop_package.py). It does not change with the versions of the program.
internal sealed class StarterProblem : Exception
{
    internal StarterProblem(string message) : base(message) { }
}

internal sealed class StarterSite
{
    internal const string Resource = "YHCPowerOS.Starter";
    internal string Origin, Name;
    internal bool Testing;

    internal static StarterSite Read(Stream resource)
    {
        try
        {
            using (var reader = new StreamReader(resource, Encoding.UTF8))
            {
                var value = (Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(reader.ReadToEnd().Trim());
                return new StarterSite {
                    Origin = (string)value["origin"], Name = (string)value["name"], Testing = (string)value["environment"] == "staging"
                };
            }
        }
        catch (Exception)
        {
            throw new StarterProblem("这个安装程序不完整，请从网站重新下载。");
        }
    }
}

// Fetches the package into a folder. What has arrived stays there, so that the next attempt goes on from it.
internal sealed class StarterDownload
{
    internal const string Installer = "双击绿色安装.exe", Archive = "程序压缩包.zip";
    private const int Attempts = 4, Wait = 30 * 1000;
    private readonly string origin, folder;

    internal StarterDownload(string origin, string folder)
    {
        this.origin = origin;
        this.folder = folder;
    }

    private HttpWebRequest Ask(string address)
    {
        var request = (HttpWebRequest)WebRequest.Create(address);
        request.AllowAutoRedirect = false;
        request.Timeout = request.ReadWriteTimeout = Wait;
        request.UserAgent = "YHCPowerOS-Starter";
        return request;
    }

    // Also the answers that say no; null when there is none.
    private static HttpWebResponse Answer(HttpWebRequest request, CancellationToken token)
    {
        using (token.Register(request.Abort))
        {
            try { return (HttpWebResponse)request.GetResponse(); }
            catch (WebException error) { token.ThrowIfCancellationRequested(); return error.Response as HttpWebResponse; }
        }
    }

    // The checksum and the size of the newest package.
    private KeyValuePair<string, long> Newest(CancellationToken token)
    {
        for (int attempt = 1; ; attempt++)
        {
            using (HttpWebResponse answer = Answer(Ask(origin + "/api/v2/desktop-package"), token))
            {
                if (answer != null && answer.StatusCode == HttpStatusCode.OK)
                {
                    try
                    {
                        using (var reader = new StreamReader(answer.GetResponseStream(), Encoding.UTF8))
                        {
                            var value = (Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(reader.ReadToEnd());
                            var sha = value["sha256"] as string;
                            if (sha == null)
                                throw new StarterProblem("网站还没有发布桌面端，请稍后再来。");
                            if (sha.Length == 64)
                                return new KeyValuePair<string, long>(sha, Convert.ToInt64(value["sizeBytes"]));
                        }
                    }
                    catch (IOException) { }
                    catch (WebException) { }
                    catch (InvalidCastException) { }
                    catch (ArgumentException) { }
                    catch (KeyNotFoundException) { }
                }
            }
            if (attempt == Attempts)
                throw new StarterProblem("暂时连不上网站，请检查网络后重试。");
            Pause(attempt, token);
        }
    }

    private static void Pause(int attempt, CancellationToken token)
    {
        token.WaitHandle.WaitOne(attempt * 1000);
        token.ThrowIfCancellationRequested();
    }

    internal string Fetch(Action<long, long> progress, CancellationToken token)
    {
        Directory.CreateDirectory(folder);
        KeyValuePair<string, long> newest = Newest(token);
        string path = Path.Combine(folder, newest.Key + ".zip"), part = path + ".part";
        foreach (string left in Directory.GetFiles(folder, "*.zip*"))
            if (left != path && left != part)
                File.Delete(left);
        if (!File.Exists(path))
        {
            // The package, the same unpacked, and the installed program.
            if (new DriveInfo(Path.GetPathRoot(Path.GetFullPath(folder))).AvailableFreeSpace < newest.Value * 6)
                throw new StarterProblem("电脑硬盘空间不够，请清理后重试。");
            Fetch(newest.Key, newest.Value, part, progress, token);
            File.Move(part, path);
        }
        progress(newest.Value, newest.Value);
        if (Checksum(path) != newest.Key)
        {
            File.Delete(path);
            throw new StarterProblem("下载的文件不完整，请重试。");
        }
        return path;
    }

    private void Fetch(string sha, long size, string part, Action<long, long> progress, CancellationToken token)
    {
        string address = origin + "/api/v2/desktop-update/" + sha + "?form=2";
        bool direct = false;
        using (var file = new FileStream(part, FileMode.OpenOrCreate, FileAccess.Write, FileShare.None))
        {
            if (file.Length > size)
                file.SetLength(0);
            file.Seek(0, SeekOrigin.End);
            int attempt = 0;
            while (file.Position < size)
            {
                if (++attempt > Attempts)
                    throw new StarterProblem("网络断开了，已经下载的部分会保留。请检查网络后重试。");
                if (attempt > 1)
                    Pause(attempt - 1, token);
                progress(file.Position, size);
                long before = file.Position;
                HttpWebResponse answer = Answer(Part(direct ? address + "&direct=true" : address, before), token);
                // The website may send this program on to its CDN. When that does not answer, the website hands the file out itself.
                if (answer != null && answer.StatusCode == HttpStatusCode.Found)
                {
                    string target = answer.Headers[HttpResponseHeader.Location];
                    answer.Close();
                    answer = target != null && target.StartsWith(new Uri(origin).Scheme + "://", StringComparison.Ordinal) ? Answer(Part(target, before), token) : null;
                    if (answer == null || answer.StatusCode != HttpStatusCode.OK && answer.StatusCode != HttpStatusCode.PartialContent)
                    {
                        if (answer != null)
                            answer.Close();
                        direct = true;
                        attempt--;
                        continue;
                    }
                }
                if (answer == null)
                    continue;
                using (answer)
                {
                    if ((int)answer.StatusCode == 429)
                        throw new StarterProblem("今天的下载量已经用完。请从网盘下载，或明天再试。");
                    if (answer.StatusCode == HttpStatusCode.NotFound)
                        throw new StarterProblem("网站刚发布了新版本，请重试。");
                    bool whole = answer.StatusCode == HttpStatusCode.OK;
                    if (!whole && (answer.StatusCode != HttpStatusCode.PartialContent ||
                        !(answer.Headers[HttpResponseHeader.ContentRange] ?? "").StartsWith("bytes " + before + "-", StringComparison.Ordinal)))
                        continue;
                    if (whole)
                        file.SetLength(before = 0);
                    Copy(answer, file, size, progress, token);
                }
                if (file.Position > before)
                    attempt = 0;
            }
        }
    }

    private HttpWebRequest Part(string address, long start)
    {
        HttpWebRequest request = Ask(address);
        if (start > 0)
            request.AddRange(start);
        return request;
    }

    // A line that breaks ends the copy; the caller asks for the rest.
    private static void Copy(HttpWebResponse answer, FileStream file, long size, Action<long, long> progress, CancellationToken token)
    {
        var block = new byte[1 << 16];
        using (Stream input = answer.GetResponseStream())
        using (token.Register(answer.Close))
        {
            while (file.Position < size)
            {
                int count;
                try { count = input.Read(block, 0, (int)Math.Min(block.Length, size - file.Position)); }
                catch (IOException) { count = 0; }
                catch (WebException) { count = 0; }
                catch (ObjectDisposedException) { count = 0; }
                token.ThrowIfCancellationRequested();
                if (count <= 0)
                    return;
                file.Write(block, 0, count);
                progress(file.Position, size);
            }
        }
    }

    private static string Checksum(string path)
    {
        using (var algorithm = SHA256.Create())
        using (Stream file = File.OpenRead(path))
            return BitConverter.ToString(algorithm.ComputeHash(file)).Replace("-", "").ToLowerInvariant();
    }

    // Also for a package that the user has already, for example from a net disk. The installer itself checks the program.
    internal string Unpack(string package)
    {
        string target = Path.Combine(folder, "安装");
        if (Directory.Exists(target))
            Directory.Delete(target, true);
        Directory.CreateDirectory(target);
        try
        {
            using (ZipArchive archive = ZipFile.OpenRead(package))
                foreach (string name in new[] { Installer, Archive })
                {
                    ZipArchiveEntry entry = archive.GetEntry(name);
                    if (entry == null)
                        throw new InvalidDataException();
                    entry.ExtractToFile(Path.Combine(target, name));
                }
        }
        catch (InvalidDataException)
        {
            throw new StarterProblem("这个文件不是完整的桌面端安装包，请重新选择或重新下载。");
        }
        return Path.Combine(target, Installer);
    }

    internal void Clean()
    {
        try { Directory.Delete(folder, true); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
}

internal static class SiteStarter
{
    [STAThread]
    private static int Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            StarterSite site;
            using (Stream resource = Assembly.GetExecutingAssembly().GetManifestResourceStream(StarterSite.Resource))
                site = StarterSite.Read(resource);
            string identity;
            using (var algorithm = SHA256.Create())
                identity = BitConverter.ToString(algorithm.ComputeHash(Encoding.UTF8.GetBytes(site.Origin)), 0, 8).Replace("-", "").ToLowerInvariant();
            bool first;
            using (new Mutex(true, "YHCPowerOS-Starter-" + identity, out first))
            {
                if (!first)
                {
                    MessageBox.Show("安装程序已经打开了。", site.Name, MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return 0;
                }
                string folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YHCPowerOS-安装下载", identity);
                using (var window = new StarterWindow(site, new StarterDownload(site.Origin, folder)))
                    Application.Run(window);
            }
            return 0;
        }
        catch (StarterProblem problem)
        {
            MessageBox.Show(problem.Message, "安装未开始", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}

internal sealed class StarterWindow : Form
{
    private readonly StarterDownload download;
    private readonly Label heading, text;
    private readonly ProgressBar bar;
    private readonly Button retry, choose, cancel;
    private CancellationTokenSource running;
    private long shown;

    internal StarterWindow(StarterSite site, StarterDownload download)
    {
        this.download = download;
        string name = site.Name + (site.Testing ? " 测试版" : "");
        Text = name + " · 安装";
        Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
        Font = new Font("Microsoft YaHei UI", 10F);
        ClientSize = new Size(560, 250);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        BackColor = Color.White;

        heading = new Label { Left = 32, Top = 24, Width = 496, Height = 42, AutoEllipsis = true, Font = new Font(Font.FontFamily, 16F, FontStyle.Bold), Text = "安装 " + name };
        text = new Label { Left = 32, Top = 74, Width = 496, Height = 44 };
        bar = new ProgressBar { Left = 32, Top = 122, Width = 496, Height = 14, Maximum = 1000 };
        var disk = new LinkLabel { Left = 32, Top = 148, Width = 496, Height = 24, Text = "下载太慢？可以从网站的下载页或网盘下载完整安装包" };
        disk.LinkClicked += delegate { Open(site.Origin + "/download"); };
        var footer = new FlowLayoutPanel {
            Dock = DockStyle.Bottom, Height = 62, FlowDirection = FlowDirection.RightToLeft,
            Padding = new Padding(16, 12, 20, 6), WrapContents = false, BackColor = Color.FromArgb(242, 246, 249)
        };
        cancel = new Button { AutoSize = true, MinimumSize = new Size(84, 34), Text = "取消" };
        retry = new Button { AutoSize = true, MinimumSize = new Size(96, 34), Text = "重试" };
        choose = new Button { AutoSize = true, MinimumSize = new Size(150, 34), Text = "选择已下载的安装包" };
        cancel.Click += delegate { Close(); };
        retry.Click += delegate { Start(null); };
        choose.Click += delegate { Choose(); };
        footer.Controls.AddRange(new Control[] { cancel, retry, choose });
        Controls.AddRange(new Control[] { heading, text, bar, disk, footer });
        CancelButton = cancel;
        Shown += delegate { Start(null); };
        FormClosing += delegate { if (running != null) running.Cancel(); };
    }

    private static void Open(string address)
    {
        try { Process.Start(new ProcessStartInfo { FileName = address, UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception) { MessageBox.Show("请在浏览器里打开：" + address); }
    }

    private void Choose()
    {
        using (var dialog = new OpenFileDialog { Title = "选择从网盘或网站下载的安装包", Filter = "安装包 (*.zip)|*.zip" })
            if (dialog.ShowDialog(this) == DialogResult.OK)
                Start(dialog.FileName);
    }

    // `package`: a file of the user instead of a download.
    private async void Start(string package)
    {
        if (running != null)
        {
            running.Cancel();
            return;
        }
        string problem = null;
        running = new CancellationTokenSource();
        CancellationToken token = running.Token;
        retry.Visible = choose.Visible = false;
        text.ForeColor = Color.FromArgb(24, 41, 54);
        text.Text = package == null ? "正在连接网站…" : "正在打开安装包…";
        bar.Value = 0;
        try
        {
            string installer = await Task.Run(delegate {
                string file = package ?? download.Fetch(Report, token);
                return download.Unpack(file);
            });
            token.ThrowIfCancellationRequested();
            Hide();
            await Task.Run(delegate {
                using (Process process = Process.Start(new ProcessStartInfo { FileName = installer, WorkingDirectory = Path.GetDirectoryName(installer), UseShellExecute = true }))
                    if (process != null)
                        process.WaitForExit();
                download.Clean();
            });
            running = null;
            Close();
            return;
        }
        catch (OperationCanceledException) { return; }
        catch (StarterProblem error) { problem = error.Message; }
        catch (System.ComponentModel.Win32Exception) { problem = "安装没有打开。如果安全软件拦截了，请允许后重试。"; }
        catch (IOException) { problem = "文件不能写入，请关闭占用它的程序，或清理硬盘后重试。"; }
        catch (UnauthorizedAccessException) { problem = "文件不能写入，请重试。"; }
        running = null;
        if (IsDisposed)
            return;
        Show();
        text.Text = problem;
        text.ForeColor = Color.FromArgb(150, 52, 34);
        retry.Visible = choose.Visible = true;
        ActiveControl = retry;
    }

    private void Report(long done, long total)
    {
        long now = done * 1000 / total;
        if (now == Interlocked.Exchange(ref shown, now) && done != total || !IsHandleCreated)
            return;
        try
        {
            BeginInvoke(new Action(delegate {
                bar.Value = (int)now;
                text.Text = done == total ? "下载完成，正在打开安装…"
                    : string.Format("正在下载最新版本，{0:0.0} / {1:0.0} MB。中途断开也没关系，下次接着下载。", done / 1048576.0, total / 1048576.0);
            }));
        }
        catch (InvalidOperationException) { }  // The window has just been closed.
    }
}
