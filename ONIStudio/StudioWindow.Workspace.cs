using System.Text.Json;
using KAnimGui.Application.Conversion;
using KAnimGui.Core;
using Microsoft.Web.WebView2.Core;

namespace ONIStudio;

internal sealed partial class StudioWindow
{
    private readonly Dictionary<string, string> paths = new();
    private readonly StudioStorage storage = new(AppContext.BaseDirectory);
    private readonly string legacyTemp = Path.GetTempPath();
    private bool measuringStorage;
    private CancellationTokenSource? operation;
    private static readonly HttpClient Http = new();
    private Dictionary<string, string> spriteFiles = new();
    private int previewVersion;

    private sealed record Command(string Action, string Field = "", bool Reverse = false,
        bool StrictMode = false, bool StrictOrder = false, bool Interpolate = false, bool Debone = false, int Index = -1);

    private void Send(object workspace)
    {
        if (!IsDisposed && !browser.IsDisposed)
            browser.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { workspace }));
    }

    private string? statusTarget;

    private void Log(string text, string? target = null)
    {
        statusTarget = target;
        Send(new { log = text, target });
    }

    private void RevealOutput(string target)
    {
        // Only reveal the output associated with the current native status.
        if (string.IsNullOrEmpty(target) || target != statusTarget) return;
        RevealFileLocation(target);
    }

    private static void RevealFileLocation(string target)
    {
        var path = Path.GetFullPath(target);
        var file = File.Exists(path);
        var directory = Directory.Exists(path) ? path : Path.GetDirectoryName(path);
        if (!Directory.Exists(directory)) throw new DirectoryNotFoundException("输出目录已移动或删除。");
        var explorer = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe");
        using var process = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(explorer)
        {
            UseShellExecute = false,
            Arguments = file ? $"/select,\"{path}\"" : $"\"{directory}\""
        });
    }

    private static string[] InstalledFonts()
    {
        using var collection = new System.Drawing.Text.InstalledFontCollection();
        var names = new HashSet<string>(StringComparer.CurrentCultureIgnoreCase);
        foreach (var family in collection.Families)
        {
            using (family)
                if (!family.Name.StartsWith('@')) names.Add(family.Name);
        }
        return names.Order(StringComparer.CurrentCultureIgnoreCase).ToArray();
    }

    private void Sync()
    {
        Send(new { paths, pinned = TopMost, running = operation != null,
            mcp = new { running = mcp.Running, autoStart = mcp.AutoStart, status = mcp.Status,
                command = mcp.ClientCommand, argument = mcp.ClientArgument, directory = Path.GetDirectoryName(mcp.ClientCommand) } });
    }

    private async Task HandleWorkspaceAsync(string json, string[] dropped)
    {
        try
        {
            var command = JsonSerializer.Deserialize<Command>(json);
            if (command == null) return;
            switch (command.Action)
            {
                case "appearance":
                    editorAppearance = json;
                    EditorAppearanceChanged?.Invoke();
                    return;
                case "advanced":
                    await OpenEditorAsync(json);
                    return;
                case "exportPreviewScml":
                    await ExportPreviewScmlAsync();
                    return;
                case "choosePreviewScml":
                    ChoosePreviewScml(command);
                    return;
                case "previewDecoded":
                    // Keep exporting the displayed document if the next texture failed to decode.
                    if (command.Field == "ok" && pendingScmlPreview != null) currentPreview = pendingScmlPreview;
                    pendingScmlPreview = null;
                    return;
                case "clearPreview":
                    if (!exportingPreview) currentPreview = pendingScmlPreview = null;
                    return;
                case "previewDrop":
                    await OpenAnimationAsync(dropped);
                    return;
                case "previewAnimation":
                    await OpenAnimationAsync(resource: command);
                    return;
                case "cancel": operation?.Cancel(); return;
                case "autoConnect":
                    await AutoConnectAsync();
                    return;
                case "stopConnecting":
                    pendingConnection?.Cancel();
                    return;
                case "bridgeStatus":
                    await ConfigureBridgeAsync(false);
                    return;
                case "wardrobe":
                    await ShowWardrobeAsync(command);
                    return;
                case "importWardrobe":
                    await ImportWardrobeAsync(command.Field, dropped);
                    return;
                case "closeWardrobe":
                    wardrobeIdle = null;
                    pendingWardrobe?.Cancel();
                    return;
                case "resourcePreview":
                    await PreviewResourceAsync(command);
                    return;
                case "storage":
                case "confirmClearCache":
                    await ReportStorageAsync(command.Action == "confirmClearCache");
                    return;
                case "openRepository":
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("https://github.com/ChiYuKe/ONI_Studio")
                        { UseShellExecute = true });
                    return;
                case "revealOutput":
                    RevealOutput(command.Field);
                    return;
                case "openFolder":
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(storage.Folder(command.Field))
                        { UseShellExecute = true });
                    return;
                case "pin":
                    TopMost = !TopMost;
                    if (hoveredCaption == 4) HighlightCaption(hoveredCaption);
                    return;
                case "mcpAutoStart":
                    mcp.Configure(command.Field == "on");
                    return;
                case "copyMcpConfig":
                    Clipboard.SetText(mcp.ClientConfig());
                    Log("已复制 MCP 客户端配置");
                    return;
                case "init":
                    SendCatalogs();
                    SendPreview();
                    await SendSpritesAsync();
                    Sync();
                    Send(new { fonts = await Task.Run(InstalledFonts) });
                    return;
            }
            if (operation != null) return;
            switch (command.Action)
            {
                case "pick":
                    Pick(command.Field);
                    break;
                case "drop":
                    foreach (var file in dropped.Where(File.Exists)) AddInput(file);
                    break;
                case "clear":
                    foreach (var key in command.Reverse ? new[] {"scml"} : new[] {"png","anim","build"})
                        paths.Remove(key);
                    if (command.Reverse) await SendSpritesAsync();
                    else SendPreview();
                    break;
                case "run":
                case "batch":
                case "installBridge":
                case "scan":
                case "pickGame":
                case "refresh":
                case "export":
                    pendingConnection?.Cancel();
                    using (operation = new CancellationTokenSource())
                    {
                        Sync();
                        try
                        {
                            if (command.Action is "run" or "batch") await ConvertFilesAsync(command, operation.Token);
                            else if (command.Action == "installBridge") await ConfigureBridgeAsync(true);
                            else await BridgeAsync(command, operation.Token);
                        }
                        finally { operation = null; }
                    }
                    break;
            }
        }
        catch (OperationCanceledException) { Log("操作已取消"); }
        catch (Exception exception) { Log("失败：" + exception.Message); }
        finally { Sync(); }
    }

    private async Task ReportStorageAsync(bool clear)
    {
        if (measuringStorage || (clear && operation != null)) return;
        measuringStorage = true;
        Send(new { storageBusy = true, storageProgress = 0, storageMessage = "" });
        try
        {
            if (clear)
            {
                await browser.CoreWebView2.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.DiskCache);
                Send(new { storageMessage = "已清理浏览器磁盘缓存" });
            }
            var progress = new Progress<int>(storageProgress => Send(new { storageProgress }));
            var usage = await Task.Run(() => storage.Measure(progress));
            Send(new { usage, storageProgress = 100 });
        }
        catch (Exception error) { Send(new { storageMessage = error.Message }); }
        finally { measuringStorage = false; Send(new { storageBusy = false }); }
    }

    private void Pick(string field)
    {
        if (field is "forward" or "reverse")
        {
            using var folder = new FolderBrowserDialog { InitialDirectory = paths[field], Description = "选择 Workspace\\Output 内的子目录" };
            if (folder.ShowDialog(this) == DialogResult.OK) paths[field] = storage.ValidateOutput(folder.SelectedPath);
            return;
        }
        using var picker = new OpenFileDialog
        {
            Filter = field switch
            {
                "png" => "PNG|*.png",
                "anim" => "Anim|*_anim.bytes;*_anim.txt",
                "build" => "Build|*_build.bytes;*_build.txt",
                "scml" => "Spriter|*.scml",
                _ => throw new ArgumentException("未知输入类型")
            }
        };
        if (picker.ShowDialog(this) == DialogResult.OK) AddInput(picker.FileName);
    }

    private void AddInput(string file)
    {
        if (KanimFileMatcher.IsAnimFile(file, true)) paths["anim"] = file;
        else if (KanimFileMatcher.IsBuildFile(file, true)) paths["build"] = file;
        else if (file.EndsWith(".scml", StringComparison.OrdinalIgnoreCase))
        {
            paths["scml"] = file;
            _ = SendSpritesAsync();
        }
        else if (file.EndsWith(".png", StringComparison.OrdinalIgnoreCase))
        {
            paths["png"] = file;
            SendPreview();
        }
        else throw new InvalidDataException("仅支持 PNG、_anim、_build 或 SCML 文件。");
    }

    private async Task SendSpritesAsync()
    {
        var version = ++previewVersion;
        spriteFiles.Clear();
        var project = paths.GetValueOrDefault("scml");
        Send(new { sprites = Array.Empty<ScmlPreview.Sprite>(), spriteMessage = project == null ? "" : "正在读取图片资源…" });
        if (project == null) return;
        try
        {
            var files = new Dictionary<string, string>();
            var sprites = await Task.Run(() => ScmlPreview.Read(project, files));
            if (version != previewVersion) return;
            spriteFiles = files;
            Send(new { sprites, spriteMessage = sprites.Count == 0 ? "工程未引用 PNG 图片" : "" });
        }
        catch (Exception error)
        {
            if (version != previewVersion) return;
            Send(new { spriteMessage = "无法读取工程图片" });
            Log("SCML 预览失败：" + error.Message);
        }
    }

    private void SendPreview()
    {
        Send(new { preview = "", dimensions = "" });
        if (!paths.TryGetValue("png", out var path)) return;
        using var image = Image.FromFile(path);
        var scale = Math.Min(1d, 600d / Math.Max(image.Width, image.Height));
        using var thumbnail = new Bitmap(image, Math.Max(1, (int)(image.Width * scale)), Math.Max(1, (int)(image.Height * scale)));
        using var stream = new MemoryStream();
        thumbnail.Save(stream, System.Drawing.Imaging.ImageFormat.Png);
        Send(new { preview = "data:image/png;base64," + Convert.ToBase64String(stream.ToArray()),
            dimensions = $"{image.Width} × {image.Height}" });
    }

    private List<ConversionRequest> Requests(Command command)
    {
        var batch = command.Action == "batch";
        if (command.Reverse)
        {
            using var picker = new OpenFileDialog { Filter = "Spriter|*.scml", Multiselect = true };
            if (batch && picker.ShowDialog(this) != DialogResult.OK) return [];
            string[] files = batch ? picker.FileNames : [paths["scml"]];
            return files.Select(file => (ConversionRequest)new ScmlToKanimRequest(file, paths["reverse"],
                command.Interpolate, command.Debone)).ToList();
        }

        IEnumerable<KanimFileSet> sets;
        if (batch)
        {
            using var folder = new FolderBrowserDialog { Description = "选择包含 KAnim 三件套的文件夹" };
            if (folder.ShowDialog(this) != DialogResult.OK) return [];
            sets = KanimFileMatcher.FindFileSets(folder.SelectedPath, true);
        }
        else sets = [new KanimFileSet("", paths["png"], paths["anim"], paths["build"])];
        var requests = new List<ConversionRequest>();
        foreach (var set in sets)
        {
            requests.Add(new KanimToScmlRequest(set.PngPath, set.AnimPath, set.BuildPath, paths["forward"],
                command.StrictOrder, command.StrictMode));
        }
        if (requests.Count == 0) throw new InvalidDataException("未找到配套的 PNG、Anim 和 Build 文件。");
        return requests;
    }

    private async Task ConvertFilesAsync(Command command, CancellationToken token)
    {
        var requests = Requests(command);
        if (requests.Count == 0) return;
        var jobs = StudioConversion.Prepare(requests);
        foreach (var job in jobs) storage.ValidateOutput(job.Destination);
        var existing = jobs.Select(job => job.Destination).Where(Directory.Exists).ToArray();
        if (existing.Length > 0 && MessageBox.Show(this,
            $"已有 {existing.Length} 个输出目录，继续可能覆盖同名文件。\n{string.Join("\n", existing.Take(4))}",
            "确认覆盖", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
            return;
        var batch = new Progress<ConversionBatchProgress>(item =>
            Log($"{item.Completed}/{item.Total} {item.Name}：{(item.Result.Succeeded ? item.Result.OutputDirectory : item.Result.ErrorMessage)}",
                item.Result.Succeeded ? item.Result.OutputDirectory : null));
        Log($"开始转换，共 {requests.Count} 项");
        var result = await Task.Run(() => StudioConversion.ConvertBatch(jobs, batch, token), token);
        var count = result.Results.Count(item => item.Succeeded);
        Log(result.WasCanceled ? "转换已取消" : $"转换结束：成功 {count}，失败 {result.Results.Count - count}",
            !result.WasCanceled && count == 1 ? result.Results.First(item => item.Succeeded).OutputDirectory : null);
    }

}
