using System;
using Microsoft.FlightSimulator.SimConnect;

try
{
    // 4o parametro (hEvent) e' EventWaitHandle -> null. hWnd=IntPtr.Zero, ConfigIndex=0.
    var sc = new SimConnect("Probe1", IntPtr.Zero, 0, null, 0);
    Console.WriteLine("[probe1] CARREGOU e CONSTRUIU com sucesso.");
    sc.Dispose();
}
catch (Exception ex)
{
    Console.WriteLine($"[probe1] FALHA: {ex.GetType().FullName}: {ex.Message}");
    Console.WriteLine(ex.StackTrace);
}
