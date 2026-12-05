namespace SimBridge.Models;

/// <summary>
/// Estado primário de voo extraído via SimConnect, conforme o contrato
/// <c>contracts/sim.state.v1.json</c> (tópico <c>sim.state</c>).
/// </summary>
/// <param name="Lat">Latitude da aeronave em graus decimais (WGS84).</param>
/// <param name="Lon">Longitude da aeronave em graus decimais (WGS84).</param>
/// <param name="AltFt">Altitude indicada/MSL em pés.</param>
/// <param name="IasKts">Velocidade indicada no ar (Indicated Airspeed) em nós.</param>
/// <param name="HdgDeg">Proa da aeronave em graus (0 a 360).</param>
/// <param name="TsUtc">Timestamp UTC da amostra coletada no simulador (base para cálculo de latência A02).</param>
public record SimState(double Lat, double Lon, double AltFt, double IasKts, double HdgDeg, DateTime TsUtc);
