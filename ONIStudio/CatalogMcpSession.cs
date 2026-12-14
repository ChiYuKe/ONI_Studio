using AssetsTools.NET.Extra;
using KanimLib;
using ModelContextProtocol;
using System.Security.Cryptography;
using System.Text;
using Entry = ONIStudio.LocalOniCatalog.Entry;

namespace ONIStudio;

internal sealed partial class LocalOniCatalog
{
#if !STUDIO_HOST
    // The standalone host has no wardrobe or image preview UI.
    private Entry? duplicantBody;
    private readonly Dictionary<string, Entry> wardrobe = new(StringComparer.OrdinalIgnoreCase);
    private static bool IsWardrobePart(string name, IReadOnlySet<string> known) => known.Contains(name);
#endif

    // Keep Unity files open only for the duration of a grouped read. Never decode textures.
    internal void VisitMetadata(IEnumerable<Entry> requested, Action<Entry, KAnim?, KBuild?, int, int> visit,
        bool indexOnly, CancellationToken token)
    {
        foreach (var group in requested.GroupBy(e => e.File))
        {
            token.ThrowIfCancellationRequested();
            var manager = new AssetsManager();
            try
            {
                using var stream = File.OpenRead(group.Key);
                if (File.GetLastWriteTimeUtc(group.Key) != group.First().Modified)
                    throw new IOException("游戏已更新，请用 search_local_assets(refresh=true) 重新扫描。");
                var file = Open(manager, stream).file;
                foreach (var entry in group)
                {
                    token.ThrowIfCancellationRequested();
                    KAnim? animation = null;
                    KBuild? build = null;
                    int width = 0, height = 0;
                    if (entry.IsAnimation)
                    {
                        try
                        {
                            using var data = new MemoryStream(Convert.FromBase64String(ReadData(file, entry.Anim, "ANIM"u8)));
                            animation = KAnimBinaryCodec.ReadAnim(data);
                        }
                        catch (Exception error) when (indexOnly && error is InvalidDataException or EndOfStreamException or ArgumentException)
                        {
                            Warnings.Add($"{entry.Name}：{error.Message}");
                            continue;
                        }
                    }
                    if (!indexOnly)
                    {
                        if (entry.Build != 0)
                        {
                            using var data = new MemoryStream(Convert.FromBase64String(ReadData(file, entry.Build, "BILD"u8)));
                            build = KAnimBinaryCodec.ReadBuild(data);
                            animation?.RepairStringsFromBuild(build);
                        }
                        var offset = file.GetAssetInfo(entry.Texture).GetAbsoluteByteOffset(file);
                        var field = templates[file.Metadata.UnityVersion].MakeValue(file.Reader, offset);
                        width = field["m_Width"].AsInt;
                        height = field["m_Height"].AsInt;
                    }
                    visit(entry, animation, build, width, height);
                }
            }
            finally { manager.UnloadAll(); }
        }
    }
}

internal sealed record CatalogMcpAsset(string AssetId, string Name, string Type, string Bundle, string? Label,
    bool Duplicant, string[] MatchedAnimations);

internal sealed record CatalogMcpData(CatalogMcpAsset Asset, KAnim? Animation, KBuild? Build, int Width, int Height)
{
    internal KAnimBank Bank(string name) => Animation?.Banks.FirstOrDefault(b =>
        string.Equals(b.Name, name, StringComparison.OrdinalIgnoreCase)) ?? throw new McpException("找不到动作，请先调用 inspect_animation 确认名称。");

    internal string Layer(int hash) => Animation?.SymbolNames.GetValueOrDefault(hash)
        ?? Build?.GetSymbolName(hash) ?? CatalogMcpSession.BodySymbols.GetValueOrDefault(hash) ?? hash.ToString();
}

internal sealed class CatalogMcpSession
{
    private readonly object gate = new();
    private LocalOniCatalog? catalog;
    private Dictionary<string, Entry> entries = [];
    private Dictionary<Entry, (string[] Names, bool Dupe)>? actions;
    private CatalogMcpData? recent;
    internal static readonly Dictionary<int, string> BodySymbols = new[] { "snapto_headshape", "snapto_hair",
        "snapto_eyes", "snapto_mouth", "arm_upper", "arm_lower", "hand_paint", "torso", "pelvis", "foot",
        "leg", "neck", "arm_lower_sleeve", "arm_sleeve", "leg_skin", "cuff", "belt" }.ToDictionary(n => n.KHash());

    private static readonly Dictionary<string, string[]> Aliases = new()
    {
        ["复制人"] = ["duplicant", "dupe", "body_comp", "anim_bionic", "anim_interacts"],
        ["仿生人"] = ["bionic"], ["挥手"] = ["wave", "greet", "hello", "salute"],
        ["打招呼"] = ["greet", "hello", "wave", "salute"], ["走路"] = ["walk", "move"],
        ["行走"] = ["walk", "move"], ["跑步"] = ["run", "jog", "sprint"], ["跳跃"] = ["jump", "hop"],
        ["睡觉"] = ["sleep", "nap", "snore"], ["吃饭"] = ["eat", "chew", "dine"], ["挖掘"] = ["dig", "mine"],
        ["建造"] = ["build", "construct"], ["工作"] = ["work", "operate"], ["待机"] = ["idle", "stand"],
        ["攀爬"] = ["climb", "ladder"], ["跳舞"] = ["dance"], ["哭泣"] = ["cry", "sob"],
        ["交互"] = ["interact"], ["头发"] = ["hair"], ["手臂"] = ["arm"], ["身体"] = ["body", "torso"]
    };

    internal static string[] Terms(string? query)
    {
        var text = query?.Trim() ?? "";
        if (text.Length > 256) throw new McpException("搜索词最多 256 个字符。");
        foreach (var term in Aliases.Keys) text = text.Replace(term, $" {term} ");
        return text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
    }

    internal static bool Matches(string text, string term)
    {
        if (text.Contains(term, StringComparison.OrdinalIgnoreCase)) return true;
        if (!Aliases.TryGetValue(term, out var alternatives)) return false;
        if (term is "挥手" or "打招呼")
        {
            // Substring matching would also pick up walls_waves and shellonoidis.
            return text.Split(['_', ' ', '-', '.'], StringSplitOptions.RemoveEmptyEntries)
                .Any(part => alternatives.Contains(part, StringComparer.OrdinalIgnoreCase) ||
                    part.Equals("waving", StringComparison.OrdinalIgnoreCase) ||
                    part.StartsWith("greeting", StringComparison.OrdinalIgnoreCase));
        }
        return alternatives.Any(word => text.Contains(word, StringComparison.OrdinalIgnoreCase));
    }

    internal static string Id(Entry entry) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
        $"{entry.File}\0{entry.Name}\0{entry.Texture}\0{entry.Anim}")))[..24];

    private void Load(bool refresh, CancellationToken token)
    {
        if (!refresh && catalog != null) return;
        var path = Environment.GetEnvironmentVariable("KANIM_ONI_INSTALL");
        if (string.IsNullOrWhiteSpace(path)) path = LocalOniCatalog.FindInstall();
        if (string.IsNullOrWhiteSpace(path)) throw new McpException("未找到《缺氧》，请设置 KANIM_ONI_INSTALL 为本机游戏安装目录并重启 MCP。");
        var next = new LocalOniCatalog(path, token);
        entries = next.Items.Distinct().ToDictionary(Id, StringComparer.OrdinalIgnoreCase);
        catalog = next;
        actions = null;
        recent = null;
    }

    private T Run<T>(bool refresh, CancellationToken token, Func<T> callback)
    {
        lock (gate)
        {
            token.ThrowIfCancellationRequested();
            try { Load(refresh, token); return callback(); }
            catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException or ArgumentException)
            { throw new McpException(error.Message); }
        }
    }

    internal static bool IsDupe(KAnim? animation)
    {
        var head = "snapto_headshape".KHash();
        var hand = "hand_paint".KHash();
        return animation?.Banks.Any(b => b.Frames.Any(f => f.Elements.Any(e => e.SymbolHash == head) &&
            f.Elements.Any(e => e.SymbolHash == hand))) == true;
    }

    private CatalogMcpAsset Describe(string id, Entry entry, bool dupe, string[] hits)
    {
        var name = entry.Name.EndsWith("_kanim", StringComparison.OrdinalIgnoreCase) ? entry.Name[..^6] : entry.Name;
        var label = catalog!.WardrobeMeta.items.GetValueOrDefault(name)?.label;
        return new(id, entry.Name, entry.IsAnimation ? "KAnim" : "Sprite", entry.Bundle, label,
            dupe || Matches(entry.Name, "复制人"), hits);
    }

    internal CatalogMcpPage<CatalogMcpAsset> Search(string? query, string? type, int offset, int limit, bool refresh, CancellationToken token)
    {
        CatalogMcpPage<CatalogMcpAsset>.Validate(offset, limit);
        var terms = Terms(query);
        bool? animation = type?.Trim().ToLowerInvariant() switch
        {
            "kanim" => true, "sprite" => false, null or "" or "all" => null,
            _ => throw new McpException("type 仅支持 KAnim、Sprite 和 all。")
        };
        return Run(refresh, token, () =>
        {
            if (actions == null && terms.Length > 0 && animation != false)
            {
                var index = new Dictionary<Entry, (string[], bool)>();
                catalog!.VisitMetadata(entries.Values.Where(e => e.IsAnimation), (entry, anim, _, _, _) =>
                    index[entry] = (anim!.Banks.Select(b => b.Name).ToArray(), IsDupe(anim)), true, token);
                actions = index;
            }
            var result = new List<CatalogMcpAsset>();
            foreach (var (id, entry) in entries)
            {
                token.ThrowIfCancellationRequested();
                if (animation != null && entry.IsAnimation != animation) continue;
                var (names, dupe) = actions?.GetValueOrDefault(entry) ?? default;
                var asset = Describe(id, entry, dupe, []);
                string text = $"{asset.Name} {asset.Bundle} {asset.Label} {(asset.Duplicant ? "复制人" : "")}";
                var remaining = terms.Where(t => !Matches(text, t)).ToArray();
                var hits = remaining.Length == 0 ? [] : (names ?? []).Where(n => remaining.All(t => Matches(n, t))).Take(5).ToArray();
                if (remaining.Length == 0 || hits.Length > 0) result.Add(asset with { MatchedAnimations = hits });
            }
            return CatalogMcpPage<CatalogMcpAsset>.From(result.OrderByDescending(a => a.Name.Equals(query, StringComparison.OrdinalIgnoreCase))
                .ThenByDescending(a => a.MatchedAnimations.Length > 0).ThenBy(a => a.Name, StringComparer.OrdinalIgnoreCase)
                .ThenBy(a => a.AssetId, StringComparer.Ordinal), offset, limit, catalog!.Warnings.Count);
        });
    }

    internal CatalogMcpData Read(string assetId, CancellationToken token) => Run(false, token, () =>
    {
        if (string.IsNullOrWhiteSpace(assetId) || !entries.TryGetValue(assetId, out var entry))
            throw new McpException("找不到本地资源，请使用 search_local_assets 返回的 assetId。");
        if (File.GetLastWriteTimeUtc(entry.File) != entry.Modified)
            throw new McpException("游戏已更新，请使用 search_local_assets(refresh=true)。");
        if (recent?.Asset.AssetId != assetId)
            catalog!.VisitMetadata([entry], (_, animation, build, width, height) =>
                recent = new(Describe(Id(entry), entry, IsDupe(animation), []), animation, build, width, height), false, token);
        return recent!;
    });
}
