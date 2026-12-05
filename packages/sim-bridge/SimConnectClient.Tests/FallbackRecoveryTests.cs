using System;
using Xunit;

namespace SimBridge.Tests;

/// <summary>
/// Testes da máquina FallbackRecovery (Mock → live) sem depender de SimConnect/FSX.
/// O delegate tryReconnect simula SimConnect_Open: false = FSX fechado, true = hr=0.
/// </summary>
public class FallbackRecoveryTests
{
    [Fact]
    public void T0_EnquantoFsxFechadoContinuaAtivaESemRecuperar()
    {
        int tentativas = 0;
        int recuperacoes = 0;
        var recovery = new FallbackRecovery(
            () => { tentativas++; return false; }, // FSX fechado
            () => recuperacoes++);

        recovery.Begin();

        Assert.True(recovery.IsActive);
        Assert.False(recovery.Tick());
        Assert.False(recovery.Tick());
        Assert.False(recovery.Tick());

        Assert.Equal(3, tentativas);       // tenta de novo a cada tick
        Assert.Equal(0, recuperacoes);     // não troca o leitor enquanto FSX fechado
        Assert.True(recovery.IsActive);
    }

    [Fact]
    public void T1_QuandoFsxReabreRecuperaUmaUnicaVez()
    {
        int tentativas = 0;
        int recuperacoes = 0;
        var recovery = new FallbackRecovery(
            () => { tentativas++; return tentativas >= 3; }, // FSX reabre na 3ª tentativa
            () => recuperacoes++);

        recovery.Begin();

        Assert.False(recovery.Tick()); // 1ª: fechado
        Assert.False(recovery.Tick()); // 2ª: fechado
        Assert.True(recovery.Tick());  // 3ª: hr=0 → recupera

        Assert.Equal(3, tentativas);
        Assert.Equal(1, recuperacoes);
        Assert.False(recovery.IsActive); // máquina desarmada após sucesso
    }

    [Fact]
    public void T2_TicksPosterioresNaoDisparamNovamente()
    {
        int recuperacoes = 0;
        var recovery = new FallbackRecovery(() => true, () => recuperacoes++);

        recovery.Begin();

        Assert.True(recovery.Tick());
        Assert.False(recovery.Tick());
        Assert.False(recovery.Tick());

        Assert.Equal(1, recuperacoes); // exatamente uma troca de leitor
    }

    [Fact]
    public void T3_SemBeginNaoTentaNemRecupera()
    {
        int tentativas = 0;
        int recuperacoes = 0;
        var recovery = new FallbackRecovery(
            () => { tentativas++; return true; },
            () => recuperacoes++);

        Assert.False(recovery.Tick());
        Assert.Equal(0, tentativas);
        Assert.Equal(0, recuperacoes);
    }

    [Fact]
    public void T4_CancelInterrompeSemRecuperar()
    {
        int tentativas = 0;
        int recuperacoes = 0;
        var recovery = new FallbackRecovery(
            () => { tentativas++; return true; },
            () => recuperacoes++);

        recovery.Begin();
        recovery.Cancel();

        Assert.False(recovery.Tick());
        Assert.False(recovery.IsActive);
        Assert.Equal(0, tentativas);
        Assert.Equal(0, recuperacoes);
    }
}
