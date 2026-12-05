using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace SimBridge;

/// <summary>
/// Leitor de gravações Blackbox (.jsonl). Lê linha por linha e pode republicar
/// os eventos no barramento WebSocket respeitando os timestamps originais
/// (<c>ts_utc</c>, diferença entre consecutivos).
/// </summary>
public sealed class ReplayReader
{
    /// <summary>
    /// Lê todas as linhas não-vazias de um arquivo .jsonl.
    /// </summary>
    /// <param name="path">Caminho do arquivo .jsonl.</param>
    /// <returns>Cada linha não-vazia do arquivo, na ordem.</returns>
    public IEnumerable<string> ReadLines(string path)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            throw new ArgumentException("O caminho do arquivo não pode ser vazio.", nameof(path));
        }

        if (!File.Exists(path))
        {
            throw new FileNotFoundException("Arquivo de replay não encontrado.", path);
        }

        foreach (var linha in File.ReadLines(path))
        {
            var linhaLimpa = linha.Trim();
            if (linhaLimpa.Length > 0)
            {
                yield return linhaLimpa;
            }
        }
    }

    /// <summary>
    /// Extrai o timestamp UTC de uma linha JSON (campo <c>ts_utc</c> no envelope
    /// ou, como fallback, dentro de <c>payload</c>).
    /// </summary>
    private static DateTimeOffset? ExtrairTsUtc(string linha)
    {
        try
        {
            using var doc = JsonDocument.Parse(linha);

            string? ts = null;
            if (doc.RootElement.TryGetProperty("ts_utc", out var campoTs) && campoTs.ValueKind == JsonValueKind.String)
            {
                ts = campoTs.GetString();
            }
            else if (doc.RootElement.TryGetProperty("payload", out var payload) &&
                     payload.TryGetProperty("ts_utc", out var campoTsPayload) &&
                     campoTsPayload.ValueKind == JsonValueKind.String)
            {
                ts = campoTsPayload.GetString();
            }

            if (ts is not null &&
                DateTimeOffset.TryParse(ts, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var dto))
            {
                return dto;
            }
        }
        catch
        {
            // Linha sem timestamp parseável: ignora o atraso baseado em tempo.
        }

        return null;
    }

    /// <summary>
    /// Publica cada linha via <paramref name="publish"/>, respeitando o intervalo
    /// entre os timestamps <c>ts_utc</c> consecutivos.
    /// </summary>
    /// <param name="path">Caminho do arquivo .jsonl a ser replayado.</param>
    /// <param name="publish">Callback de envio (ex.: <see cref="WebSocketServer.Broadcast"/>).</param>
    /// <param name="ct">Token de cancelamento.</param>
    public async Task ReplayAsync(string path, Action<string> publish, CancellationToken ct = default)
    {
        if (publish is null)
        {
            throw new ArgumentNullException(nameof(publish));
        }

        var linhas = ReadLines(path).ToList();
        DateTimeOffset? anterior = null;

        foreach (var linha in linhas)
        {
            ct.ThrowIfCancellationRequested();

            var ts = ExtrairTsUtc(linha);

            if (anterior.HasValue && ts.HasValue)
            {
                var atraso = ts.Value - anterior.Value;
                if (atraso > TimeSpan.Zero)
                {
                    await Task.Delay(atraso, ct).ConfigureAwait(false);
                }
            }

            publish(linha);
            anterior = ts;
        }
    }
}
