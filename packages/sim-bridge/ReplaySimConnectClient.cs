using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

using SimBridge.Models;

namespace SimBridge;

/// <summary>
/// Implementação de <see cref="ISimConnectReader"/> para modo --replay.
/// Lê um arquivo .jsonl (produzido pelo blackbox do sim-bridge), parseia os envelopes
/// de evento, extrai os payloads de <c>sim.state</c> e os emite no
/// <see cref="ISimConnectReader.StateStream"/> respeitando a cadência original
/// (diferença de <c>ts_utc</c> entre linhas consecutivas).
/// </summary>
public sealed class ReplaySimConnectClient : ISimConnectReader, IDisposable
{
    private readonly ReplaySimConnectClient.SimStateSubject _subject = new();
    private string? _replayPath;

    /// <summary>Fluxo de amostras replayadas do .jsonl.</summary>
    public IObservable<SimState> StateStream => _subject;

    public void Connect()
    {
        // O caminho do arquivo é definido via SetReplayPath; Connect apenas marca como ativo.
    }

    public void Disconnect()
    {
        _subject.Stop();
    }

    public void Dispose()
    {
        Disconnect();
        GC.SuppressFinalize(this);
    }

    /// <summary>
    /// Define o caminho do arquivo .jsonl a ser replayado.
    /// </summary>
    public void SetReplayPath(string replayPath)
    {
        if (string.IsNullOrWhiteSpace(replayPath))
        {
            throw new ArgumentException("O caminho do arquivo de replay não pode ser vazio.", nameof(replayPath));
        }

        if (!File.Exists(replayPath))
        {
            throw new FileNotFoundException("Arquivo de replay não encontrado.", replayPath);
        }

        _replayPath = replayPath;
    }

    /// <summary>
    /// Executa o replay de fato: lê as linhas, parseia envelopes, filtra sim.state,
    /// e emite SimState no subject respeitando os timestamps.
    /// </summary>
    public async Task RunReplayAsync(CancellationToken ct)
    {
        if (_replayPath is null)
        {
            throw new InvalidOperationException("ReplayPath não definido. Chame SetReplayPath antes de RunReplayAsync.");
        }

        var reader = new ReplayReader();
        DateTimeOffset? anterior = null;

        foreach (var linha in reader.ReadLines(_replayPath))
        {
            ct.ThrowIfCancellationRequested();

            string? topic = null;
            DateTimeOffset? ts = null;

            try
            {
                using var doc = JsonDocument.Parse(linha);
                if (doc.RootElement.TryGetProperty("topic", out var topicoElem) && topicoElem.ValueKind == JsonValueKind.String)
                {
                    topic = topicoElem.GetString();
                }

                if (doc.RootElement.TryGetProperty("ts_utc", out var tsElem) && tsElem.ValueKind == JsonValueKind.String)
                {
                    var tsStr = tsElem.GetString();
                    if (tsStr is not null &&
                        DateTimeOffset.TryParse(tsStr, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var dto))
                    {
                        ts = dto;
                    }
                }
            }
            catch
            {
                continue;
            }

            if (!string.Equals(topic, "sim.state", StringComparison.OrdinalIgnoreCase))
            {
                anterior = ts;
                continue;
            }

            if (anterior.HasValue && ts.HasValue)
            {
                var atraso = ts.Value - anterior.Value;
                if (atraso > TimeSpan.Zero)
                {
                    await Task.Delay(atraso, ct).ConfigureAwait(false);
                }
            }

            try
            {
                using var doc = JsonDocument.Parse(linha);
                if (!doc.RootElement.TryGetProperty("payload", out var payload))
                {
                    anterior = ts;
                    continue;
                }

                double lat = payload.GetProperty("lat").GetDouble();
                double lon = payload.GetProperty("lon").GetDouble();
                double altFt = payload.GetProperty("alt_ft").GetDouble();
                double iasKts = payload.GetProperty("ias_kts").GetDouble();
                double hdgDeg = payload.GetProperty("hdg_deg").GetDouble();

                DateTime tsUtc = DateTime.UtcNow;
                if (payload.TryGetProperty("ts_utc", out var tsPayload) && tsPayload.ValueKind == JsonValueKind.String)
                {
                    var tsStr = tsPayload.GetString();
                    if (tsStr is not null &&
                        DateTime.TryParse(tsStr, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsed))
                    {
                        tsUtc = parsed;
                    }
                }

                var state = new SimState(lat, lon, altFt, iasKts, hdgDeg, tsUtc);
                _subject.OnNext(state);
            }
            catch
            {
            }

            anterior = ts;
        }

        _subject.Stop();
        Console.WriteLine("[sim-bridge] ReplaySimConnectClient: fim do arquivo de replay.");
    }

    /// <summary>Subject mínimo (sem System.Reactive) para multicast de <see cref="SimState"/>.</summary>
    private sealed class SimStateSubject : IObservable<SimState>
    {
        private readonly List<IObserver<SimState>> _observers = new();
        private readonly object _lock = new();
        private bool _stopped;

        public IDisposable Subscribe(IObserver<SimState> observer)
        {
            lock (_lock)
            {
                if (_stopped)
                {
                    return EmptyDisposable.Instance;
                }

                _observers.Add(observer);
                return new Unsubscriber(_observers, observer, _lock);
            }
        }

        public void OnNext(SimState value)
        {
            List<IObserver<SimState>> copy;
            lock (_lock)
            {
                copy = new List<IObserver<SimState>>(_observers);
            }

            foreach (var observer in copy)
            {
                observer.OnNext(value);
            }
        }

        public void Stop()
        {
            lock (_lock)
            {
                _stopped = true;
                var copy = new List<IObserver<SimState>>(_observers);
                _observers.Clear();

                foreach (var observer in copy)
                {
                    observer.OnCompleted();
                }
            }
        }

        private sealed class Unsubscriber : IDisposable
        {
            private readonly List<IObserver<SimState>> _observers;
            private readonly IObserver<SimState> _observer;
            private readonly object _lock;
            private bool _disposed;

            public Unsubscriber(List<IObserver<SimState>> observers, IObserver<SimState> observer, object @lock)
            {
                _observers = observers;
                _observer = observer;
                _lock = @lock;
            }

            public void Dispose()
            {
                if (_disposed) return;
                _disposed = true;
                lock (_lock) { _observers.Remove(_observer); }
            }
        }
    }
}

/// <summary>Instância descartável vazia para uso quando o Subject está parado.</summary>
internal static class EmptyDisposable
{
    public static readonly IDisposable Instance = new EmptyImpl();

    private sealed class EmptyImpl : IDisposable
    {
        public void Dispose() { }
    }
}
