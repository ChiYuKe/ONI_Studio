using System.IO.Pipes;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Draft = ONIStudio.EditorScml.Draft;

namespace ONIStudio;

// One explicitly attached editor per workspace. The Studio process owns the
// listener, while the stdio child uses these synchronous client methods.
internal static class LiveAnimation
{
    internal sealed record Request(string? Expected, Draft? Next)
    {
        internal void CheckSnapshot(Draft? current)
        {
            if (Expected == null && current != null) throw new IOException("只能在空白编辑器中新建实时工程。");
            if (Expected != null && (current == null || Expected != Fingerprint(current)))
                throw new IOException("编辑器内容已变化，请重新连接当前工程。");
        }
    }
    private sealed record Reply(Draft? Draft, string? Error);
    private const int MaxMessage = 128 * 1024 * 1024;
    private const PipeOptions Options = PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly;
    private static string Name(StudioStorage storage) => "ONIStudio-Animation-" +
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(storage.Root.ToUpperInvariant())));

    private static string Fingerprint(Draft draft) => Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(draft)));
    internal static Draft Read(StudioStorage storage) => Call(storage, new(null, null));
    internal static Draft Apply(StudioStorage storage, Draft? expected, Draft next) =>
        Call(storage, new(expected == null ? null : Fingerprint(expected), next));

    private static Draft Call(StudioStorage storage, Request request)
    {
        try { return ExchangeAsync(storage, request).GetAwaiter().GetResult(); }
        catch (TimeoutException) { throw new IOException("请在高级模式的「文件」菜单选择「允许 MCP 实时编辑」，每个工作空间只能连接一个编辑器。"); }
        catch (OperationCanceledException) { throw new IOException("实时编辑超时，请重新读取当前动画工程。"); }
    }

    private static async Task<Draft> ExchangeAsync(StudioStorage storage, Request request)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        using var pipe = new NamedPipeClientStream(".", Name(storage), PipeDirection.InOut, Options);
        await pipe.ConnectAsync(2000, timeout.Token).ConfigureAwait(false);
        await WriteAsync(pipe, request, timeout.Token).ConfigureAwait(false);
        var result = await ReadAsync<Reply>(pipe, timeout.Token).ConfigureAwait(false);
        return result.Draft ?? throw new InvalidOperationException(result.Error ?? "编辑器未返回工程。");
    }

    private static async Task WriteAsync<T>(Stream stream, T message, CancellationToken token)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(message);
        if (bytes.Length > MaxMessage) throw new InvalidDataException("实时编辑数据超过 128 MB，请减少素材。");
        await stream.WriteAsync(BitConverter.GetBytes(bytes.Length), token).ConfigureAwait(false);
        await stream.WriteAsync(bytes, token).ConfigureAwait(false);
    }

    private static async Task<T> ReadAsync<T>(Stream stream, CancellationToken token) where T : class
    {
        var header = new byte[sizeof(int)];
        await stream.ReadExactlyAsync(header, token).ConfigureAwait(false);
        var length = BitConverter.ToInt32(header);
        if (length is <= 0 or > MaxMessage) throw new InvalidDataException("实时编辑数据长度无效。");
        var bytes = new byte[length];
        await stream.ReadExactlyAsync(bytes, token).ConfigureAwait(false);
        return JsonSerializer.Deserialize<T>(bytes) ?? throw new InvalidDataException("缺少实时编辑数据。");
    }

    internal sealed class Listener : IDisposable
    {
        private readonly NamedPipeServerStream pipe;
        private readonly CancellationTokenSource lifetime = new();

        public Listener(StudioStorage storage, Func<Request, CancellationToken, Task<Draft>> handle)
        {
            pipe = new NamedPipeServerStream(Name(storage), PipeDirection.InOut, 1, PipeTransmissionMode.Byte, Options);
            _ = ServeAsync(handle, lifetime.Token);
        }

        private async Task ServeAsync(Func<Request, CancellationToken, Task<Draft>> handle, CancellationToken lifetimeToken)
        {
            // Resume on the creating UI thread when dispatching to WebView2.
            try
            {
                while (!lifetimeToken.IsCancellationRequested)
                {
                    await pipe.WaitForConnectionAsync(lifetimeToken);
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetimeToken);
                    timeout.CancelAfter(TimeSpan.FromSeconds(15));
                    try
                    {
                        Reply reply;
                        try
                        {
                            var request = await ReadAsync<Request>(pipe, timeout.Token);
                            reply = new(await handle(request, timeout.Token).WaitAsync(timeout.Token), null);
                        }
                        catch (Exception error) when (!timeout.IsCancellationRequested) { reply = new(null, error.Message); }
                        await WriteAsync(pipe, reply, timeout.Token);
                    }
                    catch (Exception error) when (error is IOException or OperationCanceledException or InvalidDataException) { }
                    if (!lifetimeToken.IsCancellationRequested) pipe.Disconnect();
                }
            }
            catch (Exception) when (lifetimeToken.IsCancellationRequested) { }
        }

        public void Dispose()
        {
            lifetime.Cancel();
            pipe.Dispose();
            lifetime.Dispose();
        }
    }
}
