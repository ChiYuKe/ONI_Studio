using AssetsTools.NET.Extra;
using KanimLib;

namespace ONIStudio;

internal sealed partial class LocalOniCatalog
{
    private Entry? duplicantBody;

    internal sealed record PreviewSheet(string Name, KBuild Build, byte[] Png, int Width, int Height);

    // The interaction animation contains the pose. Only its missing symbols need
    // a shared build, so no second animation clock or frame resampling is needed.
    internal List<PreviewSheet> ReadDuplicant(bool bionic, CancellationToken token)
    {
        if (duplicantBody == null) return [];
        var entries = new List<Entry> { duplicantBody };
        foreach (var id in bionic
            ? new[] { "top_bionic", "gloves_bionic", "pants_bionic", "shoes_bionic" }
            : new[] { "top_standard_yellow", "gloves_basic_gold", "pants_basic_black", "shoes_basic_black" })
            if (wardrobe.TryGetValue(id, out var part)) entries.Add(part);

        var sheets = new List<PreviewSheet>();
        foreach (var group in entries.GroupBy(e => e.File))
        {
            token.ThrowIfCancellationRequested();
            var manager = new AssetsManager();
            try
            {
                using var stream = File.OpenRead(group.Key);
                if (File.GetLastWriteTimeUtc(group.Key) != group.First().Modified)
                    throw new IOException("游戏已更新，请重新扫描。");
                var instance = Open(manager, stream);
                foreach (var entry in group)
                {
                    using var data = new MemoryStream(Convert.FromBase64String(ReadData(instance.file, entry.Build, "BILD"u8)));
                    var (png, width, height) = DecodeTexture(instance, entry, token);
                    sheets.Add(new(entry.Name, KAnimBinaryCodec.ReadBuild(data), Convert.FromBase64String(png), width, height));
                }
            }
            finally { manager.UnloadAll(); }
        }
        return sheets;
    }
}
