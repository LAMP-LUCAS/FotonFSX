/**
 * Open-Meteo current weather adapter (fallback, no key).
 * Contract: fetchNormalize({sourceDef, req, registry}) -> {ok,data,quality}
 */
export const openmeteoAdapter = {
  id: 'openmeteo-current',
  capability: 'wx.observation',
  async fetchNormalize({ req }) {
    const la = Number.isFinite(req?.lat) ? req.lat : -23.43;
    const lo = Number.isFinite(req?.lon) ? req.lon : -46.47;
    const icao = req?.icao || null;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(la)}&longitude=${encodeURIComponent(lo)}&current=temperature_2m,relative_humidity_2m,dew_point_2m,weather_code,wind_speed_10m,wind_direction_10m,pressure_msl,visibility&wind_speed_unit=kn`;
    const res = await fetch(url, { headers: { 'accept': 'application/json', 'user-agent': 'FotonFSX-source-kernel/0.1' } });
    if (!res.ok) return { ok: false, status: res.status, error: `http ${res.status}` };
    const json = await res.json();
    const c = json?.current || {};
    const obs = c.time ? new Date(c.time + 'Z').toISOString() : new Date().toISOString();
    const visSm = Number.isFinite(c.visibility) ? +(c.visibility / 1609.344).toFixed(2) : null;
    const item = {
      icao,
      obs_time: obs,
      raw: null,
      temp_c: Number.isFinite(c.temperature_2m) ? c.temperature_2m : null,
      dew_c: Number.isFinite(c.dew_point_2m) ? c.dew_point_2m : null,
      wind_dir: Number.isFinite(c.wind_direction_10m) ? c.wind_direction_10m : null,
      wind_kt: Number.isFinite(c.wind_speed_10m) ? c.wind_speed_10m : null,
      vis_sm: visSm,
      qnh_hpa: Number.isFinite(c.pressure_msl) ? c.pressure_msl : null,
      cat: null,
      _source: 'openmeteo-current',
    };
    return { ok: true, data: { count: 1, items: [item] }, quality: { count: 1 } };
  },
  async probe() {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=-23.43&longitude=-46.47&current=temperature_2m';
    const res = await fetch(url, { headers: { 'accept': 'application/json' } });
    return { ok: res.ok, status: res.status };
  }
};
