using System.Buffers.Binary;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using KAnimGui.Mcp.Animation;
using static ONIStudio.EditorScml;

namespace ONIStudio;

internal static class AnimationFrameRenderer
{
    private const string Prefix = "data:image/png;base64,";

    internal sealed record View(double X, double Y, double Side, HashSet<string>? Layers = null,
        bool Checkerboard = false, bool ShowAnchors = false, IReadOnlyDictionary<string, string>? Templates = null);

    // PreviewCanvas fits the unanimated bank, including hidden layers. Keep that
    // camera fixed even when a review temporarily isolates a character or a part.
    internal static double DefaultSide(Draft clip) => clip.layers.Select(LongestSide).DefaultIfEmpty(1).Max() / .75;

    internal static string Render(Draft animation, int frame, int size)
    {
        if (frame < 0 || frame >= animation.frames) throw new ArgumentOutOfRangeException(nameof(frame));
        if (size is < 1 or > 4096) throw new ArgumentOutOfRangeException(nameof(size));
        using var canvas = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        DrawFrame(canvas, animation, frame, new View(0, 0, DefaultSide(animation)));
        using var output = new MemoryStream();
        canvas.Save(output, ImageFormat.Png);
        return Convert.ToBase64String(output.GetBuffer(), 0, (int)output.Length);
    }

    internal static void DrawFrame(Bitmap canvas, Draft clip, int frame, View view)
    {
        var size = canvas.Width;
        var zoom = (float)(size / view.Side);
        var baked = RigTools.BakeFrame(clip, frame);
        var visible = AnimationSession.Visible(baked, frame);
        using var graphics = Graphics.FromImage(canvas);
        graphics.Clear(view.Checkerboard ? Color.Gainsboro : Color.Transparent);
        if (view.Checkerboard)
        {
            for (int y = 0; y < size; y += 8)
                for (int x = y % 16; x < size; x += 16)
                    graphics.FillRectangle(Brushes.Silver, x, y, 8, 8);
        }

        PointF Screen(double x, double y) => new(size / 2f + zoom * (float)(x - view.X),
            size / 2f + zoom * (float)(y - view.Y));
        bool Included(Layer layer) => view.Layers == null || view.Layers.Contains(layer.name);

        void DrawSprite(Graphics target, string png, Key pose, bool flipX)
        {
            if (pose.opacity <= 0) return;
            using var input = new MemoryStream(Convert.FromBase64String(png[Prefix.Length..]));
            using var image = Image.FromStream(input);
            using var attributes = new ImageAttributes();
            attributes.SetColorMatrix(new ColorMatrix { Matrix33 = (float)(pose.opacity / 100) });
            attributes.SetWrapMode(WrapMode.TileFlipXY);
            target.PixelOffsetMode = PixelOffsetMode.Half;
            target.InterpolationMode = InterpolationMode.HighQualityBilinear;
            target.ResetTransform();
            var center = Screen(pose.x, pose.y);
            target.TranslateTransform(center.X, center.Y);
            // BakeFrame has already reflected the angle. Flip only image-local X about the centre.
            target.RotateTransform((float)pose.angle);
            var scale = zoom * (float)(pose.scale / 100);
            target.ScaleTransform(flipX ? -scale : scale, scale);
            target.TranslateTransform(-image.Width / 2f, -image.Height / 2f);
            target.DrawImage(image, new Rectangle(0, 0, image.Width, image.Height),
                0, 0, image.Width, image.Height, GraphicsUnit.Pixel, attributes);
        }

        List<PointF>? anchors = view.ShowAnchors ? [] : null;
        for (var i = visible.Length - 1; i >= 0; i--)
        {
            var layer = baked.layers[visible[i]];
            if (layer.hidden || !Included(layer)) continue;
            var pose = Sample(layer, frame);
            if (pose.opacity <= 0) continue;
            DrawSprite(graphics, layer.png, pose, layer.flipX);
            if (anchors == null || layer.anchors == null) continue;
            foreach (var anchor in layer.anchors)
            {
                var (x, y) = RigTools.WorldPoint(layer, frame, anchor.x, anchor.y);
                anchors.Add(Screen(x, y));
            }
        }
        graphics.ResetTransform();

        if (view.Templates is { } sprites)
        {
            // Composite the original pose first: reducing each part's alpha individually
            // would let normally occluded features show through the reference image.
            using var reference = new Bitmap(size, size, PixelFormat.Format32bppArgb);
            using (var target = Graphics.FromImage(reference))
            {
                foreach (var actor in clip.actors ?? [])
                {
                    if (actor.hidden) continue;
                    int source = ActorTools.SourceFrame(frame, clip.fps, actor);
                    var tracks = clip.layers.Where(l => l.actorId == actor.id && Included(l) &&
                        l.templateTrack != null && l.templateTrack.drawOrder[source] >= 0)
                        .OrderByDescending(l => l.templateTrack!.drawOrder[source]);
                    foreach (var layer in tracks)
                    {
                        var track = layer.templateTrack!;
                        var local = Sample(layer with { keys = track.keys }, source);
                        DrawSprite(target, sprites[track.asset], RigTools.ApplyRoot(local, actor), actor.mirrored);
                    }
                }
            }
            using var tint = new ImageAttributes();
            tint.SetColorMatrix(new ColorMatrix { Matrix00 = .5f, Matrix42 = .25f, Matrix33 = .4f });
            graphics.DrawImage(reference, new Rectangle(0, 0, size, size), 0, 0, size, size, GraphicsUnit.Pixel, tint);
        }
        if (anchors != null)
        {
            foreach (var p in anchors)
            {
                graphics.FillEllipse(Brushes.Black, p.X - 4, p.Y - 4, 8, 8);
                graphics.FillEllipse(Brushes.Yellow, p.X - 3, p.Y - 3, 6, 6);
            }
        }
    }

    // Read only the PNG signature and IHDR dimensions for layout. Decode one image at a time.
    private static int LongestSide(Layer layer)
    {
        Span<byte> header = stackalloc byte[24];
        if (!layer.png.StartsWith(Prefix, StringComparison.Ordinal) || layer.png.Length < Prefix.Length + 32 ||
            !Convert.TryFromBase64Chars(layer.png.AsSpan(Prefix.Length, 32), header, out var count) || count != 24 ||
            BinaryPrimitives.ReadUInt64BigEndian(header) != 0x89504E470D0A1A0AUL || !header[12..16].SequenceEqual("IHDR"u8))
            throw new InvalidDataException($"图层 {layer.name} 缺少有效的 PNG 图片。");
        var width = BinaryPrimitives.ReadInt32BigEndian(header[16..]);
        var height = BinaryPrimitives.ReadInt32BigEndian(header[20..]);
        if (width <= 0 || height <= 0) throw new InvalidDataException($"图层 {layer.name} 的 PNG 尺寸无效。");
        return Math.Max(width, height);
    }
}
