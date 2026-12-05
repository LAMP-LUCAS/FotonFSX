using System;
using System.Collections.Generic;
using System.Threading;

using SimBridge.Models;

namespace SimBridge;

/// <summary>
/// Implementação mock de <see cref="ISimConnectReader"/> para uso quando o SDK do
/// FSX:SE (SimConnect) não está disponível (modo --replay / desenvolvimento sem FSX).
/// Gera amostras sintéticas de SimState a cada chamada de <see cref="Connect"/>.
/// </summary>
public sealed class MockSimConnectClient : ISimConnectReader, IDisposable
{
    private readonly SimStateSubject _subject = new();
    private readonly object _lock = new();
    private Timer? _publishTimer;
    private bool _running;

    /// <summary>Fluxo de amostras sintéticas.</summary>
    public IObservable<SimState> StateStream => _subject;

    public void Connect()
    {
        lock (_lock)
        {
            if (_running)
                return;
            _running = true;
        }

        // Publica uma amostra sintética imediatamente e, em seguida, a cada ~500 ms (2 Hz).
        PublishSample();
        _publishTimer = new Timer(_ => PublishSample(), null, 500, 500);

        Console.WriteLine("[sim-bridge] MockSimConnectClient: conectado (modo replay/sem FSX).");
    }

    public void Disconnect()
    {
        lock (_lock)
        {
            _running = false;
        }
        _publishTimer?.Dispose();
        _publishTimer = null;
        Console.WriteLine("[sim-bridge] MockSimConnectClient: desconectado.");
    }

    public void Dispose()
    {
        Disconnect();
        _subject.OnCompleted();
        GC.SuppressFinalize(this);
    }

    private void PublishSample()
    {
        // Valores sintéticos razoáveis (voo de teste sobre SPSB, Brasil).
        var state = new SimState(
            Lat: -23.4356,
            Lon: -46.4731,
            AltFt: 2500.0,
            IasKts: 110.0,
            HdgDeg: 90.0,
            TsUtc: DateTime.UtcNow);
        _subject.OnNext(state);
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
                    return EmptyDisposable.Instance;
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
                observer.OnNext(value);
        }

        public void OnCompleted()
        {
            List<IObserver<SimState>> copy;
            lock (_lock)
            {
                _stopped = true;
                copy = new List<IObserver<SimState>>(_observers);
                _observers.Clear();
            }
            foreach (var observer in copy)
                observer.OnCompleted();
        }

        public void OnError(Exception error)
        {
            List<IObserver<SimState>> copy;
            lock (_lock)
            {
                _stopped = true;
                copy = new List<IObserver<SimState>>(_observers);
                _observers.Clear();
            }
            foreach (var observer in copy)
                observer.OnError(error);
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
                if (_disposed)
                    return;
                _disposed = true;
                lock (_lock)
                {
                    _observers.Remove(_observer);
                }
            }
        }

        private sealed class EmptyDisposable : IDisposable
        {
            public static readonly EmptyDisposable Instance = new();
            private EmptyDisposable() { }
            public void Dispose() { }
        }
    }
}
