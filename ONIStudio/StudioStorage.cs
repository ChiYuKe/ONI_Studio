using KAnimGui.Application.ResourceBridge;
using KAnimGui.Infrastructure.ResourceBridge;

namespace ONIStudio;

internal sealed class StudioStorage(string installation) : IApplicationPathProvider
{
    public string StatusFilePath => new LocalApplicationPathProvider().StatusFilePath;
    public string ResourceBridgeStateFilePath => Path.Combine(Cache, "ResourceBridgeState.json");
    public string ResourceBridgeCacheDirectory => Path.Combine(Cache, "Bridge");
    public string ResourceBridgeExportDirectory => Bridge;
    public string Root { get; } = Path.GetFullPath(Path.Combine(installation, "Workspace"));
    public string Input => Path.Combine(Root, "Input");
    public string Output => Path.Combine(Root, "Output");
    public string Temp => Path.Combine(Root, "Temp");
    public string Cache => Path.Combine(Root, "Cache");
    public string Profile => Path.Combine(Cache, "WebView2");
    public string Bridge => Path.Combine(Output, "Bridge");
    public string Exports => Path.Combine(Output, "Exports");
    public string Scml => Path.Combine(Output, "SCML");
    public string Kanim => Path.Combine(Output, "KAnim");

    public void Initialize()
    {
        foreach (var path in new[] { Root, Input, Output, Temp, Cache, Profile, Bridge, Exports, Scml, Kanim })
        {
            Directory.CreateDirectory(path);
            RejectLink(path);
        }
    }

    private static void RejectLink(string path)
    {
        if (File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint))
            throw new IOException($"工作空间不支持链接目录：{path}");
    }

    public string ValidateOutput(string path)
    {
        var full = Path.GetFullPath(path);
        var current = new DirectoryInfo(full);
        while (current != null)
        {
            if (current.Exists) RejectLink(current.FullName);
            if (string.Equals(Path.TrimEndingDirectorySeparator(current.FullName), Output, StringComparison.OrdinalIgnoreCase))
                return full;
            current = current.Parent;
        }
        throw new IOException($"请在工作空间的 Output 目录内选择文件夹：{Output}");
    }

    public string DownloadPath(string suggested, string? folder = null)
    {
        var name = Path.GetFileName(suggested);
        var ext = Path.GetExtension(name).ToLowerInvariant();
        if (ext is not (".png" or ".gif" or ".json") || name.Contains(':')) throw new IOException("不支持的导出文件。");
        var directory = ValidateOutput(Exports);
        if (folder != null)
        {
            if (ext != ".gif" || folder.Length is 0 or > 80 || folder != folder.Trim() || folder.EndsWith('.') ||
                folder.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                System.Text.RegularExpressions.Regex.IsMatch(folder, @"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])($|\.)",
                    System.Text.RegularExpressions.RegexOptions.IgnoreCase))
                throw new IOException("请使用有效的 GIF 文件夹名称。");
            directory = ValidateOutput(Path.Combine(directory, folder));
            Directory.CreateDirectory(directory);
            RejectLink(directory);
        }
        var path = Path.Combine(directory, name);
        for (var n = 1; Path.Exists(path); n++)
            path = Path.Combine(directory, $"{Path.GetFileNameWithoutExtension(name)} ({n}){ext}");
        return path;
    }

    public string Folder(string key) => key switch
    {
        "root" => Root, "input" => Input, "output" => Output, "temp" => Temp, "cache" => Cache,
        _ => throw new ArgumentException("未知工作空间目录")
    };

    public object Measure(IProgress<int>? progress = null)
    {
        var partial = false;
        long Size(string directory)
        {
            long total = 0;
            try
            {
                foreach (var entry in new DirectoryInfo(directory).EnumerateFileSystemInfos())
                {
                    try
                    {
                        if (entry.Attributes.HasFlag(FileAttributes.ReparsePoint)) continue;
                        total += entry is DirectoryInfo child ? Size(child.FullName) : ((FileInfo)entry).Length;
                    }
                    catch (Exception e) when (e is IOException or UnauthorizedAccessException) { partial = true; }
                }
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { partial = true; }
            return total;
        }
        var drive = new DriveInfo(Path.GetPathRoot(Root)!);
        var input = Size(Input);
        progress?.Report(25);
        var output = Size(Output);
        progress?.Report(50);
        var temp = Size(Temp);
        progress?.Report(75);
        var cache = Size(Cache);
        return new { root = Root, total = drive.TotalSize, free = drive.AvailableFreeSpace,
            input, output, temp, cache, partial };
    }
}
