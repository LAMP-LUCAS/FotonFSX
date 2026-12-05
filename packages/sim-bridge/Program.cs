using System;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace SimBridge;

/// <summary>
/// sim-bridge — Onda 0.
/// Esqueleto mínimo executável. SimConnectClient, WebSocketServer e Publisher
/// serão implementados pelos subagentes S2/S3/S4. Apenas pontos de conexão com comentários.
/// </summary>
internal static class Program
{
    private static int Main(string[] args)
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

        try
        {
            // --- S2: SimConnectClient (Onda 0, modo live) ---
            // Inicializa apenas se não for --replay. Aguarda/reconecta ao FSX:SE graciosamente
            // sem travar caso o simulador ainda não esteja aberto.
            // var simConnect = new SimConnectClient();
            // await simConnect.ConnectAsync(cts.Token);

            // --- S4: Publisher ---
            // Inicia o publicador de envelopes no barramento WebSocket (tópicos sim.state a 2 Hz e vas.metrics a 1 Hz).
            // var publisher = new Publisher(cfg);

            // --- S3: WebSocketServer ---
            // Inicia o servidor WebSocket em ws://localhost:{cfg.WsPort}/sim.
            // var wsServer = new WebSocketServer(cfg.WsPort);
            // await wsServer.StartAsync(cts.Token);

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
            // --- Graça no desligamento ---
            // dispose SimConnect client (se houver)
            // dispose WebSocket server (se houver)
            Console.WriteLine("[sim-bridge] Encerrado graciosamente.");
        }

        return 0;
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
