using KanimLib;
using ONIStudio;
using ModelContextProtocol;
using Xunit;

public sealed class CatalogMcpTests
{
    [Fact]
    public void ChineseTermsCanBeCombinedWithoutWhitespace()
    {
        var terms = CatalogMcpSession.Terms("复制人挥手 打招呼");
        Assert.Equal(new[] { "复制人", "挥手", "打招呼" }, terms);
        Assert.True(CatalogMcpSession.Matches("anim_bionic_interacts", terms[0]));
        Assert.True(CatalogMcpSession.Matches("Wave_pre", terms[1]));
        Assert.True(CatalogMcpSession.Matches("greeting", terms[2]));
        Assert.False(CatalogMcpSession.Matches("idle", terms[1]));
        Assert.False(CatalogMcpSession.Matches("walls_waves01_kanim", terms[1]));
        Assert.False(CatalogMcpSession.Matches("fossilsculpture_idle_shellonoidis_kanim", terms[1]));
    }

    [Fact]
    public void IdDistinguishesBundlesWithIdenticalTextureIds()
    {
        var entry = new LocalOniCatalog.Entry("one.assets", default, "base", "first", 123);
        Assert.NotEqual(CatalogMcpSession.Id(entry), CatalogMcpSession.Id(entry with { File = "two.assets" }));
        Assert.Equal(CatalogMcpSession.Id(entry), CatalogMcpSession.Id(entry with { Modified = DateTime.UtcNow }));
    }

    [Fact]
    public void SymbolAndFrameMetadataPreserveDuplicatesGapsAndOrder()
    {
        var anim = new KAnim();
        var bank = new KAnimBank(anim) { Name = "wave", Rate = 20 };
        anim.Banks.Add(bank);
        var frame = new KAnimFrame(bank);
        bank.Frames.AddRange([frame, new KAnimFrame(bank)]);
        var hand = "hand_paint".KHash();
        frame.Elements.AddRange([
            new(frame) { SymbolHash = hand, M02 = 7 },
            new(frame) { SymbolHash = "snapto_headshape".KHash() },
            new(frame) { SymbolHash = hand, M02 = -4 }
        ]);
        var build = new KBuild();
        build.Symbols.Add(new(build) { Hash = hand });
        build.SymbolNames.Add(hand, "hand_paint");
        var data = new CatalogMcpData(new("1", "demo", "KAnim", "test", null, true, []), anim, build, 64, 64);
        Assert.True(CatalogMcpSession.IsDupe(anim));
        var symbols = CatalogMcpTools.ListSymbols(data, 0, 10);
        Assert.Equal(2, symbols.TotalMatches);
        Assert.Equal("snapto_headshape", Assert.Single(symbols.Items, s => s.External).Name);
        var start = CatalogMcpTools.Track(data, "WAVE", "hand_paint", 0, 1);
        Assert.Equal(1, start.NextOffset);
        var elements = Assert.Single(start.Items).Elements;
        Assert.Equal(new[] { 0, 2 }, elements.Select(e => e.Order));
        Assert.Equal(new[] { 7f, -4f }, elements.Select(e => e.M02));
        var end = CatalogMcpTools.Track(data, "wave", hand.ToString(), 1, 1);
        Assert.Empty(Assert.Single(end.Items).Elements);
        Assert.Equal(.05, end.Items[0].Seconds, 5);
        Assert.Null(end.NextOffset);
        Assert.Throws<McpException>(() => CatalogMcpTools.Track(data, "wave", "missing", 0, 1));
        Assert.Throws<McpException>(() => CatalogMcpTools.DescribeFrame(data, bank, 2, null));
        Assert.Throws<McpException>(() => CatalogMcpTools.ListSymbols(data, -1, 1));
    }

    [Fact]
    public void InvalidTypeAndCancelledScanDoNotRequireInstalledGame()
    {
        var tools = new CatalogMcpTools(new CatalogMcpSession());
        Assert.Throws<McpException>(() => tools.Search(type: "unknown"));
        Assert.Throws<McpException>(() => tools.Search(offset: -1));
        Assert.Throws<OperationCanceledException>(() => tools.Search(cancellationToken: new(true)));
    }
}
