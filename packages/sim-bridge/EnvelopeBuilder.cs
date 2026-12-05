using System;
using System.Text.Json;
using System.Threading;

namespace SimBridge;

/// <summary>
/// Constrói e serializa envelopes de evento na versão 1.0 do contrato
/// contracts/event.envelope.v1.json para publicação no barramento WebSocket.
/// </summary>
public static class EnvelopeBuilder
{
    private static int _seq;

    /// <summary>
    /// Último sequencial atribuído (útil para logs do publisher).
    /// Contador monotônico por sessão, seguro para múltiplas threads.
    /// </summary>
    public static int LastSeq => _seq;

    /// <summary>
    /// Monta e serializa um envelope de evento.
    /// </summary>
    /// <param name="topic">Tópico do evento (ex.: "sim.state").</param>
    /// <param name="source">Origem do evento (ex.: "sim-bridge").</param>
    /// <param name="payload">Objeto de dados específico do tópico.</param>
    /// <returns>JSON do envelope pronto para ser enviado pelo WebSocket.</returns>
    public static string BuildEnvelope(string topic, string source, object payload)
    {
        var envelope = new
        {
            version = "1.0",
            topic,
            source,
            seq = Interlocked.Increment(ref _seq),
            ts_utc = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"),
            payload
        };

        return JsonSerializer.Serialize(envelope);
    }
}
