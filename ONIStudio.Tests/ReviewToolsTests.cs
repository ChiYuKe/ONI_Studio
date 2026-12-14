using System.Drawing;
using KAnimGui.Mcp.Animation;
using ONIStudio;
using ModelContextProtocol;
using Xunit;
using static ONIStudio.EditorScml;

public sealed class ReviewToolsTests
{
    private const string Png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    private static ReviewTools Tools(Draft draft)
    {
        var session = new AnimationSession(new StudioStorage(Path.GetTempPath()));
        session.Start(draft, false, false);
        return new ReviewTools(session);
    }

    [Fact]
    public void StripSamplesInclusiveRangeAndPreservesAlpha()
    {
        var fade = new Draft("demo", "fade", 24, 8, [new("dot", Png,
            [new(1, 0, 0, 0, 100, 100), new(7, 0, 0, 0, 100, 0)], false)]);
        var tools = Tools(Blank("demo") with { additional = [fade] });
        var strip = tools.Preview("fade", 1, 7, 3, 64);
        Assert.Equal(new[] { 1, 4, 7 }, strip.FrameIndices);
        using var data = new MemoryStream(Convert.FromBase64String(strip.PngBase64));
        using var image = new Bitmap(data);
        Assert.Equal(new Size(192, 64), image.Size);
        Assert.Equal(255, image.GetPixel(32, 32).A);
        Assert.InRange((int)image.GetPixel(96, 32).A, 126, 129);
        Assert.Equal(0, image.GetPixel(160, 32).A);
        Assert.Equal(new[] { 6, 7 }, tools.Preview("fade", 6).FrameIndices);
        Assert.Equal(new[] { 3 }, tools.Preview("fade", 3, count: 1).FrameIndices);
    }

    [Fact]
    public void StripRejectsInvalidOrOversizedRequests()
    {
        var tools = Tools(Blank("demo"));
        Assert.Throws<McpException>(() => tools.Preview(count: 17));
        Assert.Throws<McpException>(() => tools.Preview(size: 257));
        Assert.Throws<McpException>(() => tools.Preview(startFrame: 5, endFrame: 4));
        Assert.Throws<McpException>(() => tools.Preview(endFrame: 48));
        Assert.Throws<McpException>(() => tools.Preview("missing"));
        Assert.Throws<OperationCanceledException>(() => tools.Preview(cancellationToken: new CancellationToken(true)));
    }

    [Fact]
    public void LoopChecksUseWorldTransformsAndIgnoreContinuousRotation()
    {
        var clip = new Draft("demo", "move", 24, 12, [
            new("base", Png, [new(0, 0, 0, 0, 100, 100), new(11, 55, 0, 0, 100, 100)], true),
            new("child", Png, [], false, parent: "base"),
            new("rotor", Png, [new(0, 0, 0, 0, 100, 100), new(11, 0, 0, 330, 100, 100)], false)
        ]);
        var report = Tools(clip).ValidateAnimation();
        Assert.True(report.Valid);
        var issue = Assert.Single(report.Issues);
        Assert.Equal("loop_jump", issue.Code);
        Assert.Equal("child", issue.Layer);
        Assert.Equal(11, issue.Frame);
        Assert.Empty(Tools(clip with { looping = false }).ValidateAnimation().Issues);
    }

    [Fact]
    public void EmptyClipIsInvalidAndContentErrorsHavePriorityOverWarnings()
    {
        var layers = Enumerable.Range(0, 65).Select(n => new Layer($"empty{n}", Png,
            [new(0, 0, 0, 0, 100, 0)], false)).Append(new Layer("broken", "bad", [], true)).ToArray();
        var tools = Tools(Blank("demo") with { additional = [new("demo", "broken", 24, 1, layers)] });
        Assert.Equal("empty_clip", Assert.Single(tools.ValidateAnimation().Issues).Code);
        var report = tools.ValidateAnimation("broken");
        Assert.False(report.Valid);
        Assert.True(report.Truncated);
        Assert.Equal(64, report.Issues.Length);
        Assert.Equal(1, report.ErrorCount);
        Assert.Equal(66, report.WarningCount);
        Assert.Equal("invalid_png", report.Issues[0].Code);
        Assert.Contains(report.Issues, i => i.Code == "no_visible_layers");
    }
}
