using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using Xunit;

namespace SimBridge.Tests;

/// <summary>
/// Testes do <see cref="ReplayReader"/> (leitura e replay de gravações Blackbox .jsonl).
/// Não depende de SimConnect, WebSocket nem de FSX estar aberto.
/// </summary>
public class ReplayReaderTests
{
    /// <summary>
    /// Localiza recordings/seed-wave0.jsonl a partir da raiz do repositório,
    /// subindo diretórios a partir do local de execução dos testes.
    /// </summary>
    private static string SeedPath()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            var candidato = Path.Combine(dir.FullName, "recordings", "seed-wave0.jsonl");
            if (File.Exists(candidato))
            {
                return candidato;
            }

            dir = dir.Parent;
        }

        return Path.Combine(Directory.GetCurrentDirectory(), "recordings", "seed-wave0.jsonl");
    }

    /// <summary>
    /// T0: ler seed-wave0.jsonl retorna pelo menos 2 linhas, cada uma parseável como JSON.
    /// </summary>
    [Fact]
    public void T0_ReadLinesRetornaDuasLinhasValidas()
    {
        // Arrange
        var reader = new ReplayReader();
        var path = SeedPath();

        // Act
        var linhas = reader.ReadLines(path).ToList();

        // Assert
        Assert.False(string.IsNullOrEmpty(path), "seed-wave0.jsonl não foi localizado.");
        Assert.True(linhas.Count >= 2, $"Esperado pelo menos 2 linhas, encontrado {linhas.Count}.");

        foreach (var linha in linhas)
        {
            Assert.False(string.IsNullOrWhiteSpace(linha));

            using var doc = JsonDocument.Parse(linha); // lança JsonException se não for JSON válido
            Assert.Equal(JsonValueKind.Object, doc.RootElement.ValueKind);
            Assert.True(doc.RootElement.TryGetProperty("topic", out _));
            Assert.True(doc.RootElement.TryGetProperty("ts_utc", out _));
            Assert.True(doc.RootElement.TryGetProperty("payload", out _));
        }
    }

    /// <summary>
    /// T1: a primeira linha tem tópico sim.state e existe pelo menos uma linha vas.metrics.
    /// </summary>
    [Fact]
    public void T1_LinhasTemTopicosEsperados()
    {
        // Arrange
        var reader = new ReplayReader();
        var linhas = reader.ReadLines(SeedPath()).ToList();

        // Act + Assert
        Assert.True(linhas.Count >= 2, $"Esperado pelo menos 2 linhas, encontrado {linhas.Count}.");
        Assert.Equal("sim.state", JsonDocument.Parse(linhas[0]).RootElement.GetProperty("topic").GetString());
        Assert.True(linhas.Any(l => JsonDocument.Parse(l).RootElement.GetProperty("topic").GetString() == "vas.metrics"));
    }

    /// <summary>
    /// T2: linhas em branco são ignoradas pelo ReadLines.
    /// </summary>
    [Fact]
    public void T2_LinhasEmBrancoSaoIgnoradas()
    {
        // Arrange
        var caminhoTemporario = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N") + ".jsonl");
        try
        {
            File.WriteAllText(caminhoTemporario, "{\"a\":1}\n\n{\"b\":2}\n   \n{\"c\":3}");

            // Act
            var linhas = new ReplayReader().ReadLines(caminhoTemporario).ToList();

            // Assert
            Assert.Equal(3, linhas.Count);
            Assert.Equal("{\"a\":1}", linhas[0]);
            Assert.Equal("{\"b\":2}", linhas[1]);
            Assert.Equal("{\"c\":3}", linhas[2]);
        }
        finally
        {
            try { File.Delete(caminhoTemporario); } catch { }
        }
    }
}
