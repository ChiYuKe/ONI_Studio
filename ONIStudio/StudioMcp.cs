using System.Diagnostics;
using System.IO.Pipes;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using KAnimGui.Application.ResourceBridge;
using KAnimGui.Mcp;
using KAnimGui.Presentation.Mcp;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace ONIStudio;

// A stdio server belongs to one client. Keep one process ready and give the
// next client a fresh process after the previous session disconnects.
internal sealed class StudioMcp(StudioStorage storage) : IDisposable
{
    public const string ServerArgument = "--mcp-server";
    public const string RelayArgument = "--mcp-stdio";
    private static readonly string Executable = Path.Combine(AppContext.BaseDirectory, "ONIStudio.exe");
    private sealed record Settings(bool AutoStart);
    private string SettingsFile => Path.Combine(storage.Cache, "mcp.json");
    private string PipeName => "ONIStudio-Mcp-" + Convert.ToHexString(
        SHA256.HashData(Encoding.UTF8.GetBytes(storage.Root.ToUpperInvariant())));
    private CancellationTokenSource? lifetime;
    private NamedPipeServerStream? listener;
    private Process? process;
    public bool AutoStart { get; private set; }
    public bool Running => process is { HasExited: false };
    public string Status { get; private set; } = "";
    public event Action? Changed;

    public void Initialize()
    {
        try
        {
            // Older configurations also contain Server. Never launch that external path.
            if (File.Exists(SettingsFile))
                AutoStart = JsonSerializer.Deserialize<Settings>(File.ReadAllText(SettingsFile))?.AutoStart ?? false;
            if (AutoStart) Start();
        }
        catch (Exception error) { Status = "读取 MCP 设置失败：" + error.Message; }
    }

    public async Task<int> RunServerAsync()
    {
        try
        {
            storage.Initialize();
            Environment.SetEnvironmentVariable("KANIM_MCP_ALLOWED_ROOTS", AllowedRoots);
            using var host = McpServerHost.Build([], services => services.AddSingleton<IApplicationPathProvider>(storage));
            await host.RunAsync();
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("内置 MCP 服务启动失败：" + error.Message);
            return 1;
        }
    }

    private string AllowedRoots => storage.Root.Contains(Path.PathSeparator)
        ? throw new InvalidOperationException("工作空间路径包含分号，无法生成 MCP 目录限制。")
        : string.Join(Path.PathSeparator, storage.Input, storage.Output);

    public void Configure(bool autoStart)
    {
        if (autoStart) _ = AllowedRoots;
        if (autoStart == AutoStart && lifetime != null) return;
        var temp = SettingsFile + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllText(temp, JsonSerializer.Serialize(new Settings(autoStart)));
            File.Move(temp, SettingsFile, true);
        }
        finally { File.Delete(temp); }
        Stop();
        AutoStart = autoStart;
        Status = "";
        if (AutoStart) Start();
    }

    public string ClientCommand => Executable;
    public string ClientArgument => AutoStart ? RelayArgument : ServerArgument;
    public string ClientConfig() => McpConfigurationWriter.BuildJson(ClientCommand, AllowedRoots, [ClientArgument]);

    private void Start()
    {
        lifetime = new CancellationTokenSource();
        _ = ServeAsync(lifetime.Token);
    }

    private async Task ServeAsync(CancellationToken token)
    {
        try
        {
            // Only the first Studio window for this workspace owns the service.
            using var pipe = listener = new NamedPipeServerStream(PipeName, PipeDirection.InOut, 1,
                PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
            while (!token.IsCancellationRequested)
            {
                var start = new ProcessStartInfo(Executable, ServerArgument)
                {
                    WorkingDirectory = AppContext.BaseDirectory, UseShellExecute = false, CreateNoWindow = true,
                    RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
                };
                start.Environment["KANIM_MCP_ALLOWED_ROOTS"] = AllowedRoots;
                using var child = process = Process.Start(start) ?? throw new IOException("服务端启动失败。");
                try
                {
                    child.BeginErrorReadLine();
                    var exited = child.WaitForExitAsync(token);
                    var connected = pipe.WaitForConnectionAsync(token);
                    Status = "等待客户端连接。";
                    Changed?.Invoke();
                    if (await Task.WhenAny(connected, exited) == exited)
                        throw new IOException("服务端已退出，请检查程序和依赖项。");
                    await connected;
                    Status = "客户端已连接。";
                    Changed?.Invoke();
                    await RelayAsync(pipe, child.StandardInput.BaseStream, child.StandardOutput.BaseStream, pipe, token);
                }
                finally
                {
                    if (process == child) StopChild();
                }
                if (!token.IsCancellationRequested) pipe.Disconnect();
            }
        }
        catch (Exception error) when (!token.IsCancellationRequested)
        {
            Stop();
            Status = "MCP 服务未启动：" + error.Message;
            Changed?.Invoke();
        }
        catch (Exception) when (token.IsCancellationRequested) { }
    }

    // The client launches Studio in relay mode instead of starting a second server.
    public async Task<int> ConnectAsync()
    {
        using var pipe = new NamedPipeClientStream(".", PipeName, PipeDirection.InOut,
            PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
        try
        {
            await pipe.ConnectAsync(3000);
            await RelayAsync(Console.OpenStandardInput(), pipe, pipe, Console.OpenStandardOutput(), CancellationToken.None);
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("无法连接 Studio MCP 服务：" + error.Message);
            return 1;
        }
    }

    private static async Task RelayAsync(Stream input, Stream toServer, Stream fromServer, Stream output, CancellationToken token)
    {
        using var session = CancellationTokenSource.CreateLinkedTokenSource(token);
        async Task Copy(Stream source, Stream target)
        {
            try { await source.CopyToAsync(target, session.Token).ConfigureAwait(false); }
            catch (IOException) { } // Peer disconnected.
            catch (Exception) when (session.IsCancellationRequested) { }
        }
        var upstream = Copy(input, toServer);
        var downstream = Copy(fromServer, output);
        var completed = await Task.WhenAny(upstream, downstream);
        session.Cancel();
        await completed;
    }

    private void StopChild()
    {
        var child = process;
        process = null;
        if (child == null) return;
        try
        {
            child.StandardInput.BaseStream.Dispose();
            if (!child.WaitForExit(350)) child.Kill();
        }
        catch (InvalidOperationException) { } // Already exited.
        catch (System.ComponentModel.Win32Exception error) { Trace.WriteLine(error); }
    }

    private void Stop()
    {
        lifetime?.Cancel();
        lifetime?.Dispose();
        lifetime = null;
        listener?.Dispose();
        listener = null;
        StopChild();
    }

    public void Dispose() => Stop();
}
