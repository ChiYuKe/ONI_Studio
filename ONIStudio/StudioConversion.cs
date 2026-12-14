using KAnimGui.Application.Conversion;
using KAnimGui.Core;
using KAnimGui.KAnimCore;
using KAnimGui.Presentation.Conversion;

namespace ONIStudio;

internal sealed record StudioConversion(ConversionRequest Request, string Name, string Destination)
{
    public static List<StudioConversion> Prepare(IEnumerable<ConversionRequest> requests)
    {
        var jobs = new List<StudioConversion>();
        var outputs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var request in requests)
        {
            var source = request switch
            {
                ScmlToKanimRequest scml => scml.ScmlPath,
                KanimToScmlRequest kanim => kanim.AnimPath,
                _ => throw new NotSupportedException("未知转换方向。")
            };
            var destination = Path.GetFullPath(ConversionOutputPathResolver.Resolve(request.OutputDirectory, source));
            if (!outputs.Add(destination)) throw new InvalidDataException($"存在同名输出 {destination}，请分开转换。");
            jobs.Add(new(request, Path.GetFileName(source), destination));
        }
        return jobs;
    }

    public static ConversionBatchResult ConvertBatch(IReadOnlyList<StudioConversion> jobs,
        IProgress<ConversionBatchProgress>? progress, CancellationToken token)
    {
        var results = new List<ConversionExecutionResult>(jobs.Count);
        foreach (var job in jobs)
        {
            if (token.IsCancellationRequested) return new(results, true);
            try
            {
                job.Convert();
                results.Add(new(true, job.Destination, null, true, false));
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { return new(results, true); }
            catch (Exception error)
            {
                results.Add(new(false, job.Destination, error.Message, true, false));
            }
            progress?.Report(new(results.Count, jobs.Count, job.Name, results[^1]));
        }
        return new(results, false);
    }

    private void Convert()
    {
        switch (Request)
        {
            case KanimToScmlRequest kanim:
                var validation = KanimFileMatcher.ValidateFileSet(kanim.PngPath, kanim.AnimPath, kanim.BuildPath, true);
                if (!validation.IsValid) throw new InvalidDataException(validation.ErrorMessage);
                KAnimToScmlExporter.Export(kanim.PngPath, kanim.BuildPath, kanim.AnimPath, Destination,
                    kanim.StrictMode, kanim.StrictOrder);
                break;
            case ScmlToKanimRequest scml:
                ScmlToKanimExporter.Export(scml.ScmlPath, Destination, scml.Interpolate, scml.Debone);
                break;
            default: throw new NotSupportedException("未知转换方向。");
        }
    }
}
