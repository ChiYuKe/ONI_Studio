using KAnimGui.Application.ResourceBridge;
using KAnimGui.Infrastructure.ResourceBridge;

namespace ONIStudio;

internal sealed partial class StudioWindow
{
    private LocalOniCatalog? local;
    private IReadOnlyList<BridgeResource> remote = [];
    private string endpoint = "";
    private int catalogVersion, localVersion, modVersion;
    private CancellationTokenSource? pendingPreview;
    private CancellationTokenSource? pendingWardrobe;
    private KanimLib.KAnimBank? wardrobeIdle;

    private async Task ImportWardrobeAsync(string id, string[] files)
    {
        try
        {
            var pose = wardrobeIdle ?? throw new InvalidOperationException("请重新打开套装显示。");
            var part = await Task.Run(() => LocalOniCatalog.ImportPart(pose, files));
            Send(new { wardrobe = new { id, part } });
        }
        catch (Exception e)
        {
            Send(new { wardrobe = new { id, error = "导入失败：" + e.Message } });
        }
    }

    private async Task ShowWardrobeAsync(Command command)
    {
        pendingWardrobe?.Cancel();
        using var pending = pendingWardrobe = new CancellationTokenSource();
        var token = pending.Token;
        try
        {
            var catalog = local;
            await decodeGate.WaitAsync(token);
            List<LocalOniCatalog.OutfitPart> parts;
            LocalOniWardrobeMetadata.CatalogMetadata wardrobeMeta;
            try
            {
                KanimLib.KAnimBank? pose = null;
                var activeCatalog = catalog ?? await Task.Run(() => new LocalOniCatalog(LocalOniCatalog.FindInstall()
                    ?? throw new DirectoryNotFoundException("请先在本地游戏中选择游戏目录。"), token), token);
                parts = await Task.Run(() => activeCatalog.ReadWardrobe(token, frame => pose = frame), token);
                wardrobeMeta = activeCatalog.WardrobeMeta;
                token.ThrowIfCancellationRequested();
                wardrobeIdle = pose;
            }
            finally { decodeGate.Release(); }
            foreach (var batch in parts.Chunk(16))
            {
                token.ThrowIfCancellationRequested();
                Send(new { wardrobe = new { id = command.Field, batch } });
                await Task.Yield();
            }
            token.ThrowIfCancellationRequested();
            Send(new { wardrobe = new { id = command.Field, done = true, meta = new { wardrobeMeta.items, wardrobeMeta.outfits } } });
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        catch (Exception e)
        {
            Send(new { wardrobe = new { id = command.Field, error = e.Message } });
        }
        finally { if (pendingWardrobe == pending) pendingWardrobe = null; }
    }
    private readonly SemaphoreSlim decodeGate = new(1);
    private readonly SemaphoreSlim thumbnailGate = new(1);
    private readonly Dictionary<(int Version, int Index), byte[]> thumbnails = new();

    private async Task<Stream?> ThumbnailAsync(string key)
    {
        if (key.Split('/') is not [var catalog, var item] || !int.TryParse(catalog, out var version)
            || !int.TryParse(item, out var index)) return null;
        await thumbnailGate.WaitAsync();
        try
        {
            if (IsDisposed || (version != localVersion && version != modVersion)) return null;
            if (!thumbnails.TryGetValue((version, index), out var bytes))
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
                var result = await ReadResourceAsync(version, index, true, timeout.Token);
                if (result.SpritePackage is not { Ok: true, PngBytes: { Length: > 0 } png }) return null;
                bytes = await Task.Run(() => ScaleThumbnail(png));
                if (thumbnails.Count >= 320) thumbnails.Remove(thumbnails.Keys.First());
                thumbnails[(version, index)] = bytes;
            }
            return new MemoryStream(bytes, writable: false);
        }
        catch (Exception error)
        {
            System.Diagnostics.Debug.WriteLine(error.Message);
            return null;
        }
        finally { thumbnailGate.Release(); }
    }

    private static byte[] ScaleThumbnail(string png)
    {
        using var input = new MemoryStream(Convert.FromBase64String(png));
        using var source = Image.FromStream(input);
        var scale = Math.Min(1d, 96d / Math.Max(source.Width, source.Height));
        using var bitmap = new Bitmap(Math.Max(1, (int)Math.Round(source.Width * scale)),
            Math.Max(1, (int)Math.Round(source.Height * scale)));
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
            graphics.DrawImage(source, 0, 0, bitmap.Width, bitmap.Height);
        }
        using var output = new MemoryStream();
        bitmap.Save(output, System.Drawing.Imaging.ImageFormat.Png);
        return output.ToArray();
    }

    private void SendCatalogs()
    {
        if (local != null) SendLocal();
        if (modVersion != 0) SendRemote();
    }

    private async Task ConfigureBridgeAsync(bool install)
    {
        if (install) Send(new { installingBridge = true, modError = "" });
        try
        {
            var bridgeStatus = await Task.Run(() =>
            {
                var installer = BridgeInstaller.ForUser();
                if (install) installer.Install(BridgeInstaller.GameRunning);
                return installer.Status();
            });
            Send(new { bridgeStatus, modError = "" });
            if (install) Log("资源桥已启用，启动《缺氧》后即可连接。");
        }
        catch (Exception e)
        {
            Send(new { modError = "资源桥：" + e.Message });
        }
        finally { if (install) Send(new { installingBridge = false }); }
    }

    private void SendLocal() => Send(new { localCatalog = new {
        version = localVersion, path = local!.DirectoryPath,
        items = local.Items.Select(i => new { name = i.Name, type = i.IsAnimation ? "KAnim" : "Texture",
            source = "本地游戏", bundle = i.Bundle })
    } });

    private void SendRemote() => Send(new { modCatalog = new {
        version = modVersion, path = endpoint,
        items = remote.Select(i => new { name = i.Key.Name, type = i.Key.Type.ToString(),
            source = i.IsOffline ? "未加载" : "已加载", bundle = i.Bundle ?? "" })
    } });

    private bool IsLocal(int version, int index)
    {
        if (local != null && version == localVersion && (uint)index < local.Items.Count) return true;
        if (version == modVersion && (uint)index < remote.Count) return false;
        throw new InvalidOperationException("资源列表已更新，请重新选择。");
    }

    private async Task<BridgeExportRequest> ReadResourceAsync(int version, int index, bool preview, CancellationToken token)
    {
        if (IsLocal(version, index))
        {
            var catalog = local!;
            await decodeGate.WaitAsync(token);
            try { return await Task.Run(() => catalog.Read(index, preview, token), token); }
            finally { decodeGate.Release(); }
        }
        var resource = remote[index];
        var client = new OniResourceBridgeHttpClient(Http, storage, legacyTemp);
        if (resource.Key.Type == BridgeResourceType.Sprite)
            return new(resource, SpritePackage: await client.GetSpritePackageAsync(endpoint, resource.Key, token));
        if (!preview) return new(resource, KAnimPackage: await client.GetKAnimPackageAsync(endpoint, resource.Key, token));
        var p = await client.GetPreviewAsync(endpoint, resource.Key, token);
        return new(resource, SpritePackage: new(p.Ok, p.Name, resource.Key.Source, p.PngBytes, p.Width, p.Height, p.Error, p.Detail));
    }

    private async Task PreviewResourceAsync(Command command)
    {
        if (!int.TryParse(command.Field, out var version)) return;
        var index = command.Index;
        pendingPreview?.Cancel();
        using var pending = pendingPreview = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        try
        {
            var result = await ReadResourceAsync(version, index, true, pending.Token);
            pending.Token.ThrowIfCancellationRequested();
            var p = result.SpritePackage!;
            if (!p.Ok || string.IsNullOrEmpty(p.PngBytes)) throw new InvalidDataException(p.Error ?? "此资源没有可用的预览图。");
            Send(new { resourcePreview = new { version, index, width = p.Width, height = p.Height,
                image = "data:image/png;base64," + p.PngBytes } });
        }
        catch (Exception e)
        {
            if (pending == pendingPreview) Send(new { resourcePreview = new { version, index,
                error = e is OperationCanceledException ? "预览超时" : e.Message } });
        }
        finally { if (pending == pendingPreview) pendingPreview = null; }
    }

    private CancellationTokenSource? pendingConnection;

    private async Task AutoConnectAsync()
    {
        if (operation != null || pendingConnection != null || remote.Count != 0) return;
        using var pending = pendingConnection = new CancellationTokenSource();
        try
        {
            if (!await Task.Run(BridgeInstaller.GameRunning, pending.Token)) return;
            var client = new OniResourceBridgeHttpClient(Http, storage, legacyTemp);
            var snapshot = await client.GetSnapshotAsync(pending.Token, requireReady: true);
            if (!pending.IsCancellationRequested && !IsDisposed && snapshot.AllResources.Count > 0)
                ApplySnapshot(snapshot);
        }
        catch (Exception e) when (e is OperationCanceledException or InvalidOperationException or HttpRequestException or IOException)
        {
            // The bridge can start before the game finishes loading its assets.
        }
        finally { pendingConnection = null; }
    }

    private void ApplySnapshot(BridgeSnapshot snapshot)
    {
        remote = snapshot.AllResources;
        endpoint = snapshot.BaseUrl;
        modVersion = ++catalogVersion;
        Send(new { modError = "" });
        SendRemote();
        Log($"已连接 ONI，读取 {remote.Count} 项资源");
    }

    private async Task BridgeAsync(Command command, CancellationToken token)
    {
        var export = command.Action == "export";
        int.TryParse(command.Field, out var version);
        var offline = export ? IsLocal(version, command.Index) : command.Action != "refresh";
        void Report(string error)
        {
            if (offline) Send(new { localError = error });
            else Send(new { modError = error });
        }
        Send(new { resourceBusy = offline ? "local" : "mod" });
        Report("");
        try
        {
            if (export)
            {
                var output = storage.ValidateOutput(storage.Bridge);
                var request = await ReadResourceAsync(version, command.Index, false, token);
                var key = request.Resource.Key;
                var anim = key.Type == BridgeResourceType.KAnim;
                var directory = storage.ValidateOutput(Path.Combine(output, anim ? ResourceBridgePath.KAnimName(key) : "Sprites"));
                var target = anim ? directory : Path.Combine(directory, ResourceBridgePath.SpriteFileName(key));
                if (Path.Exists(target) && MessageBox.Show(this, $"目标已存在，覆盖同名文件？\n{target}", "确认导出",
                    MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
                var artifact = await new FileResourceBridgeExportService(storage).ExportAsync(request with { OutputDirectory = output }, token);
                var savedPath = artifact.AnimPath ?? artifact.PngPath;
                Log("导出完成：" + savedPath, savedPath);
            }
            else if (offline)
            {
                var path = LocalOniCatalog.FindInstall();
                if (command.Action == "pickGame")
                {
                    using var folder = new FolderBrowserDialog { InitialDirectory = local?.DirectoryPath ?? path ?? "",
                        Description = "选择 OxygenNotIncluded 游戏安装目录", UseDescriptionForTitle = true };
                    if (folder.ShowDialog(this) != DialogResult.OK) return;
                    path = folder.SelectedPath;
                }
                if (path == null) throw new DirectoryNotFoundException("未检测到 Steam 版 ONI，请手动选择游戏目录。");
                var next = await Task.Run(() => new LocalOniCatalog(path, token), token);
                token.ThrowIfCancellationRequested();
                local = next;
                localVersion = ++catalogVersion;
                SendLocal();
                foreach (var warning in next.Warnings) Log(warning);
                if (next.Warnings.Count > 0) Report($"有 {next.Warnings.Count} 个资源文件未完整读取，请查看日志。");
                Log($"本地游戏：已读取 {next.Items.Count} 项资源");
            }
            else
            {
                var snapshot = await new OniResourceBridgeHttpClient(Http, storage, legacyTemp).GetSnapshotAsync(token);
                token.ThrowIfCancellationRequested();
                ApplySnapshot(snapshot);
            }
        }
        catch (Exception e)
        {
            Report(e is OperationCanceledException ? "操作已取消" : e.Message);
            throw;
        }
        finally { Send(new { resourceBusy = "" }); }
    }
}
