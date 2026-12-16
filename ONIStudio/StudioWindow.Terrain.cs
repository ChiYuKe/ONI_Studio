using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ONIStudio;

internal sealed partial class StudioWindow
{
    private Form? terrainWindow;

    private void AttachTerrainAnimations(WebView2 view, string url)
    {
        var core = view.CoreWebView2;
        var lifetime = new CancellationTokenSource();
        var token = lifetime.Token;
        view.Disposed += (_, _) => { lifetime.Cancel(); lifetime.Dispose(); };
        LocalOniCatalog? idleCatalog = local;
        async Task SendIdle(string tag)
        {
            string json;
            try
            {
                if (LocalOniCatalog.TerrainMotion(tag) == null) throw new ArgumentException(nameof(tag));
                await decodeGate.WaitAsync(token);
                try
                {
                    idleCatalog ??= await Task.Run(() => new LocalOniCatalog(LocalOniCatalog.FindInstall()
                        ?? throw new DirectoryNotFoundException(), token), token);
                    json = await Task.Run(() => idleCatalog.ReadTerrainIdle(tag, token), token);
                }
                finally { decodeGate.Release(); }
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { return; }
            catch (Exception error)
            {
                System.Diagnostics.Debug.WriteLine(error.Message);
                json = System.Text.Json.JsonSerializer.Serialize(new { terrainIdle = new { tag, error = true } });
            }
            try
            {
                if (!token.IsCancellationRequested && !view.IsDisposed && core.Source == url) core.PostWebMessageAsJson(json);
            }
            catch (Exception error) when (error is InvalidOperationException or System.Runtime.InteropServices.COMException)
            {
                // The WebView process can exit while a background decode is completing.
                System.Diagnostics.Debug.WriteLine(error.Message);
            }
        }
        core.WebMessageReceived += (_, e) =>
        {
            if (e.Source != url) return;
            var command = e.WebMessageAsJson;
            const string prefix = "\"terrain-idle:";
            if (command.StartsWith(prefix, StringComparison.Ordinal) && command.EndsWith('"'))
                _ = SendIdle(command[prefix.Length..^1]);
        };
    }

    private async void OpenTerrainWindow(object? sender, CoreWebView2NewWindowRequestedEventArgs request)
    {
        const string url = "https://studio.example/terrain.html";
        request.Handled = true;
        if (request.Uri != url || !request.IsUserInitiated || browser.CoreWebView2.Source != Home) return;
        using var pending = request.GetDeferral();
        var child = new StudioFrame
        {
            Text = "编辑地形 — ONI Studio", Icon = Icon, BackColor = BackColor,
            ShowInTaskbar = true, StartPosition = FormStartPosition.Manual,
            MinimumSize = new Size(900, 600)
        };
        try
        {
            // Like the advanced editor window, keep the terrain window unowned: an owned window is
            // minimized together with the main window, and this one must survive that.
            void CloseTerrain(object? sender, FormClosedEventArgs args)
            {
                if (!child.IsDisposed) child.Close();
            }
            FormClosed += CloseTerrain;
            child.Disposed += (_, _) => FormClosed -= CloseTerrain;
            var area = Screen.FromControl(this).WorkingArea;
            child.Size = new Size(Math.Min(1280, area.Width), Math.Min(820, area.Height));
            child.Location = new Point(
                Math.Clamp(Left + (Width-child.Width)/2, area.Left, Math.Max(area.Left, area.Right-child.Width)),
                Math.Clamp(Top + (Height-child.Height)/2, area.Top, Math.Max(area.Top, area.Bottom-child.Height)));
            var view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
            child.Controls.Add(view);
            child.Show();
            await view.EnsureCoreWebView2Async(browser.CoreWebView2.Environment);
            if (child.IsDisposed || IsDisposed) return;
            var core = view.CoreWebView2;
            core.SetVirtualHostNameToFolderMapping("studio.example", Path.Combine(AppContext.BaseDirectory, "ui", "dist"),
                CoreWebView2HostResourceAccessKind.Deny);
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsNonClientRegionSupportEnabled = true;
            AttachTerrainAnimations(view, url);
            void SyncFrame()
            {
                if (view.IsDisposed || core.Source != url) return;
                core.PostWebMessageAsJson(System.Text.Json.JsonSerializer.Serialize(new
                {
                    maximized = child.WindowState == FormWindowState.Maximized,
                    pinned = child.TopMost
                }));
            }
            child.Resize += (_, _) => SyncFrame();
            core.WebMessageReceived += (_, e) =>
            {
                if (e.Source != url) return;
                var command = e.WebMessageAsJson;
                if (command.StartsWith("\"terrain-idle:", StringComparison.Ordinal)) return;
                child.BeginInvoke(() =>
                {
                    if (child.IsDisposed) return;
                    if (command == "\"pin\"")
                    {
                        child.TopMost = !child.TopMost;
                        child.Invalidate();
                        SyncFrame();
                    }
                    else if (command == "\"state\"") SyncFrame();
                    else child.HandleFrameCommand(command);
                });
            };
            core.NavigationStarting += (_, e) => e.Cancel = e.Uri != url;
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.WindowCloseRequested += (_, _) => child.BeginInvoke(child.Close);
            child.FormClosed += (_, _) =>
            {
                FormClosed -= CloseTerrain;
                if (terrainWindow == child) terrainWindow = null;
            };
            terrainWindow = child;
            request.NewWindow = core;
        }
        catch (Exception error)
        {
            child.Dispose();
            if (!IsDisposed) Log("地形窗口打开失败：" + error.Message);
        }
    }
}
