using System.Drawing;
using System.Drawing.Imaging;
using ONIStudio;
using Xunit;

public sealed class AnimationFrameRendererTests
{
    private static string Sprite(int width, int height, Color color)
    {
        using var bitmap = new Bitmap(width, height);
        using (var graphics = Graphics.FromImage(bitmap)) graphics.Clear(color);
        using var stream = new MemoryStream();
        bitmap.Save(stream, ImageFormat.Png);
        return "data:image/png;base64," + Convert.ToBase64String(stream.ToArray());
    }

    [Fact]
    public void PreviewUsesEditorLayerOrderAndTransparentMargins()
    {
        var draft = EditorScml.Blank("demo") with { layers = [
            new("hidden", Sprite(12, 12, Color.Green), [], true),
            new("front", Sprite(4, 4, Color.Red), [], false),
            new("back", Sprite(8, 8, Color.Blue), [], false)
        ] };
        using var stream = new MemoryStream(Convert.FromBase64String(AnimationFrameRenderer.Render(draft, 0, 96)));
        using var frame = new Bitmap(stream);
        Assert.Equal(ImageFormat.Png.Guid, frame.RawFormat.Guid);
        Assert.Equal(new Size(96, 96), frame.Size);
        Assert.Equal(Color.Red.ToArgb(), frame.GetPixel(48, 48).ToArgb());
        Assert.Equal(Color.Blue.ToArgb(), frame.GetPixel(66, 48).ToArgb());
        Assert.Equal(0, frame.GetPixel(78, 48).A);
    }

    [Fact]
    public void IntermediateFrameUsesCenteredRotationScaleOffsetAndOpacity()
    {
        var draft = EditorScml.Blank("demo") with { layers = [
            new("bar", Sprite(12, 4, Color.Red), [new(0, 0, 0, 0, 75, 100), new(2, 4, 2, 180, 25, 0)], false)
        ] };
        using var stream = new MemoryStream(Convert.FromBase64String(AnimationFrameRenderer.Render(draft, 1, 96)));
        using var frame = new Bitmap(stream);
        // At 6 pixels per unit the bar is 12 x 36 centred at (60, 54).
        Assert.InRange((int)frame.GetPixel(60, 67).A, 126, 129);
        Assert.Equal(0, frame.GetPixel(48, 54).A);
        Assert.Equal(0, frame.GetPixel(60, 80).A);
    }

    [Fact]
    public void InvalidFrameOrCanvasIsRejected()
    {
        var draft = EditorScml.Blank("demo");
        Assert.Throws<ArgumentOutOfRangeException>(() => AnimationFrameRenderer.Render(draft, draft.frames, 96));
        Assert.Throws<ArgumentOutOfRangeException>(() => AnimationFrameRenderer.Render(draft, 0, 0));
        Assert.Throws<ArgumentOutOfRangeException>(() => AnimationFrameRenderer.Render(draft, 0, 4097));
    }
}
