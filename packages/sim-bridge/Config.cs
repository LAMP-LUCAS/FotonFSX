using System;

namespace SimBridge;

/// <summary>
/// Configuração de linha de comando do sim-bridge (Onda 0).
/// </summary>
public sealed record Config
{
    public int RateHz { get; init; } = 2;
    public int WsPort { get; init; } = 9001;
    public bool Record { get; init; } = false;
    public string? ReplayPath { get; init; } = null;
    public bool Mock { get; init; } = false;
    public bool Help { get; init; } = false;

    /// <summary>
    /// Faz parsing simples dos argumentos de CLI.
    /// Formato aceito: --nome valor  ou  --nome (para flags booleanas).
    /// </summary>
    public static Config FromArgs(string[] args)
    {
        var cfg = new Config();

        for (int i = 0; i < args.Length; i++)
        {
            var arg = args[i];

            switch (arg)
            {
                case "--rate":
                    cfg = cfg with { RateHz = ParseInt(args, ++i, nameof(--rate)) };
                    break;
                case "--ws-port":
                    cfg = cfg with { WsPort = ParseInt(args, ++i, nameof(--ws-port)) };
                    break;
                case "--record":
                    cfg = cfg with { Record = true };
                    break;
                case "--replay":
                    cfg = cfg with { ReplayPath = args[++i] };
                    break;
                case "--mock":
                    cfg = cfg with { Mock = true };
                    break;
                case "--help":
                case "-h":
                case "/?":
                    cfg = cfg with { Help = true };
                    break;
                default:
                    throw new ArgumentException($"Argumento desconhecido: {arg}");
            }
        }

        return cfg;
    }

    private static int ParseInt(string[] args, int index, string flag)
    {
        if (index < 0 || index >= args.Length)
        {
            throw new ArgumentException($"Faltou o valor inteiro para a flag {flag}.");
        }

        if (!int.TryParse(args[index], out var value))
        {
            throw new ArgumentException($"Valor inválido para {flag}: '{args[index]}' (esperado inteiro).");
        }

        return value;
    }
}
