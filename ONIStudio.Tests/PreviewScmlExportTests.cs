using System.Drawing;
using System.Drawing.Imaging;
using System.Text.Json;
using System.Xml.Linq;
using ONIStudio;
using Xunit;
using Mode = ONIStudio.PreviewScmlExport.Mode;

public sealed class PreviewScmlExportTests : IDisposable
{
    private readonly DirectoryInfo root = Directory.CreateTempSubdirectory("preview-scml-");
    private readonly StudioStorage storage;
    private readonly string texture;

    public PreviewScmlExportTests()
    {
        storage = new StudioStorage(root.FullName);
        storage.Initialize();
        using var atlas = new Bitmap(4, 4);
        for (int y = 0; y < 4; y++)
        for (int x = 0; x < 4; x++)
            atlas.SetPixel(x, y, y >= 2 ? Color.Blue : x < 2 ? Color.Red : Color.Green);
        using var data = new MemoryStream();
        atlas.Save(data, ImageFormat.Png);
        texture = "data:image/png;base64," + Convert.ToBase64String(data.ToArray());
    }

    public void Dispose() => root.Delete(true);

    private static object Part(int x, int y, double[]? transform = null, double alpha = 1, string layer = "hand") =>
        new { layer, alpha, source = new[] { x, y, 2, 2 }, rect = new[] { -4, -4, 8, 8 },
            transform = transform ?? [0.5, 0, 0, 0.5, 0, 0] };

    private static void CheckImages(string path, params Color[] expected)
    {
        var project = XElement.Load(path);
        var directory = Path.GetDirectoryName(path)!;
        var files = project.Descendants("file").ToArray();
        Assert.Equal(expected.Length, files.Length);
        Assert.Equal(files.Length, Directory.GetFiles(directory, "*.png").Length);
        for (int i = 0; i < files.Length; i++)
        {
            var name = (string)files[i].Attribute("name")!;
            Assert.Equal(name, Path.GetFileName(name));
            using var image = new Bitmap(Path.Combine(directory, name));
            Assert.Equal(new Size(2, 2), image.Size);
            Assert.Equal(expected[i].ToArgb(), image.GetPixel(0, 0).ToArgb());
        }
        foreach (var obj in project.Descendants("object"))
            Assert.InRange((int)obj.Attribute("file")!, 0, files.Length - 1);
    }

    [Fact]
    public void OrdinaryPreviewRoundTripsAllFramesReflectionsAndRepeatedLayers()
    {
        // 90 degrees, scale (2,-3). The second hand shares the same image but not the same timeline.
        var first = Part(0, 0, [0, -1, -1.5, 0, 12, -8], 0.25);
        var second = Part(0, 0, [0.5, 0, 0, 0.5, -4, 6]);
        var json = JsonSerializer.Serialize(new { name = "actor", texture, banks = new[] {
            new { name = "idle", fps = 25d, frames = new object[][] { [first, second], [], [Part(2, 0)] } },
            new { name = "wave", fps = 23.976, frames = new object[][] { [second] } }
        } });
        var path = Assert.Single(PreviewScmlExport.Export(storage, json, true));
        Assert.Equal(Path.Combine(storage.Scml, "actor", "actor.scml"), path);
        CheckImages(path, Color.Red, Color.Green);
        var animations = XElement.Load(path).Descendants("animation").ToArray();
        Assert.Equal(120, (int)animations[0].Attribute("length")!);
        Assert.Equal(42, (int)animations[1].Attribute("interval")!);
        Assert.Equal(23.976, (double)animations[1].Attribute("studio_fps")!);
        var pose = animations[0].Descendants("object").First();
        Assert.Equal(90d, (double)pose.Attribute("angle")!, 5);
        Assert.Equal(2d, (double)pose.Attribute("scale_x")!);
        Assert.Equal(-3d, (double)pose.Attribute("scale_y")!);
        Assert.Equal(6d, (double)pose.Attribute("x")!);
        Assert.Equal(4d, (double)pose.Attribute("y")!);

        // Exercise the real SCML sampler, atlas packer and preview geometry in the reverse direction.
        using var read = JsonDocument.Parse(AnimationReader.ReadScml(path));
        var banks = read.RootElement.GetProperty("banks");
        Assert.Equal(2, banks.GetArrayLength());
        Assert.Equal("idle", banks[0].GetProperty("name").GetString());
        Assert.Equal("wave", banks[1].GetProperty("name").GetString());
        Assert.Equal(25, banks[0].GetProperty("fps").GetInt32());
        var frames = banks[0].GetProperty("frames");
        Assert.Equal(3, frames.GetArrayLength());
        Assert.Equal(2, frames[0].GetArrayLength());
        Assert.NotEqual(frames[0][0].GetProperty("layer").GetString(), frames[0][1].GetProperty("layer").GetString());
        Assert.Equal(0.25, frames[0][0].GetProperty("alpha").GetDouble());
        double[] matrix = [0, -1, -1.5, 0, 12, -8];
        for (int i = 0; i < matrix.Length; i++)
            Assert.Equal(matrix[i], frames[0][0].GetProperty("transform")[i].GetDouble(), 5);
        Assert.Equal(-4d, frames[0][1].GetProperty("transform")[4].GetDouble());
        Assert.Equal(0, frames[1].GetArrayLength());
        Assert.Equal(1, frames[2].GetArrayLength());
        Assert.NotEqual(frames[0][0].GetProperty("source").GetRawText(), frames[2][0].GetProperty("source").GetRawText());
    }

    [Fact]
    public void SplitUsesAtlasBoundaryEvenWhenLayerNamesCoincideAndKeepsEmptyFrames()
    {
        var json = JsonSerializer.Serialize(new { name = "work", texture, sourceSize = new[] { 4, 2 },
            dupeLayers = new[] { "hand" }, dupeBody = "base", banks = new[] {
                new { name = "start", fps = 20, frames = new object[][] { [Part(0, 2), Part(0, 0)], [Part(2, 0)] } },
                new { name = "end", fps = 10, frames = new object[][] { [Part(0, 2)] } }
            } });
        var original = Assert.Single(PreviewScmlExport.Export(storage, json, false));
        CheckImages(original, Color.Red, Color.Green);
        File.WriteAllText(original, "existing user changes");
        var paths = PreviewScmlExport.Export(storage, json, true);
        Assert.Equal(2, paths.Length);
        Assert.NotEqual(original, paths[0]);
        Assert.Equal("existing user changes", File.ReadAllText(original));
        Assert.Equal("work_duplicant.scml", Path.GetFileName(paths[1]));
        CheckImages(paths[0], Color.Red, Color.Green);
        CheckImages(paths[1], Color.Blue);
        foreach (var path in paths)
        {
            using var read = JsonDocument.Parse(AnimationReader.ReadScml(path));
            var banks = read.RootElement.GetProperty("banks");
            Assert.Equal(2, banks.GetArrayLength());
            var frames = banks[0].GetProperty("frames");
            Assert.Equal(2, frames.GetArrayLength());
            Assert.Equal(1, frames[0].GetArrayLength());
            Assert.Equal(path == paths[0] ? 1 : 0, frames[1].GetArrayLength());
            Assert.Equal(path == paths[0] ? 0 : 1, banks[1].GetProperty("frames")[0].GetArrayLength());
        }
    }

    [Fact]
    public void AllModesKeepBankTimingLayerOrderAndSourceIdentityAcrossGaps()
    {
        // Every part is called hand. The red and green hands are native, the blue one is shared.
        var red = Part(0, 0, [0.5, 0, 0, 0.5, 10, 2]);
        var green = Part(2, 0, [0.5, 0, 0, 0.5, 20, 4]);
        var blue = Part(0, 2, [0.5, 0, 0, 0.5, -30, -6]);
        var json = JsonSerializer.Serialize(new { name = "scene", texture, sourceSize = new[] { 4, 2 },
            dupeLayers = new[] { "hand" }, banks = new[] {
                new { name = "work", fps = 20, frames = new object[][] {
                    [red, blue, green], [blue], [red, green], [], [blue, red, green]
                } },
                new { name = "stop", fps = 10, frames = new object[][] { [blue, red] } }
            } });

        void CheckFrames(string path, int[][] expected, int[] stop)
        {
            using var read = JsonDocument.Parse(AnimationReader.ReadScml(path));
            var banks = read.RootElement.GetProperty("banks");
            Assert.Equal(2, banks.GetArrayLength());
            var names = new Dictionary<int, string>();
            for (int i = 0; i < 2; i++)
            {
                Assert.Equal(i == 0 ? "work" : "stop", banks[i].GetProperty("name").GetString());
                Assert.Equal(i == 0 ? 20 : 10, banks[i].GetProperty("fps").GetInt32());
                var frames = banks[i].GetProperty("frames");
                int[][] positions = i == 0 ? expected : [stop];
                Assert.Equal(positions.Length, frames.GetArrayLength());
                for (int f = 0; f < positions.Length; f++)
                {
                    Assert.Equal(positions[f].Length, frames[f].GetArrayLength());
                    for (int j = 0; j < positions[f].Length; j++)
                    {
                        var sprite = frames[f][j];
                        int x = positions[f][j];
                        var matrix = sprite.GetProperty("transform");
                        Assert.Equal((double)x, matrix[4].GetDouble(), 5);
                        Assert.Equal(x / 5d, matrix[5].GetDouble(), 5);
                        var layer = sprite.GetProperty("layer").GetString()!;
                        if (names.TryGetValue(x, out var previous)) Assert.Equal(previous, layer);
                        else
                        {
                            Assert.DoesNotContain(layer, names.Values);
                            names.Add(x, layer);
                        }
                    }
                }
            }
        }

        var target = Assert.Single(PreviewScmlExport.Export(storage, json, Mode.Target));
        var dupe = Assert.Single(PreviewScmlExport.Export(storage, json, Mode.Duplicant));
        var split = PreviewScmlExport.Export(storage, json, Mode.Separate);
        Assert.Equal(2, split.Length);
        Assert.NotEqual(target, split[0]);
        Assert.NotEqual(dupe, split[1]);
        foreach (var path in new[] { target, split[0] })
        {
            Assert.Equal("scene.scml", Path.GetFileName(path));
            CheckImages(path, Color.Red, Color.Green);
            CheckFrames(path, [[10, 20], [], [10, 20], [], [10, 20]], [10]);
        }
        foreach (var path in new[] { dupe, split[1] })
        {
            Assert.Equal("scene_duplicant.scml", Path.GetFileName(path));
            CheckImages(path, Color.Blue);
            CheckFrames(path, [[-30], [-30], [], [], [-30]], [-30]);
        }
        var combined = Assert.Single(PreviewScmlExport.Export(storage, json, Mode.Combined));
        Assert.Equal("scene_combined.scml", Path.GetFileName(combined));
        CheckImages(combined, Color.Red, Color.Blue, Color.Green);
        CheckFrames(combined, [[10, -30, 20], [-30], [10, 20], [], [-30, 10, 20]], [-30, 10]);
        Assert.Equal(5, Directory.EnumerateDirectories(storage.Scml).Count());
    }

    [Fact]
    public void DuplicantRequiresActualPartsWhileSeparateFallsBackToTarget()
    {
        var json = JsonSerializer.Serialize(new { name = "scene", texture, sourceSize = new[] { 4, 2 },
            dupeLayers = new[] { "hand" }, banks = new[] {
                new { name = "work", fps = 20, frames = new object[][] { [Part(0, 0)] } }
            } });
        var error = Assert.Throws<InvalidDataException>(() => PreviewScmlExport.Export(storage, json, Mode.Duplicant));
        Assert.Contains("复制人", error.Message);
        Assert.Empty(Directory.EnumerateFileSystemEntries(storage.Scml));
        var path = Assert.Single(PreviewScmlExport.Export(storage, json, Mode.Separate));
        Assert.Equal("scene.scml", Path.GetFileName(path));
        CheckImages(path, Color.Red);
    }

    [Fact]
    public void EmptyAnimationKeepsAllFramesAndDoesNotCreateSpuriousDuplicantProject()
    {
        var json = JsonSerializer.Serialize(new { name = "blank", texture, sourceSize = new[] { 4, 2 },
            banks = new[] { new { name = "idle", fps = 20, frames = new object[][] { [], [], [] } } } });
        var path = Assert.Single(PreviewScmlExport.Export(storage, json, true));
        Assert.Single(Directory.EnumerateDirectories(storage.Scml));
        Assert.Empty(XElement.Load(path).Descendants("object_ref"));
        using var read = JsonDocument.Parse(AnimationReader.ReadScml(path));
        var frames = read.RootElement.GetProperty("banks")[0].GetProperty("frames");
        Assert.Equal(3, frames.GetArrayLength());
        foreach (var frame in frames.EnumerateArray()) Assert.Equal(0, frame.GetArrayLength());
    }

    [Fact]
    public void InvalidSliceLeavesNoStagingOrPartialProjectAndPreservesOtherFiles()
    {
        var existing = Path.Combine(storage.Scml, "keep.txt");
        File.WriteAllText(existing, "keep");
        var json = JsonSerializer.Serialize(new { name = "../outside", texture, banks = new[] {
            new { name = "idle", fps = 30, frames = new object[][] { [Part(0, 0, layer: "../sprite"), Part(3, 0)] } }
        } });
        Assert.Throws<InvalidDataException>(() => PreviewScmlExport.Export(storage, json, false));
        Assert.Equal(existing, Assert.Single(Directory.EnumerateFileSystemEntries(storage.Scml)));
        Assert.Equal("keep", File.ReadAllText(existing));
    }
}
