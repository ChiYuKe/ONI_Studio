using System.Xml.Linq;
using KAnimGui.KAnimCore;
using Xunit;

public sealed class CalibrationTests
{
    // The local calibration assets are not distributed with this repository.
    private sealed class LocalTheoryAttribute : TheoryAttribute
    {
        public LocalTheoryAttribute()
        {
            if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("KANIM_CALIBRATION_ROOT")))
                Skip = "Set KANIM_CALIBRATION_ROOT to run local calibration samples.";
        }
    }

    [LocalTheory]
    [InlineData("batch_builtin/achievemnent/achievemnent.scml")]
    [InlineData("batch_builtin/airbornecreaturetrap/airbornecreaturetrap.scml")]
    [InlineData("batch_builtin/anim_break/anim_break.scml")]
    [InlineData("batch_builtin/logic_bridge/logic_bridge.scml")]
    [InlineData("batch_builtin/logic_wires/logic_wires.scml")]
    [InlineData("batch_builtin/storagelocker/storagelocker.scml")]
    [InlineData("cli_anim_break/anim_break.scml")]
    public void LocalCalibrationRoundTrip(string sample)
    {
        var source = Path.Combine(Environment.GetEnvironmentVariable("KANIM_CALIBRATION_ROOT")!, sample);
        var directory = Directory.CreateTempSubdirectory("studio-calibration-");
        try
        {
            var package = ScmlToKanimExporter.Export(source, directory.FullName);
            var exported = KAnimToScmlExporter.Export(package.PngPath, package.BuildPath, package.AnimPath,
                Path.Combine(directory.FullName, "sprites"));
            var output = XDocument.Load(exported);
            static IEnumerable<string> Structure(XDocument document) => document.Descendants("animation").Select(a =>
                $"{a.Attribute("name")?.Value}:{string.Join(',', a.Element("mainline")!.Elements("key").Select(k => k.Elements("object_ref").Count()))}");
            Assert.Equal(Structure(XDocument.Load(source)), Structure(output));
            Assert.DoesNotContain(output.Descendants().Attributes(), a => a.Value is "NaN" or "Infinity" or "-Infinity");
            Assert.Distinct(output.Descendants("file").Select(f => (int)f.Attribute("id")!));
            Assert.Distinct(output.Descendants("file").Select(f => (string)f.Attribute("name")!));
        }
        finally { directory.Delete(true); }
    }
}
