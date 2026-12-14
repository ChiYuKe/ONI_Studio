using System.Diagnostics;
using System.IO.Compression;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ONIStudio;

internal sealed class BridgeInstaller(string root)
{
    private const string Id = "ONIResourceBridge";
    private static readonly string[] Modes = ["", "EXPANSION1_ID"];
    private static readonly string[] Required = [Id + ".dll", "mod.yaml", "mod_info.yaml"];
    private readonly string folder = Path.Combine(root, "Local", Id);
    private readonly string config = Path.Combine(root, "mods.json");

    public static BridgeInstaller ForUser()
    {
        var docs = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        if (string.IsNullOrEmpty(docs)) throw new DirectoryNotFoundException("找不到用户文档目录。 ");
        return new(Path.Combine(docs, "Klei", "OxygenNotIncluded", "mods"));
    }

    private static bool Local(JsonObject mod) => mod["label"]?["distribution_platform"]?.GetValue<int>() == 0
        && mod["label"]?["id"]?.GetValue<string>() == Id;

    private static bool Includes(JsonObject mod, string mode) => mod["enabledForDlc"] is JsonArray list
        && list.Any(value => value?.GetValue<string>() == mode);

    private bool Installed => Required.All(name => File.Exists(Path.Combine(folder, name)));

    private JsonObject ReadConfig()
    {
        if (!File.Exists(config)) return new JsonObject { ["version"] = 1, ["mods"] = new JsonArray(), ["mod_load_in_progress"] = false };
        if (JsonNode.Parse(File.ReadAllText(config)) is not JsonObject data || data["version"]?.GetValue<int>() != 1 || data["mods"] is not JsonArray)
            throw new InvalidDataException("无法识别游戏模组配置，未修改文件。");
        return data;
    }

    public string Status()
    {
        if (!Installed) return "missing";
        var entry = ReadConfig()["mods"]!.AsArray().OfType<JsonObject>().SingleOrDefault(Local);
        return entry != null && entry["status"]?.GetValue<int>() == 1 && Modes.All(mode => Includes(entry, mode)) ? "enabled" : "installed";
    }

    public static bool GameRunning()
    {
        var processes = Process.GetProcessesByName("OxygenNotIncluded");
        foreach (var process in processes) process.Dispose();
        return processes.Length > 0;
    }

    public void Install(Func<bool> running)
    {
        if (running()) throw new InvalidOperationException("请先退出《缺氧》，再安装并启用资源桥。");
        var data = ReadConfig();
        var mods = data["mods"]!.AsArray();
        var entries = mods.OfType<JsonObject>().ToList();
        if (entries.Any(m => !Local(m) && m["staticID"]?.GetValue<string>() == Id && Modes.Any(mode => Includes(m, mode))))
            throw new InvalidOperationException("其他来源的资源桥已启用，请先在游戏中停用该版本。");
        var mod = entries.SingleOrDefault(Local);
        if (mod == null)
        {
            mod = new JsonObject {
                ["label"] = new JsonObject { ["distribution_platform"] = 0, ["id"] = Id, ["title"] = "ONI Resource Bridge", ["version"] = 0 },
                ["staticID"] = Id, ["enabled"] = false, ["crash_count"] = 0, ["reinstall_path"] = null
            };
            mods.Add(mod);
        }
        mod["status"] = 1;
        mod["enabledForDlc"] ??= new JsonArray();
        foreach (var mode in Modes)
            if (!Includes(mod, mode)) mod["enabledForDlc"]!.AsArray().Add(mode);

        Directory.CreateDirectory(root);
        var stage = Path.Combine(root, ".bridge-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        var added = new List<string>();
        try
        {
            if (!Installed)
            {
                using var stream = typeof(BridgeInstaller).Assembly.GetManifestResourceStream(Id + ".zip")
                    ?? throw new FileNotFoundException("未找到内置资源桥安装包。");
                ZipFile.ExtractToDirectory(stream, stage);
                Directory.CreateDirectory(folder);
                foreach (var file in Directory.GetFiles(Path.Combine(stage, Id)))
                {
                    var target = Path.Combine(folder, Path.GetFileName(file));
                    if (File.Exists(target)) continue;
                    File.Move(file, target);
                    added.Add(target);
                }
                if (!Installed) throw new InvalidDataException("资源桥安装包不完整。");
            }
            var temp = Path.Combine(stage, "mods.json");
            File.WriteAllText(temp, data.ToJsonString(new JsonSerializerOptions(JsonSerializerOptions.Default) { WriteIndented = true }));
            if (running()) throw new InvalidOperationException("游戏已启动，请退出后重试。");
            if (File.Exists(config)) File.Replace(temp, config, config + ".bridge.bak");
            else File.Move(temp, config);
        }
        catch
        {
            foreach (var file in added) File.Delete(file);
            throw;
        }
        finally { Directory.Delete(stage, true); }
    }
}
