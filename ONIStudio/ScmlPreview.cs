using System.Xml;
using KAnimGui.Core.Kanim;

namespace ONIStudio;

internal static class ScmlPreview
{
    public const string Prefix = "https://sprites.example/";
    public sealed record Sprite(string name, string? url);

    public static List<Sprite> Read(string project, Dictionary<string, string> files)
    {
        var directory = Path.GetDirectoryName(Path.GetFullPath(project))!;
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var sprites = new List<Sprite>();
        using var input = File.OpenRead(project);
        using var reader = XmlReader.Create(input, new XmlReaderSettings { XmlResolver = null });
        if (reader.MoveToContent() != XmlNodeType.Element || reader.LocalName != "spriter_data")
            throw new InvalidDataException("无效的 SCML 工程");
        while (reader.Read())
        {
            if (reader.NodeType != XmlNodeType.Element) continue;
            if (reader.Depth == 1 && reader.LocalName != "folder")
            {
                using var subtree = reader.ReadSubtree();
                continue;
            }
            if (reader.Depth != 2 || reader.LocalName != "file") continue;
            var name = reader.GetAttribute("name")?.Replace('/', Path.DirectorySeparatorChar);
            if (name == null || !name.EndsWith(".png", StringComparison.OrdinalIgnoreCase) || !seen.Add(name)) continue;
            var path = ScmlSpriteIndex.ResolvePath(directory, name);
            var url = path == null ? null : Prefix + Guid.NewGuid().ToString("N") + ".png";
            if (url != null) files.Add(url, path!);
            sprites.Add(new Sprite(name, url));
        }
        return sprites;
    }

}
