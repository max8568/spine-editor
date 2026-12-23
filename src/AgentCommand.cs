using System.Reflection;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace SpineEditor;

// Command line for AI agents: one command in, one JSON object on stdout.
sealed class AgentCommand
{
    static readonly Dictionary<string, string[]> Allowed = new()
    {
        ["info"] = ["skeleton", "atlas", "anim"],
        ["edit"] = ["skeleton", "atlas", "out", "force"],
        ["render"] = ["skeleton", "atlas", "out", "force", "anim", "time", "size", "skin", "bones"],
    };
    static readonly string[] Flags = ["force", "bones"];
    readonly Dictionary<string, string> options = new();
    public string Name { get; }
    public string Input { get; }
    readonly string? edits;

    public static bool Matches(string[] args) => args.Length > 0 && (args[0] == "help" || Allowed.ContainsKey(args[0]));

    public AgentCommand(string[] args)
    {
        Name = args[0];
        List<string> files = new();
        for (int i = 1; i < args.Length; i++)
        {
            if (!args[i].StartsWith("--")) { files.Add(args[i]); continue; }
            var key = args[i][2..];
            if (!Allowed[Name].Contains(key)) throw new Exception($"{Name} 沒有 {args[i]} 選項，可用：--{string.Join("、--", Allowed[Name])}");
            if (Flags.Contains(key)) options[key] = "";
            else if (++i < args.Length) options[key] = args[i];
            else throw new Exception($"--{key} 後面需要一個值。");
        }
        if (files.Count != (Name == "edit" ? 2 : 1)) throw new Exception(Name == "edit" ? "用法：edit <素材> <修改清單.json> --out <新檔.json>" : $"{Name} 需要一個 .spine 或骨架 JSON 檔案。");
        Input = Path.GetFullPath(files[0]);
        foreach (var file in files.Append(Get("atlas")).OfType<string>())
            if (!File.Exists(file)) throw new Exception("找不到檔案 " + file);
        if (Name == "edit") edits = File.ReadAllText(files[1]);
        if (Name == "info") return;
        var extension = Name == "edit" ? ".json" : ".png";
        if (Out == null) throw new Exception($"{Name} 需要 --out <新檔{extension}>");
        if (!Out.EndsWith(extension, StringComparison.OrdinalIgnoreCase)) throw new Exception($"--out 請使用 {extension} 副檔名。");
        if (string.Equals(Out, Input, StringComparison.OrdinalIgnoreCase)) throw new Exception("--out 請另取檔名以保留原始檔案。");
        if (!Directory.Exists(Path.GetDirectoryName(Out))) throw new Exception("找不到資料夾 " + Path.GetDirectoryName(Out));
        if (File.Exists(Out) && !options.ContainsKey("force")) throw new Exception("檔案已存在，要覆寫請加 --force：" + Out);
    }
    public string? Get(string key) => options.GetValueOrDefault(key);
    string? Out => Get("out") is { } path ? Path.GetFullPath(path) : null;
    public string[] Files => Get("atlas") is { } atlas ? [Input, atlas] : [Input];

    public object Message => new
    {
        type = "command", command = Name, edits,
        anim = Get("anim"), time = Get("time"), size = Get("size"), skin = Get("skin"), bones = options.ContainsKey("bones"),
    };

    public void Finish(JsonElement message, string? atlas)
    {
        if (message.TryGetProperty("error", out var error)) { Fail(error.GetString()!); return; }
        var result = JsonNode.Parse(message.GetProperty("result").GetRawText())!.AsObject();
        if (Name == "edit") File.WriteAllText(Out!, message.GetProperty("data").GetString(), new UTF8Encoding(false));
        if (Name == "render") File.WriteAllBytes(Out!, message.GetProperty("png").GetBytesFromBase64());
        if (Out != null) result["out"] = Out;
        result["atlas"] = atlas;
        if (Name == "edit" && atlas == null && !string.Equals(Path.GetDirectoryName(Out), Path.GetDirectoryName(Input), StringComparison.OrdinalIgnoreCase))
            result["notes"]!.AsArray().Add("新檔與素材不在同一個資料夾，再次讀取時會找不到原圖");
        result.Insert(0, "ok", true);
        Print(result);
    }
    public static void Fail(string message)
    {
        Environment.ExitCode = 1;
        Print(new JsonObject { ["ok"] = false, ["error"] = message });
    }
    static void Print(JsonObject result) => Write(result.ToJsonString(new JsonSerializerOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, MaxDepth = 128 }));
    public static void Help()
    {
        using var reader = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("SpineEditor.AI.md")!);
        Write(reader.ReadToEnd());
    }
    static void Write(string text)
    {
        using var stdout = Console.OpenStandardOutput();
        stdout.Write(Encoding.UTF8.GetBytes(text + "\n"));
    }
}
