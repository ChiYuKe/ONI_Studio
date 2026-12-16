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
        Assert.Equal("geyser_reef", LocalOniCatalog.TerrainMotion("smallreefgeyser"));
        Assert.Equal("underwater_vent", LocalOniCatalog.TerrainMotion("underwatervent"));
        Assert.Equal("warp_conduit_sender", LocalOniCatalog.TerrainMotion("warpconduitsender"));
        Assert.Equal("warp_portal_receiver", LocalOniCatalog.TerrainMotion("warpreceiver"));
        Assert.Equal("filament_plant", LocalOniCatalog.TerrainMotion("filamentplant"));
        Assert.Equal("mussel_sprout", LocalOniCatalog.TerrainMotion("musselsprout"));
        Assert.Equal("watercups", LocalOniCatalog.TerrainMotion("watercups"));
        Assert.Equal("potted_toes", LocalOniCatalog.TerrainMotion("toeplant"));
        Assert.Equal("swamplilyflower", LocalOniCatalog.TerrainMotion("swamplilyflower"));
        Assert.Equal("urchin_plant", LocalOniCatalog.TerrainMotion("urchinplant"));
        Assert.Equal("squid", LocalOniCatalog.TerrainMotion("squid"));
        Assert.Equal("blowfish", LocalOniCatalog.TerrainMotion("pufferfish"));
        Assert.Equal("fish_bioluminescent", LocalOniCatalog.TerrainMotion("parrotfish"));
        Assert.Equal("snail", LocalOniCatalog.TerrainMotion("snail"));
        Assert.Equal("snail", LocalOniCatalog.TerrainMotion("snailiron"));
        Assert.Null(LocalOniCatalog.TerrainMotion("unknown"));
        Assert.Null(LocalOniCatalog.TerrainMotion("../hatch"));
    }

    // Geysers, thermal gas fissures and the supply teleporter report their active
    // state from the save, so every bank the client can ask for must be returned.
    [Fact]
    public void InstalledStateBanksKeepEverySavedStateWhenConfigured()
    {
        var root = Environment.GetEnvironmentVariable("KANIM_ONI_ROOT");
        if (string.IsNullOrEmpty(root)) return;
        if (root == "auto") root = LocalOniCatalog.FindInstall();
        Assert.NotNull(root);
        var catalog = new LocalOniCatalog(root, default);
        static (Dictionary<string, int> Banks, bool Motion) Clip(string json)
        {
            using var doc = JsonDocument.Parse(json);
            var clip = doc.RootElement.GetProperty("terrainIdle");
            var banks = clip.GetProperty("banks").EnumerateArray()
                .ToDictionary(b => b.GetProperty("name").GetString()!, b => b.GetProperty("frames").GetArrayLength());
            return (banks, clip.TryGetProperty("motion", out var flag) && flag.GetBoolean());
        }

        var types = new[] {
            "steam", "hot_steam", "hot_water", "slush_water", "filthy_water", "slush_salt_water",
            "salt_water", "small_volcano", "big_volcano", "liquid_co2", "hot_co2", "hot_hydrogen",
            "hot_po2", "slimy_po2", "chlorine_gas", "chlorine_gas_cool", "methane", "molten_copper",
            "molten_iron", "molten_gold", "molten_aluminum", "molten_tungsten", "molten_niobium",
            "molten_cobalt", "oil_drip", "liquid_sulfur", "murky_brine"
        };
        foreach (var type in types)
        {
            var (banks, animated) = Clip(catalog.ReadTerrainIdle("geysergeneric_" + type, default));
            Assert.True(animated && banks.ContainsKey("inactive") && banks.ContainsKey("shake")
                && banks.GetValueOrDefault("erupt") > 1, type);
        }

        var (geyser, geyserMotion) = Clip(catalog.ReadTerrainIdle("smallreefgeyser", default));
        Assert.True(geyserMotion);
        Assert.True(geyser["inhale_loop"] > 1);
        Assert.True(geyser["exhale_loop"] > 1);
        Assert.True(geyser["inactive"] > 1);
        Assert.DoesNotContain("geotracker", geyser.Keys);

        var (vent, ventMotion) = Clip(catalog.ReadTerrainIdle("underwatervent", default));
        Assert.True(ventMotion);
        Assert.True(vent["erupting"] > 1);
        Assert.True(vent.ContainsKey("blocked"));
        Assert.True(vent.ContainsKey("idle"));

        var (sender, senderMotion) = Clip(catalog.ReadTerrainIdle("warpconduitsender", default));
        Assert.True(senderMotion);
        Assert.True(sender["sending_loop"] > 1);
        Assert.True(sender["working_loop"] > 1);
        Assert.True(sender.ContainsKey("off"));

        // The sprite atlas never had the warp portal receiver; its banks stand in for it.
        var (receiver, receiverMotion) = Clip(catalog.ReadTerrainIdle("warpreceiver", default));
        Assert.True(receiverMotion);
        Assert.True(receiver.ContainsKey("idle"));
        Assert.True(receiver["printing_loop"] > 1);

        // Plants missing from the sprite atlas must still resolve their banks.
        foreach (var (tag, bank) in new[] { ("filamentplant", "idle"), ("musselsprout", "idle"),
                                            ("watercups", "idle"), ("watercups", "wilt1"),
                                            ("toeplant", "wilt1"), ("swamplilyflower", "object"),
                                            ("urchinplant", "idle_full"), ("urchinplant", "wilt1") })
        {
            var (banks, motion) = Clip(catalog.ReadTerrainIdle(tag, default));
            Assert.True(motion, tag);
            Assert.True(banks.ContainsKey(bank), tag + "/" + bank);
        }
        log.WriteLine($"geyser {geyser.Count} banks, vent {vent.Count}, sender {sender.Count}");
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
        foreach (var tag in new[] { "crab", "hatch", "drecko", "pacu", "puft", "lightbug",
                                    "squid", "pufferfish", "parrotfish", "snail", "snailiron" })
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
