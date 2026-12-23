using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System.Text.Json;
using System.Text;
using System.Reflection;
using System.IO.Compression;

namespace SpineEditor;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        AgentCommand? command = null;
        if (AgentCommand.Matches(args))
        {
            if (args[0] == "help") { AgentCommand.Help(); return; }
            try { command = new AgentCommand(args); }
            catch (Exception ex) { AgentCommand.Fail(ex.Message); return; }
        }
        ApplicationConfiguration.Initialize();
        Application.Run(new Editor(args, command));
    }
}

sealed class Editor : Form
{
    readonly WebView2 view = new() { Dock = DockStyle.Fill, AllowExternalDrop = false };
    readonly bool check, hidden;
    readonly AgentCommand? command;
    readonly string[] args;
    string? source, pending, usedAtlas;
    bool dirty;
    int checkStage;
    readonly string testOutput = Path.Combine(Path.GetTempPath(), "SpineEditor-" + Guid.NewGuid().ToString("N") + ".json");
    readonly System.Windows.Forms.Timer timeout = new() { Interval = 18000 };

    protected override bool ShowWithoutActivation => hidden;

    public Editor(string[] args, AgentCommand? command)
    {
        this.args = args;
        this.command = command;
        check = command == null && args.Contains("--check");
        hidden = check || command != null;
        Icon = new Icon(typeof(Editor), "ui.app.ico");
        Text = "骨架工作室  ·  Spine JSON Editor";
        ClientSize = new(1360, 850);
        MinimumSize = new(1000, 690);
        StartPosition = FormStartPosition.CenterScreen;
        if (hidden)
        {
            Opacity = 0; ShowInTaskbar = false; Environment.ExitCode = 1;
            if (command != null) { timeout.Interval = 60000; StartPosition = FormStartPosition.Manual; Location = new(-32000, -32000); }
            timeout.Tick += (_, _) => { if (command != null) Fail("執行超過 60 秒，已停止。"); else { Environment.ExitCode = 3; Close(); } }; timeout.Start();
        }
        var area = Screen.FromControl(this).WorkingArea;
        if (!hidden && (area.Width < Width || area.Height < Height)) WindowState = FormWindowState.Maximized;
        Controls.Add(view);
        Shown += async (_, _) =>
        {
            try
            {
                string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SpineJsonEditor", "WebView");
                var env = await CoreWebView2Environment.CreateAsync(userDataFolder: dir);
                await view.EnsureCoreWebView2Async(env);
                var core = view.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.NewWindowRequested += (_, e) => e.Handled = true;
                bool firstPage = true;
                core.NavigationStarting += (_, e) =>
                {
                    Log("navigation " + e.Uri[..Math.Min(e.Uri.Length, 40)]);
                    e.Cancel = !firstPage; firstPage = false;
                };
                if (check) core.NavigationCompleted += async (_, e) =>
                {
                    Log("complete " + e.IsSuccess + " " + e.WebErrorStatus);
                    Log(await core.ExecuteScriptAsync("document.body?.innerText.slice(0,200)"));
                };
                core.WebMessageReceived += Receive;
                var html = ReadUI("index.html").Replace("<link rel=\"stylesheet\" href=\"style.css\">", "<style>" + ReadUI("style.css") + "</style>");
                foreach (var file in new[] { "engine.js", "project.js", "app.js", "agent.js" })
                    html = html.Replace($"<script src=\"{file}\"></script>", "<script>" + ReadUI(file) + "</script>");
                core.NavigateToString(html);
            }
            catch (Exception ex) { Fail(ex.Message); Close(); }
        };
        FormClosing += (_, e) => { if (!hidden && !CanLeave()) e.Cancel = true; };
    }
    static string ReadUI(string file)
    {
        using var reader = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("SpineEditor.ui." + file)!);
        return reader.ReadToEnd();
    }
    void Log(string message)
    {
        if (check) System.Diagnostics.Debug.WriteLine(message);
    }
    void Fail(string message)
    {
        Log(message);
        if (command != null) { AgentCommand.Fail(message); Close(); }
        else if (check) { Environment.ExitCode = 2; Close(); }
        else MessageBox.Show(this, message, "骨架工作室", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }
    bool CanLeave() => !dirty || MessageBox.Show(this, "尚有未另存的變更，要放棄變更嗎？", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
    void Send(object o) => view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(o));
    void Receive(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        string raw = e.WebMessageAsJson;
        // Run dialogs after leaving the WebView callback.
        BeginInvoke(new Action(() =>
        {
            try
            {
                using var msg = JsonDocument.Parse(raw);
                var m = msg.RootElement;
                Log("message " + m.GetProperty("type").GetString());
                switch (m.GetProperty("type").GetString())
                {
                    case "ready":
                        var inputs = command?.Files ?? args.Where(a => a != "--check").ToArray();
                        if (inputs.Length > 0) LoadSet(inputs); else Sample();
                        break;
                    case "sample": if (CanLeave()) Sample(); break;
                    case "open":
                        if (!CanLeave()) break;
                        using (var dlg = new OpenFileDialog { Multiselect = true, Title = "選取 Spine 專案或骨架 JSON", Filter = "Spine 素材|*.spine;*.json;*.atlas;*.atlas.txt;*.png;*.jpg;*.jpeg;*.webp|Spine 專案|*.spine|骨架 JSON|*.json" })
                            if (dlg.ShowDialog(this) == DialogResult.OK) LoadSet(dlg.FileNames);
                        break;
                    case "images":
                        try { Send(new { type = "images", pages = ReadImages(m) }); }
                        catch (Exception ex) { Send(new { type = "images", error = ex.Message }); }
                        break;
                    case "loaded":
                        source = pending; dirty = false;
                        if (command != null) { Send(command.Message); break; }
                        Text = Path.GetFileName(source) + "  ·  骨架工作室";
                        if (check)
                        {
                            if (args.Length > 1)
                                _ = view.CoreWebView2.ExecuteScriptAsync("""
                                    send("verified",{ok:map.size>0 && items.length>0});
                                """);
                            else if (checkStage++ == 0)
                            {
                                _ = view.CoreWebView2.ExecuteScriptAsync("""
                                    if(items.length===9 && map.size===10){
                                        fields.rotation.value=75;
                                        fields.rotation.dispatchEvent(new Event('change'));
                                        $('save').click();
                                    }
                                """);
                            }
                            else
                            {
                                _ = view.CoreWebView2.ExecuteScriptAsync("""
                                    send("verified",{ok:map.get("hand.R").rotation===75 && items.length===9});
                                """);
                            }
                        }
                        break;
                    case "verified":
                        if (check) { Environment.ExitCode = m.GetProperty("ok").GetBoolean() ? 0 : 5; Close(); }
                        break;
                    case "result":
                        if (command != null) { Environment.ExitCode = 0; command.Finish(m, usedAtlas); Close(); }
                        break;
                    case "failed" when command != null: Fail(m.GetProperty("error").GetString()!); break;
                    case "failed": pending = source; if (check) { Environment.ExitCode = 4; Close(); } break;
                    case "dirty": dirty = m.GetProperty("value").GetBoolean(); break;
                    case "save": if (source != null) SaveCopy(m.GetProperty("data").GetString()!, m.GetProperty("skeleton").GetString()); break;
                }
            }
            catch (Exception ex) { Fail(ex.Message); }
        }));
    }
    void Sample() => LoadSet([Path.Combine(AppContext.BaseDirectory, "sample", "Orbit.json")]);
    static bool Ends(string p, string ext) => p.EndsWith(ext, StringComparison.OrdinalIgnoreCase);
    static byte[] ReadProject(string path)
    {
        using var input = File.OpenRead(path);
        using var deflate = new DeflateStream(input, CompressionMode.Decompress);
        using var output = new MemoryStream();
        var buffer = new byte[65536];
        try
        {
            int n;
            while ((n = deflate.Read(buffer)) > 0)
            {
                if (output.Length + n > 64 * 1024 * 1024) throw new IOException("專案解壓後超過 64 MiB。");
                output.Write(buffer, 0, n);
            }
            if (output.Length == 0) throw new InvalidDataException();
            return output.ToArray();
        }
        catch (InvalidDataException) { throw new IOException("無法解壓縮 .spine 專案。請確認檔案完整，或用 Spine 匯出骨架 JSON。"); }
    }
    static string? LocalPath(string root, string relative)
    {
        if (Path.IsPathRooted(relative) || relative.Contains(':')) return null;
        var path = Path.GetFullPath(relative, root);
        var prefix = Path.EndsInDirectorySeparator(root) ? root : root + Path.DirectorySeparatorChar;
        return path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ? path : null;
    }
    Dictionary<string, string> ReadImages(JsonElement request)
    {
        Dictionary<string, string> result = new();
        var root = Path.GetDirectoryName(pending!)!;
        var folder = LocalPath(root, request.GetProperty("folder").GetString() ?? "Images");
        if (folder == null || !Directory.Exists(folder)) return result;
        long total = 0;
        foreach (var entry in request.GetProperty("names").EnumerateArray())
        {
            var name = entry.GetString()!;
            foreach (var extension in new[] { ".png", ".jpg", ".jpeg", ".webp" })
            {
                var file = LocalPath(folder, name + extension);
                if (file == null || !File.Exists(file)) continue;
                total += new FileInfo(file).Length;
                if (total > 96 * 1024 * 1024) throw new IOException("單一骨架的圖片超過 96 MiB。");
                var mime = extension == ".jpg" ? "jpeg" : extension[1..];
                result[name] = $"data:image/{mime};base64," + Convert.ToBase64String(File.ReadAllBytes(file));
                break;
            }
        }
        return result;
    }
    void LoadSet(string[] files)
    {
        var bones = files.Where(f => Ends(f, ".json") || Ends(f, ".spine")).ToArray();
        if (bones.Length != 1) throw new Exception("請選取一個 .spine 專案或一份骨架 JSON。");
        var path = Path.GetFullPath(bones[0]);
        if (Ends(path, ".spine"))
        {
            var binary = ReadProject(path);
            pending = path;
            Send(new { type = "project", name = Path.GetFileName(path), binary, skeleton = command?.Get("skeleton") });
            return;
        }
        var json = File.ReadAllText(path);
        var atlases = files.Where(f => Ends(f, ".atlas") || Ends(f, ".atlas.txt")).ToArray();
        if (atlases.Length > 1) throw new Exception("一次只能選取一份圖集描述檔。");
        var atlasPath = atlases.FirstOrDefault() ?? new[] { Path.ChangeExtension(path, ".atlas"), Path.ChangeExtension(path, ".atlas.txt") }.FirstOrDefault(File.Exists);
        if (atlasPath == null && Ends(path, "-edited.json"))
        {
            var initial = path[..^"-edited.json".Length];
            atlasPath = new[] { initial + ".atlas", initial + ".atlas.txt" }.FirstOrDefault(File.Exists);
        }
        if (atlasPath == null)
        {
            using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 128 });
            if (doc.RootElement.TryGetProperty("skeleton", out var info) && info.ValueKind == JsonValueKind.Object &&
                info.TryGetProperty("images", out var images) && images.ValueKind == JsonValueKind.String &&
                Directory.Exists(LocalPath(Path.GetDirectoryName(path)!, images.GetString()!)))
            {
                pending = path;
                Send(new { type = "project", name = Path.GetFileName(path), json, loose = true });
                return;
            }
        }
        if (atlasPath == null && !hidden)
        {
            using var dlg = new OpenFileDialog { Title = "選取圖集，取消則只看骨架", InitialDirectory = Path.GetDirectoryName(path), Filter = "Spine 圖集|*.atlas;*.atlas.txt" };
            if (dlg.ShowDialog(this) == DialogResult.OK) atlasPath = dlg.FileName;
        }
        usedAtlas = atlasPath == null ? null : Path.GetFullPath(atlasPath);
        var atlas = atlasPath == null ? "" : File.ReadAllText(atlasPath);
        Dictionary<string, string> pages = new();
        bool next = true;
        foreach (var line in atlas.Split('\n'))
        {
            string name = line.Trim();
            if (name == "") { next = true; continue; }
            if (!next) continue;
            next = false;
            var ext = Path.GetExtension(name).ToLowerInvariant();
            if (ext is not (".png" or ".jpg" or ".jpeg" or ".webp")) continue;
            string folder = Path.GetFullPath(Path.GetDirectoryName(atlasPath!)!) + Path.DirectorySeparatorChar;
            var page = files.FirstOrDefault(f => Path.GetFileName(f).Equals(Path.GetFileName(name), StringComparison.OrdinalIgnoreCase));
            if (page == null)
            {
                if (Path.IsPathRooted(name) || name.Contains(':')) continue;
                page = Path.GetFullPath(Path.Combine(folder, name));
                if (!page.StartsWith(folder, StringComparison.OrdinalIgnoreCase)) continue;
            }
            if (File.Exists(page)) pages[name] = "data:image/" + (ext == ".jpg" ? "jpeg" : ext[1..]) + ";base64," + Convert.ToBase64String(File.ReadAllBytes(page));
        }
        pending = path;
        Send(new { type = "project", name = Path.GetFileName(path), json, atlas, pages });
    }
    static void WriteJson(string path, string data)
    {
        if (!Ends(path, ".json")) throw new Exception("請使用 .json 副檔名。");
        File.WriteAllText(path, data, new UTF8Encoding(false));
    }
    void SaveCopy(string data, string? skeleton)
    {
        using var doc = JsonDocument.Parse(data, new JsonDocumentOptions { MaxDepth = 128 });
        if (!doc.RootElement.TryGetProperty("bones", out _)) throw new Exception("無法儲存缺少骨架的資料。");
        if (check)
        {
            WriteJson(testOutput, data);
            LoadSet([testOutput, Path.Combine(AppContext.BaseDirectory, "sample", "Orbit.atlas")]);
            return;
        }
        var stem = Path.GetFileNameWithoutExtension(source);
        if (!string.IsNullOrEmpty(skeleton)) stem += "-" + string.Join("_", skeleton.Split(Path.GetInvalidFileNameChars()));
        using var dlg = new SaveFileDialog { Title = "另存目前骨架 JSON", InitialDirectory = Path.GetDirectoryName(source), FileName = stem + "-edited.json", Filter = "骨架 JSON|*.json", DefaultExt = "json", OverwritePrompt = true };
        if (dlg.ShowDialog(this) != DialogResult.OK) return;
        if (string.Equals(dlg.FileName, source, StringComparison.OrdinalIgnoreCase)) throw new Exception("請另取檔名以保留原始 JSON。");
        WriteJson(dlg.FileName, data);
        Send(new { type = "saved", name = Path.GetFileName(dlg.FileName), data });
    }
}
