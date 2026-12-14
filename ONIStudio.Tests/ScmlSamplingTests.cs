using System.Drawing;
using System.Drawing.Imaging;
using System.Xml.Linq;
using KAnimGui.KAnimCore;
using KanimLib;
using Xunit;

public sealed class ScmlSamplingTests : IDisposable
{
    private readonly DirectoryInfo directory = Directory.CreateTempSubdirectory("scml-sampling-");
    public void Dispose() => directory.Delete(true);

    private static XElement Animation() => XElement.Parse("""
        <animation name="idle" length="200" interval="50" looping="false">
          <mainline>
            <key id="0"><object_ref timeline="0" key="0"/></key>
            <key id="9" time="100"><object_ref timeline="0" key="35"/></key>
          </mainline>
          <timeline id="0">
            <key id="0"><object file="0"/></key>
            <key id="35" time="100"><object file="0" x="16"/></key>
          </timeline>
        </animation>
        """);

    private KAnimBank Export(XElement animation, bool interpolate = true)
    {
        using (var sprite = new Bitmap(8, 4))
            sprite.Save(Path.Combine(directory.FullName, "body_0.png"), ImageFormat.Png);
        var project = new XDocument(new XElement("spriter_data",
            XElement.Parse("<folder id='0'><file id='0' name='body_0.png' pivot_x='0.25' pivot_y='0.75'/></folder>"),
            new XElement("entity", new XAttribute("name", "sample"), animation)));
        var path = Path.Combine(directory.FullName, "sample.scml");
        project.Save(path);
        var result = ScmlToKanimExporter.Export(path, Path.Combine(directory.FullName, "out"), interpolate, true);
        return Assert.Single(KAnimBinaryFileCodec.ReadAnim(result.AnimPath).Banks);
    }

    [Theory]
    [InlineData("instant", 0)]
    [InlineData("linear", 16)]
    [InlineData("quadratic", 8)]
    [InlineData("cubic", 4)]
    [InlineData("quartic", 2)]
    [InlineData("quintic", 1)]
    public void TimelineCurvesUseScalarControlPoints(string curve, float midpoint)
    {
        var animation = Animation();
        var key = animation.Element("timeline")!.Elements("key").First();
        key.SetAttributeValue("curve_type", curve);
        foreach (var name in new[] { "c1", "c2", "c3", "c4" }) key.SetAttributeValue(name, 0);
        var frames = Export(animation).Frames;
        Assert.Equal(midpoint, frames[1].Elements[0].M02, 4);
        Assert.Equal(32f, frames[2].Elements[0].M02, 4);
    }

    [Fact]
    public void BezierSolvesTimeBeforeEvaluatingPosition()
    {
        var animation = Animation();
        animation.SetAttributeValue("interval", 25);
        var key = animation.Element("timeline")!.Elements("key").First();
        key.Add(new XAttribute("curve_type", "bezier"), new XAttribute("c1", "0"), new XAttribute("c2", "0"),
            new XAttribute("c3", "0.3333333333333333"), new XAttribute("c4", "1"));
        // At u=0.5 this curve has x=0.25 but y=0.5.
        Assert.Equal(16f, Export(animation).Frames[1].Elements[0].M02, 4);
    }

    [Theory]
    [InlineData("instant", 0)]
    [InlineData("quadratic", 2)]
    public void MainlineWarpsTimeBeforeTrackCurve(string curve, float expected)
    {
        var animation = Animation();
        var main = animation.Element("mainline")!.Elements("key").First();
        main.Add(new XAttribute("curve_type", curve), new XAttribute("c1", 0));
        animation.Element("timeline")!.Elements("key").First().Add(new XAttribute("curve_type", "quadratic"), new XAttribute("c1", 0));
        var frames = Export(animation).Frames;
        Assert.Equal(expected, frames[1].Elements[0].M02, 4);
        Assert.Equal(32f, frames[2].Elements[0].M02, 4);
    }

    [Fact]
    public void SparseIdsUseTimeOrderAndLoopAcrossTheFirstKey()
    {
        var animation = Animation();
        animation.SetAttributeValue("looping", "true");
        foreach (var element in animation.Elements())
        {
            var first = element.Elements("key").First();
            first.SetAttributeValue("time", 50);
            first.SetAttributeValue("id", 101);
            first.Element("object_ref")?.SetAttributeValue("key", 101);
            first.Remove();
            element.Add(first);
        }
        var bank = Export(animation);
        Assert.Equal(20f, bank.Rate);
        Assert.Equal(4, bank.Frames.Count);
        Assert.Equal(32f / 3, bank.Frames[0].Elements[0].M02, 4);
        Assert.Equal(0f, bank.Frames[1].Elements[0].M02);
        Assert.Equal(32f, bank.Frames[2].Elements[0].M02);
        Assert.Equal(64f / 3, bank.Frames[3].Elements[0].M02, 4);
    }

    [Theory]
    [InlineData(1, 1, 0)]
    [InlineData(-1, -1, 0)]
    [InlineData(0, 0.98480775f, 0.17364818f)]
    public void SpinChoosesRotationDirectionAcrossZero(int spin, float cos, float negativeSin)
    {
        var animation = Animation();
        var keys = animation.Element("timeline")!.Elements("key").ToArray();
        keys[0].SetAttributeValue("spin", spin);
        keys[0].Element("object")!.SetAttributeValue("angle", 350);
        keys[1].Element("object")!.SetAttributeValue("angle", 10);
        var middle = Export(animation).Frames[1].Elements[0];
        Assert.Equal(cos, middle.M00, 4);
        Assert.Equal(negativeSin, middle.M10, 4);
    }

    [Fact]
    public void MissingIntervalUsesChronologicalKeysWithoutInterpolation()
    {
        var animation = Animation();
        animation.Attribute("interval")!.Remove();
        animation.Element("mainline")!.Elements("key").First().SetAttributeValue("id", 77);
        var bank = Export(animation, false);
        Assert.Equal(10f, bank.Rate);
        Assert.Equal(2, bank.Frames.Count);
        Assert.Equal(0f, bank.Frames[0].Elements[0].M02);
        Assert.Equal(32f, bank.Frames[1].Elements[0].M02);
    }

    [Theory]
    [InlineData(null)]
    [InlineData(0)]
    [InlineData(33)]
    public void InterpolationUses33MillisecondGridAndExcludesTheEndTime(int? interval)
    {
        var animation = Animation();
        animation.SetAttributeValue("interval", interval);
        animation.SetAttributeValue("length", 132);
        foreach (var key in animation.Descendants("key").Where(k => k.Attribute("time") != null))
            key.SetAttributeValue("time", 99);
        var bank = Export(animation);
        Assert.Equal(1000f / 33, bank.Rate);
        Assert.Equal(4, bank.Frames.Count);
        for (var i = 0; i < bank.Frames.Count; i++)
            Assert.Equal(32f * i / 3, bank.Frames[i].Elements[0].M02, 4);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void PivotOffsetsAreInterpolatedBeforeApplyingRotationAndScale(bool interpolate)
    {
        var animation = Animation();
        foreach (var sprite in animation.Descendants("object"))
            sprite.Add(new XAttribute("angle", 90), new XAttribute("scale_x", 2), new XAttribute("scale_y", 3));
        animation.Descendants("object").First().Add(new XAttribute("pivot_x", 0.75), new XAttribute("pivot_y", 0.25));
        var frames = Export(animation, interpolate).Frames;
        // Local offset (-4,+2) -> scaled (-8,+6) -> rotated (-6,-8) -> KAnim (-12,+16).
        Assert.Equal(-12f, frames[0].Elements[0].M02, 4);
        Assert.Equal(16f, frames[0].Elements[0].M12, 4);
        if (interpolate)
        {
            Assert.Equal(10f, frames[1].Elements[0].M02, 4);
            Assert.Equal(8f, frames[1].Elements[0].M12, 4);
        }
        Assert.Equal(32f, frames[^1].Elements[0].M02, 4);
        Assert.Equal(0f, frames[^1].Elements[0].M12, 4);
    }

    [Theory]
    [InlineData("linear", 10, -32, 0.75f)]
    [InlineData("instant", 0, 0, 1)]
    public void ParentBoneAndObjectShareMainlineClock(string curve, float x, float y, float alpha)
    {
        var animation = Animation();
        var main = animation.Element("mainline")!;
        main.Elements("key").First().SetAttributeValue("curve_type", curve);
        foreach (var key in main.Elements("key"))
        {
            key.Element("object_ref")!.SetAttributeValue("parent", 12);
            key.AddFirst(new XElement("bone_ref", new XAttribute("id", 12), new XAttribute("timeline", 97),
                new XAttribute("key", (int)key.Attribute("id")!)));
        }
        animation.Add(XElement.Parse("""
            <timeline id="97" object_type="bone">
              <key id="0"><bone/></key>
              <key id="9" time="100"><bone x="10" angle="180" scale_x="3" a="0.5"/></key>
            </timeline>
            """));
        var pose = Export(animation).Frames[1].Elements[0];
        Assert.Equal(x, pose.M02, 4);
        Assert.Equal(y, pose.M12, 4);
        Assert.Equal(alpha, pose.Alpha, 4);
    }

    [Theory]
    [InlineData("timeline", null)]
    [InlineData("timeline", "oops")]
    [InlineData("timeline", "-1")]
    [InlineData("timeline", "123")]
    [InlineData("key", null)]
    [InlineData("key", "oops")]
    [InlineData("key", "-1")]
    [InlineData("key", "123")]
    [InlineData("file", null)]
    [InlineData("file", "oops")]
    [InlineData("file", "-1")]
    [InlineData("file", "123")]
    public void InvalidReferencesNeverFallBackToZeroEvenOnSkippedKeys(string field, string? value)
    {
        var animation = Animation();
        animation.SetAttributeValue("interval", 200);
        var node = animation.Descendants(field == "file" ? "object" : "object_ref").Last();
        node.SetAttributeValue(field, value);
        Assert.Contains(field, Assert.Throws<InvalidDataException>(() => Export(animation)).Message);
    }

    [Fact]
    public void EmptyMainlineIsNotAnEmptyAnimation()
    {
        var animation = Animation();
        animation.Element("mainline")!.RemoveNodes();
        Assert.Contains("mainline", Assert.Throws<InvalidDataException>(() => Export(animation)).Message);
    }
}
