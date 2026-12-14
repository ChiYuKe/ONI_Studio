using System.Drawing;
using System.Drawing.Imaging;
using System.Xml.Linq;
using KAnimGui.Application.Conversion;
using KAnimGui.KAnimCore;
using ONIStudio;
using Xunit;

public sealed class StudioConversionTests : IDisposable
{
    private readonly DirectoryInfo temp = Directory.CreateTempSubdirectory("oni-studio-");
    private string PathOf(string name) => Path.Combine(temp.FullName, name);
    public void Dispose() => temp.Delete(true);

    private ScmlToKanimRequest Project(string name = "demo", bool interpolate = false, bool debone = false,
        string parent = "", string bones = "", string tracks = "", string curve = "linear", bool loop = false)
    {
        using var image = new Bitmap(8, 8);
        image.SetPixel(2, 2, Color.Red);
        image.Save(PathOf("body_0.png"), ImageFormat.Png);
        var path = PathOf(name + ".scml");
        File.WriteAllText(path, $$"""
            <spriter_data><folder id="0"><file id="7" name="body_0.png"/></folder>
            <entity name="demo"><animation name="idle" length="200" interval="50" looping="{{(loop ? "true" : "false")}}">
              <mainline>
                <key id="0">{{bones}}<object_ref {{parent}} timeline="8" key="3"/></key>
                <key id="1" time="100">{{bones}}<object_ref {{parent}} timeline="8" key="4"/></key>
              </mainline>
              {{tracks}}
              <timeline id="8">
                <key id="3" curve_type="{{curve}}" spin="1"><object file="7" x="2" angle="350"/></key>
                <key id="4" time="100" spin="-1"><object file="7" x="12" angle="10" a="0.5"/></key>
              </timeline>
            </animation></entity></spriter_data>
            """);
        return new(path, PathOf("out"), interpolate, debone);
    }

    [Fact]
    public void WorkspaceRoundTripReadsOriginalsWithoutCopies()
    {
        var storage = new StudioStorage(temp.FullName);
        storage.Initialize();
        var request = Project() with { OutputDirectory = storage.Kanim };
        var original = File.ReadAllText(request.ScmlPath);
        Assert.True(Assert.Single(Run(request).Results).Succeeded);
        Assert.Equal(original, File.ReadAllText(request.ScmlPath));
        Assert.True(File.Exists(PathOf("body_0.png")));
        var set = Assert.Single(KAnimGui.Core.KanimFileMatcher.FindFileSets(Path.Combine(storage.Kanim, "demo"), true));
        var forward = new KanimToScmlRequest(set.PngPath, set.AnimPath, set.BuildPath, storage.Scml, true, true);
        var result = Run(forward);
        Assert.Empty(Directory.GetFileSystemEntries(storage.Input));
        Assert.Empty(Directory.GetFileSystemEntries(storage.Temp));
        Assert.True(Assert.Single(result.Results).Succeeded);
        Assert.Single(Directory.GetFiles(storage.Scml, "*.scml", SearchOption.AllDirectories));
    }

    private static ConversionBatchResult Run(params ConversionRequest[] requests) =>
        StudioConversion.ConvertBatch(StudioConversion.Prepare(requests), null, default);

    private KanimToScmlRequest Forward() => new(PathOf("out/demo/demo.png"), PathOf("out/demo/demo_anim.bytes"),
        PathOf("out/demo/demo_build.bytes"), PathOf("back"), true, true);

    [Theory]
    [InlineData(false, false, "linear", 2, 24, 24)]
    [InlineData(true, false, "linear", 4, 14, 24)]
    [InlineData(true, true, "linear", 4, 14, 14)]
    [InlineData(true, false, "instant", 4, 4, 24)]
    public void RoundTrip(bool interpolate, bool loop, string curve, int count, float second, float last)
    {
        var result = Run(Project(interpolate: interpolate, loop: loop, curve: curve), Forward());
        Assert.All(result.Results, r => Assert.True(r.Succeeded && r.UsedBuiltInKernel, r.ErrorMessage));
        var bank = Assert.Single(KAnimBinaryFileCodec.ReadAnim(Forward().AnimPath).Banks);
        Assert.Equal(20, bank.Rate);
        Assert.Equal(count, bank.Frames.Count);
        Assert.Equal(second, bank.Frames[1].Elements[0].M02);
        Assert.Equal(last, bank.Frames[^1].Elements[0].M02);
        if (second == 14)
        {
            Assert.Equal(1, bank.Frames[1].Elements[0].M00, 4);
            Assert.Equal(.75f, bank.Frames[1].Elements[0].Alpha, 4);
        }
        var scml = XDocument.Load(PathOf("back/demo/demo.scml"));
        Assert.Equal(count, scml.Descendants("object_ref").Count());
        using var sprite = new Bitmap(PathOf("back/demo/body_0.png"));
        Assert.Equal(Color.Red.ToArgb(), sprite.GetPixel(2, 2).ToArgb());
    }

    [Fact]
    public void BonesRequireExplicitBakeAndComposeInParentOrder()
    {
        var request = Project(parent: "parent='1'", bones: "<bone_ref id='0' timeline='1' key='0'/><bone_ref id='1' parent='0' timeline='2' key='0'/>",
            tracks: "<timeline id='1'><key id='0'><bone x='10' angle='90' scale_x='2'/></key></timeline><timeline id='2'><key id='0'><bone x='3' a='0.5'/></key></timeline>");
        Assert.Contains("去骨骼", Assert.Single(Run(request).Results).ErrorMessage);
        Assert.False(Directory.Exists(PathOf("out/demo")));
        Assert.True(Assert.Single(Run(request with { Debone = true }).Results).Succeeded);
        var element = KAnimBinaryFileCodec.ReadAnim(Forward().AnimPath).Banks[0].Frames[0].Elements[0];
        Assert.Equal(20f, element.M02, 4);
        Assert.Equal(-20f, element.M12, 4);
        Assert.Equal(.5f, element.Alpha);
    }

    [Fact]
    public void AtlasPagesAreCheckedBeforeWritingAndCroppedAtTheirOwnSize()
    {
        Run(Project());
        var request = Forward();
        var build = KAnimBinaryFileCodec.ReadBuild(request.BuildPath);
        var symbol = Assert.Single(build.Symbols);
        var second = KanimLib.KFrame.Copy(Assert.Single(symbol.Frames));
        second.Index = second.ImageIndex = 1;
        symbol.Frames.Add(second);
        symbol.FrameCount = build.FrameCount = 2;
        Assert.True(KAnimBinaryFileCodec.WriteBuild(request.BuildPath, build));
        var missing = Assert.Single(Run(request).Results);
        Assert.Contains("demo_1.png", missing.ErrorMessage);
        Assert.False(Directory.Exists(request.OutputDirectory));
        using (var page = new Bitmap(16, 4))
        {
            page.SetPixel(9, 3, Color.Blue);
            page.Save(PathOf("out/demo/demo_1.png"), ImageFormat.Png);
        }
        var result = Assert.Single(Run(request).Results);
        Assert.True(result.Succeeded, result.ErrorMessage);
        using var image = new Bitmap(PathOf("back/demo/body_1.png"));
        Assert.Equal(new Size(16, 4), image.Size);
        Assert.Equal(Color.Blue.ToArgb(), image.GetPixel(9, 3).ToArgb());
    }

    [Fact]
    public void SortingFilesPreservesFrameReferences()
    {
        Run(Project());
        var request = Forward();
        var build = KAnimBinaryFileCodec.ReadBuild(request.BuildPath);
        var symbol = Assert.Single(build.Symbols);
        var second = KanimLib.KFrame.Copy(Assert.Single(symbol.Frames));
        second.Index = 10;
        symbol.Frames.Insert(0, second);
        symbol.FrameCount = build.FrameCount = 2;
        Assert.True(KAnimBinaryFileCodec.WriteBuild(request.BuildPath, build));
        foreach (var sort in new[] { false, true })
        {
            var result = Assert.Single(Run(request with { StrictOrder = sort }).Results);
            Assert.True(result.Succeeded, result.ErrorMessage);
            var scml = XDocument.Load(PathOf("back/demo/demo.scml"));
            var files = scml.Descendants("file").ToDictionary(node => (int)node.Attribute("id")!);
            Assert.Equal(sort ? "body_0.png" : "body_10.png", (string?)files[0].Attribute("name"));
            Assert.All(scml.Descendants("object"), obj =>
                Assert.Equal("body_0.png", (string?)files[(int)obj.Attribute("file")!].Attribute("name")));
        }
    }

    [Fact]
    public void MissingSpriteDoesNotProduceAnEmptyAtlas()
    {
        var request = Project();
        var xml = XDocument.Load(request.ScmlPath);
        xml.Descendants("file").Single().SetAttributeValue("name", "missing.png");
        xml.Save(request.ScmlPath);
        Assert.Contains("missing.png", Assert.Single(Run(request).Results).ErrorMessage);
        Assert.False(Directory.Exists(request.OutputDirectory));
    }

    [Fact]
    public void StrictModeRejectsUnresolvedFramesBeforeWriting()
    {
        Run(Project());
        var request = Forward();
        var anim = KAnimBinaryFileCodec.ReadAnim(request.AnimPath);
        anim.Banks[0].Frames[0].Elements[0].FrameNumber = 99;
        Assert.True(KAnimBinaryFileCodec.WriteAnim(request.AnimPath, anim));
        Assert.Contains("ELEMENT_FRAME_MISSING", Assert.Single(Run(request).Results).ErrorMessage);
        Assert.False(Directory.Exists(request.OutputDirectory));
        Assert.True(Assert.Single(Run(request with { StrictMode = false }).Results).Succeeded);
    }

    [Fact]
    public void FailedItemDoesNotPreventNextConversion()
    {
        var result = Run(Project("unsupported", true, curve: "unknown"), Project());
        Assert.Contains("unknown", result.Results[0].ErrorMessage);
        Assert.True(result.Results[1].Succeeded);
        Assert.False(Directory.Exists(PathOf("out/unsupported")));
    }

    [Fact]
    public void EmptyProjectIsRejectedBeforeWriting()
    {
        var request = Project();
        var xml = XDocument.Load(request.ScmlPath);
        xml.Descendants("animation").Remove();
        xml.Save(request.ScmlPath);
        Assert.Contains("没有动画", Assert.Single(Run(request).Results).ErrorMessage);
        Assert.False(Directory.Exists(request.OutputDirectory));
    }

    [Theory]
    [InlineData(0, 1)]
    [InlineData(1, 0)]
    [InlineData(0, 0)]
    public void CollapsedAxesExportFiniteRotation(int x, int y)
    {
        var request = Project();
        var xml = XDocument.Load(request.ScmlPath);
        var obj = xml.Descendants("object").First();
        obj.SetAttributeValue("scale_x", x);
        obj.SetAttributeValue("scale_y", y);
        xml.Save(request.ScmlPath);
        var batch = Run(request, Forward() with { StrictMode = false });
        Assert.All(batch.Results, result => Assert.True(result.Succeeded, result.ErrorMessage));
        var output = XDocument.Load(PathOf("back/demo/demo.scml")).Descendants("object").First();
        Assert.Equal(x + y == 0 ? 0d : 350d, (double)output.Attribute("angle")!, 3);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void OnlyTransparentLegacyPlaceholdersMayShareIds(bool transparent)
    {
        var request = Project();
        using (var pixel = new Bitmap(1, 1))
        {
            if (!transparent) pixel.SetPixel(0, 0, Color.Blue);
            pixel.Save(PathOf("head_51.png"), ImageFormat.Png);
            pixel.Save(PathOf("body_0.png"), ImageFormat.Png);
        }
        var xml = XDocument.Load(request.ScmlPath);
        xml.Descendants("folder").Single().Add(XElement.Parse("<file id='7' name='head_51.png'/>"));
        xml.Descendants("timeline").Single().SetAttributeValue("name", "head_0");
        xml.Save(request.ScmlPath);
        var result = Assert.Single(Run(request).Results);
        if (!transparent)
        {
            Assert.Contains("编号重复", result.ErrorMessage);
            Assert.False(Directory.Exists(request.OutputDirectory));
            return;
        }
        Assert.True(result.Succeeded, result.ErrorMessage);
        var anim = KAnimBinaryFileCodec.ReadAnim(Forward().AnimPath);
        var element = anim.Banks[0].Frames[0].Elements[0];
        Assert.Equal("head", anim.SymbolNames[element.SymbolHash]);
        Assert.Equal(51, element.FrameNumber);
    }

    [Fact]
    public void FolderLocalIdsAndCollidingNamesKeepSeparatePixels()
    {
        var request = Project();
        Directory.CreateDirectory(PathOf("more"));
        using (var image = new Bitmap(8, 8))
        {
            image.SetPixel(2, 2, Color.Blue);
            image.Save(PathOf("more/body.png"), ImageFormat.Png);
        }
        var xml = XDocument.Load(request.ScmlPath);
        xml.Root!.AddFirst(XElement.Parse("<folder id='4'><file id='7' name='more/body.png'/></folder>"));
        xml.Descendants("object").Last().SetAttributeValue("folder", 4);
        xml.Save(request.ScmlPath);
        Assert.All(Run(request, Forward()).Results, result => Assert.True(result.Succeeded, result.ErrorMessage));
        var frames = KAnimBinaryFileCodec.ReadAnim(Forward().AnimPath).Banks[0].Frames;
        Assert.Equal(new[] { 0, 1 }, frames.Select(f => f.Elements.Single().FrameNumber));
        using var first = new Bitmap(PathOf("back/demo/body_0.png"));
        using var second = new Bitmap(PathOf("back/demo/body_1.png"));
        Assert.Equal(Color.Red.ToArgb(), first.GetPixel(2, 2).ToArgb());
        Assert.Equal(Color.Blue.ToArgb(), second.GetPixel(2, 2).ToArgb());
    }

    [Fact]
    public void RefuseDuplicateOutputsAndRespectCancellation()
    {
        var request = Project();
        Assert.Throws<InvalidDataException>(() => Run(request, Project("DEMO_anim")));
        var jobs = StudioConversion.Prepare([request]);
        var canceled = StudioConversion.ConvertBatch(jobs, null, new CancellationToken(true));
        Assert.True(canceled.WasCanceled);
        Assert.Empty(canceled.Results);
        Assert.False(Directory.Exists(request.OutputDirectory));
    }
}
