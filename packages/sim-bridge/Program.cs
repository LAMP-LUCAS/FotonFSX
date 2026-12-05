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
            ISimConnectReader simReader;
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
                native.Connect();

                // Aguarda até 3s para ver se a conexão live foi estabelecida.
                bool connected = false;
                for (int i = 0; i < 30; i++)
                {
                    if (native.IsConnected)
                    {
                        connected = true;
                        break;
                    }
                    await Task.Delay(100, cts.Token).ConfigureAwait(false);
                }

                if (connected)
                {
                    simReader = native;
                    Console.WriteLine("[sim-bridge] Modo live: SimConnect nativo conectado ao FSX.");
                }
                else
                {
                    // FSX fechado: fallback para MockSimConnectClient (dados sintéticos).
                    Console.WriteLine("[sim-bridge] AVISO: FSX não disponível via SimConnect nativo. Usando MockSimConnectClient (dados sintéticos).");
                    var mock = new MockSimConnectClient();
                    mock.Connect();
                    simReader = mock;
                }
            }

            // --- S4: Publisher (sim.state a 2 Hz + vas.metrics a 1 Hz) ---
            // Converte o IObservable<SimState> em Func<Task<SimState>> com buffer.
            var buffer = new SimStateBuffer();
            using var sub = simReader.StateStream.Subscribe(new AnonymousObserver<SimState>(s => buffer.TryWrite(s)));

            Func<Task<Publisher.SimState>> readSimState = async () =>
            {
                var ms = await buffer.ReadAsync(cts.Token).ConfigureAwait(false);
                return new Publisher.SimState(ms.Lat, ms.Lon, ms.AltFt, ms.IasKts, ms.HdgDeg, ms.TsUtc);
            };

            var publisher = new Publisher(readSimState, wsServer, cfg, json => { recorder?.Append(json); });
            publisher.Start();

            Console.WriteLine($"[sim-bridge] Iniciado (rate={cfg.RateHz}Hz, ws-port={cfg.WsPort}, record={cfg.Record}, replay={cfg.ReplayPath ?? "(nenhum)"}, mock={cfg.Mock}).");
            Console.WriteLine("[sim-bridge] Pressione Ctrl+C para encerrar.");

            await Task.Delay(Timeout.Infinite, cts.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            // Desligamento esperado via Ctrl+C.
        }
        finally
        {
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
