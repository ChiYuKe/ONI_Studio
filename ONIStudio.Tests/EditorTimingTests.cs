using System.Drawing;
using System.Drawing.Imaging;
using System.Text.Json;
using System.Xml.Linq;
using KAnimGui.KAnimCore;
using ONIStudio;
using Xunit;

public sealed class EditorTimingTests
{
    [Theory]
    [InlineData("linear", 8)]
    [InlineData("instant", 0)]
    [InlineData("smooth", 5)]
    public void SampleUsesOutgoingCurveAndHoldsEndpoints(string curve, double expected)
    {
        var layer = new EditorScml.Layer("part", "", [new(2,0,0,0,100,100,curve), new(6,32,-32,360,132,68)], false);
        Assert.Equal(new EditorScml.Key(3,expected,-expected,360*expected/32,100+expected,100-expected,curve),
            EditorScml.Sample(layer, 3));
        Assert.Equal(layer.keys[0] with { frame = 0 }, EditorScml.Sample(layer, 0));
        Assert.Equal(layer.keys[1], EditorScml.Sample(layer, 6));
        Assert.Equal(layer.keys[1] with { frame = 8 }, EditorScml.Sample(layer, 8));
        Assert.Equal(new EditorScml.Key(4,0,0,0,100,100), EditorScml.Sample(layer with { keys = [] }, 4));
    }

    [Fact]
    public void LegacyDraftDefaultsAndUnsupportedCurve()
    {
        var draft = JsonSerializer.Deserialize<EditorScml.Draft>("""
            {"name":"demo","animation":"idle","fps":24,"frames":3,"layers":[{"name":"part","png":"",
             "keys":[{"frame":0,"x":1,"y":2,"angle":0,"scale":100,"opacity":100}],"hidden":false}]}
            """)!;
        Assert.True(draft.looping);
        var key = draft.layers[0].keys[0];
        Assert.Equal("linear", key.interpolation);
        draft.layers[0].keys[0] = key with { interpolation = "unsupported" };
        Assert.Throws<InvalidDataException>(() => EditorScml.Validate(draft));
    }

    [Fact]
    public void SavedClipsRetainTimingAndMatchKanimFrames()
    {
        var root = Directory.CreateTempSubdirectory("studio-timing-");
        try
        {
            var storage = new StudioStorage(root.FullName);
            storage.Initialize();
            using var bitmap = new Bitmap(4, 4);
            bitmap.SetPixel(1, 1, Color.Red);
            using var stream = new MemoryStream();
            bitmap.Save(stream, ImageFormat.Png);
            var layer = new EditorScml.Layer("part", "data:image/png;base64," + Convert.ToBase64String(stream.ToArray()),
                [new(0,0,0,0,100,100,"smooth"), new(4,32,0,0,100,100,"instant"), new(6,4,0,0,100,100,"smooth")], false);
            var draft = new EditorScml.Draft("demo", "once", 25, 9, [layer], looping:false);
            var path = EditorScml.Save(storage, draft with { additional = [draft with { animation = "cycle", looping = true }] });
            Assert.Throws<UnauthorizedAccessException>(() => EditorScml.Read(path, _ => throw new UnauthorizedAccessException()));
            var validated = new List<string>();
            var loaded = EditorScml.Read(path, validated.Add)!;
            Assert.Single(validated);
            Assert.False(loaded.looping);
            Assert.True(Assert.Single(loaded.additional!).looping);
            Assert.Equal(layer.keys, loaded.layers[0].keys);
            ScmlToKanimExporter.Read(path, true, true, (_, anim, _) =>
            {
                Assert.Equal(2, anim.Banks.Count);
                foreach (var bank in anim.Banks)
                {
                    Assert.Equal(draft.frames, bank.Frames.Count);
                    for (int frame = 0; frame < draft.frames; frame++)
                        Assert.Equal((float)(EditorScml.Sample(layer, frame).x * 2), bank.Frames[frame].Elements[0].M02, 4);
                }
                return true;
            });
            var xml = XElement.Load(path);
            xml.Descendants("animation").Attributes("looping").Remove();
            xml.Descendants("key").Attributes("studio_interpolation").Remove();
            xml.Save(path);
            var legacy = EditorScml.Read(path)!;
            Assert.True(legacy.looping);
            Assert.Equal("linear", legacy.layers[0].keys[^1].interpolation);
        }
        finally { root.Delete(true); }
    }
}
