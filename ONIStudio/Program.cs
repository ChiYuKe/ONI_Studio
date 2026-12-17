using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ONIStudio;

internal sealed partial class StudioWindow : StudioFrame
{
    private const string Home = "https://studio.example/index.html";
    // The static studio.example mapping bypasses WebResourceRequested.
    private const string TextureUrl = ScmlPreview.Prefix + "selected-texture.png";
    private readonly WebView2 browser = new() { Dock = DockStyle.Fill };
    private bool opening;
    private bool mapDirty;
    private bool mapWriting;

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (e.Cancel) return;
        if (mapWriting)
        {
            e.Cancel = true;
            MessageBox.Show(this, "存档正在写入，请在保存结束后退出。", "ONI Studio", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        else if (mapDirty)
        {
            e.Cancel = MessageBox.Show(this, "地图编辑有未保存的修改，确定放弃并退出？", "ONI Studio",
                MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes;
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if (args is [StudioMcp.ServerArgument] or [StudioMcp.RelayArgument])
        {
            using var service = new StudioMcp(new StudioStorage(AppContext.BaseDirectory));
            var task = args[0] == StudioMcp.ServerArgument ? service.RunServerAsync() : service.ConnectAsync();
            return task.GetAwaiter().GetResult();
        }
        ApplicationConfiguration.Initialize();
        using var window = new StudioWindow();
        Application.Run(window);
        return 0;
    }

    private readonly StudioMcp mcp;

    private StudioWindow()
    {
        mcp = new StudioMcp(storage);
        Disposed += (_, _) => mcp.Dispose();
        paths["forward"] = storage.Scml;
        paths["reverse"] = storage.Kanim;
        Text = "ONI Studio";
        using var iconStream = typeof(StudioWindow).Assembly.GetManifestResourceStream("ONIStudio.ico")!;
        var windowIcon = new Icon(iconStream, SystemInformation.IconSize);
        Icon = windowIcon;
        Disposed += (_, _) => windowIcon.Dispose();
        BackColor = LightPanel;
        browser.DefaultBackgroundColor = BackColor;
        Controls.Add(browser);
        MinimumSize = new Size(900, 600);
        Size = new Size(1400, 900);
        StartPosition = FormStartPosition.CenterScreen;
        Shown += InitializeBrowser;
    }

    private static void AllowStudioDownloads(CoreWebView2 core, string page)
    {
        core.PermissionRequested += (_, request) =>
        {
            if (request.PermissionKind == CoreWebView2PermissionKind.MultipleAutomaticDownloads &&
                core.Source == page && Uri.TryCreate(request.Uri, UriKind.Absolute, out var source) &&
                source.GetLeftPart(UriPartial.Authority) == "https://studio.example")
            {
                request.SavesInProfile = false;
                request.State = CoreWebView2PermissionState.Allow;
            }
        };
    }

    private async void InitializeBrowser(object? sender, EventArgs args)
    {
        try
        {
            storage.Initialize();
            Environment.SetEnvironmentVariable("TEMP", storage.Temp);
            Environment.SetEnvironmentVariable("TMP", storage.Temp);
            // Preload WebView2Loader via .NET's native resolver so single-file self-extraction works without a loose DLL.
            System.Runtime.InteropServices.NativeLibrary.TryLoad("WebView2Loader.dll", typeof(StudioWindow).Assembly, null, out _);
            await browser.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(userDataFolder: storage.Profile));
            var core = browser.CoreWebView2;
            AllowStudioDownloads(core, Home);
            core.DownloadStarting += (_, download) =>
            {
                try
                {
                    var item = download.DownloadOperation;
                    const string marker = "#gif-folder=";
                    var offset = item.Uri.IndexOf(marker, StringComparison.Ordinal);
                    var folder = offset >= 0 && item.Uri.StartsWith("blob:https://studio.example/", StringComparison.Ordinal)
                        ? Uri.UnescapeDataString(item.Uri[(offset + marker.Length)..]) : null;
                    download.ResultFilePath = storage.DownloadPath(download.ResultFilePath, folder);
                    download.Handled = true;
                    item.StateChanged += (_, _) =>
                    {
                        if (item.State == CoreWebView2DownloadState.Completed) Log("已保存：" + item.ResultFilePath, item.ResultFilePath);
                        else if (item.State == CoreWebView2DownloadState.Interrupted) Log("导出中断：" + item.InterruptReason);
                    };
                }
                catch (Exception error) { download.Cancel = true; Log(error.Message); }
            };
            core.Settings.IsNonClientRegionSupportEnabled = true;
            core.Settings.IsZoomControlEnabled = false;
            core.SetVirtualHostNameToFolderMapping("studio.example", Path.Combine(AppContext.BaseDirectory, "ui", "dist"),
                CoreWebView2HostResourceAccessKind.Deny);
            core.NavigationStarting += (_, navigation) => navigation.Cancel = navigation.Uri != Home;
            core.NewWindowRequested += OpenTerrainWindow;
            core.AddWebResourceRequestedFilter(ScmlPreview.Prefix + "*", CoreWebView2WebResourceContext.Image);
            core.WebResourceRequested += async (_, args) =>
            {
                if (core.Source != Home) return;
                var uri = args.Request.Uri;
                const string thumbs = ScmlPreview.Prefix + "thumb/";
                if (uri.StartsWith(thumbs, StringComparison.Ordinal))
                {
                    using var deferral = args.GetDeferral();
                    var image = await ThumbnailAsync(uri[thumbs.Length..]);
                    if (!browser.IsDisposed)
                        args.Response = image == null
                            ? core.Environment.CreateWebResourceResponse(null, 404, "Not Found", "Cache-Control: no-store")
                            : core.Environment.CreateWebResourceResponse(image, 200, "OK", "Content-Type: image/png\r\nCache-Control: no-store");
                    return;
                }
                var path = uri == TextureUrl ? paths.GetValueOrDefault("png") : spriteFiles.GetValueOrDefault(uri);
                if (path == null)
                {
                    args.Response = core.Environment.CreateWebResourceResponse(null, 404, "Not Found", "Cache-Control: no-store");
                    return;
                }
                try
                {
                    var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                    args.Response = core.Environment.CreateWebResourceResponse(stream, 200, "OK",
                        "Content-Type: image/png\r\nCache-Control: no-store");
                }
                catch (Exception error) when (error is IOException or UnauthorizedAccessException)
                {
                    args.Response = core.Environment.CreateWebResourceResponse(null, 404, "Not Found", "Cache-Control: no-store");
                }
            };
            mcp.Initialize();
            mcp.Changed += Sync;
            AttachTerrainAnimations(browser, Home);
            core.WebMessageReceived += Receive;
            Resize += (_, _) => NotifyWindowState();
            core.Navigate(Home);
        }
        catch (Exception error)
        {
            if (IsDisposed) return;
            MessageBox.Show(this, $"请确认安装目录可写。\n{storage.Root}\n{error.Message}", "工作空间或界面启动失败");
            Close();
        }
    }

    private void NotifyWindowState()
    {
        if (!browser.IsDisposed && browser.CoreWebView2?.Source == Home)
            browser.CoreWebView2.PostWebMessageAsJson(WindowState == FormWindowState.Maximized
                ? "{\"maximized\":true}" : "{\"maximized\":false}");
    }

    private async void Receive(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (args.Source != Home) return;
        var command = args.WebMessageAsJson;
        if (command is "\"mapClean\"" or "\"mapDirty\"" or "\"mapWriting\"")
        {
            mapDirty = command == "\"mapDirty\"";
            mapWriting = command == "\"mapWriting\"";
            return;
        }
        if (command.StartsWith("\"terrain-idle:", StringComparison.Ordinal)) return;
        var dropped = command.StartsWith('{') && args.AdditionalObjects != null
            ? args.AdditionalObjects.OfType<CoreWebView2File>().Select(file => file.Path).ToArray()
            : [];
        await Task.Yield();
        if (IsDisposed) return;
        if (command.StartsWith('{'))
        {
            await HandleWorkspaceAsync(command, dropped);
            return;
        }
        switch (command)
        {
            case "\"focusTerrain\"":
                if (terrainWindow is { IsDisposed: false } child)
                {
                    if (child.WindowState == FormWindowState.Minimized) child.WindowState = FormWindowState.Normal;
                    child.Activate();
                }
                return;
            case "\"open\"": await OpenAnimationAsync(); return;
            case "\"state\"": NotifyWindowState(); return;
            default: HandleFrameCommand(command); return;
        }
    }

    private async Task OpenAnimationAsync(string[]? files = null, Command? resource = null)
    {
        if (opening || IsDisposed) return;
        opening = true;
        try
        {
            if (resource != null)
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
                var version = int.Parse(resource.Field);
                var catalog = IsLocal(version, resource.Index) ? local : null;
                var request = await ReadResourceAsync(version, resource.Index, false, timeout.Token);
                var package = request.KAnimPackage ?? throw new InvalidDataException("请选择 KAnim 动画资源。");
                var animation = await Task.Run(() => AnimationReader.Read(package, catalog, timeout.Token), timeout.Token);
                if (!IsDisposed)
                {
                    pendingScmlPreview = animation;
                    browser.CoreWebView2.PostWebMessageAsJson(animation);
                }
                return;
            }
            if (files == null)
            {
                using var picker = new OpenFileDialog
                {
                    Title = "选择动画文件（自动匹配同目录的 Build 和 PNG）",
                    Filter = "KAnim 动画|*_anim.bytes;*_anim.txt"
                };
                if (picker.ShowDialog(this) != DialogResult.OK)
                {
                    if (!IsDisposed) browser.CoreWebView2.PostWebMessageAsJson("{}");
                    return;
                }
                files = [picker.FileName];
            }
            var message = await Task.Run(() => AnimationReader.Read(AnimationReader.ResolveAnimation(files)));
            if (!IsDisposed)
            {
                pendingScmlPreview = message;
                browser.CoreWebView2.PostWebMessageAsJson(message);
            }
        }
        catch (Exception error)
        {
            if (!IsDisposed) browser.CoreWebView2.PostWebMessageAsJson(
                System.Text.Json.JsonSerializer.Serialize(new { error = error.Message }));
        }
        finally
        {
            opening = false;
        }
    }
}
