import { normalizeAwcMetarArray } from '../normalize.mjs';

export const awcMetarAdapter = {
  id: 'awc-metar',
  capability: 'wx.observation',
  async fetchNormalize({ sourceDef, req }) {
    const icaos = (req.icaos || req.icao || 'SBGR').toString();
    const base = sourceDef.endpoint || 'https://aviationweather.gov/api/data/metar';
    const url = base.includes('{icaos}')
      ? base.replace('{icaos}', encodeURIComponent(icaos))
      : `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(icaos)}&format=json&taf=false&hours=1.5`;
    const res = await fetch(url, { headers: { 'accept': 'application/json', 'user-agent': 'FotonFSX-source-kernel/0.1' } });
    if (!res.ok) return { ok: false, status: res.status, error: `http ${res.status}` };
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { return { ok: false, status: res.status, error: 'invalid-json', raw: text.slice(0,200) }; }
    const data = normalizeAwcMetarArray(json, { sourceId: sourceDef.id });
    return { ok: true, data: { count: data.length, items: data, raw_count: Array.isArray(json) ? json.length : 0 }, quality: { count: data.length } };
  },
  async probe({ sourceDef }) {
    const url = 'https://aviationweather.gov/api/data/metar?ids=SBGR&format=json&taf=false&hours=1.5';
    const res = await fetch(url, { headers: { 'accept': 'application/json', 'user-agent': 'FotonFSX-source-kernel/0.1' } });
    return { ok: res.ok, status: res.status };
  }
};
