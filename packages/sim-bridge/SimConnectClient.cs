using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

using SimBridge.Models;

namespace SimBridge;

/// <summary>
/// Contrato de leitura de estado do simulador.
/// Implementado por <see cref="SimConnectClient"/> (modo live, P/Invoke nativo)
/// e por <see cref="MockSimConnectClient"/> (modo replay / sem FSX).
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

/// <summary>
/// Cliente SimConnect nativo (P/Invoke direto contra SimConnect.dll do WinSxS).
/// Lê as 5 SimVars do contrato <c>sim.state.v1</c> (somente leitura — sem escrita de controles).
/// Nunca lança exceções para o chamador em callbacks: falhas são logadas e tratadas com backoff.
/// </summary>
public sealed class SimConnectClient : ISimConnectReader, IDisposable
{
    private const string ClientName = "SimBridge";

    private const uint DefinitionId = 1;
    private const uint RequestId = 1;

    private static readonly TimeSpan InitialReconnectDelay = TimeSpan.FromSeconds(1);
    private static readonly TimeSpan MaxReconnectDelay = TimeSpan.FromSeconds(30);

    // Subject mínimo sem dependência externa (System.Reative), usado para expor IObservable<SimState>.
    private readonly SimStateSubject _subject = new();
    private readonly object _lock = new();

    private IntPtr _hSimConnect;
    private bool _connected;
    private Thread? _receiverThread;
    private CancellationTokenSource? _cts;
    private Timer? _reconnectTimer;
    private Timer? _requestTimer;                  // dispara RequestDataOnSimObject(PERIOD.ONCE) a cada 500 ms (2 Hz)
    private TimeSpan _reconnectDelay = InitialReconnectDelay;
    private static readonly TimeSpan RequestPeriod = TimeSpan.FromMilliseconds(500);

    // Log de cadência (evidência M1: logs/2hz-cadence.log). Registra o timestamp de cada
    // amostra fresca recebida do FSX para verificação de delta médio ~500 ms.
    private static readonly string CadenceLogPath = Path.Combine(Directory.GetCurrentDirectory(), "logs", "2hz-cadence.log");
    private static DateTime _lastCadenceUtc;
    private static readonly object _cadenceLock = new();

    /// <summary>Caminho da DLL nativa encontrada no WinSxS (ou copiada para o output dir).</summary>
    private static string? _simConnectDllPath;

    /// <summary>Fluxo consumido pelo Publisher.</summary>
    public IObservable<SimState> StateStream => _subject;

    /// <summary>Se a conexão com o FSX está ativa.</summary>
    public bool IsConnected => _connected;

    // Caminhos candidatos da DLL nativa (assembly side-by-side registrado do FSX:SE).
    private static readonly string[] SimConnectDllCandidates =
    {
        @"C:\Windows\WinSxS\Fusion\x86_microsoft.flightsimulator.simconnect_67c7c14424d61b5b_none_7a98ffdea9fe1e16\10.0\10.0.61259.0\SimConnect.dll",
        @"C:\Windows\WinSxS\x86_microsoft.flightsimulator.simconnect_67c7c14424d61b5b_none_7a98ffdea9fe1e16\10.0\10.0.61259.0\SimConnect.dll",
    };

    // --- P/Invoke (assinaturas conferidas no SimConnect.h do FSX SDK; StdCall, CharSet.Ansi) ---
    [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    private static extern int SimConnect_Open(out IntPtr phSimConnect, string szName, IntPtr hWnd, uint UserEventWin32, IntPtr hEventHandle, uint ConfigIndex);

    [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    private static extern int SimConnect_AddToDataDefinition(IntPtr hSimConnect, uint DefineID, string DatumName, string UnitsName, uint DatumType, float fEpsilon, uint DatumID);

    [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int SimConnect_RequestDataOnSimObject(IntPtr hSimConnect, uint RequestID, uint DefineID, uint ObjectID, uint Period, uint Flags, uint origin, uint interval, uint limit);

    [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int SimConnect_GetNextDispatch(IntPtr hSimConnect, out IntPtr ppData, out uint pcbData);

    [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int SimConnect_Close(IntPtr hSimConnect);

    // --- Constantes transcritas de SimConnect.h ---
    private const uint SIMCONNECT_UNUSED = 0xFFFFFFFFu;
    private const uint SIMCONNECT_OBJECT_ID_USER = 0u;

    // SIMCONNECT_RECV_ID
    private const uint SIMCONNECT_RECV_ID_NULL = 0;
    private const uint SIMCONNECT_RECV_ID_EXCEPTION = 1;
    private const uint SIMCONNECT_RECV_ID_OPEN = 2;
    private const uint SIMCONNECT_RECV_ID_QUIT = 3;
    private const uint SIMCONNECT_RECV_ID_SIMOBJECT_DATA = 8;

    // SIMCONNECT_DATATYPE
    private const uint SIMCONNECT_DATATYPE_FLOAT64 = 4;

    // SIMCONNECT_PERIOD
    private const uint SIMCONNECT_PERIOD_ONCE = 1; // exatamente uma amostra, sob demanda (timer do cliente a 2 Hz)

    /// <summary>Sinalizado quando a conexão live é perdida (QUIT ou erro de dispatch) para fallback graceful.</summary>
    public event EventHandler? ConnectionLost;

    public void Connect()
    {
        lock (_lock)
        {
            StopReconnectTimerLocked();
            AttemptConnectLocked();
        }
    }

    /// <summary>
    /// Tenta REABRIR a conexão com o FSX imediatamente (usado pelo recovery do host
    /// quando o simulador é reiniciado). Zera o backoff para resposta rápida e devolve
    /// true somente se SimConnect_Open realmente succeedeu. Se falhar, agenda retry.
    /// </summary>
    public bool TryReconnectNow()
    {
        lock (_lock)
        {
            if (_connected && _hSimConnect != IntPtr.Zero)
            {
                return true; // já conectado (FSX reaberto e reconectado)
            }

            // Estado stale de uma conexão perdida: limpa antes de tentar de novo.
            StopReceiverLocked();
            StopReconnectTimerLocked();
            _hSimConnect = IntPtr.Zero;
            _connected = false;
            _reconnectDelay = InitialReconnectDelay;

            AttemptConnectLocked(); // agenda retry com backoff se SimConnect_Open falhar
            return _connected;
        }
    }

    public void Disconnect()
    {
        lock (_lock)
        {
            StopReceiverLocked();       // encerra receiver + timers (inclui o timer de requisição 2 Hz)
            StopReconnectTimerLocked();
            _reconnectDelay = InitialReconnectDelay;
            _connected = false;
        }
    }

    public void Dispose()
    {
        Disconnect();
        _subject.OnCompleted();
        GC.SuppressFinalize(this);
    }

    /// <summary>Tenta estabelecer a conexão SimConnect nativa. Assume que o caller já detém <see cref="_lock"/>.</summary>
    private void AttemptConnectLocked()
    {
        if (_connected)
        {
            return;
        }

        try
        {
            // Fallback: se o SetDllImportResolver não resolveu, copia a DLL para o output dir
            // para que o DllImport a encontre ao lado do EXE.
            if (_simConnectDllPath is null)
            {
                var outputDir = AppContext.BaseDirectory;
                var outputDll = Path.Combine(outputDir, "SimConnect.dll");
                var source = SimConnectDllCandidates.FirstOrDefault(File.Exists);
                if (source is not null)
                {
                    File.Copy(source, outputDll, overwrite: true);
                    _simConnectDllPath = source;
                }
            }

            if (_simConnectDllPath is null)
            {
                throw new SimConnectException("SimConnect.dll nativa não encontrada no WinSxS.");
            }

            int hr = SimConnect_Open(out IntPtr h, ClientName, IntPtr.Zero, 0, IntPtr.Zero, 0);
            if (hr != 0)
            {
                throw new SimConnectException($"SimConnect_Open falhou com hr=0x{hr:X8} ({hr}). Verifique se o FSX:SE está aberto.");
            }

            _hSimConnect = h;
            _connected = true;

            // Registro das 5 SimVars do contrato sim.state.v1 (NOMES COM ESPAÇO, conforme SimConnect.h).
            AddDefinition("PLANE LATITUDE", "degrees");
            AddDefinition("PLANE LONGITUDE", "degrees");
            AddDefinition("PLANE ALTITUDE", "feet");
            AddDefinition("AIRSPEED INDICATED", "knots");
            AddDefinition("PLANE HEADING DEGREES TRUE", "degrees");

            // Solicita dados da aeronave do usuário (SIMCONNECT_OBJECT_ID_USER = 0).
            // A cadência de 2 Hz é imposta pelo timer do cliente (OnRequestTimer), que chama
            // SimConnect_RequestDataOnSimObject com SIMCONNECT_PERIOD_ONCE a cada 500 ms.
            // Não se pede período periódico ao FSX: cada ciclo solicita exatamente uma amostra fresca,
            // mantendo a carga no simulador mínima e a cadência exata do lado do cliente.
            _cts = new CancellationTokenSource();
            _receiverThread = new Thread(ReceiveLoop) { IsBackground = true };
            _receiverThread.Start(_cts.Token);

            StartRequestTimerLocked();

            _reconnectDelay = InitialReconnectDelay;
            Console.WriteLine("[sim-bridge] SimConnect nativo: conectado ao FSX (hr=0x00000000).");
        }
        catch (Exception ex) when (ex is not SimConnectException)
        {
            _connected = false;
            _hSimConnect = IntPtr.Zero;
            Console.WriteLine($"[sim-bridge] AVISO: não foi possível conectar ao FSX via SimConnect nativo ({ex.Message}). " +
                              $"Nova tentativa em {_reconnectDelay.TotalSeconds}s...");
            ScheduleReconnectLocked();
        }
        catch (SimConnectException ex)
        {
            _connected = false;
            _hSimConnect = IntPtr.Zero;
            Console.WriteLine($"[sim-bridge] AVISO: {ex.Message} Nova tentativa em {_reconnectDelay.TotalSeconds}s...");
            ScheduleReconnectLocked();
        }
    }

    private void AddDefinition(string datumName, string unitsName)
    {
        int hr = SimConnect_AddToDataDefinition(
            _hSimConnect,
            DefinitionId,
            datumName,
            unitsName,
            SIMCONNECT_DATATYPE_FLOAT64,
            0.0f,
            SIMCONNECT_UNUSED);
        if (hr != 0)
        {
            throw new SimConnectException($"AddToDataDefinition '{datumName}' falhou com hr=0x{hr:X8} ({hr}).");
        }
    }

    private void OnException(uint dwException)
    {
        Console.WriteLine($"[sim-bridge] AVISO: exceção recebida do SimConnect (dwException=0x{dwException:X8} ({dwException})).");
    }

    /// <summary>Callback de dados de objeto simulado. Preenche <see cref="SimState"/> com os 5 campos + timestamp.</summary>
    private void OnSimobjectData(IntPtr ppData, uint pcbData)
    {
        try
        {
            // dwID em offset 8 (após dwSize=0, dwVersion=4).
            uint dwID = (uint)Marshal.ReadInt32(ppData, 8);
            if (dwID != SIMCONNECT_RECV_ID_SIMOBJECT_DATA)
            {
                return;
            }

            // dwData offset = 40 (3 campos base × 4 + 7 campos × 4 = 40 bytes).
            long latRaw = Marshal.ReadInt64(ppData, 40);
            long lonRaw = Marshal.ReadInt64(ppData, 48);
            long altRaw = Marshal.ReadInt64(ppData, 56);
            long iasRaw = Marshal.ReadInt64(ppData, 64);
            long hdgRaw = Marshal.ReadInt64(ppData, 72);

            double lat = BitConverter.Int64BitsToDouble(latRaw);
            double lon = BitConverter.Int64BitsToDouble(lonRaw);
            double alt = BitConverter.Int64BitsToDouble(altRaw);
            double ias = BitConverter.Int64BitsToDouble(iasRaw);
            double hdg = BitConverter.Int64BitsToDouble(hdgRaw);

            if (!double.IsFinite(lat) || !double.IsFinite(lon) || !double.IsFinite(alt) ||
                !double.IsFinite(ias) || !double.IsFinite(hdg))
            {
                Console.WriteLine("[sim-bridge] AVISO: SimVars recebidos não são finitos; descartando amostra.");
                return;
            }

            var state = new SimState(
                lat,
                lon,
                alt,
                ias,
                hdg,
                DateTime.UtcNow);

            _subject.OnNext(state);

            // Evidência M1: registra o timestamp da amostra recebida para cálculo de delta de cadência.
            LogCadenceSample();
        }
        catch (Exception ex)
        {
            // Nunca deixa exceção de callback propagar para o host do SimConnect.
            Console.WriteLine($"[sim-bridge] AVISO: exceção no callback de dados do SimConnect: {ex.Message}");
        }
    }

    private void StartRequestTimerLocked()
    {
        StopRequestTimerLocked();
        _requestTimer = new Timer(OnRequestTimer, null, RequestPeriod, RequestPeriod);
    }

    private void StopRequestTimerLocked()
    {
        if (_requestTimer is not null)
        {
            try
            {
                _requestTimer.Change(Timeout.Infinite, Timeout.Infinite);
                _requestTimer.Dispose();
            }
            catch
            {
                // Ignorado no desligamento.
            }

            _requestTimer = null;
        }
    }

    /// <summary>Timer do cliente (2 Hz): pede uma amostra fresca ao FSX a cada ciclo (PERIOD.ONCE).</summary>
    private void OnRequestTimer(object? _)
    {
        lock (_lock)
        {
            if (!_connected || _hSimConnect == IntPtr.Zero)
            {
                return;
            }

            int hr = SimConnect_RequestDataOnSimObject(
                _hSimConnect,
                RequestId,
                DefinitionId,
                SIMCONNECT_OBJECT_ID_USER,
                SIMCONNECT_PERIOD_ONCE,
                0, // Flags: DEFAULT
                0, // origin
                0, // interval
                0); // limit

            if (hr != 0)
            {
                Console.WriteLine($"[sim-bridge] AVISO: RequestDataOnSimObject (ONCE) falhou com hr=0x{hr:X8} ({hr}).");
            }
        }
    }

    private void LogCadenceSample()
    {
        try
        {
            var now = DateTime.UtcNow;
            double deltaMs = -1;
            lock (_cadenceLock)
            {
                if (_lastCadenceUtc != default)
                {
                    deltaMs = (now - _lastCadenceUtc).TotalMilliseconds;
                }
                _lastCadenceUtc = now;
            }

            var directory = Path.GetDirectoryName(CadenceLogPath);
            if (!string.IsNullOrEmpty(directory))
            {
                Directory.CreateDirectory(directory);
            }
            File.AppendAllText(CadenceLogPath, $"{now:yyyy-MM-ddTHH:mm:ss.fffZ} delta_ms={deltaMs:F1}\n");
        }
        catch
        {
            // O log de cadência nunca deve derrubar o fluxo de dados.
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

        if (_connected && _hSimConnect != IntPtr.Zero)
        {
            try
            {
                SimConnect_Close(_hSimConnect);
            }
            catch
            {
                // Ignorado no desligamento.
            }

            _connected = false;
            _hSimConnect = IntPtr.Zero;
        }

        StopRequestTimerLocked();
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
                int hr = SimConnect_GetNextDispatch(_hSimConnect, out IntPtr ppData, out uint pcbData);
                if (hr != 0 || ppData == IntPtr.Zero)
                {
                    // Sem dados disponíveis neste instante; aguarda curto período.
                    Thread.Sleep(20);
                    continue;
                }

                // dwID em offset 8.
                uint dwID = (uint)Marshal.ReadInt32(ppData, 8);

                if (dwID == SIMCONNECT_RECV_ID_SIMOBJECT_DATA)
                {
                    OnSimobjectData(ppData, pcbData);
                }
                else if (dwID == SIMCONNECT_RECV_ID_EXCEPTION)
                {
                    uint dwException = (uint)Marshal.ReadInt32(ppData, 12);
                    OnException(dwException);
                }
                else if (dwID == SIMCONNECT_RECV_ID_QUIT)
                {
                    // FSX encerrou a sessão: sai do loop e sinaliza perda de conexão (fallback graceful).
                    break;
                }
                else if (dwID == SIMCONNECT_RECV_ID_OPEN)
                {
                    // Sessão aberta pelo FSX (já tratada pelo Open bem-sucedido).
                }

                Thread.Sleep(20);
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

        // Se o loop encerrou sem cancelamento explícito, a conexão foi perdida (QUIT ou erro no dispatch).
        // MARCA o cliente como desconectado (antes ficava _connected=true stale com handle morto),
        // limpa o handle e para o timer de requisição. O host (Program) instala o fallback Mock
        // e usa TryReconnectNow() periodicamente para refazer a conexão quando o FSX voltar.
        if (!token.IsCancellationRequested)
        {
            lock (_lock)
            {
                _connected = false;
                _hSimConnect = IntPtr.Zero;
                StopRequestTimerLocked();
            }
            ConnectionLost?.Invoke(this, EventArgs.Empty);
        }
    }

    /// <summary>Exceção específica de falha do SimConnect nativo.</summary>
    private sealed class SimConnectException : Exception
    {
        public SimConnectException(string message) : base(message) { }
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

            private EmptyDisposable() { }

            public void Dispose() { }
        }
    }
}
