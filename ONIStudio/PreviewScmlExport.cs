using System.Drawing.Imaging;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using KAnimGui.Core.Preview;

namespace ONIStudio;

internal static class PreviewScmlExport
{
    public enum Mode { Target = 0, Duplicant = 1, Separate = 2, Combined = 3 }

    private const string Prefix = "data:image/png;base64,";
    private sealed record Preview(string name, string texture, Bank[] banks, int[]? sourceSize);
    private sealed record Bank(string name, double fps, Sprite[][] frames);
    private sealed record Sprite(string layer, double alpha, int[] source, double[] rect, double[] transform);

    public static string[] Export(StudioStorage storage, string json, bool includeDuplicant) =>
        Export(storage, json, includeDuplicant ? Mode.Separate : Mode.Target);

    public static string[] Export(StudioStorage storage, string json, Mode mode)
    {
        if (!Enum.IsDefined(mode)) throw new ArgumentOutOfRangeException(nameof(mode));
        var preview = JsonSerializer.Deserialize<Preview>(json);
        if (preview?.texture == null || !preview.texture.StartsWith(Prefix, StringComparison.Ordinal) ||
            preview.banks is not { Length: > 0 }) throw new InvalidDataException("没有可导出的预览动画。");
        using var stream = new MemoryStream(Convert.FromBase64String(preview.texture[Prefix.Length..]));
        using var atlas = new Bitmap(stream);
        if (atlas.RawFormat.Guid != ImageFormat.Png.Guid || (long)atlas.Width * atlas.Height > 67108864)
            throw new InvalidDataException("预览图集无效或过大。");
        var size = preview.sourceSize ?? [atlas.Width, atlas.Height];
        if (size is not [> 0, > 0] || size[0] > atlas.Width || size[1] > atlas.Height)
            throw new InvalidDataException("原始图集尺寸无效。");

        var name = SafeName(preview.name, "animation");
        var extra = name + "_duplicant";
        var primaryName = mode switch
        {
            Mode.Duplicant => extra,
            Mode.Combined => name + "_combined",
            _ => name
        };
        var parent = storage.ValidateOutput(storage.Scml);
        Directory.CreateDirectory(parent);
        var staging = Directory.CreateDirectory(Path.Combine(parent, ".preview-" + Guid.NewGuid().ToString("N")));
        try
        {
            // Finish both projects before publishing either one. Never write into an existing project.
            var hasDuplicant = WriteProject(staging.FullName, primaryName, preview.banks, atlas, size,
                mode == Mode.Separate ? Mode.Target : mode);
            var split = mode == Mode.Separate && hasDuplicant;
            if (split) WriteProject(staging.FullName, extra, preview.banks, atlas, size, Mode.Duplicant);
            var primary = Publish(staging.FullName, parent, primaryName);
            if (!split) return [primary];
            try { return [primary, Publish(staging.FullName, parent, extra)]; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                throw new IOException($"主工程已保存至 {primary}，但复制人工程保存失败：{e.Message}", e);
            }
        }
        finally { if (Directory.Exists(staging.FullName)) Directory.Delete(staging.FullName, true); }
    }

    private static string Publish(string staging, string parent, string name)
    {
        for (var i = 0; ; i++)
        {
            var target = Path.Combine(parent, i == 0 ? name : $"{name} ({i})");
            try
            {
                Directory.Move(Path.Combine(staging, name), target);
                return Path.Combine(target, name + ".scml");
            }
            catch (IOException) when (Path.Exists(target)) { }
        }
    }

    private static string SafeName(string value, string fallback) =>
        string.IsNullOrWhiteSpace(value) || value.Length > 80 || value != value.Trim() || value.EndsWith('.') ||
        value.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
        Regex.IsMatch(value, @"^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]) *(\.|$)", RegexOptions.IgnoreCase)
            ? fallback : value;

    private static bool WriteProject(string staging, string name, Bank[] banks, Bitmap atlas, int[] size, Mode mode)
    {
        var hasDuplicant = false;
        var directory = Directory.CreateDirectory(Path.Combine(staging, name)).FullName;
        var folder = new XElement("folder", new XAttribute("id", 0));
        var entity = new XElement("entity", new XAttribute("id", 0), new XAttribute("name", name));
        var files = new Dictionary<(string, Rectangle), int>();
        var nextFrames = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        int AddImage(string layer, Rectangle source)
        {
            if (files.TryGetValue((layer, source), out var id)) return id;
            id = files.Count;
            files.Add((layer, source), id);
            var stem = SafeName(layer, $"sprite{id}");
            var index = nextFrames.GetValueOrDefault(stem);
            nextFrames[stem] = index + 1;
            var filename = $"{stem}_{index}.png";
            using var image = source.IsEmpty ? new Bitmap(1, 1) : atlas.Clone(source, PixelFormat.Format32bppArgb);
            image.Save(Path.Combine(directory, filename), ImageFormat.Png);
            folder.Add(new XElement("file", new XAttribute("id", id), new XAttribute("name", filename),
                new XAttribute("width", image.Width), new XAttribute("height", image.Height),
                new XAttribute("pivot_x", 0.5), new XAttribute("pivot_y", 0.5)));
            return id;
        }

        for (int i = 0; i < banks.Length; i++)
        {
            var bank = banks[i];
            if (bank == null || bank.frames is not { Length: > 0 } || string.IsNullOrWhiteSpace(bank.name) ||
                bank.fps is < 0.01 or > 1000 || !double.IsFinite(bank.fps))
                throw new InvalidDataException("动画名称、帧数或帧率无效。");
            var step = (int)Math.Round(1000 / bank.fps, MidpointRounding.AwayFromZero);
            var main = new XElement("mainline");
            var animation = new XElement("animation", new XAttribute("id", i), new XAttribute("name", bank.name),
                new XAttribute("length", checked(step * bank.frames.Length)), new XAttribute("interval", step),
                new XAttribute("studio_fps", bank.fps), main);
            entity.Add(animation);
            var tracks = new Dictionary<string, XElement>();
            for (int frame = 0; frame < bank.frames.Length; frame++)
            {
                var time = frame * step;
                var key = new XElement("key", new XAttribute("id", frame), new XAttribute("time", time));
                main.Add(key);
                var counts = new Dictionary<(string Layer, bool Shared), int>();
                var sprites = bank.frames[frame] ?? throw new InvalidDataException("动画帧缺失。");
                for (int j = 0; j < sprites.Length; j++)
                {
                    var sprite = sprites[j];
                    if (sprite?.source is not [>= 0, >= 0, > 0, > 0] || sprite.rect is not { Length: 4 } ||
                        sprite.transform is not { Length: 6 } || string.IsNullOrWhiteSpace(sprite.layer))
                        throw new InvalidDataException("动画图层参数无效。");
                    var src = sprite.source;
                    // A shared layer name can refer to either atlas, even in the same frame.
                    var shared = src[1] >= size[1];
                    if (src[0] > (shared ? atlas.Width : size[0]) - src[2] ||
                        src[1] > (shared ? atlas.Height : size[1]) - src[3])
                        throw new InvalidDataException($"图层 {sprite.layer} 的切片超出图集范围。");
                    hasDuplicant |= shared;
                    if (mode != Mode.Combined && shared != (mode == Mode.Duplicant)) continue;
                    var file = AddImage(sprite.layer, new Rectangle(src[0], src[1], src[2], src[3]));
                    // Count each source separately so reordering or hiding a part never swaps timelines.
                    var identity = (sprite.layer, shared);
                    int occurrence = counts.GetValueOrDefault(identity);
                    counts[identity] = occurrence + 1;
                    var track = $"{sprite.layer}_{occurrence}";
                    if (mode == Mode.Combined && shared) track += "_duplicant";
                    if (!tracks.TryGetValue(track, out var timeline))
                    {
                        timeline = new XElement("timeline", new XAttribute("id", tracks.Count), new XAttribute("name", track));
                        tracks.Add(track, timeline);
                        animation.Add(timeline);
                    }
                    int id = (int)timeline.Attribute("id")!;
                    key.Add(new XElement("object_ref", new XAttribute("id", id), new XAttribute("timeline", id),
                        new XAttribute("key", frame), new XAttribute("z_index", sprites.Length - j - 1)));
                    timeline.Add(new XElement("key", new XAttribute("id", frame), new XAttribute("time", time),
                        new XAttribute("curve_type", "instant"), Pose(sprite, file)));
                }
            }
        }
        if (mode == Mode.Duplicant && !hasDuplicant)
            throw new InvalidDataException("当前资源没有可单独导出的复制人动画。");
        // The SCML reader requires a file even for an animation composed entirely of shared parts.
        if (files.Count == 0) AddImage("empty", Rectangle.Empty);
        new XElement("spriter_data", new XAttribute("scml_version", "1.0"), new XAttribute("generator", "KAnimGui"),
            folder, entity).Save(Path.Combine(directory, name + ".scml"));
        return hasDuplicant;
    }

    private static XElement Pose(Sprite sprite, int file)
    {
        // PreviewGeometry already baked in the build pivot. Use a centred file pivot and
        // map the drawn rectangle to SCML pixels (half preview units, positive Y upwards).
        var m = sprite.transform;
        var r = sprite.rect;
        var transform = new PreviewAffineTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
        var center = transform.Transform(new(r[0] + r[2] / 2, r[1] + r[3] / 2));
        var sx = Math.Sqrt(m[0] * m[0] + m[1] * m[1]);
        var sy = Math.Sqrt(m[2] * m[2] + m[3] * m[3]);
        if (m[0] * m[3] < m[1] * m[2]) sy = -sy;
        // Match the KAnim exporter for reflected, slightly skewed and collapsed axes.
        var angle = sx == 0 ? Math.Atan2(m[2], m[3]) : sy == 0 ? Math.Atan2(-m[1], m[0])
            : Math.Atan2(m[2] / sy - m[1] / sx, m[0] / sx + m[3] / sy);
        return new XElement("object", new XAttribute("folder", 0), new XAttribute("file", file),
            new XAttribute("x", center.X / 2), new XAttribute("y", -center.Y / 2),
            new XAttribute("angle", (angle < 0 ? angle + 2 * Math.PI : angle) * 180 / Math.PI),
            new XAttribute("scale_x", sx * r[2] / (2.0 * sprite.source[2])),
            new XAttribute("scale_y", sy * r[3] / (2.0 * sprite.source[3])),
            new XAttribute("a", Math.Clamp(sprite.alpha, 0, 1)));
    }
}
