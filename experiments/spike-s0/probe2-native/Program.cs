using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

#nullable disable

namespace Probe2Native;

internal static class Program
{
    // --- Constantes transcritas de SimConnect.h (FSX SDK) ---
    private const uint SIMCONNECT_UNUSED = 0xFFFFFFFFu;
    private const uint SIMCONNECT_OBJECT_ID_USER = 0u;

    // SIMCONNECT_RECV_ID
    private const uint SIMCONNECT_RECV_ID_NULL = 0;
    private const uint SIMCONNECT_RECV_ID_EXCEPTION = 1;
    private const uint SIMCONNECT_RECV_ID_OPEN = 2;
    private const uint SIMCONNECT_RECV_ID_QUIT = 3;
    private const uint SIMCONNECT_RECV_ID_SIMOBJECT_DATA = 8;

    // SIMCONNECT_DATATYPE
    private const uint SIMCONNECT_DATATYPE_INVALID = 0;
    private const uint SIMCONNECT_DATATYPE_INT32 = 1;
    private const uint SIMCONNECT_DATATYPE_INT64 = 2;
    private const uint SIMCONNECT_DATATYPE_FLOAT32 = 3;
    private const uint SIMCONNECT_DATATYPE_FLOAT64 = 4;

    // SIMCONNECT_PERIOD
    private const uint SIMCONNECT_PERIOD_NEVER = 0;
    private const uint SIMCONNECT_PERIOD_ONCE = 1;
    private const uint SIMCONNECT_PERIOD_VISUAL_FRAME = 2;
    private const uint SIMCONNECT_PERIOD_SIM_FRAME = 3;
    private const uint SIMCONNECT_PERIOD_SECOND = 4;

    // Caminho da DLL nativa descoberto no WinSxS (assembly side-by-side registrado)
    private static readonly string SimConnectDllSource =
        @"C:\Windows\WinSxS\Fusion\x86_microsoft.flightsimulator.simconnect_67c7c14424d61b5b_none_7a98ffdea9fe1e16\10.0\10.0.61259.0\SimConnect.dll";

    private static string? _loadedDllPath;

    // --- P/Invoke (assinaturas conferidas no SimConnect.h; calling convention StdCall, CharSet Ansi) ---
    [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    private static extern int SimConnect_Open(out IntPtr phSimConnect, string szName, IntPtr hWnd, uint UserEventWin32, IntPtr hEventHandle, uint ConfigIndex);

    [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    private static extern int SimConnect_AddToDataDefinition(IntPtr hSimConnect, uint DefineID, string DatumName, string UnitsName, uint DatumType, float fEpsilon, uint DatumID);

    [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int SimConnect_RequestDataOnSimObject(IntPtr hSimConnect, uint RequestID, uint DefineID, uint ObjectID, uint Period, uint Flags, uint origin, uint interval, uint limit);

    [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int SimConnect_GetNextDispatch(IntPtr hSimConnect, out IntPtr ppData, out uint pcbData);

    [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int SimConnect_Close(IntPtr hSimConnect);

    private static void Main()
    {
        // Copia a DLL nativa do WinSxS para o diretorio de output (ao lado do EXE) para que o DllImport a encontre.
        var outputDir = AppContext.BaseDirectory;
        var outputDll = Path.Combine(outputDir, "SimConnect.dll");
        if (File.Exists(SimConnectDllSource))
        {
            File.Copy(SimConnectDllSource, outputDll, overwrite: true);
            _loadedDllPath = SimConnectDllSource;
        }

        Console.WriteLine($"[probe2] DLL nativa origem: {_loadedDllPath ?? "<NAO ENCONTRADA>"}");
        Console.WriteLine($"[probe2] DLL nativa copiada para: {outputDll}");
        if (string.IsNullOrEmpty(_loadedDllPath))
        {
            Console.WriteLine("[probe2] PARANDO: nenhuma SimConnect.dll nativa encontrada no WinSxS.");
            return;
        }

        // 1. SimConnect_Open
        int hrOpen = SimConnect_Open(out IntPtr h, "FotonProbe", IntPtr.Zero, 0, IntPtr.Zero, 0);
        Console.WriteLine($"[probe2] SimConnect_Open hr=0x{hrOpen:X8} ({hrOpen})");
        if (hrOpen != 0)
        {
            Console.WriteLine("[probe2] PARANDO: Open falhou.");
            return;
        }

        try
        {
            // 2. AddToDataDefinition para as 5 vars, nesta ordem, nomes COM ESPACO.
            var defs = new (string DatumName, string UnitsName)[]
            {
                ("PLANE LATITUDE", "degrees"),
                ("PLANE LONGITUDE", "degrees"),
                ("PLANE ALTITUDE", "feet"),
                ("AIRSPEED INDICATED", "knots"),
                ("PLANE HEADING DEGREES TRUE", "degrees"),
            };

            foreach (var (datumName, unitsName) in defs)
            {
                int hr = SimConnect_AddToDataDefinition(h, 0, datumName, unitsName, SIMCONNECT_DATATYPE_FLOAT64, 0.0f, SIMCONNECT_UNUSED);
                Console.WriteLine($"[probe2] AddToDataDefinition '{datumName}' [{unitsName}] hr=0x{hr:X8} ({hr})");
            }

            // 3. RequestDataOnSimObject (1 Hz)
            int hrReq = SimConnect_RequestDataOnSimObject(h, 0, 0, SIMCONNECT_OBJECT_ID_USER, SIMCONNECT_PERIOD_SECOND, 0, 0, 0, 0);
            Console.WriteLine($"[probe2] RequestDataOnSimObject hr=0x{hrReq:X8} ({hrReq})");

            // 4. Loop ~30 s: GetNextDispatch
            var start = DateTime.UtcNow;
            int samples = 0;
            while ((DateTime.UtcNow - start).TotalSeconds < 30)
            {
                int hr = SimConnect_GetNextDispatch(h, out IntPtr ppData, out uint pcbData);
                if (hr != 0 || ppData == IntPtr.Zero)
                {
                    Thread.Sleep(50);
                    continue;
                }

                uint dwID = (uint)Marshal.ReadInt32(ppData, 8);

                if (dwID == SIMCONNECT_RECV_ID_SIMOBJECT_DATA)
                {
                    // dwData offset = 40 (3 campos base + 7 campos x 4 bytes)
                    long latRaw = Marshal.ReadInt64(ppData, 40);
                    long lonRaw = Marshal.ReadInt64(ppData, 48);
                    long altRaw = Marshal.ReadInt64(ppData, 56);
                    long iasRaw = Marshal.ReadInt64(ppData, 64);
                    long hdgRaw = Marshal.ReadInt64(ppData, 72);

                    double lat = BitConverter.Int64BitsToDouble(latRaw);
                    double lon = BitConverter.Int64BitsToDouble(lonRaw);
                    double alt = BitConverter.Int64BitsToDouble(altRaw);
                    double ias = BitConverter.Int64BitsToDouble(iasRaw);
                    double hdg = BitConverter.Int64BitsToDouble(hdgRaw);

                    bool finite = double.IsFinite(lat) && double.IsFinite(lon) && double.IsFinite(alt) && double.IsFinite(ias) && double.IsFinite(hdg);
                    Console.WriteLine($"{DateTime.UtcNow:O} lat={lat:F6} lon={lon:F6} alt={alt:F1} ias={ias:F1} hdg={hdg:F1} finite={finite}");
                    samples++;
                }
                else if (dwID == SIMCONNECT_RECV_ID_EXCEPTION)
                {
                    uint dwException = (uint)Marshal.ReadInt32(ppData, 12);
                    Console.WriteLine($"[probe2] EXCEPTION dwException=0x{dwException:X8} ({dwException})");
                }
                else if (dwID == SIMCONNECT_RECV_ID_QUIT)
                {
                    Console.WriteLine("[probe2] QUIT recebido, encerrando.");
                    break;
                }
                else if (dwID == SIMCONNECT_RECV_ID_OPEN)
                {
                    Console.WriteLine("[probe2] OPEN recebido.");
                }

                Thread.Sleep(50);
            }

            Console.WriteLine($"[probe2] amostras coletadas: {samples}");
        }
        finally
        {
            int hrClose = SimConnect_Close(h);
            Console.WriteLine($"[probe2] SimConnect_Close hr=0x{hrClose:X8} ({hrClose})");
        }
    }
}
