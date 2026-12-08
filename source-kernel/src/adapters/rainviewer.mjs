export const rainviewerAdapter = {
  id: 'rainviewer',
  capability: 'radar.precip',
  async fetchNormalize() {
    const url = 'https://api.rainviewer.com/public/weather-maps.json';
    const res = await fetch(url, { headers: { 'accept': 'application/json', 'user-agent': 'FotonFSX-source-kernel/0.1' } });
    if (!res.ok) return { ok: false, status: res.status, error: `http ${res.status}` };
    const json = await res.json();
    const past = Array.isArray(json?.radar?.past) ? json.radar.past : [];
    const nowcast = Array.isArray(json?.radar?.nowcast) ? json.radar.nowcast : [];
    const last = past.length ? past[past.length - 1] : null;
    return {
      ok: true,
      data: {
        generated: json?.generated ?? null,
        host: json?.host ?? 'https://tilecache.rainviewer.com',
        past_count: past.length,
        nowcast_count: nowcast.length,
        last_time: last?.time ?? null,
        last_path: last?.path ?? null,
        tile_template: last?.path ? `${json?.host || 'https://tilecache.rainviewer.com'}${last.path}/256/{z}/{x}/{y}/2/1_1.png` : null,
      },
      quality: { past_count: past.length, nowcast_count: nowcast.length }
    };
  },
  async probe() {
    const res = await fetch('https://api.rainviewer.com/public/weather-maps.json', { headers: { 'accept': 'application/json' } });
    return { ok: res.ok, status: res.status };
  }
};
