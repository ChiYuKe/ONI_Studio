using ONIStudio;
using Xunit;

public sealed class LiveAnimationTests
{
    [Fact]
    public async Task PipePreservesProjectAndRejectsStaleUpdates()
    {
        var storage = new StudioStorage(Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N")));
        EditorScml.Draft? current = null;
        using var listener = new LiveAnimation.Listener(storage, (request, _) =>
        {
            if (request.Next != null)
            {
                request.CheckSnapshot(current);
                current = request.Next with { workspaceId = "editor" };
            }
            return Task.FromResult(current ?? throw new IOException("empty"));
        });
        await Task.Run(() =>
        {
            Assert.Equal("empty", Assert.Throws<InvalidOperationException>(() => LiveAnimation.Read(storage)).Message);
            var original = EditorScml.Blank("机器") with
            {
                additional = [EditorScml.Blank("机器") with { animation = "run" }],
                palette = [new("gear", new string('a', 100000), [], false)]
            };
            var created = LiveAnimation.Apply(storage, null, original);
            Assert.Equal("editor", created.workspaceId);
            var read = LiveAnimation.Read(storage);
            Assert.Equal("run", Assert.Single(read.additional!).animation);
            Assert.Equal(100000, Assert.Single(read.palette!).png.Length);
            var next = LiveAnimation.Apply(storage, read, read with { frames = 20 });
            Assert.Equal(20, next.frames);
            Assert.Throws<InvalidOperationException>(() => LiveAnimation.Apply(storage, null, original));
            Assert.Throws<InvalidOperationException>(() => LiveAnimation.Apply(storage, created, original));
            Assert.Equal(20, LiveAnimation.Read(storage).frames);
        });
    }
}
