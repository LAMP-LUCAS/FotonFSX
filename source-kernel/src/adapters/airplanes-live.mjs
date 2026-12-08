import { normalizeReadsbFrame } from '../normalize.mjs';

export const airplanesLiveAdapter = {
  id: 'airplanes-live',
  capability: 'traffic.vectors',
  async fetchNormalize({ sourceDef, req }) {
    const lat = req.lat ?? -23.43;
    const lon = req.lon ?? -46.47;
    const nm = req.radius_nm ?? req.dist ?? 60;
    const base = sourceDef.endpoint || 'https://api.airplanes.live/v2/point/{lat}/{lon}/{nm}';
    const url = base.replace('{lat}', String(lat)).replace('{lon}', String(lon)).replace('{nm}', String(nm));
    const res = await fetch(url, { headers: { 'accept': 'application/json', 'user-agent': 'FotonFSX-source-kernel/0.1' } });
    if (!res.ok) return { ok: false, status: res.status, error: `http ${res.status}` };
    const json = await res.json();
    const data = normalizeReadsbFrame(json, sourceDef.normalize || {}, { sourceId: sourceDef.id });
    return { ok: true, data, quality: { total: data.total, count: data.count } };
  },
  async probe({ sourceDef }) {
    const base = sourceDef.endpoint || 'https://api.airplanes.live/v2/point/{lat}/{lon}/{nm}';
    const url = base.replace('{lat}', '-23.43').replace('{lon}', '-46.47').replace('{nm}', '1');
    const res = await fetch(url, { headers: { 'accept': 'application/json', 'user-agent': 'FotonFSX-source-kernel/0.1' } });
    return { ok: res.ok, status: res.status };
  }
};
