using System.Text.Json;
using ONIStudio;
using Xunit;
using Xunit.Abstractions;

public sealed class TerrainIdleTests(ITestOutputHelper log)
{
    [Fact]
    public void OnlyKnownTerrainAssetsResolve()
    {
        Assert.Equal("pincher", LocalOniCatalog.TerrainMotion("crab"));
        Assert.Equal("drecko", LocalOniCatalog.TerrainMotion("drecko"));
        Assert.Equal("thalassaire_coral", LocalOniCatalog.TerrainMotion("oxycoral"));
        Assert.Equal("parrotfish_coral", LocalOniCatalog.TerrainMotion("planktoncoral"));
        Assert.Null(LocalOniCatalog.TerrainMotion("unknown"));
        Assert.Null(LocalOniCatalog.TerrainMotion("../hatch"));
    }

    // The reef corals use plant banks that the terrain renderer keys by name, so
    // both loops the Flue Coral switches between must survive the bank filter.
    [Fact]
    public void InstalledCoralBanksKeepTheirIdleLoopsWhenConfigured()
    {
        var root = Environment.GetEnvironmentVariable("KANIM_ONI_ROOT");
        if (string.IsNullOrEmpty(root)) return;
        if (root == "auto") root = LocalOniCatalog.FindInstall();
        Assert.NotNull(root);
        var catalog = new LocalOniCatalog(root, default);
        static Dictionary<string, int> Banks(string json)
        {
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.GetProperty("terrainIdle").GetProperty("banks").EnumerateArray()
                .ToDictionary(b => b.GetProperty("name").GetString()!, b => b.GetProperty("frames").GetArrayLength());
        }

        if (!catalog.Items.Any(item => item.Name == "thalassaire_coral_kanim") ||
            !catalog.Items.Any(item => item.Name == "parrotfish_coral_kanim")) return;

        var flue = Banks(catalog.ReadTerrainIdle("oxycoral", default));
        Assert.True(flue["oxygen_idle_loop"] > 1);
        Assert.True(flue["idle_loop"] > 1);
        Assert.Equal(1, flue["wilt"]);
        Assert.True(flue["grow"] > 1);
        Assert.DoesNotContain("grow_pst", flue.Keys);

        var starnacle = Banks(catalog.ReadTerrainIdle("planktoncoral", default));
        Assert.True(starnacle["idle_full"] > 1);
        Assert.True(starnacle["grow"] > 1);
        foreach (var name in new[] { "wilt1", "wilt2", "wilt3" }) Assert.Equal(1, starnacle[name]);
        log.WriteLine($"oxycoral: {flue.Count} banks, planktoncoral: {starnacle.Count} banks");
    }

    [Fact]
    public void InstalledPlantBanksHaveSeparateBranchesAndFruitWhenConfigured()
    {
        var root = Environment.GetEnvironmentVariable("KANIM_ONI_ROOT");
        if (string.IsNullOrEmpty(root)) return;
        if (root == "auto") root = LocalOniCatalog.FindInstall();
        Assert.NotNull(root);
        var catalog = new LocalOniCatalog(root, default);
        foreach (var tag in new[] { "foresttree", "seatree", "sealettuce", "saltysticksplant" })
        {
            if (tag == "seatree" && !catalog.Items.Any(item => item.Name == "sea_fairy_plant_kanim")) continue;
            var json = catalog.ReadTerrainIdle(tag, default);
            using var doc = JsonDocument.Parse(json);
            var clip = doc.RootElement.GetProperty("terrainIdle");
            var banks = clip.GetProperty("banks").EnumerateArray().ToDictionary(b => b.GetProperty("name").GetString()!);
            Assert.True(banks["idle_full"].GetProperty("frames")[0].GetArrayLength() > 0);
            Assert.True(banks["grow"].GetProperty("frames").GetArrayLength() > 1);
            if (tag == "foresttree")
                foreach (char slot in "abcdefg") Assert.Contains($"branch_{slot}_idle_full", banks.Keys);
            if (tag == "seatree")
            {
                Assert.Equal(6, banks["branch_idle"].GetProperty("anchor").GetArrayLength());
                Assert.Equal(6, banks["end_branch_idle"].GetProperty("anchor").GetArrayLength());
                Assert.DoesNotContain("bulb_meter_target", json);
                Assert.True(banks["bulb_meter_ready"].GetProperty("frames").GetArrayLength() > 1);
            }
            log.WriteLine($"{tag}: {banks.Count} banks");
        }
    }

    [Fact]
    public void InstalledGameIdleLoopsWhenConfigured()
    {
        var root = Environment.GetEnvironmentVariable("KANIM_ONI_ROOT");
        if (string.IsNullOrEmpty(root)) return;
        if (root == "auto") root = LocalOniCatalog.FindInstall();
        Assert.NotNull(root);
        var catalog = new LocalOniCatalog(root, default);
        Assert.Throws<OperationCanceledException>(() => catalog.ReadTerrainIdle("crab", new(true)));
        foreach (var tag in new[] { "crab", "hatch", "drecko", "pacu", "puft", "lightbug" })
        {
            var json = catalog.ReadTerrainIdle(tag, default);
            using var doc = JsonDocument.Parse(json);
            var clip = doc.RootElement.GetProperty("terrainIdle");
            Assert.Equal(tag, clip.GetProperty("tag").GetString());
            var frames = clip.GetProperty("frames");
            var fps = clip.GetProperty("fps").GetSingle();
            log.WriteLine($"{tag}: {frames.GetArrayLength()} frames, {fps} fps, {json.Length} chars");
            Assert.True(fps > 0);
            var entry = catalog.Items.First(e => e.Name == LocalOniCatalog.TerrainMotion(tag) + "_kanim");
            catalog.VisitMetadata([entry], (_, anim, _, _, _) =>
            {
                var idle = anim!.GetBank("idle_loop")!;
                Assert.Equal(idle.Rate, fps);
                Assert.Equal(idle.Frames.Count, frames.GetArrayLength());
            }, false, default);
            Assert.StartsWith("data:image/png;base64,iVBOR", clip.GetProperty("texture").GetString());
            Assert.True(frames.EnumerateArray().Select(f => f.GetRawText()).Distinct().Count() > 1);
            foreach (var frame in frames.EnumerateArray())
            {
                Assert.True(frame.GetArrayLength() > 1);
                foreach (var layer in frame.EnumerateArray())
                {
                    var name = layer.GetProperty("layer").GetString();
                    Assert.NotEqual("tag", name);
                    Assert.False(name!.StartsWith("snapto_", StringComparison.Ordinal));
                    Assert.Equal(4, layer.GetProperty("source").GetArrayLength());
                    Assert.Equal(4, layer.GetProperty("rect").GetArrayLength());
                    Assert.Equal(6, layer.GetProperty("transform").GetArrayLength());
                }
            }
        }
    }
}
