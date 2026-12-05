using System;
using System.Diagnostics;

namespace SimBridge;

/// <summary>
/// Coleta métricas de memória VAS do processo fsx.exe e consumo RAM dos serviços Plêiades
/// (próprio sim-bridge e processos auxiliares da sessão, ex.: python da companion-hud).
/// </summary>
public static class VasCollector
{
    private const long VasWarnThresholdBytes = 3_650_722_202;   // >= 3.4 GiB
    private const long VasCriticalThresholdBytes = 3_865_470_566; // >= 3.6 GiB

    /// <summary>
    /// Retorna VirtualMemorySize64 (Win32 Virtual Size) do primeiro processo "fsx",
    /// ou 0 se nenhum processo fsx estiver em execução.
    /// </summary>
    public static long GetFsxVasBytes()
    {
        try
        {
            var processes = Process.GetProcessesByName("fsx");
            if (processes.Length > 0)
            {
                return processes[0].VirtualMemorySize64;
            }
        }
        catch
        {
            // Sem permissão ou erro de acesso: trata como FSX indisponível.
        }
        return 0;
    }

    /// <summary>
    /// Soma WorkingSet64 (RAM física) do próprio processo (sim-bridge) e dos
    /// processos "python" (companion-hud http.server) em execução na máquina.
    /// Outros processos da sessão são intencionalmente omitidos (opcional).
    /// </summary>
    public static long GetServicesRamBytes()
    {
        long total = 0;

        try
        {
            total += Process.GetCurrentProcess().WorkingSet64;
        }
        catch { }

        try
        {
            foreach (var p in Process.GetProcessesByName("python"))
            {
                try
                {
                    total += p.WorkingSet64;
                }
                catch { /* processo pode ter encerrado entre a enumeração e a leitura */ }
            }
        }
        catch { }

        return total;
    }

    /// <summary>
    /// Calcula o nível de alerta a partir dos bytes de VAS do fsx.
    /// </summary>
    /// <returns>"normal", "warning" ou "critical" (conforme contrato vas.metrics.v1).</returns>
    public static string GetAlertLevel(long vasBytes)
    {
        if (vasBytes >= VasCriticalThresholdBytes)
        {
            return "critical";
        }
        if (vasBytes >= VasWarnThresholdBytes)
        {
            return "warning";
        }
        return "normal";
    }

    /// <summary>
    /// Coleta todas as métricas VAS e retorna um objeto com:
    /// { fsx_vas_bytes, services_ram_bytes, alert_level, ts_utc }.
    /// </summary>
    public static object Collect()
    {
        long fsxVas = GetFsxVasBytes();
        long servicesRam = GetServicesRamBytes();

        return new
        {
            fsx_vas_bytes = fsxVas,
            services_ram_bytes = servicesRam,
            alert_level = GetAlertLevel(fsxVas),
            ts_utc = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"),
        };
    }
}
