export const sdrOnlineAdapter = {
  id: 'sdr-online-catalog',
  capability: 'sdr.audio',
  async fetchNormalize() {
    // Catálogo online (sem hardware local). Fontes públicas/legais de streaming.
    const streams = [
      { id: 'liveatc-sbgr-twr', name: 'SBGR Tower (LiveATC)', airport: 'SBGR', type: 'online-stream', url: 'https://www.liveatc.net/search/?icao=SBGR', note: 'catálogo online; reprodução depende de fonte externa' },
      { id: 'liveatc-sbsp-twr', name: 'SBSP Tower (LiveATC)', airport: 'SBSP', type: 'online-stream', url: 'https://www.liveatc.net/search/?icao=SBSP', note: 'catálogo online; reprodução depende de fonte externa' },
      { id: 'kiwisdr-map', name: 'KiwiSDR Network (mapa)', airport: null, type: 'online-directory', url: 'http://rx.linkfanel.net/', note: 'diretório online SDR (sem hardware local)' },
      { id: 'openwebrx-map', name: 'OpenWebRX receivers', airport: null, type: 'online-directory', url: 'https://www.receiverbook.de/', note: 'diretório online SDR (sem hardware local)' },
    ];
    return { ok: true, data: { count: streams.length, streams, source: 'online-catalog' }, quality: { count: streams.length } };
  },
  async probe() {
    return { ok: true, status: 200, note: 'static online catalog' };
  }
};
