using System;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;

namespace SimBridge;

/// <summary>
/// Publica envelopes de estado do simulador no barramento WebSocket a uma taxa fixa (Hz).
/// </summary>
public sealed class Publisher : IDisposable
{
    private readonly Func<Task<SimState>> _readSimState;
    private readonly WebSocketServer _wsServer;
    private readonly Config _cfg;
    private readonly Action<string>? _onPublished;
    private readonly CancellationTokenSource _cts = new();
    private Task? _loopTask;
    private Task? _vasLoopTask;
    private bool _disposed;

    /// <summary>
    /// Telemetria mínima do simulador (publicada no tópico sim.state).
    /// Espelha contracts/sim.state.v1.json.
    /// </summary>
    public sealed record SimState(
        [property: JsonPropertyName("lat")] double Lat,
        [property: JsonPropertyName("lon")] double Lon,
        [property: JsonPropertyName("alt_ft")] double AltFt,
        [property: JsonPropertyName("ias_kts")] double IasKts,
        [property: JsonPropertyName("hdg_deg")] double HdgDeg,
        [property: JsonPropertyName("ts_utc")] DateTime TsUtc);

    public Publisher(Func<Task<SimState>> readSimState, WebSocketServer wsServer, Config cfg, Action<string>? onPublished = null)
    {
        _readSimState = readSimState ?? throw new ArgumentNullException(nameof(readSimState));
        _wsServer = wsServer ?? throw new ArgumentNullException(nameof(wsServer));
        _cfg = cfg ?? throw new ArgumentNullException(nameof(cfg));
        _onPublished = onPublished;
    }

    public void Start()
    {
        if (_loopTask != null) return;
        _loopTask = Task.Run(() => RunLoop(_cts.Token));
        _vasLoopTask = Task.Run(() => RunVasLoop(_cts.Token));
    }

    public void Stop()
    {
        if (_disposed) return;
        _disposed = true;
        _cts.Cancel();
        if (_loopTask != null)
        {
            try { _loopTask.Wait(TimeSpan.FromSeconds(2)); } catch { }
        }
        if (_vasLoopTask != null)
        {
            try { _vasLoopTask.Wait(TimeSpan.FromSeconds(2)); } catch { }
        }
    }

    public void Dispose() => Stop();

    private async Task RunLoop(CancellationToken ct)
    {
        // Loop de sim.state a 2 Hz (padrão). Em modo --replay, a fonte é o MockSimConnectClient
        // (dados sintéticos). O ReplayReader (leitura real de .jsonl) será integrado na Onda 1.
        if (!string.IsNullOrEmpty(_cfg.ReplayPath))
        {
            Console.WriteLine("[sim-bridge] Modo replay: publicando sim.state sintético via MockSimConnectClient.");
        }

        int rateHz = _cfg.RateHz > 0 ? _cfg.RateHz : 2;
        var period = TimeSpan.FromMilliseconds(1000.0 / rateHz);

        using var timer = new PeriodicTimer(period);
        try
        {
            while (await timer.WaitForNextTickAsync(ct).ConfigureAwait(false))
            {
                try
                {
                    var simState = await _readSimState().ConfigureAwait(false);
                    var json = EnvelopeBuilder.BuildEnvelope("sim.state", "sim-bridge", simState);
                    _wsServer.Broadcast(json);
                    _onPublished?.Invoke(json);
                    Console.WriteLine($"sim.state published seq={EnvelopeBuilder.LastSeq}");
                }
                catch (OperationCanceledException) { break; }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[sim-bridge] falha ao publicar sim.state: {ex.Message}");
                }
            }
        }
        catch (OperationCanceledException) { }
    }

    /// <summary>
    /// Loop secundário a 1 Hz que coleta métricas VAS e publica no tópico vas.metrics
    /// no mesmo WebSocket 9001, sem interferir no loop sim.state a 2 Hz.
    /// </summary>
    private async Task RunVasLoop(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        try
        {
            while (await timer.WaitForNextTickAsync(ct).ConfigureAwait(false))
            {
                try
                {
                    var collect = VasCollector.Collect();
                    var json = EnvelopeBuilder.BuildEnvelope("vas.metrics", "sim-bridge", collect);
                    _wsServer.Broadcast(json);
                    _onPublished?.Invoke(json);
                    Console.WriteLine($"vas.metrics published seq={EnvelopeBuilder.LastSeq}");
                }
                catch (OperationCanceledException) { break; }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[sim-bridge] falha ao publicar vas.metrics: {ex.Message}");
                }
            }
        }
        catch (OperationCanceledException) { }
    }
}
