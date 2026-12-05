using System;
using System.IO;
using System.Text;

namespace SimBridge;

/// <summary>
/// Gravador de blackbox (.jsonl). Anexa cada envelope publicado como uma linha JSON
/// no arquivo de destino (ex.: recordings/YYYYMMDD-HHMMSS.jsonl).
/// </summary>
public sealed class BlackboxWriter : IDisposable
{
    private readonly StreamWriter _writer;
    private readonly object _lock = new();
    private bool _disposed;

    /// <summary>
    /// Cria o diretório de destino (se necessário) e abre o arquivo para acréscimo.
    /// </summary>
    /// <param name="filePath">Caminho do arquivo .jsonl de destino.</param>
    public BlackboxWriter(string filePath)
    {
        if (string.IsNullOrWhiteSpace(filePath))
        {
            throw new ArgumentException("O caminho do arquivo de gravação não pode ser vazio.", nameof(filePath));
        }

        var directory = Path.GetDirectoryName(filePath);
        if (!string.IsNullOrEmpty(directory))
        {
            Directory.CreateDirectory(directory);
        }

        _writer = new StreamWriter(
            new FileStream(filePath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite),
            Encoding.UTF8)
        {
            AutoFlush = true // cada linha é persistida imediatamente (blackbox à prova de falha)
        };
    }

    /// <summary>
    /// Anexa uma linha JSON ao arquivo, seguida de quebra de linha.
    /// </summary>
    /// <param name="jsonLine">Linha JSON completa (sem quebra de linha).</param>
    public void Append(string jsonLine)
    {
        if (string.IsNullOrWhiteSpace(jsonLine))
        {
            throw new ArgumentException("A linha JSON não pode ser vazia.", nameof(jsonLine));
        }

        ObjectDisposedException.ThrowIf(_disposed, this);

        lock (_lock)
        {
            _writer.WriteLine(jsonLine);
        }
    }

    /// <summary>
    /// Fecha o arquivo de gravação.
    /// </summary>
    public void Dispose()
    {
        if (_disposed)
        {
            return;
        }

        _disposed = true;
        _writer.Dispose();
    }
}
