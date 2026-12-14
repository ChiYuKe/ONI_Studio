using System.Drawing;
using System.Drawing.Imaging;
using KAnimGui.Mcp.Animation;
using ONIStudio;
using ModelContextProtocol;
using Xunit;
using static ONIStudio.EditorScml;

public sealed class ActorPreviewTests
{
    private static string Sprite(Color left, Color? right = null, int width = 4, int height = 4)
    {
        using var image = new Bitmap(width, height);
        using (var graphics = Graphics.FromImage(image))
        {
            graphics.Clear(left);
            if (right is Color color)
            {
                using var brush = new SolidBrush(color);
                graphics.FillRectangle(brush, width / 2, 0, width / 2, height);
            }
        }
        using var bytes = new MemoryStream();
        image.Save(bytes, ImageFormat.Png);
        return "data:image/png;base64," + Convert.ToBase64String(bytes.ToArray());
    }

    private static AnimationSession Start(Draft draft)
    {
        var session = new AnimationSession(new StudioStorage(Path.GetTempPath()));
        session.Start(draft, false, false);
        return session;
    }

    [Fact]
    public void MirroringReflectsPixelsAboutCenterAndDoesNotNegateBakedAngleTwice()
    {
        var sprite = Sprite(Color.Red, Color.Blue, 16, 8);
        var clip = new Draft("demo", "turn", 24, 2, [new("hand", sprite,
            [new(0, 3, 2, 0, 100, 100), new(1, 2, 0, 90, 100, 100)], false,
            actorId: "A", anchors: [new("tip", 4, 0)])],
            actors: [new("A", "demo", "turn", 2, 24, x: 3, y: -2, mirrored: true)]);
        using var bytes = new MemoryStream(Convert.FromBase64String(AnimationFrameRenderer.Render(clip, 0, 128)));
        using var straight = new Bitmap(bytes);
        Assert.Equal(Color.Blue.ToArgb(), straight.GetPixel(40, 64).ToArgb());
        Assert.Equal(Color.Red.ToArgb(), straight.GetPixel(88, 64).ToArgb());

        var strip = new ReviewTools(Start(clip)).Preview(frames: [1], size: 128, cameraSize: 32,
            cameraX: 1, cameraY: -2, showAnchors: true);
        using var stream = new MemoryStream(Convert.FromBase64String(strip.PngBase64));
        using var rotated = new Bitmap(stream);
        Assert.Equal(Color.Red.ToArgb(), rotated.GetPixel(64, 48).ToArgb());
        Assert.Equal(Color.Blue.ToArgb(), rotated.GetPixel(72, 80).ToArgb());
        Assert.Equal(Color.Yellow.ToArgb(), rotated.GetPixel(64, 80).ToArgb());
        Assert.Equal(0, rotated.GetPixel(40, 64).A);
    }

    [Fact]
    public void FixedCameraAndTemporaryIsolationKeepParentMotionWithoutChangingProject()
    {
        var clip = new Draft("demo", "duel", 24, 3, [
            new("fx", Sprite(Color.Lime), [], false, actorId: "A"),
            new("other", Sprite(Color.Blue), [], false, actorId: "B"),
            new("hand", Sprite(Color.Red), [], false, parent: "arm", actorId: "A"),
            new("arm", Sprite(Color.Black, width: 16), [new(0, 0, 0, 0, 100, 100), new(2, 4, 0, 0, 100, 100)], false, actorId: "A")
        ], actors: [new("A", "demo", "duel", 3, 24, x: 100, y: 50), new("B", "demo", "duel", 3, 24, x: 100, y: 50)]);
        var session = Start(clip);
        var tools = new ReviewTools(session);
        var strip = tools.Preview(frames: [2, 0, 2], size: 64, cameraX: 100, cameraY: 50, cameraSize: 32, zoom: 2,
            actorId: "A", layers: ["other", "hand", "fx"], hideLayers: ["fx"], checkerboard: true);
        Assert.Equal(new[] { 2, 0, 2 }, strip.FrameIndices);
        Assert.Equal(strip.FrameIndices.Select(f => new ReviewCrop(f, 92, 42, 16, 16)), strip.Crops);
        using var stream = new MemoryStream(Convert.FromBase64String(strip.PngBase64));
        using var image = new Bitmap(stream);
        Assert.Equal(new Size(192, 64), image.Size);
        Assert.Equal(Color.Red.ToArgb(), image.GetPixel(48, 32).ToArgb());
        Assert.Equal(Color.Red.ToArgb(), image.GetPixel(96, 32).ToArgb());
        Assert.Equal(Color.Red.ToArgb(), image.GetPixel(176, 32).ToArgb());
        Assert.Equal(Color.Silver.ToArgb(), image.GetPixel(32, 32).ToArgb());
        Assert.Equal(Color.Gainsboro.ToArgb(), image.GetPixel(40, 16).ToArgb());

        var full = tools.Preview(frames: [0], size: 64, cameraX: 100, cameraY: 50, cameraSize: 16);
        using var fullStream = new MemoryStream(Convert.FromBase64String(full.PngBase64));
        using var all = new Bitmap(fullStream);
        Assert.Equal(Color.Lime.ToArgb(), all.GetPixel(32, 32).ToArgb());
        Assert.Same(clip, session.Current);
        Assert.Equal(0, session.Inspect(false).UndoCount);
    }

    [Fact]
    public void OverlayUsesOriginalPaletteAndSourceFrameOrderUnderCurrentActorRoot()
    {
        var actor = new Actor("A", "demo", "wave", 3, 12, x: 10, scale: 200, mirrored: true);
        var original = new TemplateTrack("green", "hand", "demo", 0, [0, 0, 2, 2],
            [new(0, 4, 0, 0, 100, 100), new(1, 6, 0, 0, 100, 100)], [0, 1, -1],
            [[1, 0, 0, 1, 4, 0], [1, 0, 0, 1, 6, 0]]);
        var replacement = Sprite(Color.Blue, width: 2, height: 2);
        var clip = new Draft("demo", "wave", 24, 6, [
            new("hand", replacement, [], false, actorId: "A", templateTrack: original),
            new("sleeve", replacement, [], false, actorId: "A",
                templateTrack: original with { asset = "red", drawOrder = [1, 0, -1] })
        ], actors: [actor]);
        var root = Blank("demo") with { additional = [clip], palette = [
            new("green", Sprite(Color.Lime, width: 2, height: 2), [], false),
            new("red", Sprite(Color.Red, width: 2, height: 2), [], false)] };
        var strip = new ReviewTools(Start(root)).Preview("wave", frames: [0, 2, 4], size: 128,
            cameraSize: 32, overlayTemplate: true);
        using var stream = new MemoryStream(Convert.FromBase64String(strip.PngBase64));
        using var image = new Bitmap(stream);
        var first = image.GetPixel(72, 64);
        Assert.InRange((int)first.A, 100, 104);
        Assert.True(first.G > first.R);
        var second = image.GetPixel(128 + 56, 64);
        Assert.InRange((int)second.A, 100, 104);
        Assert.True(second.R > second.G);
        Assert.Equal(0, image.GetPixel(256 + 56, 64).A);
        Assert.Equal(Color.Blue.ToArgb(), image.GetPixel(256 + 104, 64).ToArgb());
    }

    [Fact]
    public void InvalidFiltersFramesAndCameraAreRejected()
    {
        var tools = new ReviewTools(Start(Blank("demo")));
        Assert.Throws<McpException>(() => tools.Preview(frames: []));
        Assert.Throws<McpException>(() => tools.Preview(frames: new int[17]));
        Assert.Throws<McpException>(() => tools.Preview(frames: [0, 48]));
        Assert.Throws<McpException>(() => tools.Preview(frames: [-1]));
        Assert.Throws<McpException>(() => tools.Preview(actorId: "ghost"));
        Assert.Throws<McpException>(() => tools.Preview(layers: ["ghost"]));
        Assert.Throws<McpException>(() => tools.Preview(hideLayers: ["ghost"]));
        Assert.Throws<McpException>(() => tools.Preview(cameraSize: -1));
        Assert.Throws<McpException>(() => tools.Preview(cameraX: double.NaN));
        Assert.Throws<McpException>(() => tools.Preview(zoom: 0));
        Assert.Throws<McpException>(() => tools.Preview(overlayTemplate: true));
    }
}
