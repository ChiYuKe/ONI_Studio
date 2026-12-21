using System.Text.Json;
using AssetsTools.NET.Extra;
using KanimLib;

namespace ONIStudio;

internal sealed partial class LocalOniCatalog
{
    private readonly Dictionary<string, Entry> bodyBuilds = new(StringComparer.OrdinalIgnoreCase);

    internal static string? TerrainMotion(string tag) => tag switch
    {
        "crab" => "pincher",
        "hatch" or "drecko" or "lightbug" or "pacu" or "puft" => tag,
        "seatree" => "sea_fairy_plant",
        "foresttree" => "tree",
        "sealettuce" => "sea_lettuce",
        "saltysticksplant" => "salty_sticks",
        // The DLC5 reef corals keep their animation files under separate names.
        "oxycoral" => "thalassaire_coral",
        "planktoncoral" => "parrotfish_coral",
        // Natural vents and the supply teleporter play the bank of their saved state.
        "geysergeneric_steam" => "geyser_gas_steam",
        "geysergeneric_hot_steam" => "geyser_gas_steam_hot",
        "geysergeneric_hot_water" => "geyser_liquid_water_hot",
        "geysergeneric_slush_water" => "geyser_liquid_water_slush",
        "geysergeneric_filthy_water" => "geyser_liquid_water_filthy",
        "geysergeneric_slush_salt_water" => "geyser_liquid_salt_water_cool_slush",
        "geysergeneric_salt_water" => "geyser_liquid_salt_water",
        "geysergeneric_small_volcano" => "geyser_molten_volcano_small",
        "geysergeneric_big_volcano" => "geyser_molten_volcano_big",
        "geysergeneric_liquid_co2" => "geyser_liquid_co2",
        "geysergeneric_hot_co2" => "geyser_gas_co2_hot",
        "geysergeneric_hot_hydrogen" => "geyser_gas_hydrogen_hot",
        "geysergeneric_hot_po2" => "geyser_gas_po2_hot",
        "geysergeneric_slimy_po2" => "geyser_gas_po2_slimy",
        "geysergeneric_chlorine_gas" => "geyser_gas_chlorine",
        "geysergeneric_chlorine_gas_cool" => "geyser_gas_chlorine",
        "geysergeneric_methane" => "geyser_gas_methane",
        "geysergeneric_molten_copper" => "geyser_molten_copper",
        "geysergeneric_molten_iron" => "geyser_molten_iron",
        "geysergeneric_molten_gold" => "geyser_molten_gold",
        "geysergeneric_molten_aluminum" => "geyser_molten_aluminum",
        "geysergeneric_molten_tungsten" => "geyser_molten_tungsten",
        "geysergeneric_molten_niobium" => "geyser_molten_niobium",
        "geysergeneric_molten_cobalt" => "geyser_molten_cobalt",
        "geysergeneric_oil_drip" => "geyser_liquid_oil",
        "geysergeneric_liquid_sulfur" => "geyser_liquid_sulfur",
        "geysergeneric_murky_brine" => "geyser_liquid_murkybrine",
        "smallreefgeyser" => "geyser_reef",
        "underwatervent" => "underwater_vent",
        "warpconduitsender" => "warp_conduit_sender",
        // The warp portal receiver is missing from the sprite atlas, so it is drawn
        // from its animation even though it never reports a state.
        "warpreceiver" => "warp_portal_receiver",
        // Ornamental plants the sprite atlas never included; without these they
        // render as nothing at all in the terrain view.
        "filamentplant" => "filament_plant",
        "musselsprout" => "mussel_sprout",
        "watercups" => "watercups",
        "toeplant" => "potted_toes",
        "swamplilyflower" => "swamplilyflower",
        // The DLC5 urchin plant plays its bloom loop; a wilted plant keeps wilt1.
        "urchinplant" => "urchin_plant",
        // Prefabs the sprite atlas misses even after the baked entity sheet: the map
        // prefers their KAnim when the game assets are available.
        "dewpalm" => "rubber_tree",
        "wormplant" => "wormwood",
        "superwormplant" => "wormwood",
        "saptree" => "gravitas_sap_tree",
        "crittertrapplant" => "venus_critter_trap",
        // Aquatic critters whose prefab id differs from the animation sheet name.
        "squid" => "squid",
        "pufferfish" => "blowfish",
        "parrotfish" => "fish_bioluminescent",
        // Snail morphs share one body sheet; the shell morph is a symbol override.
        "snail" or "snailiron" => "snail",
        _ => null
    };

    private static string BodySheet(string name) => name + "_build_kanim";

    // Banks the terrain renderer asks for: the idle loops, plus the single-frame
    // states that keep a geyser or teleporter looking right while it is off.
    private static string[]? MotionBanks(string tag) => tag switch
    {
        _ when tag.StartsWith("geysergeneric_", StringComparison.Ordinal) => ["inactive", "shake", "erupt"],
        "smallreefgeyser" => ["inactive", "inhale_loop", "exhale_loop"],
        "underwatervent" => ["idle", "erupting", "blocked"],
        "warpconduitsender" => ["off", "idle", "working_loop", "sending_loop"],
        "warpreceiver" => ["idle", "off", "printing_loop"],
        "filamentplant" => ["idle"],
        "musselsprout" => ["idle"],
        "watercups" => ["idle", "wilt1"],
        "toeplant" => ["idle", "wilt1"],
        "swamplilyflower" => ["object"],
        // The map plays the bloom loop; a wilting urchin plant keeps its wilt frame.
        "urchinplant" => ["idle_full", "wilt1"],
        // The sap tree only needs its idle loop and the single withered pose.
        "saptree" => ["idle", "withered"],
        // The critter trap swaps banks with its state machine.
        "crittertrapplant" => ["idle_open", "harvestable_loop", "digesting_loop", "trap"],
        _ => null
    };

    // Only serialize the requested bank, retaining its original order, transforms and timing.
    internal string ReadTerrainIdle(string tag, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        var name = TerrainMotion(tag) ?? throw new ArgumentException(nameof(tag));
        var clipName = name + "_kanim";
        var motion = Items.FirstOrDefault(e => e.IsAnimation && e.Name.Equals(clipName, StringComparison.OrdinalIgnoreCase));
        if (motion == null) throw new InvalidDataException("缺少动画文件。");
        if (tag is "seatree" or "foresttree" or "sealettuce" or "saltysticksplant" or "oxycoral" or "planktoncoral"
            or "dewpalm" or "wormplant" or "superwormplant")
            return ReadPlantBanks(tag, motion, token);
        if (MotionBanks(tag) is { } motionBanks)
            return ReadMotionBanks(tag, motion, motionBanks, token);
        var sheet = BodySheet(name);
        if (!bodyBuilds.TryGetValue(sheet, out var body))
        {
            // Body sheets without an animation pointer live in Items instead.
            body = Items.FirstOrDefault(e => e.Build != 0 && e.Name.Equals(sheet, StringComparison.OrdinalIgnoreCase))
                ?? throw new InvalidDataException("缺少待机动画或身体图集。");
        }

        KAnimBank? bank = null;
        VisitMetadata([motion], (_, animation, _, _, _) => bank = animation?.GetBank("idle_loop"), false, token);
        if (bank == null || bank.Frames.Count < 2 || !(bank.Rate > 0)) throw new InvalidDataException("缺少待机动作。");
        token.ThrowIfCancellationRequested();
        var manager = new AssetsManager();
        try
        {
            using var stream = File.OpenRead(body.File);
            if (File.GetLastWriteTimeUtc(body.File) != body.Modified) throw new IOException("游戏已更新，请重新扫描。");
            var instance = Open(manager, stream);
            using var data = new MemoryStream(Convert.FromBase64String(ReadData(instance.file, body.Build, "BILD"u8)));
            var build = KAnimBinaryCodec.ReadBuild(data);
            // A body sheet whose texture lives in another bundle borrows the clip's sheet.
            if (body.Texture == 0 && !motion.File.Equals(body.File, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("身体图集贴图缺失。");
            var (png, width, height) = DecodeTexture(instance, body.Texture != 0 ? body : motion, token);
            var frames = bank.Frames.Select(frame =>
            {
                token.ThrowIfCancellationRequested();
                var layers = new List<object>();
                foreach (var e in frame.Elements)
                {
                    var symbol = bank.Parent.SymbolNames.GetValueOrDefault(e.SymbolHash);
                    // Attachment locators and the domestication tag aren't part of the wild pose.
                    if (symbol == "tag" || symbol?.StartsWith("snapto_", StringComparison.Ordinal) == true || e.Alpha <= 0) continue;
                    // A stand-in body sheet can miss optional symbols; keep the rest.
                    if (AnimationReader.Project(build, e, width, height) is { } sprite) layers.Add(sprite);
                }
                if (layers.Count == 0) throw new InvalidDataException("待机帧为空。");
                return layers;
            }).ToArray();
            return JsonSerializer.Serialize(new { terrainIdle = new { tag, fps = bank.Rate, frames, texture = "data:image/png;base64," + png } });
        }
        finally { manager.UnloadAll(); }
    }

    private string ReadPlantBanks(string tag, Entry motion, CancellationToken token)
    {
        var index = entries.IndexOf(motion);
        var package = Read(index, false, token).KAnimPackage!;
        using var buildData = new MemoryStream(Convert.FromBase64String(package.BuildBytes));
        using var animData = new MemoryStream(Convert.FromBase64String(package.AnimBytes));
        var build = KAnimBinaryCodec.ReadBuild(buildData);
        var animation = KAnimBinaryCodec.ReadAnim(animData);
        animation.RepairStringsFromBuild(build);
        var sheet = package.Textures.Single();
        var banks = new List<object>();
        foreach (var bank in animation.Banks)
        {
            token.ThrowIfCancellationRequested();
            var name = bank.Name;
            if (bank.Frames.Count == 0 || !(name.EndsWith("idle_full", StringComparison.Ordinal) ||
                name.EndsWith("idle_loop", StringComparison.Ordinal) ||
                name.EndsWith("grow", StringComparison.Ordinal) || name.Contains("wilt", StringComparison.Ordinal) ||
                name is "branch_idle" or "end_branch_idle" or "bulb_meter_ready")) continue;
            // The meter target is a transform only. KAnimLink places the fruit there.
            float[]? anchor = null;
            var frames = bank.Frames.Select(frame =>
            {
                var layers = new List<object>();
                foreach (var e in frame.Elements)
                {
                    var symbol = build.GetSymbolName(e.SymbolHash);
                    if (symbol == "bulb_meter_target")
                    {
                        anchor ??= [e.M00, e.M10, e.M01, e.M11, e.M02, e.M12];
                        continue;
                    }
                    if (symbol?.StartsWith("snapto_", StringComparison.Ordinal) == true || e.Alpha <= 0) continue;
                    if (AnimationReader.Project(build, e, sheet.Width, sheet.Height) is { } sprite) layers.Add(sprite);
                }
                return layers;
            }).ToArray();
            if (frames.All(frame => frame.Count == 0)) continue;
            banks.Add(new { name, fps = bank.Rate, frames, anchor });
        }
        if (banks.Count == 0) throw new InvalidDataException("未找到植物动画。");
        return JsonSerializer.Serialize(new { terrainIdle = new { tag, banks, texture = "data:image/png;base64," + sheet.PngBytes } });
    }

    // State-driven banks keep their own length; the client picks the one the save reports.
    private string ReadMotionBanks(string tag, Entry motion, string[] names, CancellationToken token)
    {
        var index = entries.IndexOf(motion);
        var package = Read(index, false, token).KAnimPackage!;
        using var buildData = new MemoryStream(Convert.FromBase64String(package.BuildBytes));
        using var animData = new MemoryStream(Convert.FromBase64String(package.AnimBytes));
        var build = KAnimBinaryCodec.ReadBuild(buildData);
        var animation = KAnimBinaryCodec.ReadAnim(animData);
        animation.RepairStringsFromBuild(build);
        var sheet = package.Textures.Single();
        var banks = new List<object>();
        foreach (var bank in animation.Banks)
        {
            token.ThrowIfCancellationRequested();
            if (bank.Frames.Count == 0 || !names.Contains(bank.Name, StringComparer.Ordinal)) continue;
            var frames = bank.Frames.Select(frame =>
            {
                var layers = new List<object>();
                foreach (var e in frame.Elements)
                {
                    // Attachment and meter targets are locators, not artwork.
                    var symbol = build.GetSymbolName(e.SymbolHash);
                    if (symbol == null || symbol == "tag" ||
                        symbol.Contains("target", StringComparison.OrdinalIgnoreCase) ||
                        symbol.StartsWith("snapto_", StringComparison.Ordinal) || e.Alpha <= 0) continue;
                    if (AnimationReader.Project(build, e, sheet.Width, sheet.Height) is { } sprite) layers.Add(sprite);
                }
                return layers;
            }).ToArray();
            if (frames.All(frame => frame.Count == 0)) continue;
            banks.Add(new { name = bank.Name, fps = bank.Rate, frames });
        }
        if (banks.Count == 0) throw new InvalidDataException("未找到状态动画。");
        return JsonSerializer.Serialize(new { terrainIdle = new { tag, motion = true, banks, texture = "data:image/png;base64," + sheet.PngBytes } });
    }
}
