using System.Text.Json;
using ONIStudio;
using Xunit;

public sealed class StudioStorageTests : IDisposable
{
    private readonly DirectoryInfo install = Directory.CreateTempSubdirectory("studio-storage-");
    private readonly StudioStorage storage;
    public StudioStorageTests()
    {
        storage = new StudioStorage(install.FullName);
        storage.Initialize();
    }
    public void Dispose() => install.Delete(true);

    [Fact]
    public void CreatesLocalWorkspaceAndCountsFiles()
    {
        File.WriteAllBytes(Path.Combine(storage.Profile, "a"), [1,2,3]);
        File.WriteAllBytes(Path.Combine(storage.Bridge, "b"), [1]);
        storage.Initialize();
        var usage = JsonSerializer.SerializeToElement(storage.Measure());
        Assert.Equal(3, usage.GetProperty("cache").GetInt64());
        Assert.Equal(1, usage.GetProperty("output").GetInt64());
        Assert.Equal(storage.Scml, storage.ValidateOutput(storage.Scml));
        Assert.Throws<IOException>(() => storage.ValidateOutput(Path.Combine(storage.Output, "..", "Output2")));
        var export = storage.DownloadPath(@"C:\Downloads\test.json");
        File.WriteAllText(export, "{}");
        Assert.Equal(Path.Combine(storage.Exports, "test (1).json"), storage.DownloadPath("test.json"));
    }

    [Fact]
    public void GifExportsStayInExportsAndPreserveExistingFiles()
    {
        var path = storage.DownloadPath(@"C:\Downloads\clip.gif");
        Assert.Equal(Path.Combine(storage.Exports, "clip.gif"), path);
        File.WriteAllBytes(path, [1]);
        Assert.Equal(Path.Combine(storage.Exports, "clip (1).gif"), storage.DownloadPath("clip.gif"));
        Assert.Throws<IOException>(() => storage.DownloadPath("clip.gif.exe"));
    }

    [Fact]
    public void GifFoldersAreOptionalAndScopedToOneDownload()
    {
        var directory = Path.Combine(storage.Exports, "小鱼 动画");
        var path = storage.DownloadPath("idle.gif", "小鱼 动画");
        Assert.True(Directory.Exists(directory));
        Assert.Equal(Path.Combine(directory, "idle.gif"), path);
        File.WriteAllBytes(path, [1]);
        Assert.Equal(Path.Combine(directory, "idle (1).gif"), storage.DownloadPath("idle.gif", "小鱼 动画"));
        Assert.Equal(Path.Combine(storage.Exports, "idle.gif"), storage.DownloadPath("idle.gif"));
        Assert.Throws<IOException>(() => storage.DownloadPath("frame.png", "小鱼 动画"));
    }

    [Theory]
    [InlineData("")]
    [InlineData("..")]
    [InlineData("../other")]
    [InlineData(@"C:\other")]
    [InlineData(@"one\two")]
    [InlineData("CON")]
    [InlineData("folder.")]
    public void RejectsInvalidGifFolder(string folder) =>
        Assert.Throws<IOException>(() => storage.DownloadPath("idle.gif", folder));

    [Fact]
    public void PreviewAcceptsAnyCompanionOrTheWholeSetAndRejectsMixedDrops()
    {
        string Make(string name)
        {
            var file = Path.Combine(install.FullName, name);
            File.WriteAllText(file, name);
            return file;
        }
        var anim = Make("hero_anim.txt");
        var build = Make("hero_build.bytes");
        Assert.Throws<InvalidDataException>(() => AnimationReader.ResolveAnimation([anim]));
        var png = Make("hero_0.png");
        var imported = AnimationReader.ResolveAnimation([png, anim, build]);
        Assert.Equal(anim, imported);
        Assert.Empty(Directory.GetFileSystemEntries(storage.Input));
        foreach (var file in new[] { anim, build, png })
            Assert.Equal(imported, AnimationReader.ResolveAnimation([file]));
        Assert.Throws<InvalidDataException>(() => AnimationReader.ResolveAnimation([anim, Make("other_anim.bytes")]));
        Assert.Throws<InvalidDataException>(() => AnimationReader.ResolveAnimation([Make("hero.scml")]));
        Assert.Throws<InvalidDataException>(() => AnimationReader.ResolveAnimation([]));
    }
}
