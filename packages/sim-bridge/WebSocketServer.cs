using System;
using System.Collections.Generic;
using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace SimBridge;

/// <summary>
/// Servidor WebSocket que expõe o barramento em ws://localhost:{porta}/sim.
///
/// Porta 9001 exclusiva (ADR-005 / INV05): nunca dois publicadores simultâneos
/// na porta 9001. Se a porta já estiver ocupada, loga erro claro e encerra com exit 1.
/// </summary>
public sealed class WebSocketServer : IDisposable
{
    private readonly int _port;
    private readonly HttpListener _listener;
    private readonly object _clientsLock = new();
    private readonly HashSet<WebSocket> _clients = new();
    private readonly CancellationTokenSource _cts = new();
    private Task? _listenTask;
    private bool _started;
    private bool _disposed;

    public WebSocketServer(int port)
    {
        _port = port;
        _listener = new HttpListener();
        _listener.Prefixes.Add($"http://localhost:{_port}/");
    }

    public void Start()
    {
        if (_started) return;

        try
        {
            _listener.Start();
        }
        catch (HttpListenerException ex)
        {
            Console.Error.WriteLine(
                $"[sim-bridge] ERRO: não foi possível iniciar o WebSocket na porta {_port}. " +
                $"A porta já está ocupada ou o prefixo de URL está em uso. " +
                $"(ADR-005 INV05: nunca dois publicadores simultâneos na porta 9001). " +
                $"Detalhe: {ex.Message} (código {ex.ErrorCode})");
            Environment.Exit(1);
        }

        _started = true;
        _listenTask = Task.Run(ListenLoop, _cts.Token);
        Console.WriteLine($"[sim-bridge] WebSocket server ouvindo em ws://localhost:{_port}/sim");
    }

    private async Task ListenLoop(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            HttpListenerContext context;
            try
            {
                context = await _listener.GetContextAsync().ConfigureAwait(false);
            }
            catch (ObjectDisposedException)
            {
                break;
            }
            catch (HttpListenerException)
            {
                break;
            }

            var req = context.Request;
            bool isWebSocket = req.IsWebSocketRequest;
            bool isSimPath = string.Equals(req.RawUrl, "/sim", StringComparison.OrdinalIgnoreCase)
                             || (req.RawUrl?.StartsWith("/sim", StringComparison.OrdinalIgnoreCase) == true);

            if (isWebSocket && isSimPath)
            {
                try
                {
                    var wsContext = await context.AcceptWebSocketAsync(null).ConfigureAwait(false);
                    var ws = wsContext.WebSocket;
                    lock (_clientsLock) _clients.Add(ws);
                    _ = HandleClient(ws, ct);
                }
                catch
                {
                    try { context.Response.StatusCode = 500; context.Response.Close(); } catch { }
                }
            }
            else
            {
                context.Response.StatusCode = 404;
                context.Response.ContentLength64 = 0;
                context.Response.Close();
            }
        }
    }

    private async Task HandleClient(WebSocket ws, CancellationToken ct)
    {
        try
        {
            var buffer = new byte[4096];
            while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
            {
                WebSocketReceiveResult result;
                try
                {
                    result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), ct).ConfigureAwait(false);
                }
                catch (WebSocketException)
                {
                    break;
                }

                if (result.MessageType == WebSocketMessageType.Close)
                {
                    try
                    {
                        await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "cliente encerrou", ct).ConfigureAwait(false);
                    }
                    catch { }
                    break;
                }
            }
        }
        catch (ObjectDisposedException) { }
        catch (WebSocketException) { }
        catch (OperationCanceledException) { }
        finally
        {
            lock (_clientsLock) _clients.Remove(ws);
            try { ws.Dispose(); } catch { }
        }
    }

    /// <summary>
    /// Envia uma mensagem de texto para todos os clientes WebSocket conectados.
    /// </summary>
    public void Broadcast(string mensagem)
    {
        if (string.IsNullOrEmpty(mensagem)) return;
        var bytes = Encoding.UTF8.GetBytes(mensagem);
        var segment = new ArraySegment<byte>(bytes);

        WebSocket[] snapshot;
        lock (_clientsLock) snapshot = _clients.ToArray();

        foreach (var ws in snapshot)
        {
            if (ws.State == WebSocketState.Open)
            {
                try
                {
                    _ = ws.SendAsync(segment, WebSocketMessageType.Text, endOfMessage: true, CancellationToken.None);
                }
                catch
                {
                    // Erros por cliente são ignorados; o loop de recepção remove o socket ao desconectar.
                }
            }
        }
    }

    public void Stop()
    {
        if (_disposed) return;
        _disposed = true;

        _cts.Cancel();
        try { _listener.Stop(); } catch { }

        WebSocket[] snapshot;
        lock (_clientsLock)
        {
            snapshot = _clients.ToArray();
            _clients.Clear();
        }

        foreach (var ws in snapshot)
        {
            try
            {
                if (ws.State == WebSocketState.Open)
                {
                    _ = ws.CloseAsync(WebSocketCloseStatus.ServerClosedEndpoint, "servidor encerrando", CancellationToken.None);
                }
            }
            catch { }
            try { ws.Dispose(); } catch { }
        }

        try
        {
            if (_listenTask != null) _listenTask.Wait(TimeSpan.FromSeconds(2));
        }
        catch { }
    }

    public void Dispose() => Stop();
}
