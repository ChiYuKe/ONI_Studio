using System.ComponentModel;
using KanimLib;
using ModelContextProtocol;
using ModelContextProtocol.Server;

namespace ONIStudio;

internal sealed record CatalogMcpPage<T>(int TotalMatches, T[] Items, int? NextOffset, int WarningCount = 0)
{
    internal static void Validate(int offset, int limit)
    {
        if (offset < 0 || limit is < 1 or > 100) throw new McpException("offset 从 0 开始，limit 必须在 1–100 之间。");
    }

    public static CatalogMcpPage<T> From(IEnumerable<T> values, int offset, int limit, int warnings = 0)
    {
        Validate(offset, limit);
        var all = values as IReadOnlyList<T> ?? values.ToArray();
        var page = all.Skip(offset).Take(limit).ToArray();
        int end = offset + page.Length;
        return new(all.Count, page, end < all.Count ? end : null, warnings);
    }
}

internal sealed record CatalogMcpDetails(CatalogMcpAsset Asset, int Width, int Height, string? BuildName,
    int SymbolCount, int AnimationCount, int FrameCount, int ElementCount);
internal sealed record CatalogMcpSymbol(string Name, int Hash, int SpriteFrames, bool External);
internal sealed record CatalogMcpClip(string Name, double Fps, int Frames, double DurationSeconds, int LayerCount);
internal sealed record CatalogMcpElement(string Layer, int SymbolHash, int SpriteFrame, int Order,
    float Alpha, float M00, float M01, float M02, float M10, float M11, float M12);
internal sealed record CatalogMcpFrame(int Frame, double Seconds, CatalogMcpElement[] Elements);

[McpServerToolType]
internal sealed class CatalogMcpTools(CatalogMcpSession session)
{
    [McpServerTool(Name = "search_local_assets", ReadOnly = true, Destructive = false, UseStructuredContent = true)]
    [Description("查本机《缺氧》安装目录，无需启动游戏。支持中文关键词（复制人、挥手、待机、走路、睡觉等）和英文资源、包、动作名，多个条件取交集。type 可为 KAnim、Sprite、all。首次搜索建立动作索引；游戏更新后传 refresh=true。返回 assetId 供本地元数据工具使用。")]
    public CatalogMcpPage<CatalogMcpAsset> Search(string? query = null, string? type = null, int offset = 0,
        int limit = 30, bool refresh = false, CancellationToken cancellationToken = default) =>
        session.Search(query, type, offset, limit, refresh, cancellationToken);

    [McpServerTool(Name = "get_asset_details", ReadOnly = true, Destructive = false, UseStructuredContent = true)]
    [Description("按 search_local_assets 的 assetId 获取贴图尺寸、Build 名、符号数和动画统计，不返回图片或二进制数据。")]
    public CatalogMcpDetails Details(string assetId, CancellationToken cancellationToken = default)
    {
        var data = session.Read(assetId, cancellationToken);
        var anim = data.Animation;
        return new(data.Asset, data.Width, data.Height, data.Build?.Name, data.Build?.Symbols.Count ?? 0,
            anim?.Banks.Count ?? 0, anim?.FrameCount ?? 0, anim?.ElementCount ?? 0);
    }

    [McpServerTool(Name = "list_sprite_symbols", ReadOnly = true, Destructive = false, UseStructuredContent = true)]
    [Description("列出本地 KAnim 的符号、哈希和素材帧数。external=true 表示动作引用的符号不在此 Build 中。普通贴图没有 Build 符号。")]
    public CatalogMcpPage<CatalogMcpSymbol> Symbols(string assetId, int offset = 0, int limit = 50,
        CancellationToken cancellationToken = default) => ListSymbols(session.Read(assetId, cancellationToken), offset, limit);

    internal static CatalogMcpPage<CatalogMcpSymbol> ListSymbols(CatalogMcpData data, int offset, int limit)
    {
        var symbols = new Dictionary<int, CatalogMcpSymbol>();
        foreach (var s in data.Build?.Symbols ?? []) symbols[s.Hash] = new(data.Layer(s.Hash), s.Hash, s.Frames.Count, false);
        foreach (var hash in (data.Animation?.Banks ?? []).SelectMany(b => b.Frames)
            .SelectMany(f => f.Elements).Select(e => e.SymbolHash).Distinct())
            symbols.TryAdd(hash, new(data.Layer(hash), hash, 0, true));
        return CatalogMcpPage<CatalogMcpSymbol>.From(symbols.Values.OrderBy(s => s.Name, StringComparer.OrdinalIgnoreCase)
            .ThenBy(s => s.Hash), offset, limit);
    }

    [McpServerTool(Name = "inspect_animation", ReadOnly = true, Destructive = false, UseStructuredContent = true)]
    [Description("列出本地动画内的动作名称、帧率、帧数、时长、引用图层种数。query 可用中文动作关键词或英文名称。")]
    public CatalogMcpPage<CatalogMcpClip> Inspect(string assetId, string? query = null, int offset = 0, int limit = 30,
        CancellationToken cancellationToken = default)
    {
        var data = session.Read(assetId, cancellationToken);
        var terms = CatalogMcpSession.Terms(query);
        var animation = data.Animation ?? throw new McpException("该资源是静态贴图，请选择 KAnim 资源。");
        var clips = animation.Banks.Where(b => terms.All(t => CatalogMcpSession.Matches(b.Name, t)))
            .Select(b => new CatalogMcpClip(b.Name, Fps(b), b.Frames.Count, b.Frames.Count / Fps(b),
                b.Frames.SelectMany(f => f.Elements).Select(e => e.SymbolHash).Distinct().Count()));
        return CatalogMcpPage<CatalogMcpClip>.From(clips, offset, limit);
    }

    [McpServerTool(Name = "get_animation_frame", ReadOnly = true, Destructive = false, UseStructuredContent = true)]
    [Description("传入本地 assetId、inspect_animation 返回的动作名和从 0 开始的帧号，读取图层顺序、透明度和 KAnim 原始矩阵（M02、M12 为平移）。只返回元数据。")]
    public CatalogMcpFrame Frame(string assetId, string animation, int frame, CancellationToken cancellationToken = default)
    {
        var data = session.Read(assetId, cancellationToken);
        return DescribeFrame(data, data.Bank(animation), frame, null);
    }

    [McpServerTool(Name = "get_layer_trajectory", ReadOnly = true, Destructive = false, UseStructuredContent = true)]
    [Description("按本地动作名和图层名称或数字哈希读取轨迹元数据。offset 为起始帧，limit 为帧数，保留同名多实例，空数组表示该帧缺席。")]
    public CatalogMcpPage<CatalogMcpFrame> Trajectory(string assetId, string animation, string layer, int offset = 0,
        int limit = 30, CancellationToken cancellationToken = default) =>
        Track(session.Read(assetId, cancellationToken), animation, layer, offset, limit);

    private static double Fps(KAnimBank bank) => float.IsFinite(bank.Rate) && bank.Rate > 0 ? bank.Rate : 30;

    internal static CatalogMcpPage<CatalogMcpFrame> Track(CatalogMcpData data, string animation, string layer, int offset, int limit)
    {
        var bank = data.Bank(animation);
        var hashes = bank.Frames.SelectMany(f => f.Elements).Select(e => e.SymbolHash).Distinct()
            .Where(h => data.Layer(h).Equals(layer, StringComparison.OrdinalIgnoreCase) || h.ToString() == layer).ToArray();
        if (hashes.Length != 1) throw new McpException("动作中没有此图层或图层名不唯一，请使用 get_animation_frame 返回的 symbolHash。");
        var indices = CatalogMcpPage<int>.From(Enumerable.Range(0, bank.Frames.Count), offset, limit);
        return new(indices.TotalMatches, indices.Items.Select(i => DescribeFrame(data, bank, i, hashes[0])).ToArray(), indices.NextOffset);
    }

    internal static CatalogMcpFrame DescribeFrame(CatalogMcpData data, KAnimBank bank, int index, int? hash)
    {
        if (index < 0 || index >= bank.Frames.Count) throw new McpException($"帧号越界，动作共 {bank.Frames.Count} 帧，从 0 开始。");
        var elements = bank.Frames[index].Elements.Select((element, order) => (element, order))
            .Where(pair => hash == null || pair.element.SymbolHash == hash)
            .Select(pair =>
            {
                var e = pair.element;
                return new CatalogMcpElement(data.Layer(e.SymbolHash), e.SymbolHash, e.FrameNumber, pair.order,
                    e.Alpha, e.M00, e.M01, e.M02, e.M10, e.M11, e.M12);
            }).ToArray();
        return new(index, index / Fps(bank), elements);
    }
}
