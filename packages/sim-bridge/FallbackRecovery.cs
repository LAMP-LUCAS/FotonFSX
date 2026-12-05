using System;

namespace SimBridge;

/// <summary>
/// Máquina de recuperação do fallback Mock de volta ao modo live.
///
/// Testável sem FSX: em vez de depender de SimConnect P/Invoke, recebe um delegate
/// <c>tryReconnect</c> que representa a tentativa de SimConnect_Open (hr == 0 → true)
/// e um callback <c>onRecovered</c> disparado exatamente uma vez quando a reconexão succeede.
///
/// Contrato verificado por testes:
///  - enquanto tryReconnect retorna false, a máquina continua ATIVA e não coordena troca;
///  - quando retorna true, desativa e dispara onRecovered uma única vez;
///  - ticks posteriores não disparam novamente (idle);
///  - Cancel() interrompe sem disparar.
/// </summary>
public sealed class FallbackRecovery
{
    private readonly Func<bool> _tryReconnect;
    private readonly Action _onRecovered;
    private readonly object _lock = new();
    private bool _active;

    public FallbackRecovery(Func<bool> tryReconnect, Action onRecovered)
    {
        _tryReconnect = tryReconnect ?? throw new ArgumentNullException(nameof(tryReconnect));
        _onRecovered = onRecovered ?? throw new ArgumentNullException(nameof(onRecovered));
    }

    /// <summary>True enquanto ainda estamos em fallback e tentando reconectar.</summary>
    public bool IsActive
    {
        get { lock (_lock) { return _active; } }
    }

    /// <summary>Arm a máquina (chamado quando o fallback Mock é instalado).</summary>
    public void Begin()
    {
        lock (_lock) { _active = true; }
    }

    /// <summary>Cancela sem disparar onRecovered (desligamento do processo).</summary>
    public void Cancel()
    {
        lock (_lock) { _active = false; }
    }

    /// <summary>
    /// Um tick do timer de recovery. Retorna true se a recuperação ocorreu neste tick.
    /// </summary>
    public bool Tick()
    {
        lock (_lock)
        {
            if (!_active)
            {
                return false;
            }

            // FSX ainda não reabriu: mantém fallback Mock, tenta de novo no próximo tick.
            if (!_tryReconnect())
            {
                return false;
            }

            _active = false;
        }

        // Callback fora do lock: evita reentrância/deadlock na troca de subscription.
        _onRecovered();
        return true;
    }
}
