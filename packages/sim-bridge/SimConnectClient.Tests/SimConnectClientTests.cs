#if SIMCONNECT_AVAILABLE
using System;
using System.Collections.Generic;
using Xunit;

using SimBridge.Models;

namespace SimBridge.Tests;

/// <summary>
/// Fake de <see cref="ISimConnectReader"/> usado nos testes unitários.
/// Não depende da DLL nativa do SimConnect nem do FSX estar aberto.
/// </summary>
public sealed class FakeSimConnectReader : ISimConnectReader
{
    private readonly List<IObserver<SimState>> _observers = new();
    private readonly object _lock = new();

    public int ConnectCalls { get; private set; }
    public int DisconnectCalls { get; private set; }

    public IObservable<SimState> StateStream => new DelegateObservable(this);

    public void Connect()
    {
        ConnectCalls++;
    }

    public void Disconnect()
    {
        DisconnectCalls++;
    }

    /// <summary>Empurra um estado para todos os observadores inscritos.</summary>
    public void Push(SimState state)
    {
        List<IObserver<SimState>> copy;
        lock (_lock)
        {
            copy = new List<IObserver<SimState>>(_observers);
        }

        foreach (var observer in copy)
        {
            observer.OnNext(state);
        }
    }

    private sealed class DelegateObservable : IObservable<SimState>
    {
        private readonly FakeSimConnectReader _owner;

        public DelegateObservable(FakeSimConnectReader owner)
        {
            _owner = owner;
        }

        public IDisposable Subscribe(IObserver<SimState> observer)
        {
            lock (_owner._lock)
            {
                _owner._observers.Add(observer);
            }

            return new Unsubscriber(_owner._observers, observer, _owner._lock);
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
                {
                    return;
                }

                _disposed = true;
                lock (_lock)
                {
                    _observers.Remove(_observer);
                }
            }
        }
    }

    private sealed class Observer<T> : IObserver<T>
    {
        private readonly Action<T> _onNext;
        private readonly Action<Exception>? _onError;
        private readonly Action? _onCompleted;

        public Observer(Action<T> onNext, Action<Exception>? onError = null, Action? onCompleted = null)
        {
            _onNext = onNext;
            _onError = onError;
            _onCompleted = onCompleted;
        }

        public void OnNext(T value)
        {
            _onNext(value);
        }

        public void OnError(Exception error)
        {
            _onError?.Invoke(error);
        }

        public void OnCompleted()
        {
            _onCompleted?.Invoke();
        }
    }
}

public class SimConnectClientTests
{
    /// <summary>
    /// T0: Mock de SimConnect (interface ISimConnectReader com substituto/fake) devolve
    /// SimState correto com os 5 campos preenchidos.
    /// </summary>
    [Fact]
    public void T0_FakeReaderDevolveSimStateComCincoCamposPreenchidos()
    {
        // Arrange
        var fake = new FakeSimConnectReader();
        var ts = new DateTime(2026, 12, 04, 18, 15, 30, 480, DateTimeKind.Utc);
        var expected = new SimState(-16.63201, -49.22067, 2450.5, 105.2, 142.0, ts);

        SimState? received = null;
        using var subscription = fake.StateStream.Subscribe(
            new Observer<SimState>(s => received = s));

        // Act
        fake.Push(expected);

        // Assert
        Assert.NotNull(received);
        Assert.Equal(expected.Lat, received!.Value.Lat);
        Assert.Equal(expected.Lon, received!.Value.Lon);
        Assert.Equal(expected.AltFt, received!.Value.AltFt);
        Assert.Equal(expected.IasKts, received!.Value.IasKts);
        Assert.Equal(expected.HdgDeg, received!.Value.HdgDeg);
        Assert.Equal(expected.TsUtc, received.Value.TsUtc);
        Assert.True(received.Value.TsUtc != default);
    }

    /// <summary>
    /// T1: O fake registra as chamadas de Connect/Disconnect (sem tocar no SimConnect real).
    /// </summary>
    [Fact]
    public void T1_FakeReaderRegistraConnectEDisconnect()
    {
        var fake = new FakeSimConnectReader();

        fake.Connect();
        fake.Connect();
        fake.Disconnect();

        Assert.Equal(2, fake.ConnectCalls);
        Assert.Equal(1, fake.DisconnectCalls);
    }

    /// <summary>
    /// T2: O estado vem com timestamp UTC e dentro dos intervalos do contrato sim.state.v1.
    /// </summary>
    [Fact]
    public void T2_SimStateRespeitaIntervalosDoContrato()
    {
        var fake = new FakeSimConnectReader();
        var now = DateTime.UtcNow;

        SimState? received = null;
        using var subscription = fake.StateStream.Subscribe(
            new Observer<SimState>(s => received = s));

        var estado = new SimState(-16.63201, -49.22067, 2450.5, 105.2, 142.0, now);
        fake.Push(estado);

        Assert.NotNull(received);
        Assert.InRange(received!.Value.Lat, -90.0, 90.0);
        Assert.InRange(received.Value.Lon, -180.0, 180.0);
        Assert.InRange(received.Value.AltFt, -1500.0, 100000.0);
        Assert.InRange(received.Value.IasKts, 0.0, 1200.0);
        Assert.InRange(received.Value.HdgDeg, 0.0, 359.999);
        Assert.Equal(now, received.Value.TsUtc);
    }
}
#endif
