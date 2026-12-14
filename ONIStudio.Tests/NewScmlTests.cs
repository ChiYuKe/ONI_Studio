using System.Drawing;
using System.Drawing.Imaging;
using System.Text.Json;
using System.Xml.Linq;
using KAnimGui.KAnimCore;
using ONIStudio;
using Xunit;

public sealed class NewScmlTests : IDisposable
{
    private readonly DirectoryInfo root = Directory.CreateTempSubdirectory("studio-create-");
    private readonly StudioStorage storage;
    private readonly EditorScml.Draft empty = new("测试工程", "idle", 24, 48, []);

    public NewScmlTests()
    {
        storage = new StudioStorage(root.FullName);
        storage.Initialize();
    }
    public void Dispose() => root.Delete(true);

    [Theory]
    [InlineData("动物模板", "idle,walk,eat,sleep")]
    [InlineData("建筑模板", "working_loop,off,working_pre,working_pst")]
    [InlineData("物品模板", "hatching_pre,hatching_pst,object,ui")]
    public void TemplateClipsRoundTrip(string template, string expected)
    {
        var path = EditorScml.Save(storage, AnimationTemplates.Create("新工程", template));
        var loaded = EditorScml.Read(path)!;
        EditorScml.Draft[] clips = [loaded, .. loaded.additional!];
        Assert.Equal(expected.Split(','), clips.Select(c => c.animation));
        Assert.All(clips, c => {
            Assert.Equal(!c.animation.EndsWith("_pre") && !c.animation.EndsWith("_pst"), c.looping);
            Assert.NotEmpty(c.layers);
            Assert.All(c.layers, l => { Assert.NotEmpty(l.keys); Assert.StartsWith("data:image/png;base64,", l.png); });
        });
        Assert.True(clips.SelectMany(c => c.layers).Select(l => l.png).Distinct().Count() <= 256);
        Assert.NotEqual(AnimationFrameRenderer.Render(loaded, 0, 256), AnimationFrameRenderer.Render(loaded, loaded.frames / 2, 256));
    }

    [Fact]
    public void TemplateSelectionPreservesOnlyRequestedMotions()
    {
        var walk="anim_loco_walk|floor_floor_1_0_loop";
        var fall="anim_loco_new|fall_loop";
        var draft = AnimationTemplates.Create("测试", "复制人基础模板", [walk, fall]);
        var loaded = EditorScml.Read(EditorScml.Save(storage, draft))!;
        Assert.Contains("floor_floor_1_0_loop", loaded.animation);
        Assert.Contains("fall_loop", Assert.Single(loaded.additional!).animation);
        Assert.Throws<InvalidDataException>(() => AnimationTemplates.Create("测试", "动物模板", ["missing"]));
    }

    [Theory]
    [InlineData("复制人基础模板")]
    [InlineData("动物模板")]
    [InlineData("建筑模板")]
    [InlineData("物品模板")]
    public void AllMotionsAndTexturesOnlyRoundTrip(string template)
    {
        var ids = AnimationTemplates.Menu[template];
        Assert.True(ids.Length > 4);
        Assert.Equal(ids.Length, ids.Distinct().Count());
        var selection=ids;
        var all = EditorScml.Read(EditorScml.Save(storage, AnimationTemplates.Create("全部", template, selection)))!;
        Assert.Equal(selection.Length, 1 + all.additional!.Length);
        var blank = EditorScml.Read(EditorScml.Save(storage, AnimationTemplates.Create("素材", template, [])))!;
        Assert.Empty(blank.layers);
        Assert.Empty(blank.additional!);
        Assert.NotEmpty(blank.palette!);
        Assert.All(blank.palette!, l => Assert.Empty(l.keys));
    }

    [Fact]
    public void TemplateTimingsMatchIndividualPreviewDrafts()
    {
        var details = JsonSerializer.SerializeToElement(AnimationTemplates.Details);
        foreach (var (template, ids) in AnimationTemplates.Defaults)
        {
            var timings = details.GetProperty(template);
            Assert.Equal(AnimationTemplates.Menu[template].Length, timings.EnumerateObject().Count());
            foreach (var id in ids)
            {
                var draft = AnimationTemplates.Create("预览", template, [id]);
                var timing = timings.GetProperty(id);
                Assert.Equal(draft.frames, timing.GetProperty("frames").GetInt32());
                Assert.Equal(draft.fps, timing.GetProperty("fps").GetDouble());
                Assert.False(timing.TryGetProperty("preview", out _));
                Assert.NotEmpty(draft.layers);
                Assert.Empty(draft.additional!);
            }
        }
    }

    [Fact]
    public void DuplicantTemplateListsHundredsOfNamedBanks()
    {
        var menu=AnimationTemplates.Menu["复制人基础模板"];
        Assert.True(menu.Length>500, $"Expected a broad dupe action catalog, got {menu.Length}");
        Assert.Equal(menu.Length,menu.Distinct().Count());
        Assert.All(menu,id=>Assert.False(string.IsNullOrWhiteSpace(AnimationTemplates.Labels.GetValueOrDefault(id))));
        Assert.Contains("anim_interacts_electricianworkdesk|working_loop",AnimationTemplates.Defaults["复制人基础模板"]);
    }

    [Fact]
    public void LayerOrderAndDelayedInstancesRoundTripThroughMainline()
    {
        using var bitmap = new Bitmap(3, 2);
        using var stream = new MemoryStream();
        bitmap.Save(stream, ImageFormat.Png);
        var png = "data:image/png;base64," + Convert.ToBase64String(stream.ToArray());
        var clip = empty with {
            layers = [new("level", png, [], false), new("level_1", png, [], false, asset: "level")],
            order = [new(0, []), new(1, [0]), new(2, [1,0]), new(4, [0,1])]
        };
        var path = EditorScml.Save(storage, clip);
        var xml = XElement.Load(path);
        Assert.Single(xml.Descendants("file"));
        var keys = xml.Descendants("mainline").Single().Elements("key").ToArray();
        Assert.Equal(new[] {0,1,2,2}, keys.Select(k => k.Elements("object_ref").Count()));
        var loaded = EditorScml.Read(path)!;
        Assert.Equal("level", loaded.layers[1].asset);
        Assert.Equal(clip.order.Select(o => (o.frame, string.Join(',',o.ids))), loaded.order!.Select(o => (o.frame, string.Join(',',o.ids))));
        Assert.Throws<InvalidDataException>(() => EditorScml.Validate(clip with { order = [new(1,[0,0])] }));
    }

    [Fact]
    public void LiveRenameUpdatesAllTimelinesAndPaletteWithoutSavingOtherChanges()
    {
        using var bitmap = new Bitmap(3, 2);
        using var stream = new MemoryStream();
        bitmap.Save(stream, ImageFormat.Png);
        var data = "data:image/png;base64," + Convert.ToBase64String(stream.ToArray());
        var clip = empty with { layers = [new("body", data, [new(1,2,3,0,100,100)], true)] };
        var path = EditorScml.Save(storage, clip with {
            additional = [clip with { animation = "walk" }], palette = [new("unused",data,[],false)]
        });
        var file = new EditorScml.WorkspaceFile(path);
        var dir = Path.GetDirectoryName(path)!;
        file.RenameSprite(storage, new(file.Id,"body","head",data));
        file.RenameSprite(storage, new(file.Id,"unused","spare",data));
        Assert.False(File.Exists(Path.Combine(dir,"body.png")));
        Assert.False(File.Exists(Path.Combine(dir,"unused.png")));
        Assert.Equal(stream.ToArray(), File.ReadAllBytes(Path.Combine(dir,"head.png")));
        var reopened = EditorScml.Read(path)!;
        Assert.Equal("head", reopened.layers[0].name);
        Assert.Equal("head", reopened.additional![0].layers[0].name);
        Assert.True(reopened.layers[0].hidden);
        Assert.Equal(2, reopened.layers[0].keys[0].x);
        Assert.Equal("spare", reopened.palette![0].name);
        file.Update(storage, reopened with { workspaceId = file.Id });
        Assert.Equal(2, Directory.GetFiles(dir,"*.png").Length);
    }

    [Fact]
    public void LiveRenameProtectsSharedImagesAndRollsBackIfScmlIsLocked()
    {
        using var bitmap = new Bitmap(3, 2);
        using var stream = new MemoryStream();
        bitmap.Save(stream, ImageFormat.Png);
        var data = "data:image/png;base64," + Convert.ToBase64String(stream.ToArray());
        var path = EditorScml.Save(storage, empty with { palette = [new("body",data,[],false)] });
        var before = File.ReadAllBytes(path);
        var file = new EditorScml.WorkspaceFile(path);
        var dir = Path.GetDirectoryName(path)!;
        var other = Path.Combine(dir,"other.scml");
        var original = Path.Combine(dir,"body.png");
        var target = Path.Combine(dir,"new.png");
        void Rename() => file.RenameSprite(storage,new(file.Id,"body","new",data));
        File.Copy(path,other);
        Assert.Throws<IOException>(Rename);
        File.Delete(other);
        File.WriteAllText(target,"keep");
        Assert.Throws<IOException>(Rename);
        Assert.Equal("keep",File.ReadAllText(target));
        File.Delete(target);
        using (File.OpenRead(original)) Assert.Throws<IOException>(Rename);
        using (File.OpenRead(path)) Assert.Throws<IOException>(Rename);
        Assert.Equal(before,File.ReadAllBytes(path));
        Assert.True(File.Exists(original));
        Assert.False(File.Exists(target));
        Rename();
        Assert.True(File.Exists(target));
    }

    [Fact]
    public void BlankProjectReopensWithExactTimingWithoutDummyLayers()
    {
        var path = EditorScml.Save(storage, empty);
        Assert.Equal(Path.Combine(storage.Scml, empty.name, empty.name + ".scml"), path);
        using var doc = JsonDocument.Parse(AnimationReader.ReadScml(path));
        var draft = doc.RootElement.GetProperty("scmlDraft").Deserialize<EditorScml.Draft>()!;
        Assert.Equal(empty.name, draft.name);
        Assert.Equal(empty.animation, draft.animation);
        Assert.Equal(48, draft.frames);
        Assert.Equal(24, draft.fps);
        Assert.Empty(draft.layers);
        var second = EditorScml.Save(storage, empty with { frames = 1 });
        Assert.NotEqual(path, second);
        Assert.Equal(48, EditorScml.Read(path)!.frames);
        Assert.Equal(1, EditorScml.Read(second)!.frames);
    }

    [Fact]
    public void NewProjectRoundTripsThroughEditorAndKanimSampler()
    {
        using var bitmap = new Bitmap(4, 6);
        bitmap.SetPixel(1, 2, Color.Red);
        using var stream = new MemoryStream();
        bitmap.Save(stream, ImageFormat.Png);
        var png = "data:image/png;base64," + Convert.ToBase64String(stream.ToArray());
        var project = empty with { fps = 25, frames = 8, animation = "idle & turn", layers = [
            new("body & head", png, [new(0,0,0,0,100,100),new(4,20,10,90,150,50)], false),
            new("shadow", png, [], true)
        ] };
        var path = EditorScml.Save(storage, project);
        var xml = XElement.Load(path);
        Assert.Equal(2, xml.Element("folder")!.Elements("file").Count());
        var saved = EditorScml.Read(path)!;
        Assert.Equal(project.animation, saved.animation);
        Assert.Equal(project.layers[0].keys, saved.layers[0].keys);
        Assert.Equal(png, saved.layers[0].png);
        Assert.True(saved.layers[1].hidden);
        Assert.Empty(saved.layers[1].keys);
        ScmlToKanimExporter.Read(path, true, true, (build, anim, atlas) =>
        {
            var bank = Assert.Single(anim.Banks);
            Assert.Equal(8, bank.Frames.Count);
            Assert.Equal(2, bank.Frames[0].Elements.Count);
            Assert.Equal(20f, bank.Frames[2].Elements[0].M02);
            Assert.Equal(10f, bank.Frames[2].Elements[0].M12);
            Assert.Equal(0.75f, bank.Frames[2].Elements[0].Alpha);
            Assert.Equal(40f, bank.Frames[7].Elements[0].M02);
            Assert.Equal(1.5f, bank.Frames[4].Elements[0].M10, 4);
            return true;
        });
    }

    [Theory]
    [InlineData("../bad")]
    [InlineData("CON")]
    [InlineData("bad.")]
    [InlineData("")]
    public void InvalidNamesCannotCreateOutput(string name)
    {
        Assert.Throws<InvalidDataException>(() => EditorScml.Save(storage, empty with { name = name }));
        Assert.Empty(Directory.GetFileSystemEntries(storage.Scml));
    }

    [Fact]
    public void BadImageDoesNotLeavePartialProject()
    {
        Assert.Throws<InvalidDataException>(() => EditorScml.Save(storage, empty with { layers = [new("bad", "", [], false)] }));
        Assert.Empty(Directory.GetFileSystemEntries(storage.Scml));
    }

    [Fact]
    public void FolderAssetsAndMultipleAnimationsSurviveSave()
    {
        var directory = root.CreateSubdirectory("hero");
        var parts = directory.CreateSubdirectory("parts");
        using var bitmap = new Bitmap(4, 4);
        bitmap.Save(Path.Combine(parts.FullName, "arm.png"), ImageFormat.Png);
        bitmap.Save(Path.Combine(directory.FullName, "arm.png"), ImageFormat.Png);
        var draft = EditorScml.FromFolder(directory.FullName);
        Assert.Empty(draft.layers);
        Assert.Equal(2, draft.palette!.Length);
        var arm = draft.palette!.Single(l => l.name == "parts/arm");
        var walk = empty with { animation = "walk", layers = [arm] };
        var path = EditorScml.Save(storage, draft with { additional = [walk, walk with { animation = "run" }] });
        var loaded = EditorScml.Read(path)!;
        Assert.Empty(loaded.layers);
        Assert.Equal("arm", Assert.Single(loaded.palette!).name);
        Assert.Equal(2, loaded.additional!.Length);
        Assert.Equal("parts/arm", Assert.Single(loaded.additional[1].layers).name);
        Assert.Equal(2, XElement.Load(path).Descendants("file").Count());
    }

    [Fact]
    public void RenamingAndReopeningKeepTheExactOriginalFile()
    {
        var original = EditorScml.Save(storage, empty);
        var other = EditorScml.Save(storage, empty with { name = "测试1" });
        var file = new EditorScml.WorkspaceFile(original);
        var renamed = empty with { name = "测试1", frames = 36, workspaceId = file.Id };
        Assert.Equal(original, file.Update(storage, renamed));
        Assert.Equal(original, file.Update(storage, renamed with { frames = 72 }));
        Assert.True(EditorScml.IsWorkspaceProject(storage, original));
        var reopened = EditorScml.Read(original)!;
        Assert.Equal("测试1", reopened.name);
        Assert.Equal(72, reopened.frames);
        var second = new EditorScml.WorkspaceFile(original);
        Assert.Throws<IOException>(() => second.Update(storage, renamed));
        Assert.Throws<IOException>(() => second.Update(storage, reopened));
        Assert.Equal(original, second.Update(storage, reopened with { workspaceId = second.Id, frames = 15 }));
        Assert.Equal(15, EditorScml.Read(original)!.frames);
        Assert.Equal(48, EditorScml.Read(other)!.frames);
        Assert.Equal(2, Directory.GetDirectories(storage.Scml).Length);
        Assert.Equal(2, Directory.GetFiles(storage.Scml, "*.scml", SearchOption.AllDirectories).Length);
    }

    [Fact]
    public void ImportAllocatesOnlyOneDestinationEvenAfterRename()
    {
        var file = EditorScml.WorkspaceFile.ForImport();
        var draft = empty with { workspaceId = file.Id };
        var path = file.Update(storage, draft);
        Assert.Equal(path, file.Update(storage, draft with { name = "改名" }));
        Assert.Equal("改名", EditorScml.Read(path)!.name);
        Assert.Single(Directory.GetDirectories(storage.Scml));
    }

    [Fact]
    public void WorkspaceCreationAndUpdatesStayInOneFolder()
    {
        var draft = EditorScml.Blank("小屋");
        var path = EditorScml.Save(storage, draft);
        Assert.Equal(Path.Combine(storage.Root, "Output", "SCML", "小屋", "小屋.scml"), path);
        Assert.True(File.Exists(path));
        var file = new EditorScml.WorkspaceFile(path);
        var png = Path.Combine(Path.GetDirectoryName(path)!, "body.png");
        File.WriteAllText(png, "keep");
        using var bitmap = new Bitmap(3, 2);
        using var stream = new MemoryStream();
        bitmap.Save(stream, ImageFormat.Png);
        var data = "data:image/png;base64," + Convert.ToBase64String(stream.ToArray());
        draft = draft with { workspaceId = file.Id, layers = [new("body", data, [], false)] };
        Assert.Equal(path, file.Update(storage, draft));
        Assert.Equal(path, file.Update(storage, draft with { frames = 72 }));
        Assert.Single(Directory.GetDirectories(storage.Scml));
        Assert.Equal("keep", File.ReadAllText(png));
        Assert.Equal(72, EditorScml.Read(path)!.frames);
        Assert.Equal(data, Assert.Single(EditorScml.Read(path)!.layers).png);
        Assert.NotEqual(path, EditorScml.Save(storage, draft));
        File.AppendAllText(path, " ");
        Assert.Throws<IOException>(() => file.Update(storage, draft));
    }
}
