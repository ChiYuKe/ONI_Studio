using AssetsTools.NET.Extra;
using KanimLib;

namespace ONIStudio;

internal sealed partial class LocalOniCatalog
{
    private readonly Dictionary<string, Entry> wardrobe = new(StringComparer.OrdinalIgnoreCase);

    private static bool IsWardrobePart(string name, IReadOnlySet<string>? knownAnims = null) =>
        name == "mannequin_kanim" ||
        knownAnims?.Contains(name) == true ||
        name.StartsWith("top_") || name.StartsWith("pj_") || name.StartsWith("jumpsuit_") ||
        name.StartsWith("dress_") || name.StartsWith("swimsuit_") || name.StartsWith("bodysuit_") ||
        name.StartsWith("gloves_") || name.StartsWith("mittens_") ||
        name.StartsWith("pants_") || name.StartsWith("shorts_") || name.StartsWith("bottom_") || name.StartsWith("skirt_") ||
        name.StartsWith("shoes_") || name.StartsWith("socks_") ||
        name.StartsWith("atmo_") || name.StartsWith("atmosuit_") ||
        name.StartsWith("jet_") || name.StartsWith("jetsuit_") && !name.EndsWith("_fx_kanim") &&
        name != "jetsuit_smoke_particle_kanim";

    internal sealed record OutfitPart(string name, string texture, float fps, object?[][] frames);

    private static OutfitPart ProjectPart(string name, string png, KAnimBank idle, KBuild build,
        int width, int height, bool mannequin = false)
    {
        // Preserve each frame's element order and gaps for clothing overrides.
        var frames = idle.Frames.Select(frame => frame.Elements.Select(e => mannequin &&
            build.GetSymbolName(e.SymbolHash) is not ("mannequin_arm" or "mannequin_body" or "mannequin_headshape" or "mannequin_leg")
            ? null : AnimationReader.Project(build, e, width, height)).ToArray()).ToArray();
        return new(name, "data:image/png;base64," + png, idle.Rate > 0 ? idle.Rate : 30, frames);
    }

    internal static OutfitPart ImportPart(KAnimBank idle, string[] files)
    {
        var builds = files.Where(path => KAnimGui.Core.KanimFileMatcher.IsBuildFile(path, true)).ToArray();
        var textures = files.Where(path => path.EndsWith(".png", StringComparison.OrdinalIgnoreCase)).ToArray();
        if (builds.Length != 1 || textures.Length > 1)
            throw new InvalidDataException("每次请选择一个 _build.bytes 或 _build.txt 文件和一张 PNG。");
        var path = builds[0];
        var stem = Path.GetFileNameWithoutExtension(path)[..^6];
        var prefix = Path.Combine(Path.GetDirectoryName(path)!, stem);
        var texture = textures.SingleOrDefault() ?? new[] { prefix + "_0.png", prefix + ".png" }.FirstOrDefault(File.Exists)
            ?? throw new InvalidDataException("未找到配套贴图，请同时选择 Build 和 PNG。");
        if (new FileInfo(path).Length > 16 * 1024 * 1024 || new FileInfo(texture).Length > 32 * 1024 * 1024)
            throw new InvalidDataException("Build 不能超过 16 MB，PNG 不能超过 32 MB。");
        using var stream = File.OpenRead(path);
        var build = KAnimBinaryCodec.ReadBuild(stream);
        var png = File.ReadAllBytes(texture);
        using var buffer = new MemoryStream(png);
        using var image = Image.FromStream(buffer);
        if (image.RawFormat.Guid != System.Drawing.Imaging.ImageFormat.Png.Guid || (long)image.Width * image.Height > 16777216)
            throw new InvalidDataException("请选择不超过 1600 万像素的 PNG 贴图。");
        var part = ProjectPart(stem, Convert.ToBase64String(png), idle, build, image.Width, image.Height);
        if (!part.frames[0].Any(s => s != null))
            throw new InvalidDataException("Build 中没有可用于人台站姿的服装图层。");
        return part;
    }

    public List<OutfitPart> ReadWardrobe(CancellationToken token, Action<KAnimBank>? onIdle = null)
    {
        if (!wardrobe.TryGetValue("mannequin", out var model) || !model.IsAnimation)
            throw new InvalidDataException("未找到人台动画，请检查本地游戏目录。");
        var parts = new List<OutfitPart>();
        KAnimBank? idle = null;
        // Group by asset file so all garments share one bundle decompression.
        foreach (var group in wardrobe.GroupBy(pair => pair.Value.File).OrderByDescending(g => g.Key == model.File))
        {
            token.ThrowIfCancellationRequested();
            var manager = new AssetsManager();
            try
            {
                using var stream = File.OpenRead(group.Key);
                if (File.GetLastWriteTimeUtc(group.Key) != group.First().Value.Modified)
                    throw new IOException("游戏已更新，请重新扫描。");
                var instance = Open(manager, stream);
                MemoryStream Data(long id, string magic) => new(Convert.FromBase64String(
                    ReadData(instance.file, id, System.Text.Encoding.ASCII.GetBytes(magic))));
                if (idle == null)
                {
                    using var anim = Data(model.Anim, "ANIM");
                    idle = KAnimBinaryCodec.ReadAnim(anim).Banks.First(b => b.Name == "idle");
                }
                foreach (var (name, entry) in group)
                {
                    token.ThrowIfCancellationRequested();
                    using var data = Data(entry.Build, "BILD");
                    var build = KAnimBinaryCodec.ReadBuild(data);
                    var (png, width, height) = DecodeTexture(instance, entry, token);
                    var part = ProjectPart(name, png, idle, build, width, height, entry == model);
                    if (part.frames[0].Any(s => s != null)) parts.Add(part);
                }
            }
            finally { manager.UnloadAll(); }
        }
        if (idle != null) onIdle?.Invoke(idle);
        return parts;
    }
}
