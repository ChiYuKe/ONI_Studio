using System.Drawing.Imaging;
using KAnimGui.Core.Kanim;
using KAnimGui.Core.Preview;
using KanimLib;
using static ONIStudio.EditorScml;

namespace ONIStudio;

internal static class AnimationTemplates
{
    private static readonly string Root = Path.Combine(AppContext.BaseDirectory, "TemplateAssets");

    private record Motion(string Id, string Source, string Bank, string Label, string ProjectName, int Frames, double Fps);
    public static readonly Dictionary<string,string[]> Defaults = new() {
        ["复制人基础模板"]=["anim_idles_default|idle_default","anim_loco_walk|floor_floor_1_0_loop","anim_loco_new|floor_floor_1_0_loop","anim_interacts_electricianworkdesk|working_loop"],
        ["动物模板"]=["idle","walk","eat","sleep"], ["建筑模板"]=["working_loop","off","working_pre","working_pst"],
        ["物品模板"]=["hatching_pre","hatching_pst","object","ui"]
    };
    private static readonly Lazy<Dictionary<string, Motion[]>> Catalog = new(() => Templates.Keys.ToDictionary(t => t, Discover));
    public static Dictionary<string,string[]> Menu => Catalog.Value.ToDictionary(p => p.Key, p => p.Value.Select(m => m.Id).ToArray());
    // Different templates can reuse a bank name with different timings.
    public static object Details => Catalog.Value.ToDictionary(p => p.Key, p =>
        p.Value.ToDictionary(m => m.Id, m => new { frames = m.Frames, fps = m.Fps }));
    public static Dictionary<string,string> Labels
    {
        get {
            var labels=Catalog.Value.Values.SelectMany(x=>x).GroupBy(m=>m.Id,StringComparer.Ordinal).ToDictionary(g=>g.Key,g=>g.First().Label,StringComparer.Ordinal);
            labels["anim_idles_default|idle_default"]="待机";
            labels["anim_loco_walk|floor_floor_1_0_loop"]="行走";
            labels["anim_loco_new|floor_floor_1_0_loop"]="奔跑";
            labels["anim_interacts_electricianworkdesk|working_loop"]="工作";
            return labels;
        }
    }

    private static KAnim ReadSource(string file)
    {
        using var data = File.OpenRead(Path.Combine(Root, file + "_anim.bytes"));
        return KAnimBinaryCodec.ReadAnim(data);
    }

    private static Motion[] Discover(string template)
    {
        if (template != "复制人基础模板") {
            string source = template switch { "动物模板"=>"hatch", "建筑模板"=>"batterysm", "物品模板"=>"egg_hatch", _=>throw new InvalidDataException("未知工程模板。") };
            var list = ReadSource(source).Banks.Where(b=>b.Frames.Count>0).Select(b=>{
                var id=(source,b.Name) switch {
                    ("hatch","idle_loop")=>"idle",("hatch","floor_floor_1_0_loop")=>"walk",("hatch","eat_loop")=>"eat",("hatch","dormant")=>"sleep",
                    ("egg_hatch","idle")=>"object",_=>b.Name
                };
                return new Motion(id,source,b.Name,b.Name,id,b.Frames.Count,b.Rate);
            }).ToArray();
            var defaults = Defaults[template];
            return defaults.Select(id=>list.Single(m=>m.Id==id)).Concat(list.Where(m=>!defaults.Contains(m.Id))).ToArray();
        }
        var sources = Directory.EnumerateFiles(Root,"anim_*_anim.bytes").Select(Path.GetFileNameWithoutExtension)
            .Select(n=>n![..^5]).Where(IsDuplicantMotion)
            .OrderBy(source=>MotionGroup(source)).ThenBy(source=>source,StringComparer.Ordinal).ToArray();
        var motions = new List<Motion>();
        var referenceBuilds=new List<KBuild>();
        foreach(var id in new[]{"body_comp_default","top_standard_yellow","gloves_basic_gold","pants_basic_black","shoes_basic_black"}) {
            using var input=File.OpenRead(Path.Combine(Root,id+"_build.bytes"));
            referenceBuilds.Add(KAnimBinaryCodec.ReadBuild(input));
        }
        foreach (var file in sources)
        {
            var anim=ReadSource(file);
            var builds=new List<KBuild>(referenceBuilds);
            if(File.Exists(Path.Combine(Root,file+"_build.bytes"))) {
                using var input=File.OpenRead(Path.Combine(Root,file+"_build.bytes"));
                builds.Add(KAnimBinaryCodec.ReadBuild(input));
            }
            foreach (var bank in anim.Banks.Where(b => b.Frames.Count > 0 && b.Frames.Any(f=>f.Elements.Any(e=>builds.Any(build=>KAnimBuildResolver.ResolveFrame(build,e)!=null)))))
        {
            var id = file+"|"+bank.Name;
            var label = $"{file.Replace("anim_", "")} · {bank.Name}";
            var projectName = $"{file.Replace("anim_", "")}__{bank.Name}";
            if (projectName.Length>80) projectName=projectName[..80];
            motions.Add(new(id, file, bank.Name, label, projectName, bank.Frames.Count, bank.Rate));
        }
        }
        var defaultSources=Defaults[template];
        return defaultSources.Select(id=>motions.Single(m=>m.Id==id)).Concat(motions.Where(m=>!defaultSources.Contains(m.Id))).ToArray();
    }

    private static bool IsDuplicantMotion(string source) => source.StartsWith("anim_") &&
        !source.StartsWith("anim_bionic_") && !source.StartsWith("anim_fog") && !source.StartsWith("anim_lights") &&
        !source.StartsWith("anim_machine") && !source.StartsWith("anim_mist") && !source.StartsWith("anim_starfield") &&
        source is not ("anim_waterfall" or "anim_00_stress");
    private static int MotionGroup(string source) => source.StartsWith("anim_idles_")||source.StartsWith("anim_idle_")?0:
        source.StartsWith("anim_loco_")?1:source.StartsWith("anim_interacts_")?2:3;

    private sealed class ActorData
    {
        public readonly HashSet<string> Missing = new(StringComparer.Ordinal);
        public readonly List<TemplateMarker> Markers = [];
    }

    internal static (Draft Clip, string[] Missing, TemplateMarker[] Markers) ActorSource(string template, string motion)
    {
        if (!Catalog.Value.TryGetValue(template, out var motions)) throw new InvalidDataException("未知工程模板。");
        var selected = motions.FirstOrDefault(m => m.Id == motion) ?? motions.FirstOrDefault(m => m.ProjectName == motion)
            ?? throw new InvalidDataException("模板中没有所选动作。");
        var actor = new ActorData();
        var clip = CreateDraft(template, template, [selected.Id], actor);
        return (clip, actor.Missing.Order(StringComparer.Ordinal).ToArray(), actor.Markers.ToArray());
    }

    public static Draft Create(string name, string template, string[]? selection = null) =>
        CreateDraft(name, template, selection, null);

    private static Draft CreateDraft(string name, string template, string[]? selection, ActorData? actor)
    {
        string[] files = template switch {
            "复制人基础模板" => ["body_comp_default", "top_standard_yellow", "gloves_basic_gold", "pants_basic_black", "shoes_basic_black"],
            "动物模板" => ["hatch_build", "hatch"],
            "建筑模板" => ["batterysm"],
            "物品模板" => ["egg_hatch"],
            _ => throw new InvalidDataException("未知工程模板。")
        };
        var selected = (selection ?? Defaults[template]).ToHashSet(StringComparer.Ordinal);
        var motions = Catalog.Value[template];
        if (selected.Except(motions.Select(m => m.Id)).Any()) throw new InvalidDataException("模板中没有所选动作。");
        var sheets = new List<(KBuild Build, Bitmap Image)>();
        var loadedSheets=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        try
        {
            foreach (var id in files)
            {
                using var data = File.OpenRead(Path.Combine(Root, id + "_build.bytes"));
                sheets.Add((KAnimBinaryCodec.ReadBuild(data), new Bitmap(Path.Combine(Root, id + "_0.png"))));
                loadedSheets.Add(id);
            }
            var sources = new Dictionary<string, KAnim>();
            var images = new Dictionary<string, string>();
            var clips = motions.Where(m => selected.Contains(m.Id)).Select(m => {
                var file = m.Source; var bankName=m.Bank;
                if (!sources.TryGetValue(file, out var source)) sources[file] = source = ReadSource(file);
                var bank = source.Banks.FirstOrDefault(b => b.Name == bankName) ?? throw new InvalidDataException("缺少动画：" + bankName);
                if (template=="复制人基础模板" && File.Exists(Path.Combine(Root,file+"_build.bytes")) && File.Exists(Path.Combine(Root,file+"_0.png")) && loadedSheets.Add(file)) {
                    using var data=File.OpenRead(Path.Combine(Root,file+"_build.bytes"));
                    sheets.Add((KAnimBinaryCodec.ReadBuild(data),new Bitmap(Path.Combine(Root,file+"_0.png"))));
                }
                return ConvertClip(name, m.ProjectName, bank, sheets, images, actor);
            }).ToArray();
            if (images.Count > 4096) throw new InvalidDataException("所选动作超过 4096 张素材，请减少动作数量。");
            if (selected.Count == 0) {
                foreach (var (build,image) in sheets) {
                    var key=build.Name+"_纹理图集";
                    using var png=new MemoryStream(); image.Save(png,ImageFormat.Png);
                    images[key]="data:image/png;base64,"+Convert.ToBase64String(png.ToArray());
                }
                return Blank(name) with { animation = "空白", palette = images.Select(p => new Layer(p.Key, p.Value, [], false)).ToArray() };
            }
            return clips[0] with { additional = clips[1..] };
        }
        finally { foreach (var sheet in sheets) sheet.Image.Dispose(); }
    }

    private static double[] Matrix(KAnimElement e) => [e.M00, e.M01, e.M02, e.M10, e.M11, e.M12];

    private sealed class SourceTrack(string symbol, string build, int sourceFrame, Rectangle box, KFrame sprite, bool flip, int frames)
    {
        public readonly int[] DrawOrder = Enumerable.Repeat(-1, frames).ToArray();
        public readonly List<double[]> Matrices = [];

        public TemplateTrack Finish(string asset, Key[] keys) => new(asset, symbol, build, sourceFrame,
            [box.X, box.Y, box.Width, box.Height], [.. keys], DrawOrder, Matrices.ToArray(), flippedY: flip,
            pivot: [sprite.PivotX, sprite.PivotY, sprite.PivotWidth, sprite.PivotHeight]);
    }

    private static Draft ConvertClip(string name, string clip, KAnimBank bank, List<(KBuild Build, Bitmap Image)> sheets,
        Dictionary<string,string> images, ActorData? actor)
    {
        var tracks = new Dictionary<string, (int Id, string Asset, List<Key> Keys, SourceTrack? Source)>();
        var order = new List<LayerOrder>();
        for (int i = 0; i < bank.Frames.Count; i++)
        {
            var visible = new List<int>();
            var counts = new Dictionary<string,int>();
            foreach (var e in bank.Frames[i].Elements)
            {
                // Clothing overrides the base body. A resolved sprite may still be intentionally hidden.
                bool resolved = false;
                string? sourceSymbol = actor == null ? null : bank.Parent.SymbolNames.GetValueOrDefault(e.SymbolHash);
                for (int j = sheets.Count - 1; j >= 0; j--)
                {
                    var (build, image) = sheets[j];
                    if (actor != null) sourceSymbol ??= build.GetSymbolName(e.SymbolHash);
                    if (KAnimBuildResolver.ResolveFrame(build, e) is not { } sprite) continue;
                    resolved = true;
                    var symbol = build.GetSymbolName(e.SymbolHash) ?? sourceSymbol ?? e.SymbolHash.ToString();
                    if (symbol.StartsWith("snapto_") && symbol is not ("snapto_eyes" or "snapto_mouth" or "snapto_hair" or "snapto_headshape")) break;
                    if (symbol is "necklace" or "skirt" or "tag") break;
                    var box = sprite.GetTextureRectangle(image.Width, image.Height);
                    if (box.Width <= 0 || box.Height <= 0 || e.Alpha <= 0) break;
                    var m = PreviewGeometry.CreateExplorerElementTransform(sprite.PivotX, sprite.PivotY, e.M00, e.M10, e.M01, e.M11, e.M02, e.M12);
                    var flip = m.M11 * m.M22 < m.M12 * m.M21;
                    var asset = $"{symbol}_{sprite.Index}" + (flip ? "_flip" : "");
                    if (!images.ContainsKey(asset))
                    {
                        using var part = image.Clone(box, PixelFormat.Format32bppArgb);
                        if (flip) part.RotateFlip(RotateFlipType.RotateNoneFlipY);
                        using var png = new MemoryStream();
                        part.Save(png, ImageFormat.Png);
                        images[asset] = "data:image/png;base64," + Convert.ToBase64String(png.ToArray());
                    }
                    // Studio has one uniform scale per layer; match the mean axis length.
                    var sx = Math.Sqrt(m.M11 * m.M11 + m.M12 * m.M12) * sprite.PivotWidth / box.Width;
                    var sy = Math.Sqrt(m.M21 * m.M21 + m.M22 * m.M22) * sprite.PivotHeight / box.Height;
                    if (sx + sy < .001) break;
                    // Several source frames may share one duration-based sprite, but not one sourceFrame field.
                    var instance = actor != null && e.FrameNumber != sprite.Index ? $"{asset}_frame{e.FrameNumber}" : asset;
                    var occurrence = counts.GetValueOrDefault(instance);
                    counts[instance] = occurrence + 1;
                    var layer = occurrence == 0 ? instance : $"{instance}_copy{occurrence}";
                    if (!tracks.TryGetValue(layer, out var track))
                    {
                        var source = actor == null ? null : new SourceTrack(symbol, build.Name, e.FrameNumber, box, sprite, flip, bank.Frames.Count);
                        tracks[layer] = track = (tracks.Count, asset, [], source);
                    }
                    if (track.Source is { } original)
                    {
                        original.DrawOrder[i] = visible.Count;
                        original.Matrices.Add(Matrix(e));
                    }
                    visible.Add(track.Id);
                    track.Keys.Add(new(i, m.OffsetX / 2, m.OffsetY / 2, Math.Atan2(m.M12, m.M11) * 180 / Math.PI,
                        (sx + sy) * 50, Math.Clamp((double)e.Alpha, 0, 1) * 100, "instant"));
                    break;
                }
                if (actor != null)
                {
                    // Attachments use the raw origin, not the pivot-adjusted centre of any visible PNG.
                    if (sourceSymbol?.StartsWith("snapto_", StringComparison.Ordinal) == true)
                        actor.Markers.Add(new(sourceSymbol, i, e.FrameNumber, Matrix(e), e.M02 / 2d, e.M12 / 2d));
                    else if (!resolved) actor.Missing.Add(sourceSymbol ?? e.SymbolHash.ToString());
                }
            }
            if (order.Count == 0 || !visible.SequenceEqual(order[^1].ids)) order.Add(new(i, visible.ToArray()));
        }
        if (tracks.Count == 0) throw new InvalidDataException("动画未匹配到贴图：" + bank.Name);
        var layers = tracks.Select(t => {
            var keys = t.Value.Keys.ToArray();
            return new Layer(t.Key, images[t.Value.Asset], keys, false, asset: t.Key == t.Value.Asset ? null : t.Value.Asset,
                templateTrack: t.Value.Source?.Finish(t.Value.Asset, keys));
        }).ToArray();
        return new(name, clip, bank.Rate, bank.Frames.Count, layers, looping: !clip.EndsWith("_pre") && !clip.EndsWith("_pst"), order: order.ToArray());
    }
}
