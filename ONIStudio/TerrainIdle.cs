using System.Text.Json;
using AssetsTools.NET.Extra;
using KanimLib;

namespace ONIStudio;

internal sealed partial class LocalOniCatalog
{
    private readonly Dictionary<string, Entry> bodyBuilds = new(StringComparer.OrdinalIgnoreCase);

    internal static string? TerrainMotion(string tag) => tag switch
    {
        "crab" => "pincher",
        "hatch" or "drecko" or "lightbug" or "pacu" or "puft" => tag,
        "seatree" => "sea_fairy_plant",
        "foresttree" => "tree",
        "sealettuce" => "sea_lettuce",
        "saltysticksplant" => "salty_sticks",
        // The DLC5 reef corals keep their animation files under separate names.
        "oxycoral" => "thalassaire_coral",
        "planktoncoral" => "parrotfish_coral",
        _ => null
    };

    // Only serialize the requested bank, retaining its original order, transforms and timing.
    internal string ReadTerrainIdle(string tag, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        var name = TerrainMotion(tag) ?? throw new ArgumentException(nameof(tag));
        var clipName = name + "_kanim";
        var motion = Items.FirstOrDefault(e => e.IsAnimation && e.Name.Equals(clipName, StringComparison.OrdinalIgnoreCase));
        if (motion == null) throw new InvalidDataException("缺少动画文件。");
        if (tag is "seatree" or "foresttree" or "sealettuce" or "saltysticksplant" or "oxycoral" or "planktoncoral")
            return ReadPlantBanks(tag, motion, token);
        if (!bodyBuilds.TryGetValue(name + "_build_kanim", out var body))
            throw new InvalidDataException("缺少待机动画或身体图集。");

        KAnimBank? bank = null;
        VisitMetadata([motion], (_, animation, _, _, _) => bank = animation?.GetBank("idle_loop"), false, token);
        if (bank == null || bank.Frames.Count < 2 || !(bank.Rate > 0)) throw new InvalidDataException("缺少待机动作。");
        token.ThrowIfCancellationRequested();
        var manager = new AssetsManager();
        try
        {
            using var stream = File.OpenRead(body.File);
            if (File.GetLastWriteTimeUtc(body.File) != body.Modified) throw new IOException("游戏已更新，请重新扫描。");
            var instance = Open(manager, stream);
            using var data = new MemoryStream(Convert.FromBase64String(ReadData(instance.file, body.Build, "BILD"u8)));
            var build = KAnimBinaryCodec.ReadBuild(data);
            var (png, width, height) = DecodeTexture(instance, body, token);
            var frames = bank.Frames.Select(frame =>
            {
                token.ThrowIfCancellationRequested();
                var layers = new List<object>();
                foreach (var e in frame.Elements)
                {
                    var symbol = bank.Parent.SymbolNames.GetValueOrDefault(e.SymbolHash);
                    // Attachment locators and the domestication tag aren't part of the wild pose.
                    if (symbol == "tag" || symbol?.StartsWith("snapto_", StringComparison.Ordinal) == true || e.Alpha <= 0) continue;
                    layers.Add(AnimationReader.Project(build, e, width, height) ?? throw new InvalidDataException("待机图层缺失。"));
                }
                if (layers.Count == 0) throw new InvalidDataException("待机帧为空。");
                return layers;
            }).ToArray();
            return JsonSerializer.Serialize(new { terrainIdle = new { tag, fps = bank.Rate, frames, texture = "data:image/png;base64," + png } });
        }
        finally { manager.UnloadAll(); }
    }

    private string ReadPlantBanks(string tag, Entry motion, CancellationToken token)
    {
        var index = entries.IndexOf(motion);
        var package = Read(index, false, token).KAnimPackage!;
        using var buildData = new MemoryStream(Convert.FromBase64String(package.BuildBytes));
        using var animData = new MemoryStream(Convert.FromBase64String(package.AnimBytes));
        var build = KAnimBinaryCodec.ReadBuild(buildData);
        var animation = KAnimBinaryCodec.ReadAnim(animData);
        animation.RepairStringsFromBuild(build);
        var sheet = package.Textures.Single();
        var banks = new List<object>();
        foreach (var bank in animation.Banks)
        {
            token.ThrowIfCancellationRequested();
            var name = bank.Name;
            if (bank.Frames.Count == 0 || !(name.EndsWith("idle_full", StringComparison.Ordinal) ||
                name.EndsWith("idle_loop", StringComparison.Ordinal) ||
                name.EndsWith("grow", StringComparison.Ordinal) || name.Contains("wilt", StringComparison.Ordinal) ||
                name is "branch_idle" or "end_branch_idle" or "bulb_meter_ready")) continue;
            // The meter target is a transform only. KAnimLink places the fruit there.
            float[]? anchor = null;
            var frames = bank.Frames.Select(frame =>
            {
                var layers = new List<object>();
                foreach (var e in frame.Elements)
                {
                    var symbol = build.GetSymbolName(e.SymbolHash);
                    if (symbol == "bulb_meter_target")
                    {
                        anchor ??= [e.M00, e.M10, e.M01, e.M11, e.M02, e.M12];
                        continue;
                    }
                    if (symbol?.StartsWith("snapto_", StringComparison.Ordinal) == true || e.Alpha <= 0) continue;
                    if (AnimationReader.Project(build, e, sheet.Width, sheet.Height) is { } sprite) layers.Add(sprite);
                }
                return layers;
            }).ToArray();
            if (frames.All(frame => frame.Count == 0)) continue;
            banks.Add(new { name, fps = bank.Rate, frames, anchor });
        }
        if (banks.Count == 0) throw new InvalidDataException("未找到植物动画。");
        return JsonSerializer.Serialize(new { terrainIdle = new { tag, banks, texture = "data:image/png;base64," + sheet.PngBytes } });
    }
}
