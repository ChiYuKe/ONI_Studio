using AssetsTools.NET;
using AssetsTools.NET.Extra;
using AssetsTools.NET.Texture;
using KAnimGui.Application.ResourceBridge;
using Microsoft.Win32;

namespace ONIStudio;

internal sealed partial class LocalOniCatalog
{
    internal sealed record Entry(string File, DateTime Modified, string Bundle, string Name,
        long Texture, long Anim = 0, long Build = 0)
    {
        public bool IsAnimation => Anim != 0;
        public BridgeResource Resource => IsAnimation
            ? new BridgeAnimationResource(Key(BridgeResourceType.KAnim), Bundle, 0, 0, 0)
            : new BridgeSpriteResource(Key(BridgeResourceType.Sprite), Bundle, 0, 0);
        private BridgeResourceKey Key(BridgeResourceType type) =>
            new(type, BridgeResourceSource.Offline, $"{Bundle}:{Texture}", Name);
    }

    private const string DataFolder = "OxygenNotIncluded_Data";
    private readonly Dictionary<string, AssetTypeTemplateField> templates = new();
    private readonly List<Entry> entries = [];
    public IReadOnlyList<Entry> Items => entries;
    public string DirectoryPath { get; }
    public List<string> Warnings { get; } = [];
    internal LocalOniWardrobeMetadata.CatalogMetadata WardrobeMeta { get; }

    public static string? FindInstall()
    {
        foreach (var key in new[] { @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Steam App 457140",
                                   @"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Steam App 457140" })
            if (Registry.GetValue(key, "InstallLocation", null) is string path && IsGame(path)) return path;
        if (Registry.GetValue(@"HKEY_CURRENT_USER\Software\Valve\Steam", "SteamPath", null) is string steam)
        {
            var path = Path.GetFullPath(Path.Combine(steam, "steamapps", "common", "OxygenNotIncluded"));
            if (IsGame(path)) return path;
        }
        return null;
    }

    private static bool IsGame(string path) => File.Exists(Path.Combine(path, DataFolder, "sharedassets0.assets"));

    public LocalOniCatalog(string directory, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        var root = new DirectoryInfo(directory);
        if (root.Name.Equals("StreamingAssets", StringComparison.OrdinalIgnoreCase)) root = root.Parent!;
        if (root.Name.Equals(DataFolder, StringComparison.OrdinalIgnoreCase)) root = root.Parent!;
        DirectoryPath = root.FullName;
        if (!IsGame(DirectoryPath)) throw new DirectoryNotFoundException("未找到游戏数据，请选择 OxygenNotIncluded 安装目录。");
        WardrobeMeta = LocalOniWardrobeMetadata.Load(DirectoryPath, token);
        var data = Path.Combine(DirectoryPath, DataFolder);
        var streaming = Path.Combine(data, "StreamingAssets");
        // The player strips type trees from sharedassets. Its own bundles still carry
        // the exact Texture2D layout, so no downloaded Unity class database is needed.
        if (Directory.Exists(streaming))
            foreach (var file in Directory.EnumerateFiles(streaming, "*_bundle", SearchOption.AllDirectories))
                Scan(file, Path.GetFileName(file)[..^7], token);
        foreach (var file in Directory.EnumerateFiles(data, "sharedassets*.assets").Append(Path.Combine(data, "resources.assets")))
            if (File.Exists(file)) Scan(file, "基础游戏", token);
        if (entries.Count == 0) throw new InvalidDataException(Warnings.FirstOrDefault() ?? "未找到兼容的游戏资源。");
        entries.Sort((a, b) => a.IsAnimation != b.IsAnimation ? b.IsAnimation.CompareTo(a.IsAnimation)
            : StringComparer.OrdinalIgnoreCase.Compare(a.Name, b.Name));
    }

    private static AssetsFileInstance Open(AssetsManager manager, FileStream stream) =>
        stream.Name.EndsWith(".assets", StringComparison.OrdinalIgnoreCase)
            ? manager.LoadAssetsFile(stream, false)
            : manager.LoadAssetsFileFromBundle(manager.LoadBundleFile(stream), 0, false);

    private void Scan(string path, string bundle, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        var manager = new AssetsManager();
        try
        {
            using var stream = File.OpenRead(path);
            var modified = File.GetLastWriteTimeUtc(path);
            var instance = Open(manager, stream);
            var file = instance.file;
            var textures = file.GetAssetsOfType(AssetClassID.Texture2D);
            if (textures.Count == 0) return;
            var version = file.Metadata.UnityVersion;
            if (file.Metadata.TypeTreeEnabled && !templates.ContainsKey(version))
                templates[version] = manager.GetTemplateBaseField(instance, textures[0]);
            if (!templates.ContainsKey(version)) throw new InvalidDataException($"缺少 Unity {version} 的贴图布局，请检查游戏资源包。");

            var reader = file.Reader;
            var names = new Dictionary<long, string>();
            foreach (var info in textures)
            {
                token.ThrowIfCancellationRequested();
                reader.Position = info.GetAbsoluteByteOffset(file);
                var name = ReadName(reader, info.ByteSize);
                if (!string.IsNullOrWhiteSpace(name)) names[info.PathId] = name;
            }
            var paired = new HashSet<long>();
            foreach (var info in file.GetAssetsOfType(AssetClassID.MonoBehaviour))
            {
                token.ThrowIfCancellationRequested();
                // KAnimFile: GameObject PPtr, aligned enabled flag, script PPtr,
                // name, anim/build PPtrs and texture vector. Never pair by filename.
                if (info.ByteSize < 80) continue;
                var start = info.GetAbsoluteByteOffset(file);
                reader.Position = start + 28;
                var name = ReadName(reader, info.ByteSize - 28);
                if (!name.EndsWith("_kanim", StringComparison.OrdinalIgnoreCase)) continue;
                reader.Align();
                if (reader.Position + 40 > start + info.ByteSize) continue;
                var anim = LocalPointer(reader);
                var build = LocalPointer(reader);
                if (reader.ReadInt32() != 1) continue;
                var texture = LocalPointer(reader);
                if (build == 0 || file.GetAssetInfo(build)?.TypeId != (int)AssetClassID.TextAsset) continue;
#if STUDIO_HOST
                // Some body sheets (Pacu, Puft) have no animation pointer and aren't
                // library clips. A few newer sheets point at a texture in another
                // bundle; they keep texture 0 and borrow the clip's sheet instead.
                if (name.EndsWith("_build_kanim", StringComparison.OrdinalIgnoreCase))
                    bodyBuilds.TryAdd(name, new(path, modified, bundle, name, texture, anim, build));
#endif
                if (!names.ContainsKey(texture)) continue;
                if (name == "body_comp_default_kanim")
                    duplicantBody ??= new(path, modified, bundle, name, texture, anim, build);
                if (IsWardrobePart(name, WardrobeMeta.knownAnims))
                    wardrobe.TryAdd(name[..^6], new(path, modified, bundle, name, texture, anim, build));
                if (anim == 0 ||
                    file.GetAssetInfo(anim)?.TypeId != (int)AssetClassID.TextAsset) continue;
                entries.Add(new(path, modified, bundle, name, texture, anim, build));
                paired.Add(texture);
            }
            foreach (var (id, name) in names)
                if (!paired.Contains(id)) entries.Add(new(path, modified, bundle, name, id));
        }
        catch (Exception e) when (e is not (OperationCanceledException or OutOfMemoryException))
        {
            Warnings.Add($"{Path.GetFileName(path)}：{e.Message}");
        }
        finally { manager.UnloadAll(); }
    }

    private static string ReadName(AssetsFileReader reader, uint available)
    {
        var length = reader.ReadInt32();
        return length is > 0 and <= 1024 && length + 4 <= available ? reader.ReadStringLength(length) : "";
    }

    private static long LocalPointer(AssetsFileReader reader)
    {
        var file = reader.ReadInt32();
        var id = reader.ReadInt64();
        return file == 0 ? id : 0;
    }

    private static string ReadData(AssetsFile file, long id, ReadOnlySpan<byte> magic)
    {
        var info = file.GetAssetInfo(id);
        var reader = file.Reader;
        var start = info.GetAbsoluteByteOffset(file);
        reader.Position = start;
        ReadName(reader, info.ByteSize);
        reader.Align();
        var length = reader.ReadInt32();
        if (length < 4 || reader.Position + length > start + info.ByteSize) throw new InvalidDataException("动画数据长度异常。");
        var bytes = reader.ReadBytes(length);
        if (bytes.Length != length || !bytes.AsSpan().StartsWith(magic)) throw new InvalidDataException("动画文件头不匹配。");
        return Convert.ToBase64String(bytes);
    }

    public BridgeExportRequest Read(int index, bool preview, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        var entry = entries[index];
        var manager = new AssetsManager();
        try
        {
            using var stream = File.OpenRead(entry.File);
            if (File.GetLastWriteTimeUtc(entry.File) != entry.Modified) throw new IOException("游戏已更新，请重新扫描。");
            var instance = Open(manager, stream);
            var file = instance.file;
            var (png, width, height) = DecodeTexture(instance, entry, token);
            if (preview || !entry.IsAnimation)
                return new(entry.Resource, SpritePackage: new(true, entry.Name, BridgeResourceSource.Offline, png, width, height, null, null));
            return new(entry.Resource, KAnimPackage: new(true, entry.Name, BridgeResourceSource.Offline,
                ReadData(file, entry.Anim, "ANIM"u8), ReadData(file, entry.Build, "BILD"u8),
                [new(0, entry.Name, width, height, png)], null, null));
        }
        finally { manager.UnloadAll(); }
    }

    private (string png, int width, int height) DecodeTexture(AssetsFileInstance instance, Entry entry, CancellationToken token)
    {
        var file = instance.file;
        var offset = file.GetAssetInfo(entry.Texture).GetAbsoluteByteOffset(file);
        var field = templates[file.Metadata.UnityVersion].MakeValue(file.Reader, offset);
        var texture = TextureFile.ReadTextureFile(field);
        if (texture.m_Width is <= 0 or > 16384 || texture.m_Height is <= 0 or > 16384 ||
            (long)texture.m_Width * texture.m_Height > 67108864) throw new InvalidDataException("贴图尺寸异常。");
        var path = texture.m_StreamData.path;
        if (!string.IsNullOrEmpty(path) && (instance.parentBundle == null
            ? !path.Equals(Path.GetFileName(entry.File) + ".resS", StringComparison.OrdinalIgnoreCase)
            : !path.StartsWith("archive:/", StringComparison.Ordinal))) throw new InvalidDataException("不支持外部贴图路径。");
        var bytes = texture.FillPictureData(instance);
        token.ThrowIfCancellationRequested();
        using var image = new MemoryStream();
        if (bytes == null || !texture.DecodeTextureImage(bytes, image, ImageExportType.Png))
            throw new InvalidDataException($"暂不支持贴图格式 {texture.m_TextureFormat}。");
        token.ThrowIfCancellationRequested();
        var png = Convert.ToBase64String(image.GetBuffer(), 0, (int)image.Length);
        var width = texture.m_Width;
        var height = texture.m_Height;
        return (png, width, height);
    }
}
