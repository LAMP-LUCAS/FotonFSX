import { normalizeReadsbFrame } from '../normalize.mjs';

export const adsbfiAdapter = {
  id: 'adsbfi',
  capability: 'traffic.vectors',
  async fetchNormalize({ sourceDef, req }) {
    const lat = req.lat ?? -23.43;
    const lon = req.lon ?? -46.47;
    const nm = req.radius_nm ?? req.dist ?? 60;
    const url = (sourceDef.endpoint || 'https://opendata.adsb.fi/api/v2/lat/{lat}/lon/{lon}/dist/{nm}')
      .replace('{lat}', String(lat)).replace('{lon}', String(lon)).replace('{nm}', String(nm));
    const res = await fetch(url, { headers: { 'accept': 'application/json', 'user-agent': 'FotonFSX-source-kernel/0.1' } });
    if (!res.ok) return { ok: false, status: res.status, error: `http ${res.status}` };
    const json = await res.json();
    const normalizer = sourceDef.normalize || {};
    const data = normalizeReadsbFrame(json, normalizer, { sourceId: sourceDef.id });
    return { ok: true, data, quality: { total: data.total, count: data.count } };
  },
  async probe({ sourceDef }) {
    const lat = -23.43, lon = -46.47, nm = 1;
    const url = (sourceDef.endpoint || '').replace('{lat}', String(lat)).replace('{lon}', String(lon)).replace('{nm}', String(nm));
    const res = await fetch(url, { headers: { 'accept': 'application/json', 'user-agent': 'FotonFSX-source-kernel/0.1' } });
    return { ok: res.ok, status: res.status };
  }
};
