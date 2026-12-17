using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ONIStudio;

internal sealed partial class StudioWindow
{
    private string? editorAppearance;
    private event Action? EditorAppearanceChanged;
    private sealed record LiveReply(string Field, EditorScml.Draft? draft, string? error);
    private sealed record MotionRequest(string template, string motion, int request);

    private async Task OpenEditorAsync(string snapshot)
    {
        const string url = Home + "?advanced";
        const string title = "高级模式 · 动画制作 — ONI Studio";
        var editor = new StudioFrame
        {
            Text = title, Icon = Icon, BackColor = BackColor,
            ShowInTaskbar = true, StartPosition = FormStartPosition.Manual,
            MinimumSize = new Size(900, 600), Size = new Size(1280, 820)
        };
        var area = Screen.FromControl(this).WorkingArea;
        editor.Size = new Size(Math.Min(editor.Width, area.Width), Math.Min(editor.Height, area.Height));
        editor.Location = new Point(
            Math.Clamp(Left + (Width - editor.Width) / 2, area.Left, Math.Max(area.Left, area.Right - editor.Width)),
            Math.Clamp(Top + (Height - editor.Height) / 2, area.Top, Math.Max(area.Top, area.Bottom - editor.Height)));
        var view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        editor.Controls.Add(view);
        var dirty = false;
        bool? pendingExit = null;
        void ConfirmClose(object? sender, FormClosingEventArgs args)
        {
            if (args.Cancel || !dirty) return;
            args.Cancel = true;
            if (editor.WindowState == FormWindowState.Minimized) editor.WindowState = FormWindowState.Normal;
            editor.Activate();
            view.Focus();
            if (pendingExit.HasValue) return;
            pendingExit = sender == this;
            view.CoreWebView2.PostWebMessageAsString(pendingExit.Value ? "confirmExit" : "confirmClose");
        }
        editor.FormClosing += ConfirmClose;
        // Keep the editor independent in the Z order, but guard unsaved edits on app exit.
        void CloseEditor(object? sender, FormClosedEventArgs args) => editor.Dispose();
        FormClosing += ConfirmClose;
        FormClosed += CloseEditor;
        editor.Disposed += (_, _) =>
        {
            FormClosing -= ConfirmClose;
            FormClosed -= CloseEditor;
        };
        editor.Show();
        try
        {
            await view.EnsureCoreWebView2Async(browser.CoreWebView2.Environment);
            if (editor.IsDisposed) return;
            var core = view.CoreWebView2;
            AllowStudioDownloads(core, url);
            core.SetVirtualHostNameToFolderMapping("studio.example", Path.Combine(AppContext.BaseDirectory, "ui", "dist"),
                CoreWebView2HostResourceAccessKind.Deny);
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsNonClientRegionSupportEnabled = true;
            var ready = false;
            EditorScml.WorkspaceFile? workspaceFile = null;
            EditorScml.WorkspaceFile? pendingFile = null;
            string? lastSavedPath = null;
            LiveAnimation.Listener? live = null;
            TaskCompletionSource<LiveReply>? response = null;
            string? requestId = null;
            editor.Disposed += (_, _) => live?.Dispose();

            async Task<EditorScml.Draft> HandleLive(LiveAnimation.Request request, CancellationToken token)
            {
                if (!ready || pendingExit.HasValue || view.IsDisposed) throw new IOException("编辑器尚未就绪。");
                var id = requestId = Guid.NewGuid().ToString("N");
                async Task<EditorScml.Draft?> Exchange(EditorScml.Draft? next)
                {
                    token.ThrowIfCancellationRequested();
                    response = new(TaskCreationOptions.RunContinuationsAsynchronously);
                    core.PostWebMessageAsJson(JsonSerializer.Serialize(new { liveRequest = id, next }));
                    var result = await response.Task.WaitAsync(token);
                    if (result.error != null) throw new IOException(result.error);
                    return result.draft;
                }
                try
                {
                    var current = await Exchange(null);
                    if (request.Next == null) return current ?? throw new IOException("请打开 SCML 工程或新建实时工程。");
                    request.CheckSnapshot(current);
                    var file = current == null ? EditorScml.WorkspaceFile.ForImport() : workspaceFile;
                    if (file == null || (current != null && current.workspaceId != file.Id))
                        throw new IOException("工程关联已失效，请重新打开工程。");
                    var applied = await Exchange(request.Next with { workspaceId = file.Id, liveRename = false });
                    if (applied?.workspaceId != file.Id) throw new IOException("编辑器未确认更新。");
                    workspaceFile = file;
                    return applied;
                }
                finally
                {
                    if (requestId == id)
                    {
                        requestId = null;
                        response = null;
                        if (token.IsCancellationRequested && !view.IsDisposed)
                            core.PostWebMessageAsJson(JsonSerializer.Serialize(new { liveCancel = id }));
                    }
                }
            }
            void SyncFrame(object? sender, EventArgs args)
            {
                if (!ready || view.IsDisposed) return;
                core.PostWebMessageAsJson(JsonSerializer.Serialize(new {
                    maximized = editor.WindowState == FormWindowState.Maximized,
                    pinned = editor.TopMost
                }));
            }
            editor.Resize += SyncFrame;
            void SyncAppearance()
            {
                if (ready && !view.IsDisposed && editorAppearance != null)
                    core.PostWebMessageAsJson(editorAppearance);
            }
            EditorAppearanceChanged += SyncAppearance;
            editor.FormClosed += (_, _) => EditorAppearanceChanged -= SyncAppearance;
            core.NavigationStarting += (_, e) => e.Cancel = ready || e.Uri != url;
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.WebMessageReceived += async (_, e) =>
            {
                if (e.Source != url) return;
                if (!ready && e.WebMessageAsJson == "\"ready\"")
                {
                    ready = true;
                    SyncAppearance();
                    core.PostWebMessageAsJson(JsonSerializer.Serialize(new { templates = AnimationTemplates.Defaults }));
                    _ = SendTemplateCatalog();
                    core.PostWebMessageAsJson(snapshot);
                    snapshot = "";
                    SyncFrame(null, EventArgs.Empty);
                }
                else if (e.WebMessageAsJson is "\"dirty\"" or "\"clean\"")
                {
                    dirty = e.WebMessageAsJson == "\"dirty\"";
                    editor.Text = dirty ? "* " + title : title;
                }
                else if (ready && e.WebMessageAsJson.StartsWith('{'))
                {
                    try
                    {
                        var json = e.WebMessageAsJson;
                        var action = JsonSerializer.Deserialize<Command>(json)?.Action;
                        if (action == "liveReply")
                        {
                            var reply = JsonSerializer.Deserialize<LiveReply>(json)!;
                            if (reply.Field == requestId) response?.TrySetResult(reply);
                            return;
                        }
                        if (action == "liveDetachIfAttached" && live == null) return;
                        if (action is "liveAttach" or "liveDetach" or "liveDetachIfAttached")
                        {
                            live?.Dispose();
                            live = null;
                            var message = "已断开 MCP 实时编辑。";
                            if (action == "liveAttach")
                            {
                                try
                                {
                                    live = new LiveAnimation.Listener(storage, HandleLive);
                                    message = "已允许 MCP 读取和编辑此窗口中的动画。切换工程时自动断开。";
                                }
                                catch (Exception error) when (error is IOException or UnauthorizedAccessException)
                                {
                                    message = "连接失败，请先断开其他窗口的 MCP 实时编辑。";
                                }
                            }
                            core.PostWebMessageAsJson(JsonSerializer.Serialize(new { liveAttached = live != null, message }));
                            return;
                        }
                        if (action == "motionPreview")
                        {
                            var preview = JsonSerializer.Deserialize<MotionRequest>(json)!;
                            string result;
                            try
                            {
                                result = await Task.Run(() => JsonSerializer.Serialize(new {
                                    motionPreview = preview.request,
                                    draft = AnimationTemplates.Create("预览", preview.template, [preview.motion])
                                }));
                            }
                            catch (Exception error)
                            {
                                result = JsonSerializer.Serialize(new { motionPreview = preview.request, error = error.Message });
                            }
                            if (!view.IsDisposed) core.PostWebMessageAsJson(result);
                            return;
                        }
                        if (action == "newScml")
                        {
                            var name = JsonSerializer.Deserialize<Command>(json)!.Field;
                            using var request = JsonDocument.Parse(json);
                            var preset = request.RootElement.TryGetProperty("template", out var template) ? template.GetString() : null;
                            var selected = request.RootElement.TryGetProperty("motions", out var list) ? list.Deserialize<string[]>() : null;
                            var (draft, pathCreated) = await Task.Run(() => {
                                var project = preset == null ? EditorScml.Blank(name) : AnimationTemplates.Create(name, preset, selected);
                                return (project, EditorScml.Save(storage, project));
                            });
                            if (view.IsDisposed) return;
                            pendingFile = new(pathCreated);
                            core.PostWebMessageAsJson(JsonSerializer.Serialize(new {
                                scmlDraft = draft with { workspaceId = pendingFile.Id, liveRename = true }, createdPath = pathCreated
                            }));
                            return;
                        }
                        if (action == "importScmlFolder")
                        {
                            using var picker = new FolderBrowserDialog
                            {
                                Description = "选择或新建工程文件夹，文件夹名将作为工程名",
                                UseDescriptionForTitle = true
                            };
                            if (picker.ShowDialog(editor) != DialogResult.OK)
                            {
                                core.PostWebMessageAsJson("{\"cancelNew\":true}");
                                return;
                            }
                            var directory = picker.SelectedPath;
                            var imported = EditorScml.WorkspaceFile.ForImport();
                            var result = await Task.Run(() => JsonSerializer.Serialize(new {
                                newDraft = EditorScml.FromFolder(directory) with { workspaceId = imported.Id }
                            }));
                            pendingFile = imported;
                            if (!view.IsDisposed) core.PostWebMessageAsJson(result);
                            return;
                        }
                        if (action == "prepareRecovery")
                        {
                            // Recovered drafts must never inherit a previous project's write target.
                            pendingFile = EditorScml.WorkspaceFile.ForImport();
                            core.PostWebMessageAsJson(JsonSerializer.Serialize(new { recoveryWorkspace = pendingFile.Id }));
                            return;
                        }
                        if (action == "scmlReady")
                        {
                            // Keep the prior document bound until its replacement decodes successfully.
                            if (pendingFile != null && JsonSerializer.Deserialize<Command>(json)!.Field == pendingFile.Id)
                            {
                                workspaceFile = pendingFile;
                                pendingFile = null;
                            }
                            return;
                        }
                        if (action == "revealSavedPath")
                        {
                            if (!string.IsNullOrEmpty(lastSavedPath))
                            {
                                try { RevealFileLocation(lastSavedPath); }
                                catch (Exception error) { Notify("无法打开文件位置：" + error.Message); }
                            }
                            return;
                        }
                        if (action == "renameSprite")
                        {
                            try
                            {
                                var request = JsonSerializer.Deserialize<EditorScml.RenameRequest>(json)!;
                                var current = workspaceFile ?? throw new IOException("请重新打开工程。");
                                await Task.Run(() => current.RenameSprite(storage, request));
                                if (!view.IsDisposed) core.PostWebMessageAsJson("{\"spriteRenamed\":true}");
                            }
                            catch (Exception error)
                            {
                                if (!view.IsDisposed) core.PostWebMessageAsJson(JsonSerializer.Serialize(new {
                                    spriteRenamed = false, message = "重命名失败：" + error.Message
                                }));
                            }
                            return;
                        }
                        if (action == "saveScml")
                        {
                            try
                            {
                                var draft = JsonSerializer.Deserialize<EditorScml.Draft>(json) ?? throw new InvalidDataException("缺少工程数据。");
                                var current = workspaceFile ?? throw new IOException("未关联工程文件，未写入文件。请重新打开工程。");
                                var savedPath = await Task.Run(() => current.Update(storage, draft));
                                lastSavedPath = savedPath;
                                if (!view.IsDisposed) core.PostWebMessageAsJson(JsonSerializer.Serialize(new {
                                    scmlSaved = true, liveRename = true, workspaceId = current.Id,
                                    message = "已保存到 " + savedPath, savedPath
                                }));
                            }
                            catch (Exception error)
                            {
                                if (!view.IsDisposed) core.PostWebMessageAsJson(JsonSerializer.Serialize(new { scmlSaved = false, message = "保存 SCML 失败：" + error.Message }));
                            }
                            return;
                        }
                        if (action != "openScml") return;
                        if (e.AdditionalObjects is not [CoreWebView2File file])
                            throw new InvalidDataException("请从资源管理器拖入一个 SCML 文件，或点击「打开」选择工程。");
                        var path = file.Path;
                        var asset = await Task.Run(() => AnimationReader.ReadScml(path, draft =>
                        {
                            var liveRename = EditorScml.IsWorkspaceProject(storage, path);
                            pendingFile = liveRename
                                ? new(path) : EditorScml.WorkspaceFile.ForImport();
                            return draft with { workspaceId = pendingFile.Id, liveRename = liveRename };
                        }));
                        if (!view.IsDisposed) core.PostWebMessageAsJson(asset);
                    }
                    catch (Exception error)
                    {
                        if (!view.IsDisposed) core.PostWebMessageAsJson(JsonSerializer.Serialize(new { scmlError = error.Message }));
                    }
                }
                else
                {
                    var command = e.WebMessageAsJson;
                    editor.BeginInvoke(() =>
                    {
                        if (editor.IsDisposed) return;
                        if (command is "\"discardClose\"" or "\"cancelClose\"")
                        {
                            if (pendingExit is not bool exit) return;
                            pendingExit = null;
                            if (command == "\"cancelClose\"") return;
                            dirty = false;
                            editor.Close();
                            // Remaining editors get their own chance to cancel app exit.
                            if (exit && !IsDisposed) Close();
                        }
                        else if (command == "\"pin\"")
                        {
                            editor.TopMost = !editor.TopMost;
                            SyncFrame(null, EventArgs.Empty);
                        }
                        else editor.HandleFrameCommand(command);
                    });
                }
            };
            void Notify(string message, bool saved = false, string? savedPath = null)
            {
                if (!view.IsDisposed) core.PostWebMessageAsJson(JsonSerializer.Serialize(new { message, saved, savedPath }));
            }
            async Task SendTemplateCatalog()
            {
                try
                {
                    var menu = await Task.Run(() => JsonSerializer.Serialize(new {
                        motions = AnimationTemplates.Menu, motionLabels = AnimationTemplates.Labels,
                        motionDetails = AnimationTemplates.Details
                    }));
                    if (!view.IsDisposed) core.PostWebMessageAsJson(menu);
                }
                catch (Exception error) { Notify("读取模板动作失败：" + error.Message); }
            }
            core.DownloadStarting += (_, e) =>
            {
                var item = e.DownloadOperation;
                try
                {
                    e.ResultFilePath = storage.DownloadPath(e.ResultFilePath);
                    e.Handled = true;
                    item.StateChanged += (_, _) =>
                    {
                        if (item.State == CoreWebView2DownloadState.Completed)
                        {
                            lastSavedPath = item.ResultFilePath;
                            Notify("已保存到 " + item.ResultFilePath,
                                item.ResultFilePath.EndsWith(".json", StringComparison.OrdinalIgnoreCase), lastSavedPath);
                        }
                        else if (item.State == CoreWebView2DownloadState.Interrupted)
                        {
                            lastSavedPath = null;
                            Notify("保存中断，请重试。");
                        }
                    };
                }
                catch (Exception error) { e.Cancel = true; Notify(error.Message); }
            };
            core.Navigate(url);
        }
        catch (Exception error)
        {
            if (editor.IsDisposed) return;
            editor.Close();
            MessageBox.Show(this, error.Message, "无法打开高级模式");
        }
    }
}
