using System.Xml.Linq;
using KAnimGui.KAnimCore;
using KAnimGui.Mcp.Animation;
using ONIStudio;
using ModelContextProtocol;
using Xunit;
using static ONIStudio.EditorScml;

public sealed class ActorToolsTests : IDisposable
{
    private const string Template = "复制人基础模板";
    private const string Motion = "anim_idles_default|idle_default";
    private readonly DirectoryInfo folder = Directory.CreateTempSubdirectory("studio-actor-");
    private readonly AnimationSession session;
    private readonly ActorTools tools;

    public ActorToolsTests()
    {
        var storage = new StudioStorage(folder.FullName);
        storage.Initialize();
        session = new AnimationSession(storage);
        tools = new ActorTools(session);
    }

    public void Dispose() => folder.Delete(true);

    [Fact]
    public void DuplicantMatchesTemplateAcrossAllFramesAndMirrorsTwice()
    {
        var baseline = AnimationTemplates.Create("sample", Template, [Motion]);
        session.Start(new Draft("pair", "idle", baseline.fps, baseline.frames, []), false, false);
        var a = tools.Insert(Template, baseline.animation, "A", referenceFrame: 1);
        Assert.Contains(a.Layers, l => l.ReferencePose != null);
        Assert.NotEmpty(a.Markers);
        var first = session.Current.layers;
        var b = tools.Insert(Template, Motion, "B", mirrored: true, x: 24, mode: "editable");
        Assert.Equal(a.Layers.Length, b.Layers.Length);
        var pair = session.Current;
        Assert.Throws<McpException>(() => tools.Insert(Template, Motion, "B"));
        Assert.Same(pair, session.Current);
        tools.Transform("B", hidden: true);
        for (int f = 0; f < baseline.frames; f++)
            Assert.Equal(AnimationFrameRenderer.Render(baseline, f, 128), AnimationFrameRenderer.Render(session.Current, f, 128));
        tools.Transform("B", mirrored: false, hidden: false);
        tools.Transform("B", mirrored: true);
        Assert.Equal(AnimationFrameRenderer.Render(pair, 0, 256), AnimationFrameRenderer.Render(session.Current, 0, 256));
        var chosen = b.Layers.First(l => l.ReferencePose != null);
        var preserved = pair.layers.Single(l => l.name == chosen.Layer).keys[1];
        tools.Delta(chosen.Layer, 0, 0, dx: 5);
        tools.Delta(chosen.Layer, 0, 0, dx: 5);
        var changed = session.Current.layers.Single(l => l.name == chosen.Layer);
        Assert.Same(preserved, changed.keys[1]);
        Assert.Equal(chosen.ReferencePose!.x + 5, Sample(changed, 0).x, 8);
        var other = b.Layers.First(l => l.Sprite != chosen.Sprite);
        tools.Dress("B", [new(chosen.Layer, other.Sprite)]);
        for (int i = 0; i < first.Length; i++) Assert.Same(first[i], session.Current.layers[i]);
        var path = Save(session.Storage, session.Current);
        var xml = XDocument.Load(path);
        Assert.Contains(xml.Descendants("object"), o => (double)o.Attribute("scale_x")! < 0);
        var loaded = Read(path)!;
        Assert.Equal(2, loaded.actors!.Length);
        Assert.Equal(1, loaded.actors[0].referenceFrame);
        Assert.True(loaded.actors[1].mirrored);
        Assert.NotEmpty(loaded.actors[0].markers!);
        var restored = loaded.layers.Single(l => l.name == chosen.Layer);
        Assert.Equal(other.Sprite, restored.asset);
        Assert.Equal(chosen.Sprite, restored.templateTrack!.asset);
        Assert.Equal(changed.templateTrack!.matrices[0], restored.templateTrack.matrices[0]);
        Assert.Equal(AnimationFrameRenderer.Render(session.Current, 0, 256), AnimationFrameRenderer.Render(loaded, 0, 256));
        var file = new WorkspaceFile(path);
        var image = loaded.layers.First(l => l.asset == chosen.Sprite);
        file.RenameSprite(session.Storage, new(file.Id, chosen.Sprite, "renamed", image.png));
        var renamed = Read(path)!;
        Assert.Equal("renamed", renamed.layers.Single(l => l.name == chosen.Layer).templateTrack!.asset);
        session.Start(renamed, false, true);
        Assert.NotEmpty(new ReviewTools(session).Preview(frames: [0], overlayTemplate: true).PngBase64);
    }

    [Fact]
    public void BinaryReadbackPreservesMirroredMatricesAndFrameOrder()
    {
        session.Start(new Draft("pair", "duel", 25, 8, []), false, false);
        tools.Insert(Template, Motion, "A", x: -48);
        tools.Insert(Template, Motion, "B", mirrored: true, x: 48);
        var draft = session.Current;
        var baked = RigTools.Bake(draft);
        var path = Save(session.Storage, draft);
        var output = ScmlToKanimExporter.Export(path, Path.Combine(folder.FullName, "export"), true, true);
        var anim = KAnimBinaryFileCodec.ReadAnim(output.AnimPath);
        var bank = Assert.Single(anim.Banks);
        Assert.Equal(draft.frames, bank.Frames.Count);
        Assert.Equal(draft.fps, bank.Rate, 5);
        for (int f = 0; f < draft.frames; f++)
        {
            var ids = AnimationSession.Visible(draft, f);
            var parts = bank.Frames[f].Elements;
            Assert.Equal(ids.Length, parts.Count);
            for (int z = 0; z < ids.Length; z++)
            {
                var layer = baked.layers[ids[z]];
                var pose = Sample(layer, f);
                var part = parts[z];
                var (sin, cos) = Math.SinCos(pose.angle * Math.PI / 180);
                var s = pose.scale / 100;
                var sign = layer.flipX ? -1 : 1;
                Assert.InRange(Math.Abs(pose.x * 2 - part.M02), 0, .001);
                Assert.InRange(Math.Abs(pose.y * 2 - part.M12), 0, .001);
                Assert.InRange(Math.Abs(sign * s * cos - part.M00), 0, .0001);
                Assert.InRange(Math.Abs(sign * s * sin - part.M10), 0, .0001);
                Assert.InRange(Math.Abs(-s * sin - part.M01), 0, .0001);
                Assert.InRange(Math.Abs(s * cos - part.M11), 0, .0001);
                var asset = layer.asset!;
                var actual = anim.SymbolNames[part.SymbolHash];
                Assert.True(asset == actual + "_" + part.FrameNumber || (asset == actual && part.FrameNumber == 0),
                    $"Frame {f} slot {z}: {asset} vs {actual}_{part.FrameNumber}");
            }
        }
    }

    [Fact]
    public void DressingAlignsMountWithoutEditingKeysAndPreservesOriginalImageForOverlay()
    {
        var extra = Blank("pair") with { animation = "wave" };
        session.Start(Blank("pair") with { additional = [extra] }, false, false);
        var parts = tools.Insert(Template, Motion, "B", "wave", mirrored: true, x: 13, scale: 150).Layers;
        var head = parts.First(l => l.ReferencePose != null);
        var hair = parts.First(l => l.Sprite != head.Sprite);
        tools.Calibrate([new(head.Layer, [new("mount", 2, -3)]), new(hair.Layer, [new("mount", -8, 7)])], "wave");
        var draft = session.Current;
        var read = tools.Anchors([head.Layer, hair.Layer], "wave");
        Assert.Throws<McpException>(() => tools.Calibrate([new(head.Layer, [], read.Items[1].AssetId)], "wave"));
        Assert.Throws<McpException>(() => tools.Dress("B", [new(head.Layer, hair.Layer, "missing")], "wave"));
        Assert.Same(draft, session.Current);
        tools.Dress("B", [new(head.Layer, hair.Layer, "mount")], "wave");
        Assert.Empty(session.Current.layers);
        var before = draft.additional![0];
        var after = session.Current.additional![0];
        int i = Array.FindIndex(before.layers, l => l.name == head.Layer);
        Assert.Same(before.layers[i].keys, after.layers[i].keys);
        for (int f = 0; f < after.frames; f++)
        {
            var prev = RigTools.WorldPoint(RigTools.BakeFrame(before, f).layers[i], f, 2, -3);
            var next = RigTools.WorldPoint(RigTools.BakeFrame(after, f).layers[i], f, -8, 7);
            Assert.Equal(prev.X, next.X, 8);
            Assert.Equal(prev.Y, next.Y, 8);
        }
        var reopened = Read(Save(session.Storage, session.Current))!;
        session.Start(reopened, false, true);
        Assert.NotEmpty(new ReviewTools(session).Preview("wave", frames: [0], overlayTemplate: true).PngBase64);
        Assert.Equal(-8, tools.Anchors([head.Layer], "wave").Items[0].Anchors.Single().x);
    }

    [Fact]
    public void WristBindingAndKeepWorldSolveUnderReflectedActorRoot()
    {
        var clip = new Draft("demo", "idle", 25, 3, [
            new("arm", "png", [new(0, 5, 2, 0, 80, 100), new(2, 6, 7, 140, 130, 100)], false,
                actorId: "A", anchors: [new("wrist", 2, 9)]),
            new("hand", "png", [new(0, 0, 0, -60, 100, 100), new(2, 0, 0, 80, 120, 100)], false,
                actorId: "A", anchors: [new("mount", -5, 3)])
        ], actors: [new("A", "test", "idle", 3, 25, x: 12, scale: 175, mirrored: true)]);
        session.Start(clip, false, false);
        var rig = new RigTools(session);
        rig.SetParent("hand", "arm", parentAnchor: "wrist", mountAnchor: "mount");
        var baked = RigTools.Bake(session.Current);
        for (int f = 0; f < 3; f++)
        {
            var wrist = RigTools.WorldPoint(baked.layers[0], f, 2, 9);
            var hand = RigTools.WorldPoint(baked.layers[1], f, -5, 3);
            Assert.Equal(wrist.X, hand.X, 8);
            Assert.Equal(wrist.Y, hand.Y, 8);
        }
        rig.SetParent("hand", keepWorldTransform: true);
        rig.SetParent("hand", "arm", keepWorldTransform: true);
        var rebound = RigTools.Bake(session.Current);
        for (int f = 0; f < 3; f++)
        {
            var prev = Sample(baked.layers[1], f);
            var next = Sample(rebound.layers[1], f);
            Assert.Equal(prev.x, next.x, 8);
            Assert.Equal(prev.y, next.y, 8);
            Assert.Equal(prev.angle, next.angle, 8);
            Assert.Equal(prev.scale, next.scale, 8);
        }
    }
}
