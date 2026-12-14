using System.Text.Json;

namespace ONIStudio;

internal sealed partial class StudioWindow
{
    private string? currentPreview;
    private string? pendingScmlPreview;
    private bool exportingPreview;
    private TaskCompletionSource<PreviewScmlExport.Mode?>? scmlExportChoice;
    private string? scmlExportChoiceId;

    private void ChoosePreviewScml(Command command)
    {
        if (command.Field != scmlExportChoiceId || scmlExportChoice == null) return;
        scmlExportChoice.TrySetResult(command.Index is >= 0 and <= 3 ? (PreviewScmlExport.Mode)command.Index : null);
    }

    private async Task ExportPreviewScmlAsync()
    {
        if (exportingPreview) return;
        exportingPreview = true;
        Send(new { scmlExporting = true });
        try
        {
            if (opening) throw new InvalidOperationException("请等待动画打开后再导出。");
            var preview = currentPreview ?? throw new InvalidOperationException("请先打开动画。");
            var mode = PreviewScmlExport.Mode.Target;
            if (await Task.Run(() => HasDuplicant(preview)))
            {
                scmlExportChoice = new(TaskCreationOptions.RunContinuationsAsynchronously);
                scmlExportChoiceId = Guid.NewGuid().ToString("N");
                using var document = JsonDocument.Parse(preview);
                Send(new { scmlExportPrompt = new { id = scmlExportChoiceId,
                    name = document.RootElement.GetProperty("name").GetString() } });
                var answer = await scmlExportChoice.Task;
                if (answer == null) return;
                mode = answer.Value;
            }
            Log("正在导出 SCML 工程…");
            var files = await Task.Run(() => PreviewScmlExport.Export(storage, preview, mode));
            foreach (var file in files) Log("已导出 SCML 工程：" + file, file);
            if (files.Length > 1) Log("已分别导出目标动画和复制人的 SCML 工程，点击打开输出目录。", storage.Scml);
        }
        catch (Exception error) { Log("导出 SCML 失败：" + error.Message); }
        finally
        {
            scmlExportChoice = null;
            scmlExportChoiceId = null;
            exportingPreview = false;
            Send(new { scmlExporting = false });
        }
    }

    private static bool HasDuplicant(string preview)
    {
        using var document = JsonDocument.Parse(preview);
        return document.RootElement.TryGetProperty("dupeLayers", out var layers) && layers.GetArrayLength() > 0;
    }
}
