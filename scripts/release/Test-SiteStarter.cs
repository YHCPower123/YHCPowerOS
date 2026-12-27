using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

// Compiled together with SiteStarter.cs. A small server on this computer stands in for the website and its CDN.
internal static class TestSiteStarter
{
    private static readonly List<string> asked = new List<string>();
    private static byte[] package;
    private static string sha, mode = "";

    private static void Check(bool good, string what)
    {
        if (!good)
            throw new Exception("没有通过：" + what);
        Console.WriteLine("通过：" + what);
    }

    private static void Serve(TcpListener listener, string origin)
    {
        while (true)
        {
            using (TcpClient client = listener.AcceptTcpClient())
            using (NetworkStream stream = client.GetStream())
            {
                var reader = new StreamReader(stream, Encoding.ASCII);
                string line = reader.ReadLine(), path = line.Split(' ')[1];
                int start = 0;
                for (string header = reader.ReadLine(); !string.IsNullOrEmpty(header); header = reader.ReadLine())
                    if (header.StartsWith("Range: bytes=", StringComparison.OrdinalIgnoreCase))
                        start = int.Parse(header.Substring(13).TrimEnd('-'));
                lock (asked)
                    asked.Add(path.Replace(sha, "SHA") + (start > 0 ? " " + start : ""));
                byte[] body = new byte[0];
                string head;
                if (path == "/api/v2/desktop-package")
                {
                    body = Encoding.UTF8.GetBytes(mode == "none" ? "{\"sha256\":null,\"sizeBytes\":0}" : "{\"sha256\":\"" + sha + "\",\"sizeBytes\":" + package.Length + "}");
                    head = "200 OK";
                }
                else if (mode == "limit")
                    head = "429 Too Many Requests";
                else if (mode == "cdn" && path.EndsWith("?form=2"))
                    head = "302 Found\r\nLocation: " + origin + "/cdn";
                else if (mode == "silent" && path.EndsWith("?form=2"))
                    head = "302 Found\r\nLocation: http://127.0.0.1:1/cdn";
                else
                {
                    head = start > 0 ? "206 Partial Content\r\nContent-Range: bytes " + start + "-" + (package.Length - 1) + "/" + package.Length : "200 OK";
                    body = package.Skip(start).ToArray();
                }
                int length = body.Length;
                if (mode == "broken" && length > 100000)
                    body = body.Take(100000).ToArray();  // The line ends in the middle.
                if (mode == "damaged" && path.Contains(sha))
                    body[5] ^= 1;
                byte[] first = Encoding.ASCII.GetBytes("HTTP/1.1 " + head + "\r\nContent-Length: " + length + "\r\nConnection: close\r\n\r\n");
                try
                {
                    stream.Write(first, 0, first.Length);
                    stream.Write(body, 0, body.Length);
                }
                catch (IOException) { }
            }
        }
    }

    private static string Problem(Action action)
    {
        try { action(); return ""; }
        catch (StarterProblem problem) { return problem.Message; }
    }

    private static int Main(string[] arguments)
    {
        string folder = Path.Combine(Path.GetFullPath(arguments[0]), "download");
        var random = new Random(1);
        var content = new byte[250000];
        random.NextBytes(content);
        using (var memory = new MemoryStream())
        {
            using (var archive = new ZipArchive(memory, ZipArchiveMode.Create, true))
                foreach (string name in new[] { StarterDownload.Installer, "安装前阅读.txt", StarterDownload.Archive })
                    using (Stream entry = archive.CreateEntry(name, CompressionLevel.NoCompression).Open())
                        entry.Write(content, 0, name == StarterDownload.Archive ? content.Length : 10);
            package = memory.ToArray();
        }
        using (var algorithm = SHA256.Create())
            sha = BitConverter.ToString(algorithm.ComputeHash(package)).Replace("-", "").ToLowerInvariant();
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        string origin = "http://127.0.0.1:" + ((IPEndPoint)listener.LocalEndpoint).Port;
        new Thread(delegate() { Serve(listener, origin); }) { IsBackground = true }.Start();
        long last = 0;
        Func<string, string> fetch = delegate(string how) {
            mode = how;
            lock (asked)
                asked.Clear();
            return new StarterDownload(origin, folder).Fetch(delegate(long done, long total) { last = done; }, CancellationToken.None);
        };
        Func<string> list = delegate { lock (asked) return string.Join("|", asked); };

        string path = fetch("broken");
        Check(File.ReadAllBytes(path).SequenceEqual(package) && last == package.Length, "网络断开后接着下载");
        Check(list() == "/api/v2/desktop-package|/api/v2/desktop-update/SHA?form=2|/api/v2/desktop-update/SHA?form=2 100000|/api/v2/desktop-update/SHA?form=2 200000", "只下载还缺的部分");
        fetch("");
        Check(list() == "/api/v2/desktop-package", "已经下载好的不再下载");
        string installer = new StarterDownload(origin, folder).Unpack(path);
        Check(File.Exists(installer) && File.ReadAllBytes(Path.Combine(Path.GetDirectoryName(installer), StarterDownload.Archive)).SequenceEqual(content), "解开安装包");

        File.WriteAllBytes(path + ".part", package.Take(70000).ToArray());
        File.Delete(path);
        File.WriteAllText(Path.Combine(folder, "old.zip.part"), "x");
        fetch("cdn");
        Check(list().EndsWith("SHA?form=2 70000|/cdn 70000") && !File.Exists(Path.Combine(folder, "old.zip.part")), "重新打开后从 CDN 接着下载，旧版本的部分已删除");
        File.Delete(path);
        fetch("silent");
        Check(list().EndsWith("SHA?form=2|/api/v2/desktop-update/SHA?form=2&direct=true") && File.ReadAllBytes(path).SequenceEqual(package), "CDN 打不开时由网站提供");

        File.Delete(path);
        Check(Problem(delegate { fetch("damaged"); }).Contains("不完整") && !File.Exists(path), "内容不对时不安装");
        Check(Problem(delegate { fetch("limit"); }).Contains("网盘"), "到了每日上限时说明");
        Check(Problem(delegate { fetch("none"); }).Contains("还没有发布"), "网站没有桌面端时说明");
        string other = Path.Combine(arguments[0], "other.zip");
        File.WriteAllText(other, "不是压缩包");
        Check(Problem(delegate { new StarterDownload(origin, folder).Unpack(other); }).Contains("不是完整的"), "选错文件时说明");
        new StarterDownload(origin, folder).Clean();
        Check(!Directory.Exists(folder), "装完后删除下载的文件");
        if (arguments.Length > 1 && arguments[1] != "")
        {
            // The starter of a website: its own address and name.
            var site = System.Reflection.Assembly.LoadFile(Path.GetFullPath(arguments[1]));
            StarterSite read = StarterSite.Read(site.GetManifestResourceStream(StarterSite.Resource));
            Check(read.Origin == "https://example.com" && read.Name == "试装网站" && read.Testing, "网站的网址和名称");
        }
        return 0;
    }
}
