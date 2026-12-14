using KAnimGui.Infrastructure.ResourceBridge;
using ONIStudio;
using Xunit;
using Xunit.Abstractions;

public sealed class LocalOniCatalogTests(ITestOutputHelper log)
{
    [Fact]
    public void RejectsMissingDataAndHonorsCancellation()
    {
        var path = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString());
        Assert.Throws<DirectoryNotFoundException>(() => new LocalOniCatalog(path, default));
        Assert.Throws<OperationCanceledException>(() => new LocalOniCatalog(path, new(true)));
    }

    [Fact]
    public async Task InstalledGameSamplesRoundTripWhenConfigured()
    {
        var path = Environment.GetEnvironmentVariable("KANIM_ONI_ROOT");
        if (string.IsNullOrEmpty(path)) return;
        if (path == "auto") path = LocalOniCatalog.FindInstall();
        Assert.NotNull(path);
        var catalog = new LocalOniCatalog(path, default);
        Assert.Empty(catalog.Warnings);
        var wardrobe = catalog.ReadWardrobe(default).ToDictionary(part => part.name);
        var meta = catalog.WardrobeMeta;
        Assert.Contains(meta.outfits, o => o.id == "StandardYellow" && o.ids[0] == "top_standard_yellow");
        Assert.Contains(meta.outfits, o => o.ids.Contains("dress_sleeveless_bow_bw"));
        Assert.Equal(2, meta.items["bottom_gonch_watermelon"].slot);
        foreach (var group in meta.outfits.GroupBy(o => o.group))
        {
            var available = group.Where(o => o.ids.All(id => id == "" || wardrobe.ContainsKey(id))).ToList();
            log.WriteLine($"{group.Key}: {available.Count}/{group.Count()}");
            Assert.NotEmpty(available);
            Assert.All(available, outfit =>
            {
                for (var i = 0; i < outfit.ids.Length; i++)
                    if (outfit.ids[i] is { Length: > 0 } id)
                        Assert.Equal((group.Key, i), (meta.items[id].group, meta.items[id].slot));
            });
        }
        var model = wardrobe["mannequin"];
        Assert.True(model.frames.Length > 1);
        Assert.True(model.fps > 0);
        var pose = model.frames[0];
        Assert.Contains(pose, sprite => sprite != null);
        foreach (var name in new[] {
            "top_standard_red", "gloves_basic_gold", "pants_basic_black", "shoes_basic_black",
            "atmo_helmet_sparkle_red", "atmosuit_sparkle_red", "atmo_gloves_sparkle_red",
            "atmo_belt_sparkle_red", "atmo_shoes_sparkle_black",
            "jet_helmet_00_charcoal_orange", "jetsuit_white_charcoal", "jet_gloves_orange", "jet_shoes_basic_white"
        })
        {
            var part = wardrobe[name];
            Assert.Equal(model.frames.Select(f => f.Length), part.frames.Select(f => f.Length));
            Assert.Contains(part.frames[0], sprite => sprite != null);
            Assert.StartsWith("data:image/png;base64,", part.texture);
        }
        var indexed = catalog.Items.Select((entry, index) => (entry, index)).ToList();
        log.WriteLine($"{indexed.Count} items, {indexed.Count(i => i.entry.IsAnimation)} animations");
        Assert.Contains(indexed, i => i.entry.Bundle == "基础游戏" && i.entry.IsAnimation);
        Assert.Throws<OperationCanceledException>(() => catalog.Read(0, true, new(true)));
        foreach (var (name, prop) in new[] {
            ("anim_bionic_interacts_sodamaker_kanim", "bottle_dupe_water"),
            ("anim_bionic_oil_overload_kanim", "oil_cry_stream")
        })
        {
            var sample = indexed.FirstOrDefault(i => i.entry.Name == name);
            if (sample.entry == null) continue; // optional DLC
            var package = catalog.Read(sample.index, false, default).KAnimPackage!;
            var preview = AnimationReader.Read(package, catalog);
            using var document = System.Text.Json.JsonDocument.Parse(preview);
            var root = document.RootElement;
            Assert.Equal("body_comp_default_kanim", root.GetProperty("dupeBody").GetString());
            var layers = root.GetProperty("dupeLayers").EnumerateArray().Select(s => s.GetString()).ToArray();
            Assert.Contains("snapto_headshape", layers);
            Assert.Contains("hand_paint", layers);
            Assert.DoesNotContain(prop, layers);
            using var original = System.Text.Json.JsonDocument.Parse(AnimationReader.Read(package));
            var height = root.GetProperty("sourceSize")[1].GetInt32();
            var clips = root.GetProperty("banks");
            var raw = original.RootElement.GetProperty("banks");
            Assert.Equal(raw.GetArrayLength(), clips.GetArrayLength());
            for (int i = 0; i < clips.GetArrayLength(); i++)
            {
                Assert.Equal(raw[i].GetProperty("fps").GetDouble(), clips[i].GetProperty("fps").GetDouble());
                var expected = raw[i].GetProperty("frames");
                var actual = clips[i].GetProperty("frames");
                Assert.Equal(expected.GetArrayLength(), actual.GetArrayLength());
                for (int j = 0; j < expected.GetArrayLength(); j++)
                    Assert.Equal(expected[j].EnumerateArray().Select(s => s.GetRawText()),
                        actual[j].EnumerateArray().Where(s => s.GetProperty("source")[1].GetInt32() < height)
                            .Select(s => s.GetRawText()));
            }
            var frames = root.GetProperty("banks").EnumerateArray().SelectMany(b => b.GetProperty("frames").EnumerateArray());
            Assert.Contains(frames, frame =>
            {
                var names = frame.EnumerateArray().Select(s => s.GetProperty("layer").GetString()).ToArray();
                return names.Contains(prop) && names.Contains("torso") && names.Contains("snapto_eyes");
            });
            var scratch = Directory.CreateTempSubdirectory("oni-scml-preview-");
            try
            {
                var output = new StudioStorage(scratch.FullName);
                output.Initialize();
                foreach (var mode in Enum.GetValues<PreviewScmlExport.Mode>())
                {
                    var projects = PreviewScmlExport.Export(output, preview, mode);
                    Assert.Equal(mode == PreviewScmlExport.Mode.Separate ? 2 : 1, projects.Length);
                    for (var side = 0; side < projects.Length; side++)
                    {
                        using var reopened = System.Text.Json.JsonDocument.Parse(AnimationReader.ReadScml(projects[side]));
                        var banks = reopened.RootElement.GetProperty("banks");
                        Assert.Equal(clips.GetArrayLength(), banks.GetArrayLength());
                        for (int i = 0; i < clips.GetArrayLength(); i++)
                        {
                            Assert.Equal(clips[i].GetProperty("name").GetString(), banks[i].GetProperty("name").GetString());
                            var expected = clips[i].GetProperty("frames");
                            var actual = banks[i].GetProperty("frames");
                            Assert.Equal(expected.GetArrayLength(), actual.GetArrayLength());
                            for (int j = 0; j < expected.GetArrayLength(); j++)
                            {
                                var duplicant = mode == PreviewScmlExport.Mode.Duplicant ||
                                    (mode == PreviewScmlExport.Mode.Separate && side == 1);
                                Assert.Equal(expected[j].EnumerateArray().Count(s =>
                                    mode == PreviewScmlExport.Mode.Combined ||
                                    (s.GetProperty("source")[1].GetInt32() >= height) == duplicant), actual[j].GetArrayLength());
                            }
                        }
                    }
                    log.WriteLine($"{name}: {mode} SCML 回读通过");
                }
            }
            finally { scratch.Delete(true); }
        }
        var temp = Directory.CreateTempSubdirectory("oni-roundtrip-");
        try
        {
            var storage = new StudioStorage(temp.FullName);
            storage.Initialize();
            var service = new FileResourceBridgeExportService(storage);
            foreach (var group in indexed.GroupBy(i => i.entry.File))
            {
                var (entry, index) = group.First();
                log.WriteLine($"{Path.GetFileName(entry.File)}: {group.Count()} / {entry.Name}");
                var request = catalog.Read(index, false, default);
                var output = await service.ExportAsync(request);
                using var bitmap = System.Drawing.Image.FromFile(output.PngPath!);
                Assert.True(bitmap.Width > 0 && bitmap.Height > 0);
                if (entry.IsAnimation)
                {
                    Assert.Equal(output.AnimPath, AnimationReader.ResolveAnimation([output.PngPath!]));
                    var direct = AnimationReader.Read(request.KAnimPackage!);
                    Assert.Contains("\"banks\"", direct);
                    using var disk = System.Text.Json.JsonDocument.Parse(AnimationReader.Read(output.AnimPath!));
                    using var memory = System.Text.Json.JsonDocument.Parse(direct);
                    foreach (var field in new[] { "banks", "texture" })
                        Assert.Equal(disk.RootElement.GetProperty(field).GetRawText(), memory.RootElement.GetProperty(field).GetRawText());
                }
            }
        }
        finally { temp.Delete(true); }
    }
}
