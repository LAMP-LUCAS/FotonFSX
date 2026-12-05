using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

using SimBridge.Models;

namespace SimBridge;

/// <summary>
/// sim-bridge — Onda 0 / Onda 1.
/// Ponte SimConnect ↔ WebSocket. Em modo live lê SimVars via SimConnectClient (P/Invoke nativo);
/// em modo --replay usa ReplaySimConnectClient (leitura real de .jsonl).
/// Se o FSX não estiver aberto em modo live, faz fallback automático para MockSimConnectClient.
/// </summary>
internal static class Program
{
    private static async Task<int> Main(string[] args)
    {
        Config cfg;
        try
        {
            cfg = Config.FromArgs(args);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"sim-bridge: argumento inválido: {ex.Message}");
            Console.Error.WriteLine("Uso: sim-bridge.exe [--rate 2] [--ws-port 9001] [--record] [--replay <caminho>] [--mock] [--help]");
            return 1;
        }

        if (cfg.Help)
        {
            PrintHelp();
            return 0;
        }

        if (cfg.Mock)
        {
            Console.WriteLine("[sim-bridge] AVISO: --mock reservado para a Onda 1 (sim-mock). Nenhum comportamento mock ativo nesta onda.");
        }

        using var cts = new CancellationTokenSource();
        object _fallbackLock = new();
        bool _fallbackRequested = false;
        // Recovery: quando estamos em fallback Mock (FSX ausente), detecta o retorno do SimConnect nativo
        // e volta ao modo live sem reiniciar o processo. Desligado quando modo --replay está ativo.
        System.Threading.Timer? _recoveryTimer = null;
        object _recoveryLock = new();
        TimeSpan RecoveryInterval = TimeSpan.FromSeconds(5);
        ISimConnectReader? simReader = null;
        IDisposable? stateSubscription = null;
        SimStateBuffer? buffer = null;

        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            cts.Cancel();
        };

        BlackboxWriter? recorder = null;

        try
        {
            // --- S3: WebSocketServer (porta 9001, exclusiva) ---
            var wsServer = new WebSocketServer(cfg.WsPort);
            wsServer.Start();

            // --- S6: gravador de blackbox (--record) ---
            if (cfg.Record)
            {
                var recordPath = Path.Combine("recordings", $"seed-{DateTime.UtcNow:yyyyMMdd-HHmmss}.jsonl");
                var directory = Path.GetDirectoryName(recordPath);
                if (!string.IsNullOrEmpty(directory))
                {
                    Directory.CreateDirectory(directory);
                }
                if (File.Exists(recordPath))
                {
                    File.Delete(recordPath);
                }
                recorder = new BlackboxWriter(recordPath);
                Console.WriteLine($"[sim-bridge] Gravando blackbox em {recordPath}");
            }

            // --- S2/S5: leitor de estado (SimConnect live ou Replay/Mock) ---
            bool useReplay = !string.IsNullOrEmpty(cfg.ReplayPath);

            if (useReplay)
            {
                // Modo replay honesto: usa ReplaySimConnectClient para ler o .jsonl real.
                var replay = new ReplaySimConnectClient();
                replay.SetReplayPath(cfg.ReplayPath!);
                simReader = replay;
                Console.WriteLine($"[sim-bridge] Modo replay: {cfg.ReplayPath} (usando ReplaySimConnectClient).");

                // Inicia o replay em background, emitindo amostras no IObservable.
                var replayCts = new CancellationTokenSource();
                _ = Task.Run(async () =>
                {
                    try
                    {
                        await replay.RunReplayAsync(replayCts.Token).ConfigureAwait(false);
                    }
                    catch (OperationCanceledException) { }
                    catch (Exception ex)
                    {
                        Console.Error.WriteLine($"[sim-bridge] Erro no replay: {ex.Message}");
                    }
                }, cts.Token).ConfigureAwait(false);
            }
            else
            {
                // Modo live: tenta SimConnectClient nativo (P/Invoke).
                var native = new SimConnectClient();
                native.ConnectionLost += OnNativeConnectionLost;
                native.Connect();

                // Aguarda até 3s para ver se a conexão live foi estabelecida.
                bool connected = false;
                for (int i = 0; i < 30; i++)
                {
                    lock (_fallbackLock)
                    {
                        if (_fallbackRequested)
                        {
                            break;
                        }
                    }

                    if (native.IsConnected)
                    {
                        connected = true;
                        break;
                    }
                    await Task.Delay(100, cts.Token).ConfigureAwait(false);
                }

                lock (_fallbackLock)
                {
                    if (_fallbackRequested)
                    {
                        // O callback de perda de conexão já instalou o leitor de fallback.
                        Console.WriteLine("[sim-bridge] Fallback já ativo (FSX desconectou durante a espera de conexão).");
                    }
                    else if (connected)
                    {
                        simReader = native;
                        Console.WriteLine("[sim-bridge] Modo live: SimConnect nativo conectado ao FSX.");
                    }
                    else
                    {
                        simReader = CreateFallbackReader(native);
                    }
                }
            }

            // --- S4: Publisher (sim.state a 2 Hz + vas.metrics a 1 Hz) ---
            // Converte o IObservable<SimState> em Func<Task<SimState>> com buffer.
            buffer = new SimStateBuffer();
            stateSubscription = simReader!.StateStream.Subscribe(new AnonymousObserver<SimState>(s => buffer!.TryWrite(s)));

            Func<Task<Publisher.SimState>> readSimState = async () =>
            {
                var ms = await buffer.ReadAsync(cts.Token).ConfigureAwait(false);
                return new Publisher.SimState(ms.Lat, ms.Lon, ms.AltFt, ms.IasKts, ms.HdgDeg, ms.TsUtc);
            };

            var publisher = new Publisher(readSimState, wsServer, cfg, json => { recorder?.Append(json); });
            publisher.Start();

            Console.WriteLine($"[sim-bridge] Iniciado (rate={cfg.RateHz}Hz, ws-port={cfg.WsPort}, record={cfg.Record}, replay={cfg.ReplayPath ?? "(nenhum)"}, mock={cfg.Mock}).");
            Console.WriteLine("[sim-bridge] Pressione Ctrl+C para encerrar.");

            // --- M2: fallback graceful quando o FSX se desconecta (QUIT / hr != 0) ---
            // Executado no thread de recepção do SimConnect: nunca bloqueia nem lança.
            // O Publisher continua lendo do buffer; a troca de leitor reabastece o buffer
            // e o WS 9001 nunca cai.
            void OnNativeConnectionLost(object? sender, EventArgs e)
            {
                _ = Task.Run(() =>
                {
                    lock (_fallbackLock)
                    {
                        if (_fallbackRequested)
                        {
                            return;
                        }
                        _fallbackRequested = true;
                    }

                    try
                    {
                        ISimConnectReader fallback = CreateFallbackReader((SimConnectClient)sender!);

                        lock (_fallbackLock)
                        {
                            stateSubscription?.Dispose();
                            simReader = fallback;
                            stateSubscription = simReader.StateStream.Subscribe(
                                new AnonymousObserver<SimState>(s => buffer!.TryWrite(s)));
                        }

                        // Se estamos em fallback Mock (não --replay), inicia o recovery:
                        // o SimConnectClient nativo já tenta se reconectar sozinho (backoff).
                        // Quando o FSX voltar, _recoveryTimer detecta IsConnected e volta ao live.
                        if (string.IsNullOrEmpty(cfg.ReplayPath))
                        {
                            StartRecoveryTimer((SimConnectClient)sender!);
                        }

                        Console.WriteLine("[sim-bridge] Fallback concluído: leitor alternativo alimentando o buffer; publicação WS 9001 ininterrupta.");
                    }
                    catch (Exception ex)
                    {
                        Console.Error.WriteLine($"[sim-bridge] ERRO ao estabelecer fallback sem FSX: {ex.Message}");
                    }
                });
            }

            /// <summary>
            /// Cria o leitor de fallback (replay de arquivo, se houver; senão mock sintético).
            /// NÃO encerra o SimConnectClient nativo: ele continua tentando se reconectar sozinho
            /// (backoff interno), e o _recoveryTimer volta ao live quando o FSX retorna.
            /// </summary>
            ISimConnectReader CreateFallbackReader(SimConnectClient native)
            {
                Console.WriteLine("[sim-bridge] FSX não detectado ou desconectado. Alternando para modo seguro/replay.");

                // native.Disconnect() REMOVIDO: manter o cliente nativo vivo para que seu
                // ScheduleReconnectLocked interno tente reabrir o FSX quando este for reaberto.

                ISimConnectReader fallback;
                if (!string.IsNullOrEmpty(cfg.ReplayPath))
                {
                    var replay = new ReplaySimConnectClient();
                    replay.SetReplayPath(cfg.ReplayPath);
                    replay.Connect();
                    fallback = replay;
                    _ = Task.Run(async () =>
                    {
                        try
                        {
                            await replay.RunReplayAsync(cts.Token).ConfigureAwait(false);
                        }
                        catch (OperationCanceledException) { }
                        catch (Exception ex)
                        {
                            Console.Error.WriteLine($"[sim-bridge] Erro no replay de fallback: {ex.Message}");
                        }
                    }, cts.Token);
                    Console.WriteLine($"[sim-bridge] Fallback: ReplaySimConnectClient ({cfg.ReplayPath}).");
                }
                else
                {
                    var mock = new MockSimConnectClient();
                    mock.Connect();
                    fallback = mock;
                    Console.WriteLine("[sim-bridge] Fallback: MockSimConnectClient (dados sintéticos).");
                }

                return fallback;
            }

            // --- M3: recovery do modo live — volta ao SimConnect nativo quando o FSX retorna ---
            // Executado a cada RecoveryInterval enquanto estamos em fallback Mock (não --replay).
            // O SimConnectClient nativo já tenta se reconectar sozinho (ScheduleReconnectLocked);
            // este timer apenas detecta IsConnected == true e troca o reader de volta para o live.
            void StartRecoveryTimer(SimConnectClient native)
            {
                lock (_recoveryLock)
                {
                    if (_recoveryTimer is not null)
                    {
                        return; // já armado
                    }
                    _recoveryTimer = new System.Threading.Timer(_ =>
                    {
                        try { TryRecoverNative(native); }
                        catch (Exception ex)
                        {
                            Console.Error.WriteLine($"[sim-bridge] Erro no recovery de conexão live: {ex.Message}");
                        }
                    }, null, RecoveryInterval, RecoveryInterval);
                }
            }

            void TryRecoverNative(SimConnectClient native)
            {
                bool shouldRecover;
                lock (_recoveryLock)
                {
                    shouldRecover = _fallbackRequested && _recoveryTimer is not null && native.IsConnected;
                    if (shouldRecover)
                    {
                        _fallbackRequested = false;
                        _recoveryTimer.Dispose();
                        _recoveryTimer = null;
                    }
                }

                if (!shouldRecover)
                {
                    return;
                }

                lock (_fallbackLock)
                {
                    // Troca o reader de volta para o SimConnect nativo (dados reais do FSX).
                    stateSubscription?.Dispose();
                    simReader = native;
                    stateSubscription = simReader.StateStream.Subscribe(
                        new AnonymousObserver<SimState>(s => buffer!.TryWrite(s)));
                }

                Console.WriteLine("[sim-bridge] Recuperado: SimConnect nativo reconectado ao FSX; voltando ao modo live (dados reais).");
            }

            await Task.Delay(Timeout.Infinite, cts.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            // Desligamento esperado via Ctrl+C.
        }
        finally
        {
            _recoveryTimer?.Dispose();
            stateSubscription?.Dispose();
            recorder?.Dispose();
            Console.WriteLine("[sim-bridge] Encerrado graciosamente.");
        }

        return 0;
    }

    /// <summary>Buffer simples (fila) que conecta IObservable<SimState> a Func<Task<SimState>>.</summary>
    private sealed class SimStateBuffer
    {
        private readonly Queue<SimState> _queue = new();
        private readonly object _lock = new();

        public void TryWrite(SimState value)
        {
            lock (_lock)
            {
                _queue.Enqueue(value);
                // Notifica leitores esperando (se houver).
                System.Threading.Monitor.PulseAll(_lock);
            }
        }

        public async Task<SimState> ReadAsync(CancellationToken ct)
        {
            while (!ct.IsCancellationRequested)
            {
                SimState? item;
                lock (_lock)
                {
                    if (_queue.Count > 0)
                    {
                        item = _queue.Dequeue();
                    }
                    else
                    {
                        item = null;
                    }
                }

                if (item is not null)
                {
                    return item;
                }

                // Aguarda até que haja um item ou cancelamento.
                await Task.Delay(50, ct).ConfigureAwait(false);
            }

            throw new OperationCanceledException(ct);
        }
    }

    /// <summary>Implementação mínima de IObserver<T> para adaptar uma ação ao Subscribe.</summary>
    private sealed class AnonymousObserver<T> : IObserver<T>
    {
        private readonly Action<T> _onNext;
        public AnonymousObserver(Action<T> onNext) => _onNext = onNext;
        public void OnNext(T value) => _onNext(value);
        public void OnCompleted() { }
        public void OnError(Exception error) { }
    }

    private static void PrintHelp()
    {
        Console.WriteLine("sim-bridge — Ponte SimConnect ↔ WebSocket (Onda 0 / Onda 1)");
        Console.WriteLine();
        Console.WriteLine("Uso: sim-bridge.exe [opções]");
        Console.WriteLine();
        Console.WriteLine("Opções:");
        Console.WriteLine("  --rate <Hz>        Taxa de publicação de sim.state (padrão: 2).");
        Console.WriteLine("  --ws-port <porta>  Porta do WebSocket local (padrão: 9001).");
        Console.WriteLine("  --record           Ativa gravação blackbox em recordings/YYYYMMDD-HHMMSS.jsonl.");
        Console.WriteLine("  --replay <caminho> Modo replay: publica eventos de um .jsonl (sem FSX).");
        Console.WriteLine("  --mock             Reservado Onda 1 (exibe aviso apenas).");
        Console.WriteLine("  --help             Mostra esta ajuda.");
    }
}
