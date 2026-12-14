using System.Drawing;
using System.Drawing.Imaging;
using System.Text.Json;
using ONIStudio;
using Xunit;

public sealed class EditorImportTests : IDisposable
{
    private readonly DirectoryInfo root = Directory.CreateTempSubdirectory("studio-scml-");
    private readonly StudioStorage storage;

    public EditorImportTests()
    {
        storage = new StudioStorage(root.FullName);
        storage.Initialize();
    }

    public void Dispose() => root.Delete(true);

    [Fact]
    public void OpensAllAnimationsInOrderWithIndependentLayersAndEmbeddedAtlas()
    {
        var source = root.CreateSubdirectory("原工程");
        var sprite = Path.Combine(source.CreateSubdirectory("images").FullName, "leg_0.png");
        using var image = new Bitmap(4, 8);
        image.SetPixel(1, 1, Color.Red);
        image.Save(sprite, ImageFormat.Png);
        var path = Path.Combine(source.FullName, "demo.SCML");
        const string xml = """
            <spriter_data>
              <folder id="1"><file id="7" name="images/leg_0.png" pivot_x="0.5" pivot_y="0.5"/></folder>
              <entity id="0" name="storageLocker">
                <animation id="4" name="on" length="132" interval="33">
                  <mainline><key id="0">
                    <object_ref timeline="2" key="1" z_index="0"/>
                    <object_ref timeline="3" key="1" z_index="1"/>
                  </key></mainline>
                  <timeline id="2" name="leg_1"><key id="1"><object folder="1" file="7"/></key></timeline>
                  <timeline id="3" name="leg_0"><key id="1"><object folder="1" file="7" x="3" y="5"/></key></timeline>
                </animation>
                <animation id="1" name="working" length="100" interval="50" looping="false">
                  <mainline><key id="0">
                    <bone_ref id="0" timeline="5" key="0"/>
                    <object_ref timeline="4" key="0" parent="0"/>
                  </key></mainline>
                  <timeline id="4" name="leg_0">
                    <key id="0"><object folder="1" file="7"/></key>
                    <key id="1" time="100"><object folder="1" file="7" x="10"/></key>
                  </timeline>
                  <timeline id="5" name="root"><key id="0"><bone x="2"/></key></timeline>
                </animation>
              </entity>
            </spriter_data>
            """;
        File.WriteAllText(path, xml);

        using var doc = JsonDocument.Parse(AnimationReader.ReadScml(path));
        var asset = doc.RootElement;
        Assert.Equal("storageLocker", asset.GetProperty("name").GetString());
        var banks = asset.GetProperty("banks");
        Assert.Equal(2, banks.GetArrayLength());
        Assert.Equal("on", banks[0].GetProperty("name").GetString());
        Assert.Equal(4, banks[0].GetProperty("frames").GetArrayLength());
        var frame = banks[0].GetProperty("frames")[0];
        Assert.Equal("leg_0", frame[0].GetProperty("layer").GetString());
        Assert.Equal("leg_1", frame[1].GetProperty("layer").GetString());
        Assert.Equal(6, frame[0].GetProperty("transform")[4].GetDouble());
        Assert.Equal(-10, frame[0].GetProperty("transform")[5].GetDouble());
        Assert.Equal("working", banks[1].GetProperty("name").GetString());
        Assert.Equal(20, banks[1].GetProperty("fps").GetDouble());
        Assert.Equal(14, banks[1].GetProperty("frames")[1][0].GetProperty("transform")[4].GetDouble());
        const string prefix = "data:image/png;base64,";
        var texture = asset.GetProperty("texture").GetString()!;
        Assert.StartsWith(prefix, texture);
        using var stream = new MemoryStream(Convert.FromBase64String(texture[prefix.Length..]));
        using var atlas = new Bitmap(stream);
        Assert.Equal(Color.Red.ToArgb(), atlas.GetPixel(1, 1).ToArgb());
        Assert.Equal(xml, File.ReadAllText(path));
        Assert.Empty(Directory.GetFileSystemEntries(storage.Input));
        Assert.Empty(Directory.GetFiles(storage.Output, "*", SearchOption.AllDirectories));
        Assert.Empty(Directory.GetFileSystemEntries(storage.Temp));
    }

    [Theory]
    [InlineData("missing.png")]
    [InlineData("../outside.png")]
    public void ReportsUnavailableSpritesWithoutImportingOtherFiles(string reference)
    {
        File.WriteAllText(Path.Combine(root.FullName, "outside.png"), "outside");
        var path = Path.Combine(root.CreateSubdirectory("source").FullName, "demo.scml");
        File.WriteAllText(path, $$"""
            <spriter_data>
              <folder><file id="0" name="{{reference}}"/></folder>
              <entity name="demo"><animation name="idle"/></entity>
            </spriter_data>
            """);
        var error = Assert.Throws<InvalidDataException>(() => AnimationReader.ReadScml(path));
        Assert.Contains(reference, error.Message);
        Assert.Empty(Directory.GetFileSystemEntries(storage.Input));
    }
}
