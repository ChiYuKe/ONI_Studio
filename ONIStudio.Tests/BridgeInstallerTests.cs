using System.Text.Json.Nodes;
using ONIStudio;
using Xunit;

public sealed class BridgeInstallerTests : IDisposable
{
    private readonly string root = Directory.CreateTempSubdirectory().FullName;
    private string Config => Path.Combine(root, "mods.json");
    public void Dispose() => Directory.Delete(root, true);

    [Fact]
    public void FreshInstallAndRepeat()
    {
        var installer = new BridgeInstaller(root);
        Assert.Equal("missing", installer.Status());
        installer.Install(() => false);
        Assert.Equal("enabled", installer.Status());
        var first = File.ReadAllText(Config);
        installer.Install(() => false);
        Assert.Equal(first, File.ReadAllText(Config));
        var mod = JsonNode.Parse(first)!["mods"]![0]!;
        Assert.Equal(0, mod["label"]!["distribution_platform"]!.GetValue<int>());
        Assert.Equal("[\"\",\"EXPANSION1_ID\"]", mod["enabledForDlc"]!.ToJsonString());
    }

    [Fact]
    public void EnableOnlyLocalAndPreserveOtherSettings()
    {
        const string original = """
        {"version":1,"other":4,"mods":[
          {"label":{"distribution_platform":4,"id":"ONIResourceBridge"},"staticID":"ONIResourceBridge","enabledForDlc":[]},
          {"label":{"distribution_platform":0,"id":"ONIResourceBridge"},"enabledForDlc":["EXPANSION1_ID"]},
          {"label":{"id":"test","distribution_platform":1},"enabledForDlc":[""]}]}
        """;
        File.WriteAllText(Config, original);
        var installer = new BridgeInstaller(root);
        installer.Install(() => false);
        Assert.Equal(original, File.ReadAllText(Config + ".bridge.bak"));
        var data = JsonNode.Parse(File.ReadAllText(Config))!;
        Assert.Equal(4, data["other"]!.GetValue<int>());
        var mods = data["mods"]!.AsArray();
        Assert.Equal(3, mods.Count);
        foreach (var i in new[] { 0, 2 }) Assert.True(JsonNode.DeepEquals(JsonNode.Parse(original)!["mods"]![i], mods[i]));
        Assert.Equal("enabled", installer.Status());
    }

    [Fact]
    public void InvalidConfigurationIsNotOverwritten()
    {
        File.WriteAllText(Config, "{}");
        Assert.Throws<InvalidDataException>(() => new BridgeInstaller(root).Install(() => false));
        Assert.Equal("{}", File.ReadAllText(Config));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    public void RunningGamePreventsChanges(int start)
    {
        var installer = new BridgeInstaller(root);
        Assert.Throws<InvalidOperationException>(() => installer.Install(() => --start == 0));
        Assert.False(File.Exists(Config));
        Assert.Equal("missing", installer.Status());
    }
}
