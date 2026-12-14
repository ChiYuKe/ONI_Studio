using System.Text.Json;
using KAnimGui.Application.ResourceBridge;
using KAnimGui.Core;
using KAnimGui.Core.Kanim;
using KAnimGui.Core.Preview;
using KAnimGui.KAnimCore;
using KanimLib;

namespace ONIStudio;

internal static class AnimationReader
{
    public static string ResolveAnimation(string[] files)
    {
        if (files.Length == 0 || files.Any(file => !File.Exists(file) || !KanimFileMatcher.IsKanimFile(file, true)))
            throw new InvalidDataException("请拖入 KAnim 的 Anim、Build 或 PNG 文件。");
        var paths = new HashSet<string>(files, StringComparer.OrdinalIgnoreCase);
        var set = KanimFileMatcher.FindFileSets(Path.GetDirectoryName(files[0])!, true)
            .FirstOrDefault(s => paths.IsSubsetOf([s.AnimPath, s.BuildPath, s.PngPath]))
            ?? throw new InvalidDataException("请一次拖入一组动画，确保同一目录下有配套的 Anim、Build 和 PNG 文件。");
        return set.AnimPath;
    }

    public static string Read(string path)
    {
        var files = KanimFileMatcher.FindFileSets(Path.GetDirectoryName(path)!, true)
            .FirstOrDefault(set => set.AnimPath.Equals(path, StringComparison.OrdinalIgnoreCase))
            ?? throw new InvalidDataException("请检查同目录下的同名 _build 文件和 PNG 贴图。");
        using var buildStream = File.OpenRead(files.BuildPath);
        using var animStream = File.OpenRead(path);
        return Read(files.Name, buildStream, animStream, File.ReadAllBytes(files.PngPath));
    }

    public static string Read(BridgeKAnimPackage package, LocalOniCatalog? catalog = null, CancellationToken token = default)
    {
        if (!package.Ok) throw new InvalidDataException(package.Error ?? "无法读取动画资源。");
        if (package.Textures is not [var texture]) throw new InvalidDataException("动画预览需要一张配套贴图。");
        using var build = new MemoryStream(Convert.FromBase64String(package.BuildBytes));
        using var anim = new MemoryStream(Convert.FromBase64String(package.AnimBytes));
        return Read(package.Name, build, anim, Convert.FromBase64String(texture.PngBytes), catalog, token);
    }

    private static string Read(string name, Stream buildStream, Stream animStream, byte[] png,
        LocalOniCatalog? catalog = null, CancellationToken token = default)
    {
        var build = KAnimBinaryCodec.ReadBuild(buildStream);
        var animation = KAnimBinaryCodec.ReadAnim(animStream);
        animation.RepairStringsFromBuild(build);
        using var stream = new MemoryStream(png);
        using var image = Image.FromStream(stream);
        var head = "snapto_headshape".KHash();
        var hand = "hand_paint".KHash();
        if (catalog != null && build.GetSymbol(head) == null &&
            animation.Banks.Any(b => b.Frames.Any(f => f.Elements.Any(e => e.SymbolHash == head) &&
                f.Elements.Any(e => e.SymbolHash == hand))))
        {
            var sheets = catalog.ReadDuplicant(name.StartsWith("anim_bionic_", StringComparison.OrdinalIgnoreCase), token);
            if (sheets.Count > 0) return WithDuplicant(name, build, animation, image, sheets);
        }
        return Serialize(name, build, animation, image, png);
    }

    private static string WithDuplicant(string name, KBuild build, KAnim animation, Image image,
        List<LocalOniCatalog.PreviewSheet> sheets)
    {
        // Keep the source texture at (0,0). A temporary atlas lets the player,
        // layer inspector and GIF renderer share the same draw order and UVs.
        int width = Math.Max(image.Width, sheets.Max(s => s.Width));
        int height = image.Height + sheets.Sum(s => s.Height);
        if (height > 16384 || (long)width * height > 67108864)
            throw new InvalidDataException("联合预览贴图过大。");
        using var atlas = new Bitmap(width, height);
        var shared = new Dictionary<int, (LocalOniCatalog.PreviewSheet sheet, int y)>();
        using (var graphics = Graphics.FromImage(atlas))
        {
            graphics.CompositingMode = System.Drawing.Drawing2D.CompositingMode.SourceCopy;
            graphics.DrawImageUnscaled(image, 0, 0);
            int y = image.Height;
            foreach (var sheet in sheets)
            {
                using var data = new MemoryStream(sheet.Png);
                using var part = Image.FromStream(data);
                graphics.DrawImageUnscaled(part, 0, y);
                foreach (var symbol in sheet.Build.Symbols)
                {
                    // Skip attachment markers and optional accessories in the base rig.
                    if (symbol.Name is "arm_lower" or "arm_upper" or "arm_lower_sleeve" or "arm_sleeve"
                        or "belt" or "cuff" or "foot" or "hand_paint" or "leg" or "leg_skin" or "neck"
                        or "pelvis" or "torso" or "snapto_headshape" or "snapto_hair" or "snapto_eyes" or "snapto_mouth")
                        shared[symbol.Hash] = (sheet, y);
                }
                y += sheet.Height;
            }
        }
        using var output = new MemoryStream();
        atlas.Save(output, System.Drawing.Imaging.ImageFormat.Png);
        return Serialize(name, build, animation, image, output.ToArray(), shared: shared, dupeBody: sheets[0].Name);
    }

    public static string ReadScml(string path, Func<EditorScml.Draft, EditorScml.Draft>? bind = null)
    {
        if (!path.EndsWith(".scml", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("请选择一个 SCML 工程。");
        if (EditorScml.Read(path) is { } draft) return JsonSerializer.Serialize(new { scmlDraft = bind?.Invoke(draft) ?? draft });
        var layers = new Dictionary<KAnimElement, string>();
        return ScmlToKanimExporter.Read(path, interpolate: true, debone: true, (build, animation, atlas) =>
        {
            using var buffer = new MemoryStream();
            atlas.Save(buffer, System.Drawing.Imaging.ImageFormat.Png);
            return Serialize(build.Name, build, animation, atlas, buffer.ToArray(), layers);
        }, layers);
    }

    private static string Serialize(string name, KBuild build, KAnim animation, Image image, byte[] png,
        IReadOnlyDictionary<KAnimElement, string>? layers = null,
        Dictionary<int, (LocalOniCatalog.PreviewSheet sheet, int y)>? shared = null, string? dupeBody = null)
    {
        var dupeLayers = new HashSet<string>();
        object? Resolve(KAnimElement e)
        {
            var original = Project(build, e, image.Width, image.Height, layers);
            if (original != null || shared == null || !shared.TryGetValue(e.SymbolHash, out var part)) return original;
            var sheet = part.sheet;
            var sprite = Project(sheet.Build, e, sheet.Width, sheet.Height, offsetY: part.y);
            if (sprite != null) dupeLayers.Add(sheet.Build.GetSymbolName(e.SymbolHash)!);
            return sprite;
        }
        var banks = animation.Banks.Where(bank => bank.Frames.Count > 0).Select(bank => new
        {
            name = bank.Name,
            fps = bank.Rate > 0 ? bank.Rate : 30,
            frames = bank.Frames.Select(frame => frame.Elements.Select(Resolve).OfType<object>().ToArray()).ToArray()
        }).ToArray();
        if (banks.Length == 0) throw new InvalidDataException("没有可播放的动画帧。");
        var texture = "data:image/png;base64," + Convert.ToBase64String(png);
        return shared == null ? JsonSerializer.Serialize(new { name, texture, banks })
            : JsonSerializer.Serialize(new { name, texture, banks, dupeLayers, dupeBody, sourceSize = new[] { image.Width, image.Height } });
    }

    internal static object? Project(KBuild build, KAnimElement element, int width, int height,
        IReadOnlyDictionary<KAnimElement, string>? layers = null, int offsetY = 0)
    {
        var sprite = KAnimBuildResolver.ResolveFrame(build, element);
        if (sprite == null) return null;
        var source = sprite.GetTextureRectangle(width, height);
        if (source.Width <= 0 || source.Height <= 0) return null;
        var local = PreviewGeometry.GetBuildFrameLocalRect(sprite.PivotWidth, sprite.PivotHeight);
        var matrix = PreviewGeometry.CreateExplorerElementTransform(sprite.PivotX, sprite.PivotY,
            element.M00, element.M10, element.M01, element.M11, element.M02, element.M12);
        return new
        {
            layer = layers?[element] ?? build.GetSymbolName(element.SymbolHash) ?? element.SymbolHash.ToString(),
            alpha = Math.Clamp(element.Alpha, 0, 1),
            source = new[] { source.X, source.Y + offsetY, source.Width, source.Height },
            rect = new[] { local.Left, local.Top, local.Width, local.Height },
            transform = new[] { matrix.M11, matrix.M12, matrix.M21, matrix.M22, matrix.OffsetX, matrix.OffsetY }
        };
    }
}
