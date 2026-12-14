using System.Text.Json;
using ONIStudio;
using Xunit;

public sealed class StudioMcpTests : IDisposable
{
    private readonly DirectoryInfo install = Directory.CreateTempSubdirectory("studio-mcp-");
    private readonly StudioStorage storage;
    private string SettingsFile => Path.Combine(storage.Cache, "mcp.json");

    public StudioMcpTests()
    {
        storage = new StudioStorage(install.FullName);
        storage.Initialize();
    }

    public void Dispose() => install.Delete(true);

    [Fact]
    public void FreshInstallHasUsableClientConfigWithoutSelectingServer()
    {
        using var mcp = new StudioMcp(storage);
        mcp.Initialize();
        Assert.False(mcp.AutoStart);
        Assert.False(mcp.Running);
        Assert.Empty(mcp.Status);
        Assert.False(File.Exists(SettingsFile));
        AssertConfig(mcp, "--mcp-server");
    }

    [Fact]
    public void LegacyPathIsIgnoredAndNotSavedAgain()
    {
        File.WriteAllText(SettingsFile, JsonSerializer.Serialize(new { Server = @"Z:\old\KAnimGui.Mcp.exe", AutoStart = false }));
        using var mcp = new StudioMcp(storage);
        mcp.Initialize();
        Assert.Empty(mcp.Status);
        AssertConfig(mcp, "--mcp-server");
        mcp.Configure(false);
        using var settings = JsonDocument.Parse(File.ReadAllText(SettingsFile));
        Assert.False(settings.RootElement.TryGetProperty("Server", out _));
        Assert.False(settings.RootElement.GetProperty("AutoStart").GetBoolean());
    }

    [Fact]
    public void LegacyAutoStartUsesStudioRelayAndCanBeDisabled()
    {
        File.WriteAllText(SettingsFile, JsonSerializer.Serialize(new { Server = "missing", AutoStart = true }));
        using var mcp = new StudioMcp(storage);
        mcp.Initialize();
        Assert.True(mcp.AutoStart);
        Assert.True(mcp.Running, mcp.Status);
        AssertConfig(mcp, "--mcp-stdio");
        mcp.Configure(false);
        Assert.False(mcp.Running);
        using var next = new StudioMcp(storage);
        next.Initialize();
        Assert.False(next.AutoStart);
        AssertConfig(next, "--mcp-server");
    }

    private void AssertConfig(StudioMcp mcp, string argument)
    {
        using var json = JsonDocument.Parse(mcp.ClientConfig());
        var config = json.RootElement.GetProperty("mcpServers").GetProperty("oniStudio");
        Assert.Equal(Path.Combine(AppContext.BaseDirectory, "ONIStudio.exe"), mcp.ClientCommand);
        Assert.Equal(argument, mcp.ClientArgument);
        Assert.Equal(mcp.ClientCommand, config.GetProperty("command").GetString());
        Assert.Equal(mcp.ClientArgument, Assert.Single(config.GetProperty("args").EnumerateArray()).GetString());
        Assert.Equal($"{storage.Input};{storage.Output}", config.GetProperty("env").GetProperty("KANIM_MCP_ALLOWED_ROOTS").GetString());
    }

    [Fact]
    public void CorruptSettingsDoNotStartServer()
    {
        File.WriteAllText(SettingsFile, "{");
        using var mcp = new StudioMcp(storage);
        mcp.Initialize();
        Assert.False(mcp.AutoStart);
        Assert.False(mcp.Running);
        Assert.NotEmpty(mcp.Status);
    }
}
