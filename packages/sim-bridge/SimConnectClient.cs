using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

using SimBridge.Models;
using Microsoft.FlightSimulator.SimConnect;

namespace SimBridge;

/// <summary>
/// Contrato de leitura de estado do simulador.
/// Implementado por <see cref="SimConnectClient"/> (modo live, quando SIMCONNECT_AVAILABLE)
/// e por <see cref="MockSimConnectClient"/> (modo replay / sem SDK do FSX).
/// </summary>
public interface ISimConnectReader
{
    /// <summary>Fluxo de amostras de estado do simulador.</summary>
    IObservable<SimState> StateStream { get; }

    /// <summary>Inicia (ou agenda) a conexão com o FSX via SimConnect.</summary>
    void Connect();

    /// <summary>Encerra a conexão e libera recursos.</summary>
    void Disconnect();
}

#if SIMCONNECT_AVAILABLE
/// <summary>
/// Cliente SimConnect para leitura (somente leitura — sem escrita de controles) das 5 SimVars
/// do contrato <c>sim.state.v1</c>. Nunca lança exceções para o chamador: falhas de conexão
/// são logadas como aviso e retomadas com backoff exponencial simples.
/// </summary>
public sealed class SimConnectClient : ISimConnectReader, IDisposable
{
    private const string ClientName = "SimBridge";

    private const uint DefinitionId = 1;
    private const uint RequestId = 1;

    private static readonly TimeSpan InitialReconnectDelay = TimeSpan.FromSeconds(1);
    private static readonly TimeSpan MaxReconnectDelay = TimeSpan.FromSeconds(30);

    // Subject mínimo sem dependência externa (System.Reactive), usado para expor IObservable<SimState>.
    private readonly SimStateSubject _subject = new();
    private readonly object _lock = new();

    private SimConnect? _simConnect;
    private Thread? _receiverThread;
    private CancellationTokenSource? _cts;
    private Timer? _reconnectTimer;
    private TimeSpan _reconnectDelay = InitialReconnectDelay;

    /// <summary>Fluxo consumido pelo Publisher (Sistema.Reactive compatível).</summary>
    public IObservable<SimState> StateStream => _subject;

    public void Connect()
    {
        lock (_lock)
        {
            StopReconnectTimerLocked();
            AttemptConnectLocked();
        }
    }

    public void Disconnect()
    {
        lock (_lock)
        {
            StopReceiverLocked();
            StopReconnectTimerLocked();
            _reconnectDelay = InitialReconnectDelay;
        }
    }

    public void Dispose()
    {
        Disconnect();
        _subject.OnCompleted();
        GC.SuppressFinalize(this);
    }

    /// <summary>Tenta estabelecer a conexão SimConnect. Assume que o caller já detém <see cref="_lock"/>.</summary>
    private void AttemptConnectLocked()
    {
        if (_simConnect != null)
        {
            return;
        }

        try
        {
            // hWnd = IntPtr.Zero: processo console sem janela própria; o wrapper dispatcha
            // mensagens via ReceiveMessage() no loop de recepção próprio.
            var simConnect = new SimConnect(ClientName, IntPtr.Zero, IntPtr.Zero, 0);

            simConnect.OnRecvOpen += OnSimConnectOpen;
            simConnect.OnRecvQuit += OnSimConnectQuit;
            simConnect.OnRecvException += OnSimConnectException;
            simConnect.OnRecvSimobjectData += OnRecvSimobjectData;

            // Registro das 5 SimVars do contrato sim.state.v1.
            simConnect.AddToDataDefinition(0, DefinitionId, "PLANE_LATITUDE", "degrees", 0.0f, SIMCONNECT_DATATYPE.FLOAT64);
            simConnect.AddToDataDefinition(0, DefinitionId, "PLANE_LONGITUDE", "degrees", 0.0f, SIMCONNECT_DATATYPE.FLOAT64);
            simConnect.AddToDataDefinition(0, DefinitionId, "PLANE_ALTITUDE", "feet", 0.0f, SIMCONNECT_DATATYPE.FLOAT64);
            simConnect.AddToDataDefinition(0, DefinitionId, "AIRSPEED_INDICATED", "knots", 0.0f, SIMCONNECT_DATATYPE.FLOAT64);
            simConnect.AddToDataDefinition(0, DefinitionId, "PLANE_HEADING_DEGREES_TRUE", "degrees", 0.0f, SIMCONNECT_DATATYPE.FLOAT64);

            // Solicita dados da aeronave do usuário (SIMCONNECT_OBJECT_ID_USER = 0).
            simConnect.RequestDataOnSimObject(
                RequestId,
                DefinitionId,
                0u,
                SIMCONNECT_PERIOD.SECOND,
                SIMCONNECT_DATA_REQUEST_FLAG.DEFAULT,
                0,
                0,
                0);

            _simConnect = simConnect;
            _cts = new CancellationTokenSource();
            _receiverThread = new Thread(ReceiveLoop) { IsBackground = true };
            _receiverThread.Start(_cts.Token);

            _reconnectDelay = InitialReconnectDelay;
            Console.WriteLine("[sim-bridge] SimConnect: conectado ao FSX.");
        }
        catch (Exception ex)
        {
            _simConnect = null;
            Console.WriteLine(
                $"[sim-bridge] AVISO: não foi possível conectar ao FSX via SimConnect ({ex.Message}). " +
                $"Nova tentativa em {_reconnectDelay.TotalSeconds}s...");
            ScheduleReconnectLocked();
        }
    }

    private void OnSimConnectOpen(SimConnect sender, SIMCONNECT_RECV_OPEN data)
    {
        Console.WriteLine("[sim-bridge] SimConnect: sessão aberta pelo FSX.");
    }

    private void OnSimConnectQuit(SimConnect sender, SIMCONNECT_RECV_QUIT data)
    {
        Console.WriteLine("[sim-bridge] SimConnect: o FSX encerrou a sessão (OnRecvQuit). Reconectando...");
        Reconnect();
    }

    private void OnSimConnectException(SimConnect sender, SIMCONNECT_RECV_EXCEPTION data)
    {
        Console.WriteLine($"[sim-bridge] AVISO: exceção recebida do SimConnect (dwException={data.dwException}).");
    }

    /// <summary>Callback de dados de objeto simulado. Preenche <see cref="SimState"/> com os 5 campos + timestamp.</summary>
    private void OnRecvSimobjectData(SimConnect sender, SIMCONNECT_RECV_SIMOBJECT_DATA data)
    {
        try
        {
            if (data.dwRequestID != RequestId)
            {
                return;
            }

            if (!TryReadVars(data, out var vars))
            {
                Console.WriteLine("[sim-bridge] AVISO: não foi possível extrair os SimVars do pacote recebido.");
                return;
            }

            var state = new SimState(
                vars.Latitude,
                vars.Longitude,
                vars.AltitudeFt,
                vars.IndicatedAirspeedKts,
                vars.TrueHeadingDeg,
                DateTime.UtcNow);

            _subject.OnNext(state);
        }
        catch (Exception ex)
        {
            // Nunca deixa exceção de callback propagar para o host do SimConnect.
            Console.WriteLine($"[sim-bridge] AVISO: exceção no callback de dados do SimConnect: {ex.Message}");
        }
    }

    private static bool TryReadVars(SIMCONNECT_RECV_SIMOBJECT_DATA data, out SimVarsData vars)
    {
        vars = default;
        var ptr = GetDataBufferPointer(data);
        if (ptr == IntPtr.Zero)
        {
            return false;
        }

        vars = Marshal.PtrToStructure<SimVarsData>(ptr);
        return true;
    }

    private static IntPtr GetDataBufferPointer(SIMCONNECT_RECV_SIMOBJECT_DATA data)
    {
        // O ponteiro do buffer de dados é exposto de formas distintas consoante a versão
        // do wrapper gerenciado do SDK. Tenta os campos mais comuns; se nenhum existir,
        // o chamador trata como indisponível e loga aviso.
        foreach (var name in new[] { "dwData", "pData", "Data" })
        {
            var field = data.GetType().GetField(
                name,
                System.Reflection.BindingFlags.Instance |
                System.Reflection.BindingFlags.Public |
                System.Reflection.BindingFlags.NonPublic);
            if (field != null && field.FieldType == typeof(IntPtr))
            {
                return (IntPtr)field.GetValue(data)!;
            }
        }

        return IntPtr.Zero;
    }

    private void Reconnect()
    {
        lock (_lock)
        {
            StopReceiverLocked();
            _simConnect = null;
            ScheduleReconnectLocked();
        }
    }

    private void OnReconnectTimer(object? _)
    {
        lock (_lock)
        {
            AttemptConnectLocked();
        }
    }

    private void ScheduleReconnectLocked()
    {
        StopReconnectTimerLocked();
        _reconnectTimer = new Timer(OnReconnectTimer, null, _reconnectDelay, Timeout.InfiniteTimeSpan);

        // Backoff exponencial simples com teto.
        var nextMs = (long)(_reconnectDelay.TotalMilliseconds * 2.0);
        var maxMs = (long)MaxReconnectDelay.TotalMilliseconds;
        _reconnectDelay = TimeSpan.FromMilliseconds(Math.Min(nextMs, maxMs));
    }

    private void StopReceiverLocked()
    {
        if (_cts != null)
        {
            try
            {
                _cts.Cancel();
            }
            catch
            {
                // Ignorado no desligamento.
            }

            _cts = null;
        }

        if (_receiverThread != null)
        {
            try
            {
                _receiverThread.Join(TimeSpan.FromSeconds(2));
            }
            catch
            {
                // Ignorado no desligamento.
            }

            _receiverThread = null;
        }

        if (_simConnect != null)
        {
            try
            {
                _simConnect.Dispose();
            }
            catch
            {
                // Ignorado no desligamento.
            }

            _simConnect = null;
        }
    }

    private void StopReconnectTimerLocked()
    {
        if (_reconnectTimer != null)
        {
            try
            {
                _reconnectTimer.Change(Timeout.Infinite, Timeout.Infinite);
                _reconnectTimer.Dispose();
            }
            catch
            {
                // Ignorado.
            }

            _reconnectTimer = null;
        }
    }

    private void ReceiveLoop(object? state)
    {
        var token = (CancellationToken)state!;

        while (!token.IsCancellationRequested)
        {
            try
            {
                // Bloqueante: despacha mensagens SimConnect e dispara os eventos registrados.
                _simConnect?.ReceiveMessage();
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[sim-bridge] AVISO: erro no loop de recepção do SimConnect: {ex.Message}");
                break;
            }
        }

        // Se o loop encerrou sem cancelamento explícito, a conexão foi perdida: reconecta.
        if (!token.IsCancellationRequested)
        {
            Reconnect();
        }
    }

    /// <summary>
    /// Layout de memória dos 5 SimVars solicitados, na mesma ordem do registro em
    /// <see cref="AttemptConnectLocked"/>. SimConnect entrega os dados como blocos contíguos
    /// de doubles (little-endian), sem padding entre campos.
    /// </summary>
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    private struct SimVarsData
    {
        public double Latitude;             // PLANE_LATITUDE
        public double Longitude;            // PLANE_LONGITUDE
        public double AltitudeFt;           // PLANE_ALTITUDE
        public double IndicatedAirspeedKts; // AIRSPEED_INDICATED
        public double TrueHeadingDeg;       // PLANE_HEADING_DEGREES_TRUE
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
            {
                observer.OnCompleted();
            }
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
            {
                observer.OnError(error);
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

        private sealed class EmptyDisposable : IDisposable
        {
            public static readonly EmptyDisposable Instance = new();

            private EmptyDisposable()
            {
            }

            public void Dispose()
            {
            }
        }
    }
}
#endif
