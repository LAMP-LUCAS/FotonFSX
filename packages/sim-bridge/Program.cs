using System;
using System.IO;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

using SimBridge.Models;

namespace SimBridge;

/// <summary>
/// sim-bridge — Onda 0.
/// Ponte SimConnect ↔ WebSocket. Em modo live lê SimVars via SimConnectClient;
/// em modo --replay usa MockSimConnectClient (dados sintéticos).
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

        // Ctrl+C → desligamento gracioso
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
                var recordPath = Path.Combine("recordings", "seed-wave0.jsonl");
                if (File.Exists(recordPath))
                {
                    File.Delete(recordPath);
                }
                recorder = new BlackboxWriter(recordPath);
                Console.WriteLine($"[sim-bridge] Gravando blackbox em {recordPath}");
            }

            // --- S2/S5: leitor de estado (SimConnect live ou Mock/replay) ---
            ISimConnectReader simReader;
            if (!string.IsNullOrEmpty(cfg.ReplayPath))
            {
                // Modo replay: usa MockSimConnectClient com dados sintéticos
                // (ReplayReader será integrado ao Publisher em iteração futura).
                simReader = new MockSimConnectClient();
                Console.WriteLine($"[sim-bridge] Modo replay: {cfg.ReplayPath} (usando MockSimConnectClient como fonte sintética).");
            }
            else
            {
#if SIMCONNECT_AVAILABLE
                simReader = new SimConnectClient();
#else
                simReader = new MockSimConnectClient();
                Console.WriteLine("[sim-bridge] AVISO: SIMCONNECT_AVAILABLE não definido; usando MockSimConnectClient (sem FSX).");
#endif
            }
            simReader.Connect();

            // --- S4: Publisher (sim.state a 2 Hz + vas.metrics a 1 Hz) ---
            // Converte o IObservable<Publisher.SimState> em Func<Task<Publisher.SimState>>.
            Func<Task<Publisher.SimState>> readSimState = async () =>
            {
                var tcs = new TaskCompletionSource<Publisher.SimState>();
                using var sub = simReader.StateStream.Subscribe(new AnonymousObserver<Models.SimState>(s =>
                {
                    var ps = new Publisher.SimState(s.Lat, s.Lon, s.AltFt, s.IasKts, s.HdgDeg, s.TsUtc);
                    tcs.TrySetResult(ps);
                }));
                // Timeout de segurança de 10 s
                using var timeout = new System.Threading.Timer(_ => tcs.TrySetCanceled(), null, 10000, Timeout.Infinite);
                return await tcs.Task;
            };
            var publisher = new Publisher(readSimState, wsServer, cfg, json => { recorder?.Append(json); });
            publisher.Start();

            Console.WriteLine($"[sim-bridge] Iniciado (rate={cfg.RateHz}Hz, ws-port={cfg.WsPort}, record={cfg.Record}, replay={cfg.ReplayPath ?? "(nenhum)"}, mock={cfg.Mock}).");
            Console.WriteLine("[sim-bridge] Pressione Ctrl+C para encerrar.");

            // Aguarda sinal de cancelamento (Ctrl+C).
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
        Console.WriteLine("sim-bridge — Ponte SimConnect ↔ WebSocket (Onda 0)");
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
