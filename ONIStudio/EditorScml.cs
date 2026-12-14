using System.Drawing.Imaging;
using System.Xml;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using KAnimGui.Core.Kanim;
using KAnimGui.Mcp.Animation;
using System.Text.Json;

namespace ONIStudio;

// New Studio projects use one centred PNG per timeline. Other SCML layouts
// continue through the general Spriter sampler in AnimationReader.
internal static class EditorScml
{
    internal sealed record Key(int frame, double x, double y, double angle, double scale, double opacity,
        string interpolation = "linear");
    internal sealed record Anchor(string name, double x, double y, string source = "manual");
    internal sealed record TemplateMarker(string symbol, int frame, int sourceFrame, double[] matrix, double x, double y);
    internal sealed record TemplateTrack(string asset, string symbol, string build, int sourceFrame, int[] crop,
        Key[] keys, int[] drawOrder, double[][] matrices, double offsetX = 0, double offsetY = 0,
        bool flippedY = false, double[]? pivot = null);
    internal sealed record Actor(string id, string template, string motion, int sourceFrames, double sourceFps,
        int referenceFrame = 0, double x = 0, double y = 0, double scale = 100, bool mirrored = false,
        bool hidden = false, string mode = "playback", bool loop = true, TemplateMarker[]? markers = null,
        string[]? missing = null);
    internal sealed record Layer(string name, string png, Key[] keys, bool hidden,
        string? parent = null, double pivotX = 0, double pivotY = 0, string? asset = null,
        string? actorId = null, bool flipX = false, Anchor[]? anchors = null, TemplateTrack? templateTrack = null,
        string? parentAnchor = null, string? mountAnchor = null);
    internal sealed record LayerOrder(int frame, int[] ids);
    internal sealed record Draft(string name, string animation, double fps, int frames, Layer[] layers,
        Draft[]? additional = null, Layer[]? palette = null, string? workspaceId = null, bool liveRename = false,
        bool looping = true, LayerOrder[]? order = null, Actor[]? actors = null);
    internal sealed record RenameRequest(string workspaceId, string oldName, string newName, string png);

    // Bind one editor document to the actual file, independently of the editable
    // SCML entity name. Only an import starts without a workspace destination.
    internal sealed class WorkspaceFile
    {
        public string Id { get; } = Guid.NewGuid().ToString("N");
        private string? path;
        private byte[]? saved;

        public WorkspaceFile(string path)
        {
            this.path = path;
            saved = File.ReadAllBytes(path);
        }

        private WorkspaceFile() { }
        public static WorkspaceFile ForImport() => new();

        private static readonly object WriteLock = new();
        public string Update(StudioStorage storage, Draft draft)
        {
            lock (WriteLock) return UpdateCore(storage, draft);
        }

        private string UpdateCore(StudioStorage storage, Draft draft)
        {
            if (draft.workspaceId != Id)
                throw new IOException("工程关联已失效，未写入文件。请重新打开工程。");
            if (path == null)
            {
                path = Save(storage, draft);
            }
            else
            {
                CheckCurrent(storage, path);
                Save(storage, draft, path);
            }
            saved = File.ReadAllBytes(path);
            return path;
        }

        private void CheckCurrent(StudioStorage storage, string project)
        {
            storage.ValidateOutput(Path.GetDirectoryName(project)!);
            if (!IsWorkspaceProject(storage, project) ||
                File.GetAttributes(project).HasFlag(FileAttributes.ReparsePoint) ||
                !saved.AsSpan().SequenceEqual(File.ReadAllBytes(project)))
                throw new IOException("工程文件已变更，请重新打开工程。");
        }

        public void RenameSprite(StudioStorage storage, RenameRequest request)
        {
            lock (WriteLock)
            {
                if (path == null || request.workspaceId != Id) throw new IOException("工程关联已失效，请重新打开工程。");
                CheckCurrent(storage, path);
                var next = request.newName;
                if (string.IsNullOrWhiteSpace(next) || next.Length > 100 || next.Trim() != next ||
                    next.EndsWith('.') || next.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                    Regex.IsMatch(next, @"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])($|\.)", RegexOptions.IgnoreCase))
                    throw new InvalidDataException("素材文件名无效。");

                // Patch the saved XML only. Pending animation edits belong to the editor.
                using var input = new MemoryStream(saved!);
                var xml = XDocument.Load(input, LoadOptions.PreserveWhitespace);
                var files = xml.Root!.Elements("folder").Elements("file").ToArray();
                string Label(XElement f) => (string?)f.Attribute("studio_name") ??
                    Path.GetFileNameWithoutExtension((string)f.Attribute("name")!);
                var file = files.SingleOrDefault(f => Label(f) == request.oldName)
                    ?? throw new IOException("未找到原素材，请重新打开工程。");
                var oldFile = (string)file.Attribute("name")!;
                if (oldFile != Path.GetFileName(oldFile) || oldFile.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                    !oldFile.EndsWith(".png", StringComparison.OrdinalIgnoreCase))
                    throw new IOException("仅支持工程目录内的 PNG 文件。");
                var directory = Path.GetDirectoryName(path)!;
                var source = Path.Combine(directory, oldFile);
                var target = Path.Combine(directory, next + ".png");
                if (files.Any(f => f != file && (Label(f).Equals(next, StringComparison.OrdinalIgnoreCase) ||
                    oldFile.Equals((string?)f.Attribute("name"), StringComparison.OrdinalIgnoreCase))) ||
                    (Path.Exists(target) && !source.Equals(target, StringComparison.OrdinalIgnoreCase)))
                    throw new IOException("目标文件已存在或原素材有多个引用，未修改文件。");
                if (File.GetAttributes(source).HasFlag(FileAttributes.ReparsePoint) ||
                    Prefix + Convert.ToBase64String(File.ReadAllBytes(source)) != request.png)
                    throw new IOException("原图片已变更，请重新打开工程。");
                CheckShared(storage.Scml, path, source);
                file.SetAttributeValue("name", next + ".png");
                file.SetAttributeValue("studio_name", next);
                var id = (int)file.Attribute("id")!;
                foreach (var timeline in xml.Descendants("timeline"))
                {
                    if (timeline.Attribute("studio_instance") == null && (int?)timeline.Element("key")?.Element("object")?.Attribute("file") == id)
                        timeline.SetAttributeValue("name", next);
                    if (timeline.Element("studio_track") is { } data && Metadata<TemplateTrack>(data.Value) is { } track && track.asset == request.oldName)
                        data.Value = JsonSerializer.Serialize(track with { asset = next });
                }

                using var output = new MemoryStream();
                xml.Save(output, SaveOptions.DisableFormatting);
                var updated = output.ToArray();
                var temp = Path.Combine(directory, ".rename-" + Guid.NewGuid().ToString("N"));
                try
                {
                    File.WriteAllBytes(temp, updated);
                    CheckCurrent(storage, path);
                    if (source != target) File.Move(source, target);
                    try { File.Move(temp, path, true); }
                    catch
                    {
                        if (source != target) File.Move(target, source);
                        throw;
                    }
                    saved = updated;
                }
                catch (UnauthorizedAccessException error)
                {
                    throw new IOException("无法重命名，请检查 PNG 和 SCML 是否被占用或只读。", error);
                }
                finally { File.Delete(temp); }
            }
        }

        private static void CheckShared(string root, string project, string source)
        {
            var options = new EnumerationOptions { RecurseSubdirectories = true, AttributesToSkip = FileAttributes.ReparsePoint };
            foreach (var other in Directory.EnumerateFiles(root, "*.scml", options))
            {
                if (other.Equals(project, StringComparison.OrdinalIgnoreCase)) continue;
                using var reader = XmlReader.Create(other, new XmlReaderSettings { XmlResolver = null, DtdProcessing = DtdProcessing.Ignore });
                while (reader.Read())
                {
                    if (reader.NodeType != XmlNodeType.Element || reader.LocalName != "file" ||
                        reader.GetAttribute("name") is not string name) continue;
                    if (Path.GetFullPath(name, Path.GetDirectoryName(other)!).Equals(source, StringComparison.OrdinalIgnoreCase))
                        throw new IOException($"素材仍被 {Path.GetFileName(other)} 引用，无法重命名。");
                }
            }
        }
    }

    public static bool IsWorkspaceProject(StudioStorage storage, string path)
    {
        var directory = Path.GetDirectoryName(Path.GetFullPath(path))!;
        return string.Equals(Path.GetDirectoryName(directory), storage.Scml, StringComparison.OrdinalIgnoreCase)
            && path.EndsWith(".scml", StringComparison.OrdinalIgnoreCase);
    }

    public static Draft Blank(string name) => new(name, "idle", 24, 48, []);

    internal static readonly Dictionary<string, string[]> Templates = new()
    {
        ["复制人基础模板"] = ["idle", "walk", "run", "work"],
        ["动物模板"] = ["idle", "walk", "eat", "sleep"],
        ["建筑模板"] = ["working_loop", "off", "working_pre", "working_pst"],
        ["物品模板"] = ["hatching_pre", "hatching_pst", "object", "ui"]
    };

    public static Draft FromFolder(string directory)
    {
        var images = new List<Layer>();
        var options = new EnumerationOptions
        {
            RecurseSubdirectories = true,
            AttributesToSkip = FileAttributes.ReparsePoint | FileAttributes.System | FileAttributes.Hidden
        };
        long size = 0;
        foreach (var file in new DirectoryInfo(directory).EnumerateFiles("*.png", options))
        {
            if (images.Count >= 256 || (size += file.Length) > 64L * 1024 * 1024)
                throw new InvalidDataException("请选择较小的素材目录（最多 256 张 PNG，共 64 MB）。");
            var name = Path.GetRelativePath(directory, file.FullName).Replace('\\', '/')[..^4];
            images.Add(new(name, Prefix + Convert.ToBase64String(File.ReadAllBytes(file.FullName)), [], false));
        }
        var draft = new Draft(new DirectoryInfo(directory).Name, "idle", 24, 48, [], palette: images.ToArray());
        Validate(draft);
        return draft;
    }
    private const string Prefix = "data:image/png;base64,";
    private const string Generator = "ONI Studio";

    // Match keyframes.ts: hold the first/last pose outside the authored range.
    internal static Key Sample(Layer layer, int frame)
    {
        var keys = layer.keys;
        if (keys.Length == 0) return new(frame, 0, 0, 0, 100, 100);
        int lo = 0, hi = keys.Length;
        while (lo < hi)
        {
            int mid = (lo + hi) / 2;
            if (keys[mid].frame <= frame) lo = mid + 1;
            else hi = mid;
        }
        var a = keys[Math.Max(0, lo - 1)];
        if (lo == 0 || lo == keys.Length || frame == a.frame || a.interpolation == "instant")
            return a with { frame = frame };
        var b = keys[lo];
        var t = (double)(frame - a.frame) / (b.frame - a.frame);
        if (a.interpolation == "smooth") t = t * t * (3 - 2 * t);
        double Mix(double start, double end) => start + (end - start) * t;
        return new(frame, Mix(a.x, b.x), Mix(a.y, b.y), Mix(a.angle, b.angle),
            Mix(a.scale, b.scale), Mix(a.opacity, b.opacity), a.interpolation);
    }

    internal static void Validate(Draft draft)
    {
        if (string.IsNullOrWhiteSpace(draft.name) || draft.name.Length > 80 || draft.name != draft.name.Trim() ||
            draft.name.EndsWith('.') || draft.name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            Regex.IsMatch(draft.name, @"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])($|\.)", RegexOptions.IgnoreCase))
            throw new InvalidDataException("请使用有效的工程名称。");
        if (string.IsNullOrWhiteSpace(draft.animation) || draft.animation.Length > 80 ||
            !double.IsFinite(draft.fps) || draft.fps is < 0.01 or > 1000 || draft.frames is < 1 or > 10000 ||
            draft.frames * Math.Round(1000 / draft.fps) > int.MaxValue || draft.layers.Length > 512 ||
            (draft.layers.Length > 256 && draft.order is not [{ frame: 0 }, ..]) ||
            draft.layers.Length * draft.frames > 500000)
            throw new InvalidDataException("请检查动画名称、帧率、帧数和图层数量。");
        var previous = -1;
        foreach (var entry in draft.order ?? [])
        {
            if (entry == null || entry.frame <= previous || entry.frame >= draft.frames || entry.ids == null ||
                entry.ids.Length > 256 || entry.ids.Length > draft.layers.Length || entry.ids.Any(i => i < 0 || i >= draft.layers.Length) ||
                entry.ids.Distinct().Count() != entry.ids.Length) throw new InvalidDataException("图层顺序无效。");
            previous = entry.frame;
        }
        var names = new HashSet<string>();
        var actors = new Dictionary<string, Actor>();
        foreach (var actor in draft.actors ?? [])
        {
            if (actor == null || string.IsNullOrWhiteSpace(actor.id) || !actors.TryAdd(actor.id, actor) ||
                !double.IsFinite(actor.x) || !double.IsFinite(actor.y) || !double.IsFinite(actor.scale) || actor.scale <= 0 ||
                actor.sourceFrames is < 1 or > 10000 || !double.IsFinite(actor.sourceFps) || actor.sourceFps is <= 0 or > 1000 ||
                actor.referenceFrame < 0 || actor.referenceFrame >= actor.sourceFrames || actor.mode is not ("playback" or "editable") ||
                actor.markers?.Any(m => m == null || m.frame < 0 || m.frame >= actor.sourceFrames || m.matrix is not { Length: 6 }) == true)
                throw new InvalidDataException("角色 ID 重复或角色参数无效。");
        }
        RigTools.ValidateRig(draft);
        foreach (var layer in draft.layers)
        {
            if (string.IsNullOrWhiteSpace(layer.name) || !names.Add(layer.name)) throw new InvalidDataException("图层名为空或重复。");
            if (layer.actorId != null && !actors.ContainsKey(layer.actorId)) throw new InvalidDataException("图层引用了不存在的角色。");
            if (layer.templateTrack is { } t && (layer.actorId == null || t.keys is not { Length: > 0 } ||
                t.keys.Any(k => k == null || k.frame < 0 || k.frame >= actors[layer.actorId].sourceFrames || k.scale <= 0) ||
                t.matrices == null || t.keys.Length != t.matrices.Length || t.matrices.Any(m => m is not { Length: 6 }) ||
                t.crop is not { Length: 4 } || t.drawOrder?.Length != actors[layer.actorId].sourceFrames ||
                !double.IsFinite(t.offsetX) || !double.IsFinite(t.offsetY))) throw new InvalidDataException("角色模板轨迹无效。");
            ValidateAnchors(layer.anchors);
            var last = -1;
            foreach (var key in layer.keys)
            {
                if (key.frame <= last || key.frame >= draft.frames || !double.IsFinite(key.x) || !double.IsFinite(key.y) ||
                    !double.IsFinite(key.angle) || !double.IsFinite(key.scale) || !double.IsFinite(key.opacity) ||
                    key.scale <= 0 || key.opacity is < 0 or > 100) throw new InvalidDataException("图层关键帧无效。");
                if (key.interpolation is not ("linear" or "instant" or "smooth"))
                    throw new InvalidDataException("关键帧插值仅支持 linear、instant 或 smooth。");
                last = key.frame;
            }
        }
        foreach (var layer in draft.palette ?? []) ValidateAnchors(layer.anchors);
    }

    private static void ValidateAnchors(Anchor[]? anchors)
    {
        if (anchors == null) return;
        var names = new HashSet<string>();
        foreach (var a in anchors)
            if (a == null || string.IsNullOrWhiteSpace(a.name) || a.name.Length > 80 || !names.Add(a.name) ||
                !double.IsFinite(a.x) || !double.IsFinite(a.y) || a.source is not ("manual" or "template" or "estimated"))
                throw new InvalidDataException("挂点名称重复或挂点参数无效。");
    }

    public static string Save(StudioStorage storage, Draft draft) => Save(storage, draft, null);

    private static string Save(StudioStorage storage, Draft draft, string? destination)
    {
        var existing = Path.GetDirectoryName(destination);
        Draft[] clips = [draft, .. draft.additional ?? []];
        foreach (var clip in clips) Validate(clip);
        var parent = storage.ValidateOutput(storage.Scml);
        Directory.CreateDirectory(parent);
        var staging = Directory.CreateDirectory(Path.Combine(parent, ".saving-" + Guid.NewGuid().ToString("N"))).FullName;
        try
        {
            var folder = new XElement("folder", new XAttribute("id", 0));
            var entity = new XElement("entity", new XAttribute("id", 0), new XAttribute("name", draft.name));
            var root = new XElement("spriter_data", new XAttribute("scml_version", "1.0"),
                new XAttribute("generator", Generator), new XAttribute("generator_version", "2.0"), folder, entity);
            var filenames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var files = new Dictionary<(string, string), int>();
            int AddImage(Layer layer)
            {
                if (files.TryGetValue((layer.name, layer.png), out var existingId)) return existingId;
                var id = files.Count;
                files.Add((layer.name, layer.png), id);
                var stem = layer.name;
                if (stem.Length > 100 || stem.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                    Regex.IsMatch(stem, @"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])($|\.)", RegexOptions.IgnoreCase))
                    stem = $"layer{id}_0";
                string filename;

                if (!layer.png.StartsWith(Prefix, StringComparison.Ordinal)) throw new InvalidDataException("需要 PNG 图层。");
                var bytes = Convert.FromBase64String(layer.png[Prefix.Length..]);
                using var stream = new MemoryStream(bytes);
                using var image = Image.FromStream(stream);
                if (image.RawFormat.Guid != ImageFormat.Png.Guid) throw new InvalidDataException("图片不是 PNG 格式。");
                for (int n = 1; ; n++)
                {
                    filename = n == 1 ? stem + ".png" : $"{stem} ({n}).png";
                    if (!filenames.Add(filename)) continue;
                    var target = existing == null ? null : Path.Combine(existing, filename);
                    if (target != null && Path.Exists(target))
                    {
                        if (File.GetAttributes(target).HasFlag(FileAttributes.ReparsePoint) ||
                            !File.Exists(target) || new FileInfo(target).Length != bytes.Length ||
                            !bytes.AsSpan().SequenceEqual(File.ReadAllBytes(target))) continue;
                    }
                    else File.WriteAllBytes(Path.Combine(staging, filename), bytes);
                    break;
                }
                folder.Add(new XElement("file", new XAttribute("id", id), new XAttribute("name", filename), new XAttribute("studio_name", layer.name),
                    new XAttribute("width", image.Width), new XAttribute("height", image.Height),
                    new XAttribute("pivot_x", 0.5), new XAttribute("pivot_y", 0.5)));
                return id;
            }
            for (int i = 0; i < clips.Length; i++) entity.Add(BuildAnimation(clips[i], i, AddImage));
            foreach (var image in draft.palette ?? [])
            {
                var id = AddImage(image);
                if (image.pivotX == 0 && image.pivotY == 0 && image.anchors == null) continue;
                var asset = folder.Elements("file").First(f => (int)f.Attribute("id")! == id);
                if (image.anchors != null) asset.SetAttributeValue("studio_anchors", JsonSerializer.Serialize(image.anchors));
                asset.SetAttributeValue("studio_pivot_x", image.pivotX);
                asset.SetAttributeValue("studio_pivot_y", image.pivotY);
            }
            var file = Path.GetFileName(destination) ?? draft.name + ".scml";
            root.Save(Path.Combine(staging, file));
            if (existing != null)
            {
                foreach (var image in Directory.EnumerateFiles(staging, "*.png"))
                    File.Move(image, Path.Combine(existing, Path.GetFileName(image)));
                var path = Path.Combine(existing, file);
                File.Move(Path.Combine(staging, file), path, true);
                return path;
            }
            for (var n = 0; ; n++)
            {
                var target = Path.Combine(parent, n == 0 ? draft.name : $"{draft.name} ({n})");
                try { Directory.Move(staging, target); return Path.Combine(target, file); }
                catch (IOException) when (Path.Exists(target)) { }
            }
        }
        finally { if (Directory.Exists(staging)) Directory.Delete(staging, true); }
    }

    private static XElement BuildAnimation(Draft draft, int animationId, Func<Layer, int> addImage)
    {
        var step = (int)Math.Round(1000 / draft.fps, MidpointRounding.AwayFromZero);
        var main = new XElement("mainline");
        var animation = new XElement("animation", new XAttribute("id", animationId), new XAttribute("name", draft.animation),
            new XAttribute("length", draft.frames * step), new XAttribute("interval", step),
            new XAttribute("studio_fps", draft.fps), new XAttribute("looping", draft.looping), main);
        var times = new SortedSet<int> { 0 };
        var tracks = new List<Key[]>();
        var baked = RigTools.Bake(draft);
        if (draft.actors is { Length: > 0 }) animation.Add(new XElement("studio_actors", JsonSerializer.Serialize(draft.actors)));
        for (int id = 0; id < draft.layers.Length; id++)
        {
            var layer = draft.layers[id];
            var fileId = addImage(layer.asset == null ? layer : layer with { name = layer.asset });
            var timeline = new XElement("timeline", new XAttribute("id", id), new XAttribute("name", layer.name));
            if (layer.asset != null) timeline.SetAttributeValue("studio_instance", true);
            if (layer.hidden) timeline.SetAttributeValue("studio_hidden", true);
            timeline.SetAttributeValue("studio_actor", layer.actorId);
            timeline.SetAttributeValue("studio_parent_anchor", layer.parentAnchor);
            timeline.SetAttributeValue("studio_mount_anchor", layer.mountAnchor);
            if (layer.flipX) timeline.SetAttributeValue("studio_flip_x", true);
            if (layer.anchors != null) timeline.SetAttributeValue("studio_anchors", JsonSerializer.Serialize(layer.anchors));
            if (layer.templateTrack != null) timeline.Add(new XElement("studio_track", JsonSerializer.Serialize(layer.templateTrack)));
            // Spriter consumes the world-space timeline. Keep authored local keys for Studio edits.
            if (layer.parent != null || layer.pivotX != 0 || layer.pivotY != 0 || layer.actorId != null || layer.hidden)
            {
                if (layer.parent != null)
                    timeline.SetAttributeValue("studio_parent", Array.FindIndex(draft.layers, l => l.name == layer.parent));
                timeline.SetAttributeValue("studio_pivot_x", layer.pivotX);
                timeline.SetAttributeValue("studio_pivot_y", layer.pivotY);
                timeline.SetAttributeValue("studio_keys", JsonSerializer.Serialize(layer.keys));
            }
            var keys = baked.layers[id].keys;
            // Spriter needs a key at zero even for a static layer or a delayed first edit.
            if (keys.Length == 0 || keys[0].frame != 0)
            {
                var first = keys.FirstOrDefault() ?? new Key(0, 0, 0, 0, 100, 100);
                keys = [first with { frame = 0 }, .. keys];
                timeline.SetAttributeValue("studio_initial", true);
            }
            tracks.Add(keys);
            for (int k = 0; k < keys.Length; k++)
            {
                var pose = keys[k];
                times.Add(pose.frame);
                var key = new XElement("key", new XAttribute("id", k), new XAttribute("time", pose.frame * step),
                    new XAttribute("spin", k + 1 < keys.Length ? Math.Sign(pose.angle - keys[k + 1].angle) : 0));
                // Keep the last pose until playback restarts, but remember its outgoing
                // curve in case a later edit appends another key.
                if (k == keys.Length - 1)
                {
                    key.SetAttributeValue("curve_type", "instant");
                    key.SetAttributeValue("studio_interpolation", pose.interpolation);
                }
                else if (pose.interpolation == "instant") key.SetAttributeValue("curve_type", "instant");
                else if (pose.interpolation == "smooth")
                    key.Add(new XAttribute("curve_type", "cubic"), new XAttribute("c1", 0), new XAttribute("c2", 1));
                key.Add(new XElement("object", new XAttribute("folder", 0), new XAttribute("file", fileId),
                    new XAttribute("x", pose.x), new XAttribute("y", -pose.y), new XAttribute("angle", -pose.angle),
                    new XAttribute("scale_x", (baked.layers[id].flipX ? -1 : 1) * pose.scale / 100), new XAttribute("scale_y", pose.scale / 100),
                    new XAttribute("a", baked.layers[id].hidden ? 0 : pose.opacity / 100)));
                timeline.Add(key);
            }
            animation.Add(timeline);
        }
        var indices = new int[tracks.Count];
        var visible = Enumerable.Range(0, tracks.Count).ToArray();
        var orders = (draft.order ?? []).ToDictionary(o => o.frame, o => o.ids);
        times.UnionWith(orders.Keys);
        int index = 0;
        foreach (var frame in times)
        {
            var key = new XElement("key", new XAttribute("id", index++), new XAttribute("time", frame * step));
            if (orders.TryGetValue(frame, out var changed)) visible = changed;
            for (int i = 0; i < tracks.Count; i++)
                if (indices[i] + 1 < tracks[i].Length && tracks[i][indices[i] + 1].frame == frame) indices[i]++;
            for (int z = 0; z < visible.Length; z++)
            {
                var i = visible[z];
                key.Add(new XElement("object_ref", new XAttribute("id", i), new XAttribute("timeline", i),
                    new XAttribute("key", indices[i]), new XAttribute("z_index", visible.Length - 1 - z)));
            }
            main.Add(key);
        }
        return animation;
    }

    public static Draft? Read(string path, Action<string>? validateImage = null)
    {
        using var reader = XmlReader.Create(path, new XmlReaderSettings { XmlResolver = null });
        reader.MoveToContent();
        if (reader.Name != "spriter_data" || reader.GetAttribute("generator") != Generator) return null;
        var root = XElement.Load(reader);
        var entity = root.Element("entity");
        if (entity == null || root.Elements("entity").Count() != 1) return null;
        var clips = new List<Draft>();
        var used = new HashSet<int>();
        var files = root.Element("folder")?.Elements("file").ToArray() ?? [];
        var images = new Dictionary<string, string>(StringComparer.Ordinal);
        string ImageData(XElement file)
        {
            var name = (string)file.Attribute("name")!;
            var png = ScmlSpriteIndex.ResolvePath(Path.GetDirectoryName(path)!, name)
                ?? throw new InvalidDataException($"图片缺失：{name}");
            if (images.TryGetValue(png, out var cached)) return cached;
            validateImage?.Invoke(png);
            return images[png] = Prefix + Convert.ToBase64String(File.ReadAllBytes(png));
        }
        foreach (var animation in entity.Elements("animation"))
        {
            if (animation.Attribute("studio_fps") == null || (int?)animation.Attribute("interval") is not > 0) return null;
            var step = (int)animation.Attribute("interval")!;
            var layers = new List<Layer>();
            var timelines = animation.Elements("timeline").ToArray();
            foreach (var timeline in timelines)
            {
                var id = layers.Count;
                var fileId = (int?)timeline.Element("key")?.Element("object")?.Attribute("file");
                var file = files.FirstOrDefault(f => (int?)f.Attribute("id") == fileId);
                if (fileId == null || file == null || (int?)timeline.Attribute("id") != id || timeline.Elements("key").Any(k =>
                    (int?)k.Element("object")?.Attribute("file") != fileId)) return null;
                used.Add(fileId.Value);
                var last = timeline.Elements("key").Last();
                var keys = timeline.Elements("key").Skip((bool?)timeline.Attribute("studio_initial") == true ? 1 : 0).Select(k =>
                {
                    var obj = k.Element("object")!;
                    // Legacy Studio projects also use instant on the final key solely to hold it.
                    var interpolation = k == last ? (string?)k.Attribute("studio_interpolation") ?? "linear" :
                        (string?)k.Attribute("curve_type") switch
                        {
                            "instant" => "instant",
                            "cubic" when (double?)k.Attribute("c1") == 0 && (double?)k.Attribute("c2") == 1 => "smooth",
                            _ => "linear"
                        };
                    return new Key((int)k.Attribute("time")! / step, (double)obj.Attribute("x")!, -(double)obj.Attribute("y")!,
                        -(double)obj.Attribute("angle")!, Math.Abs((double)obj.Attribute("scale_x")!) * 100, (double)obj.Attribute("a")! * 100,
                        interpolation);
                }).ToArray();
                string? parent = null;
                if ((int?)timeline.Attribute("studio_parent") is int parentId)
                {
                    if (parentId < 0 || parentId >= timelines.Length) throw new InvalidDataException("父图层编号无效。");
                    parent = (string?)timelines[parentId].Attribute("name") ?? throw new InvalidDataException("缺少父图层名称。");
                }
                if ((string?)timeline.Attribute("studio_keys") is string authored)
                {
                    try { keys = JsonSerializer.Deserialize<Key[]>(authored) ?? throw new InvalidDataException("缺少局部关键帧。"); }
                    catch (JsonException e) { throw new InvalidDataException("局部关键帧格式错误。", e); }
                    if (keys.Any(k => k == null)) throw new InvalidDataException("局部关键帧无效。");
                }
                layers.Add(new((string)timeline.Attribute("name")!, ImageData(file), keys,
                    (bool?)timeline.Attribute("studio_hidden") == true, parent,
                    (double?)timeline.Attribute("studio_pivot_x") ?? 0, (double?)timeline.Attribute("studio_pivot_y") ?? 0,
                    (bool?)timeline.Attribute("studio_instance") == true ? (string?)file.Attribute("studio_name") : null,
                    (string?)timeline.Attribute("studio_actor"), (bool?)timeline.Attribute("studio_flip_x") == true,
                    Metadata<Anchor[]>((string?)timeline.Attribute("studio_anchors") ?? (string?)file.Attribute("studio_anchors")),
                    Metadata<TemplateTrack>((string?)timeline.Element("studio_track")),
                    (string?)timeline.Attribute("studio_parent_anchor"), (string?)timeline.Attribute("studio_mount_anchor")));
            }
            var order = new List<LayerOrder>();
            var previous = Enumerable.Range(0, layers.Count).ToArray();
            foreach (var key in animation.Element("mainline")?.Elements("key") ?? [])
            {
                var ids = key.Elements("object_ref").OrderByDescending(r => (int?)r.Attribute("z_index") ?? 0)
                    .Select(r => (int)r.Attribute("timeline")!).ToArray();
                if (previous.SequenceEqual(ids)) continue;
                order.Add(new(((int?)key.Attribute("time") ?? 0) / step, ids));
                previous = ids;
            }
            var draft = new Draft((string)entity.Attribute("name")!, (string)animation.Attribute("name")!,
                (double)animation.Attribute("studio_fps")!, (int)animation.Attribute("length")! / step, layers.ToArray(),
                looping: (bool?)animation.Attribute("looping") ?? true, order: order.Count == 0 ? null : order.ToArray(),
                actors: Metadata<Actor[]>((string?)animation.Element("studio_actors")));
            Validate(draft);
            clips.Add(draft);
        }
        if (clips.Count == 0) return null;
        var palette = files.Where(f => !used.Contains((int)f.Attribute("id")!)).Select(f =>
            new Layer((string?)f.Attribute("studio_name") ?? Path.GetFileNameWithoutExtension((string)f.Attribute("name")!), ImageData(f), [], false,
                pivotX: (double?)f.Attribute("studio_pivot_x") ?? 0, pivotY: (double?)f.Attribute("studio_pivot_y") ?? 0,
                anchors: Metadata<Anchor[]>((string?)f.Attribute("studio_anchors"))));
        return clips[0] with { additional = clips.Skip(1).ToArray(), palette = palette.ToArray() };
    }

    private static T? Metadata<T>(string? text) where T : class
    {
        if (text == null) return null;
        try { return JsonSerializer.Deserialize<T>(text) ?? throw new InvalidDataException("缺少角色数据。"); }
        catch (JsonException error) { throw new InvalidDataException("角色或挂点数据无效。", error); }
    }
}
