/* sources-catalog.js - espelho frontend do source-kernel/registry/sources.yaml.
 * Gerado a partir do registry (version 1, generated 2026-12-07). Nenhum dado de
 * runtime e nenhum segredo sao fabricados aqui: o catalogo so declara fontes,
 * contratos e campos de configuracao. O runtime publica source.type.v1 /
 * source.instance.v1 e o HUD mescla essas declaracoes por source_id.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FOTON_SOURCES_CATALOG = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var META = {
    version: 1,
    generated: '2026-12-07',
    registry: 'source-kernel/registry/sources.yaml',
    registry_version: 1,
    topic: 'source.type.v1',
    instance_topic: 'source.instance.v1',
    mirror: true,
    note: 'Espelho declarativo; estados reais vem de sources.health.v1 / quota.event.v1 / source.probe.v1.'
  };

  var CONTRACTS = {
    'traffic.vectors': 'traffic.state.v1',
    'wx.observation': 'weather.state.v1',
    'wx.winds_aloft': 'weather.state.v1',
    'radar.precip': 'imagery.layer.v1',
    'fires.hotspots': 'fires.state.v1',
    'imagery.truecolor': 'imagery.layer.v1',
    'terrain.elevation': 'terrain.tile.v1',
    'space.tle': 'space.state.v1',
    'airquality': 'airquality.state.v1',
    'satellite.catalog': 'catalog.scene.v1'
  };

  /* f(chave, rotulo, tipo, grupo, unidade, ajuda, default, extras) */
  function f(k, l, t, g, u, h, d, x) {
    return Object.assign({ key: k, label: l, type: t || 'string', group: g || 'request', unit: u || '', hint: h || '', defaultValue: d }, x || {});
  }
  function pr(date, status, result) { return { date: date || '', status: status || '', result: result || '' }; }

  var TRAFFIC = [
    f('radius_nm', 'Raio de busca', 'number', 'request', 'NM', 'Area quadrada/raio em torno da propria aeronave.', 60, { min: 1, max: 250 }),
    f('poll_s', 'Intervalo de consulta', 'number', 'budget', 's', 'Periodo entre requisicoes; respeita a cota do provedor.', 10, { min: 1, max: 600 }),
    f('timeout_s', 'Timeout da requisicao', 'number', 'budget', 's', 'Aborta a requisicao apos esse tempo.', 10, { min: 1, max: 60 }),
    f('max_requests_h', 'Teto de requisicoes', 'number', 'budget', 'req/h', 'Limite local de governanca (nao altera a cota remota).', 240, { min: 1, max: 10000 }),
    f('max_aircraft', 'Maximo de aeronaves', 'number', 'payload', 'contatos', 'Recorta a lista exibida, sem inventar dados.', 200, { min: 1, max: 2000 }),
    f('callsign_filter', 'Filtro de callsign', 'string', 'filtro', 'texto', 'Contem: filtra por prefixo/substringa.', ''),
    f('on_ground', 'Aeronaves em solo', 'string', 'filtro', 'all/only/exclude', 'all = todas; only = so em solo; exclude = remove solo.', 'all'),
    f('fields', 'Campos do payload', 'string', 'payload', 'csv', 'Campos normalizados preservados pelo adaptador.', 'hex,callsign,lat,lon,alt_ft,gs_kt,track_deg,vs_fpm,age_s'),
    f('stale_after_s', 'Idade maxima aceita', 'number', 'qualidade', 's', 'Acima disso o dado e marcado como stale (nao e descartado).', 60, { min: 5, max: 3600 })
  ];
  var WX = [
    f('station', 'Estacao ICAO', 'string', 'request', 'ICAO', 'Codigo de 4 caracteres ex.: SBGR.', 'SBGR', { pattern: '^[A-Z0-9]{4}$' }),
    f('poll_s', 'Intervalo de consulta', 'number', 'budget', 's', 'Periodo entre observacoes.', 300, { min: 30, max: 3600 }),
    f('timeout_s', 'Timeout da requisicao', 'number', 'budget', 's', 'Aborta apos esse tempo.', 10, { min: 1, max: 60 }),
    f('max_requests_h', 'Teto de requisicoes', 'number', 'budget', 'req/h', 'Limite local de governanca.', 120, { min: 1, max: 2000 }),
    f('fields', 'Campos do payload', 'string', 'payload', 'csv', 'Campos normalizados preservados.', 'raw,flight_category,wind_dir,wind_kt,visibility_sm,temp_c,dewpoint_c,qnh_hpa'),
    f('filter_raw_contains', 'Filtro do METAR bruto', 'string', 'filtro', 'texto', 'Texto que deve aparecer no METAR; vazio = sem filtro.', ''),
    f('stale_after_s', 'Idade maxima aceita', 'number', 'qualidade', 's', 'Observacoes mais antigas sao sinalizadas como stale.', 900, { min: 30, max: 7200 })
  ];
  var LATLON = [
    f('lat', 'Latitude', 'string', 'request', 'graus', 'Latitude decimal da area de interesse (WGS84).', '-23.4356'),
    f('lon', 'Longitude', 'string', 'request', 'graus', 'Longitude decimal da area de interesse (WGS84).', '-46.4731')
  ];
  var POLL = [
    f('poll_s', 'Intervalo de consulta', 'number', 'budget', 's', 'Periodo entre requisicoes.', 600, { min: 30, max: 86400 }),
    f('timeout_s', 'Timeout da requisicao', 'number', 'budget', 's', 'Aborta apos esse tempo.', 10, { min: 1, max: 60 }),
    f('max_requests_h', 'Teto de requisicoes', 'number', 'budget', 'req/h', 'Limite local de governanca.', 60, { min: 1, max: 2000 }),
    f('stale_after_s', 'Idade maxima aceita', 'number', 'qualidade', 's', 'Acima disso sinaliza stale.', 3600, { min: 30, max: 86400 })
  ];
  var SECRET = f('secret_ref', 'Referencia do segredo (vault)', 'string', 'request', 'secretRef', 'Apenas o nome simbolico; o valor fica no vault criptografado e nunca aparece na HUD.', '', { secret: true, masked: true });

  var SOURCES = [
    { id: 'sdr-local', label: 'SDR local (dump1090)', cap: ['traffic.vectors'], tier: 0, status: 'stub-if-no-hardware', kind: 'http-json',
      endpoint: 'http://localhost:8080/data/aircraft.json', auth: 'none', quota: 'none', quotaSource: 'docs', cacheS: 1,
      latency: 'live', cadence: '1 s', quality: 'offline-capable', license: 'estacao local', commercial: 'ok',
      probe: { cheap: 'GET /data/aircraft.json', expect: '200' }, probeStatus: pr(),
      ui: [f('base_url', 'URL base', 'string', 'request', 'URL', 'Endpoint local do decodificador ADS-B.', 'http://localhost:8080/data/aircraft.json')].concat(TRAFFIC) },

    { id: 'adsbfi', label: 'adsb.fi', cap: ['traffic.vectors'], tier: 1, status: '', kind: 'http-json',
      endpoint: 'https://opendata.adsb.fi/api/v2/lat/{lat}/lon/{lon}/dist/{nm}', auth: 'none', quota: 'fair-use', quotaLimit: '~1 req/s por IP', quotaSource: 'docs-2025', cacheS: 2,
      latency: 'live', cadence: '1 s', quality: 'readsb family', license: 'adsb.fi', commercial: 'verify',
      probe: { cheap: 'dist=1 em LAT/LON fixos', expect: '200' }, probeStatus: pr('2026-12-07', '200', 'shape-confirmed'),
      ui: LATLON.concat(TRAFFIC) },

    { id: 'airplanes-live', label: 'airplanes.live', cap: ['traffic.vectors'], tier: 1, status: '', kind: 'http-json',
      endpoint: 'https://api.airplanes.live/v2/point/{lat}/{lon}/{nm}', auth: 'none', quota: 'fair-use', quotaLimit: '~1 req/s', quotaSource: 'docs-2025', cacheS: 2,
      latency: 'live', cadence: '1 s', quality: 'readsb family / WAF observado', license: 'airplanes.live', commercial: 'restricted-verify',
      probe: { cheap: 'point/50nm', expect: '200' }, probeStatus: pr('2026-12-07', 'inconclusive', '403 forbidden (WAF/ambiente)'),
      ui: LATLON.concat(TRAFFIC) },

    { id: 'adsb-lol', label: 'ADS-B.lol', cap: ['traffic.vectors'], tier: 1, status: '', kind: 'http-json',
      endpoint: 'https://api.adsb.lol/v2/lat/{lat}/lon/{lon}/dist/{nm}', auth: 'none', quota: 'fair-use', quotaLimit: '~1 req/s', quotaSource: 'docs-2025', cacheS: 2,
      latency: 'live', cadence: '1 s', quality: 'readsb family', license: 'ADS-B.lol', commercial: 'verify',
      probe: { cheap: 'dist=1', expect: '200' }, probeStatus: pr('2026-12-07', 'inconclusive', '400 bad request (path/param drift?)'),
      ui: LATLON.concat(TRAFFIC) },

    { id: 'opensky', label: 'OpenSky Network', cap: ['traffic.vectors'], tier: 2, status: '', kind: 'http-json',
      endpoint: 'https://opensky-network.org/api/states/all?lamin={s}&lomin={w}&lamax={n}&lomax={e}', auth: 'oauth2-client-credentials',
      authNote: 'BYOK opcional: OPENSKY_CLIENT_ID / OPENSKY_CLIENT_SECRET no vault.', quota: 'credits', quotaLimit: 'anon 400/dia; credenciado 4000/dia', quotaSource: 'verify', cacheS: 5,
      latency: 'live', cadence: '5 s', quality: 'array posicional (17 slots); nulls', license: 'The OpenSky Network', commercial: 'restricted-verify',
      remediation: 'Cota anonima esgotada: criar conta gratuita e API Client (OAuth) para 10x mais creditos.',
      probe: { cheap: 'bbox 1 grau sem token', expect: '200 ou 401 (documentar ambos)' }, probeStatus: pr('2026-12-07', 'inconclusive', '429 anon rate-limit (headers de cota nao capturados)'),
      ui: LATLON.concat(TRAFFIC).slice(0, 1).concat([
        f('radius_nm', 'Raio de busca', 'number', 'request', 'NM', 'BBox em torno da propria aeronave; bbox maior consome mais creditos.', 60, { min: 1, max: 250 }),
        f('min_alt_ft', 'Altitude minima', 'string', 'filtro', 'ft', 'Filtro local aplicado ao payload recebido.', ''),
        f('max_alt_ft', 'Altitude maxima', 'string', 'filtro', 'ft', 'Filtro local aplicado ao payload recebido.', '')
      ]).concat(TRAFFIC.slice(1)).concat([
        f('client_id_ref', 'secretRef: client id', 'string', 'request', 'secretRef', 'Somente referencia simbolica; valor no vault.', '', { secret: true, masked: true }),
        f('client_secret_ref', 'secretRef: client secret', 'string', 'request', 'secretRef', 'Somente referencia simbolica; valor no vault.', '', { secret: true, masked: true })
      ]) },

    { id: 'awc-metar', label: 'NOAA AWC METAR', cap: ['wx.observation'], tier: 1, status: '', kind: 'http-json',
      endpoint: 'https://aviationweather.gov/api/data/metar?ids={icaos}&format=json&taf=false&hours=1.5', auth: 'none', quota: 'fair-use', quotaSource: 'verify', cacheS: 300,
      latency: 'live', cadence: 'horario + SPECI', quality: 'oficial', license: 'NOAA Aviation Weather Center', commercial: 'ok',
      probe: { cheap: 'ids=SBRJ', expect: '200' }, probeStatus: pr('2026-12-07', 'inconclusive', '400/502 inconclusivo (shape do parametro)'),
      ui: WX },

    { id: 'noaa-tgftp', label: 'NOAA TGFTP (METAR texto)', cap: ['wx.observation'], tier: 1, status: '', kind: 'http-text',
      endpoint: 'https://tgftp.nws.noaa.gov/data/observations/metar/stations/{icao}.TXT', auth: 'none', quota: 'fair-use', quotaSource: 'verify', cacheS: 300,
      latency: 'live', cadence: 'horario', quality: 'oficial / 2 linhas', license: 'NOAA', commercial: 'ok',
      probe: { cheap: 'SBRJ.TXT', expect: '200' }, probeStatus: pr('2026-12-07', '200', 'shape-confirmed'),
      ui: WX },

    { id: 'checkwx', label: 'CheckWX', cap: ['wx.observation'], tier: 2, status: 'optional', kind: 'http-json',
      endpoint: 'https://api.checkwx.com/metar/{icao}/decoded', auth: 'api-key-header', authNote: 'Cabecalho X-API-Key; chave no vault.', quota: 'requests', quotaLimit: 'free ~50/dia', quotaSource: 'verify', cacheS: 300,
      latency: 'live', cadence: 'horario', quality: 'decoded', license: 'CheckWX', commercial: 'verify',
      remediation: 'Chave CheckWX gratuita (50 consultas/dia) em checkwx.com.',
      probe: { cheap: 'sem chave (documentar 401)', expect: '401' }, probeStatus: pr('2026-12-07', '401', '401 no-key contract'),
      ui: WX.concat([SECRET]) },

    { id: 'openmeteo-current', label: 'Open-Meteo current (modelo)', cap: ['wx.observation'], tier: 3, status: '', kind: 'http-json',
      endpoint: 'https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=...&wind_speed_unit=kn&timezone=UTC', auth: 'none', quota: 'requests', quotaLimit: '<=10k/dia nao-comercial', quotaSource: 'docs-2025', cacheS: 900,
      latency: 'model', cadence: 'modelo', quality: 'modelo GFS/ICON blend - NAO observacao', license: 'Open-Meteo (CC-BY 4.0)', commercial: 'byok',
      probe: { cheap: 'current=temperature_2m', expect: '200' }, probeStatus: pr('2026-12-07', '200', 'shape-confirmed'),
      homepage: 'https://open-meteo.com/', docs_url: 'https://open-meteo.com/en/docs',
      ui: LATLON.concat(POLL).concat([f('fields', 'Campos do payload', 'string', 'payload', 'csv', 'Variaveis current preservadas.', 'temp_c,wind_kt,wind_dir,qnh_hpa')]) },

    { id: 'openmeteo-pressure', label: 'Open-Meteo ventos em altitude', cap: ['wx.winds_aloft'], tier: 1, status: '', kind: 'http-json',
      endpoint: 'https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&hourly=temperature_{p}hPa,...&wind_speed_unit=kn&forecast_days=1', auth: 'none-or-apikey', authNote: 'Uso comercial exige apikey de plano.', quota: 'requests', quotaLimit: '<=10k/dia nao-comercial', quotaSource: 'docs-2025', cacheS: 3600,
      latency: 'model', cadence: '6h (GFS)', quality: 'modelo', license: 'Open-Meteo (CC-BY 4.0)', commercial: 'byok',
      remediation: 'Uso comercial exige chave de plano Open-Meteo.',
      probe: { cheap: '1 nivel, 1 dia', expect: '200' }, probeStatus: pr('2026-12-07', '200', 'shape-confirmed'),
      ui: LATLON.concat([f('levels_hpa', 'Niveis', 'string', 'request', 'hPa', 'Lista de niveis: 850,700,500,300,250,200.', '850,700,500,300,250,200')]).concat(POLL) },

    { id: 'openmeteo-aq', label: 'Open-Meteo air quality', cap: ['airquality'], tier: 1, status: '', kind: 'http-json',
      endpoint: 'https://air-quality-api.open-meteo.com/v1/air-quality?latitude={lat}&longitude={lon}&current=pm2_5,pm10,us_aqi,ozone', auth: 'none', quota: 'requests', quotaLimit: '<=10k/dia nao-comercial', quotaSource: 'docs-2025', cacheS: 3600,
      latency: 'model', cadence: 'modelo', quality: 'CAMS model', license: 'Open-Meteo / CAMS', commercial: 'byok',
      probe: { cheap: 'current=us_aqi', expect: '200' }, probeStatus: pr('2026-12-07', '200', 'shape-confirmed'),
      ui: LATLON.concat(POLL).concat([f('fields', 'Campos do payload', 'string', 'payload', 'csv', 'Variaveis current preservadas.', 'pm2_5,pm10,us_aqi,ozone')]) },

    { id: 'rainviewer', label: 'RainViewer', cap: ['radar.precip'], tier: 1, status: '', kind: 'catalog+tiles',
      endpoint: 'https://api.rainviewer.com/public/weather-maps.json', tileTemplate: '{host}{path}/{size}/{z}/{x}/{y}/{color}/{smooth}_{snow}.png', auth: 'none', quota: 'fair-use', quotaSource: 'verify', cacheS: 600,
      latency: 'nrt', cadence: '10 min', quality: 'cobertura regional variavel', license: 'RainViewer', commercial: 'verify',
      probe: { cheap: 'weather-maps.json', expect: '200' }, probeStatus: pr('2026-12-07', '200', 'shape-confirmed'),
      ui: [f('size', 'Tamanho do tile', 'number', 'request', 'px', '256 ou 512 pixels.', 256, { min: 256, max: 512 }),
        f('color', 'Paleta', 'number', 'request', '0-8', '2 = universal blue.', 2, { min: 0, max: 8 }),
        f('smooth', 'Suavizacao', 'boolean', 'filtro', 'on/off', 'Suaviza o raster.', true),
        f('snow', 'Camada de neve', 'boolean', 'filtro', 'on/off', 'Inclui neve.', false),
        f('cache_tiles', 'Cache de tiles', 'boolean', 'payload', 'on/off', 'Obrigatorio para respeitar a cota.', true)].concat(POLL) },

    { id: 'firms-area', label: 'NASA FIRMS (area/csv)', cap: ['fires.hotspots'], tier: 1, status: '', kind: 'csv',
      endpoint: 'https://firms.modaps.eosdis.nasa.gov/api/area/csv/{MAP_KEY}/{source}/{w},{s},{e},{n}/{days}', auth: 'map-key', authNote: 'MAP_KEY gratuito por e-mail; valor no vault.', quota: 'transactions', quotaLimit: 'por janela de 10 min', quotaSource: 'verify', cacheS: 600,
      latency: 'nrt', cadence: '~3h VIIRS / ~10min GOES', quality: 'confianca por foco (l/n/h ou %)', license: 'NASA FIRMS', commercial: 'ok',
      remediation: 'Criar MAP_KEY gratuito em firms.modaps.eosdis.nasa.gov/api/map_key.',
      probe: { cheap: 'sem chave (documentar Invalid MAP_KEY)', expect: '400' }, probeStatus: pr('2026-12-07', '400', '400 invalid-key contract'),
      ui: [f('map_key_ref', 'secretRef: MAP_KEY', 'string', 'request', 'secretRef', 'Somente referencia simbolica; valor no vault.', '', { secret: true, masked: true }),
        f('source', 'Sensor', 'string', 'request', 'enum', 'VIIRS_SNPP_NRT / VIIRS_NOAA20_NRT / VIIRS_NOAA21_NRT / MODIS_NRT / GOES_NRT.', 'VIIRS_SNPP_NRT'),
        f('bbox_w', 'BBox oeste', 'string', 'request', 'graus', 'Limite oeste.', '-48'), f('bbox_s', 'BBox sul', 'string', 'request', 'graus', 'Limite sul.', '-24'),
        f('bbox_e', 'BBox leste', 'string', 'request', 'graus', 'Limite leste.', '-44'), f('bbox_n', 'BBox norte', 'string', 'request', 'graus', 'Limite norte.', '-20'),
        f('days', 'Janela', 'number', 'filtro', 'dias', 'Dias retroativos.', 1, { min: 1, max: 10 })].concat(POLL) },

    { id: 'firms-wms', label: 'NASA FIRMS WMS (visual)', cap: ['fires.hotspots'], tier: 2, status: '', kind: 'wms',
      endpoint: 'https://firms.modaps.eosdis.nasa.gov/wms/', auth: 'none', quota: 'fair-use', quotaSource: 'verify', cacheS: 600,
      latency: 'nrt', cadence: 'diario', quality: 'visual, sem focos individuais', license: 'NASA FIRMS', commercial: 'ok',
      probe: { cheap: 'GetCapabilities', expect: '200' }, probeStatus: pr('2026-12-07', '200', 'shape-confirmed'),
      homepage: 'https://firms.modaps.eosdis.nasa.gov/', docs_url: 'https://firms.modaps.eosdis.nasa.gov/api/',
      ui: [f('layer', 'Camada WMS', 'string', 'request', 'layer', 'Ex.: fires_viirs_snpp_24h.', 'fires_viirs_snpp_24h')].concat(POLL) },

    { id: 'gibs', label: 'NASA GIBS (true color)', cap: ['imagery.truecolor'], tier: 1, status: '', kind: 'wmts-tiles',
      endpoint: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/{layer}/default/{time}/{tms}/{z}/{y}/{x}.{ext}', auth: 'none', quota: 'fair-use', quotaLimit: 'cache obrigatorio', quotaSource: 'verify', cacheS: 86400,
      latency: 'nrt', cadence: 'diario ~3-5h / GOES ~10min', quality: 'atencao: ordem z/y/x; TIME obrigatorio', license: 'NASA GIBS/Worldview', commercial: 'ok',
      probe: { cheap: '1 tile z=3 de D-2', expect: '200' }, probeStatus: pr('2026-12-07', '200', 'shape-confirmed'),
      homepage: 'https://earthdata.nasa.gov/gibs', docs_url: 'https://wiki.earthdata.nasa.gov/display/GIBS',
      ui: [f('layer', 'Camada', 'string', 'request', 'layer', 'MODIS_Terra_CorrectedReflectance_TrueColor / VIIRS_SNPP... / GOES-East...', 'MODIS_Terra_CorrectedReflectance_TrueColor'),
        f('time_offset_days', 'Deslocamento temporal', 'number', 'request', 'dias', 'D-2 recomendado para camadas diarias.', 2, { min: 0, max: 30 }),
        f('max_zoom', 'Zoom maximo', 'number', 'budget', 'z', 'Teto de zoom solicitado.', 9, { min: 1, max: 18 }),
        f('tile_timeout_s', 'Timeout do tile', 'number', 'budget', 's', 'Aborta tile lento.', 8, { min: 1, max: 30 }),
        f('cache_tiles', 'Cache de tiles', 'boolean', 'payload', 'on/off', 'Obrigatorio por cota.', true),
        f('attribution', 'Mostrar atribuicao', 'boolean', 'payload', 'on/off', 'Exibe credito NASA GIBS.', true)] },

    { id: 'aws-terrain', label: 'AWS terrain (terrarium)', cap: ['terrain.elevation'], tier: 1, status: '', kind: 'raster-tiles',
      endpoint: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', auth: 'none', quota: 'none', quotaSource: 'docs', cacheS: 2592000,
      latency: 'static', cadence: 'estatico', quality: 'res ~30m, fontes mistas', license: 'AWS Open Data (SRTM/NED/ETOPO/GEBCO)', commercial: 'ok',
      probe: { cheap: '1 tile z=8', expect: '200' }, probeStatus: pr('2026-12-07', '200', 'shape-confirmed'),
      homepage: 'https://elevation-tiles-prod.s3.amazonaws.com/', docs_url: 'https://github.com/elevation-tiles/elevation-tiles-prod',
      ui: [f('z', 'Zoom', 'number', 'request', 'z', 'Nivel do tile.', 8, { min: 1, max: 15 }),
        f('x', 'Tile X', 'number', 'request', 'tile', 'Indice X.', 0), f('y', 'Tile Y', 'number', 'request', 'tile', 'Indice Y.', 0),
        f('cache_days', 'Validade do cache', 'number', 'payload', 'dias', 'Dados estaticos; cache longo.', 30, { min: 1, max: 365 }),
        f('offline_capable', 'Modo offline', 'boolean', 'payload', 'on/off', 'Usa tile em cache quando indisponivel.', true)] },

    { id: 'srtm-local', label: 'SRTM local (cache)', cap: ['terrain.elevation'], tier: 0, status: '', kind: 'file',
      endpoint: 'file://cache/srtm/*.hgt', auth: 'none', quota: 'none', quotaSource: 'docs', cacheS: 0,
      latency: 'static', cadence: 'estatico', quality: 'preenchido pelo adapter aws-terrain', license: 'NASA SRTM', commercial: 'ok',
      probe: {}, probeStatus: pr('', '', 'sem probe remoto (fonte de arquivo local)'),
      ui: [f('cache_dir', 'Diretorio do cache', 'string', 'request', 'path', 'Onde os arquivos .hgt ficam.', 'cache/srtm'),
        f('offline_capable', 'Modo offline', 'boolean', 'payload', 'on/off', 'Sem rede.', true)] },

    { id: 'opentopography', label: 'OpenTopography', cap: ['terrain.elevation'], tier: 2, status: '', kind: 'http-geotiff',
      endpoint: 'https://portal.opentopography.org/API/globaldem?demtype={dem}&south={s}&north={n}&west={w}&east={e}&outputFormat=GTiff&API_Key={key}', auth: 'api-key-param', authNote: 'Chave gratuita myOpenTopo; valor no vault.', quota: 'requests', quotaLimit: 'por demtype', quotaSource: 'verify', cacheS: 2592000,
      latency: 'static', cadence: 'sob demanda', quality: '30m COP30 (decoder fase D)', license: 'OpenTopography / Copernicus DEM', commercial: 'verify',
      remediation: 'Chave gratuita em myOpenTopo (portal.opentopography.org).',
      probe: { cheap: 'sem chave (documentar 401)', expect: '401' }, probeStatus: pr('2026-12-07', '401', '401 no-key contract'),
      ui: [f('demtype', 'DEM', 'string', 'request', 'enum', 'COP30 / COP90 / SRTMGL1 / NASADEM / AW3D30 / GEBCO.', 'COP30'),
        f('bbox_w', 'BBox oeste', 'string', 'request', 'graus', 'Limite oeste.', '-48'), f('bbox_s', 'BBox sul', 'string', 'request', 'graus', 'Limite sul.', '-24'),
        f('bbox_e', 'BBox leste', 'string', 'request', 'graus', 'Limite leste.', '-44'), f('bbox_n', 'BBox norte', 'string', 'request', 'graus', 'Limite norte.', '-20'),
        SECRET].concat(POLL) },

    { id: 'celestrak', label: 'CelesTrak (TLE)', cap: ['space.tle'], tier: 1, status: '', kind: 'http-json',
      endpoint: 'https://celestrak.org/NORAD/elements/gp.php?GROUP={group}&FORMAT=json', auth: 'none', quota: 'fair-use', quotaLimit: '<=1 consulta/2h por grupo', quotaSource: 'docs-2025', cacheS: 21600,
      latency: 'propagated', cadence: 'TLE valido por dias', quality: 'erro cresce com idade do epoch', license: 'CelesTrak', commercial: 'ok',
      probe: { cheap: 'GROUP=stations', expect: '200' }, probeStatus: pr('2026-12-07', '200', 'shape-confirmed'),
      ui: [f('group', 'Grupo TLE', 'string', 'request', 'enum', 'stations / weather / noaa / goes / resource / active.', 'stations'),
        f('poll_s', 'Intervalo minimo', 'number', 'budget', 's', 'Respeite ~1 consulta/2h por grupo.', 7200, { min: 600, max: 86400 }),
        f('cache_days', 'Validade do TLE', 'number', 'payload', 'dias', 'Propagacao offline enquanto o TLE for valido.', 3, { min: 1, max: 30 }),
        f('offline_capable', 'Modo offline', 'boolean', 'payload', 'on/off', 'Propaga sem rede.', true)] },

    { id: 'earth-search', label: 'Earth Search (STAC)', cap: ['satellite.catalog'], tier: 1, status: '', kind: 'stac',
      endpoint: 'https://earth-search.aws.element84.com/v1/search', auth: 'none', quota: 'fair-use', quotaSource: 'verify', cacheS: 3600,
      latency: 'nrt', cadence: 'horas-dias', quality: 'eo:cloud_cover', license: 'Copernicus Sentinel via Element84/AWS', commercial: 'ok',
      scope: 'catalog-only (v1)', probe: { cheap: 'bbox pequeno, limit=1', expect: '200' }, probeStatus: pr('2026-12-07', '200', 'shape-confirmed'),
      homepage: 'https://earth-search.aws.element84.com/', docs_url: 'https://element-84.com/docs/earth-search/',
      ui: [f('collections', 'Colecoes', 'string', 'request', 'csv', 'Ex.: sentinel-2-l2a.', 'sentinel-2-l2a'),
        f('bbox_w', 'BBox oeste', 'string', 'request', 'graus', 'Limite oeste.', '-48'), f('bbox_s', 'BBox sul', 'string', 'request', 'graus', 'Limite sul.', '-24'),
        f('bbox_e', 'BBox leste', 'string', 'request', 'graus', 'Limite leste.', '-44'), f('bbox_n', 'BBox norte', 'string', 'request', 'graus', 'Limite norte.', '-20'),
        f('datetime_from', 'De', 'string', 'filtro', 'ISO-8601', 'Inicio da janela temporal.', ''),
        f('datetime_to', 'Ate', 'string', 'filtro', 'ISO-8601', 'Fim da janela temporal.', ''),
        f('cloud_cover_max', 'Nuvens maximas', 'number', 'filtro', '%', 'Filtro eo:cloud_cover < valor.', 20, { min: 0, max: 100 }),
        f('limit', 'Limite de cenas', 'number', 'budget', 'itens', 'Tamanho da pagina.', 20, { min: 1, max: 100 })] },

    { id: 'openaq', label: 'OpenAQ', cap: ['airquality'], tier: 2, status: 'optional', kind: 'http-json',
      endpoint: 'https://api.openaq.org/v3/locations?coordinates={lat},{lon}&radius=25000', auth: 'api-key-header', authNote: 'Cabecalho X-API-Key; valor no vault.', quota: 'requests', quotaLimit: '~60/min', quotaSource: 'verify', cacheS: 3600,
      latency: 'nrt', cadence: '~1h', quality: 'estacoes terrestres', license: 'OpenAQ (CC-BY)', commercial: 'ok',
      remediation: 'Chave gratuita em explore.openaq.org.',
      probe: { cheap: 'sem chave (documentar 401)', expect: '401' }, probeStatus: pr('2026-12-07', '401', '401 no-key contract'),
      ui: LATLON.concat([f('radius_m', 'Raio', 'number', 'request', 'm', 'Raio de busca das estacoes.', 25000, { min: 1000, max: 100000 })]).concat(POLL).concat([SECRET]) }
  ];

  var DEFERRED = [
    { id: 'space-track', label: 'Space-Track', cap: ['space.tle'], deferred: true, status: 'deferred', auth: 'login-post',
      authNote: 'login POST /ajaxauth/login (identity/password); conta gratuita.', quota: '~30 req/min, 300/h', quotaSource: 'docs(verify)',
      note: 'Alternativa autenticada ao CelesTrak; sem adapter implementado.', latency: 'propagated', license: 'Space-Track', commercial: 'verify',
      ui: [f('identity_ref', 'secretRef: identity', 'string', 'request', 'secretRef', 'Somente referencia simbolica.', '', { secret: true, masked: true }),
        f('password_ref', 'secretRef: password', 'string', 'request', 'secretRef', 'Somente referencia simbolica.', '', { secret: true, masked: true })] },
    { id: 'cdse', label: 'Copernicus Data Space', cap: ['satellite.catalog'], deferred: true, status: 'deferred', auth: 'oauth-password',
      authNote: 'Busca OData sem auth; download OAuth password-grant.', quota: 'downloads concorrentes limitados', quotaSource: 'verify',
      note: 'Alternativa ao Earth Search para download; sem adapter implementado.', latency: 'nrt', license: 'Copernicus CDS', commercial: 'verify',
      ui: [f('collection', 'Colecao', 'string', 'request', 'collection', 'Colecao OData desejada.', ''),
        f('identity_ref', 'secretRef: identity', 'string', 'request', 'secretRef', 'Somente referencia simbolica.', '', { secret: true, masked: true })] },
    { id: 'nomads-gfs', label: 'NOMADS GFS (GRIB2)', cap: ['wx.winds_aloft'], deferred: true, status: 'deferred', auth: 'none', quota: 'verify', quotaSource: 'verify',
      note: 'GRIB2: decoder pesado; diferido (L4).', latency: 'model', license: 'NOAA NOMADS', commercial: 'ok',
      ui: [f('model', 'Modelo', 'string', 'request', 'modelo', 'Ex.: GFS.', 'GFS'), f('run_h', 'Run', 'number', 'request', 'h', 'Hora do run.', 0, { min: 0, max: 23 })] },
    { id: 'umbra-sar', label: 'Umbra SAR (STAC)', cap: ['satellite.catalog'], deferred: true, status: 'deferred', auth: 'none', quota: 'verify', quotaSource: 'verify',
      note: 'STAC aberto s3://umbra-open-data-catalog; verificar endpoint atual.', latency: 'nrt', license: 'Umbra open data', commercial: 'verify',
      ui: [f('collections', 'Colecoes', 'string', 'request', 'csv', 'Colecoes STAC.', ''), f('limit', 'Limite', 'number', 'budget', 'itens', 'Tamanho da pagina.', 10, { min: 1, max: 100 })] },
    { id: 'hyperspectral', label: 'Hiperspectral (EnMAP/EMIT/PRISMA)', cap: [], deferred: true, status: 'deferred', auth: 'verify', quota: 'verify', quotaSource: 'verify',
      note: 'STAC/CDSE; fase futura, sem capability declarada.', latency: 'nrt', license: 'verify', commercial: 'verify',
      ui: [f('collection', 'Colecao', 'string', 'request', 'collection', 'Colecao hiperspectral.', '')] },
    { id: 'satdump-r2cloud', label: 'SatDump R2Cloud (APT/LRPT)', cap: ['imagery.layer.v1'], deferred: true, status: 'deferred', auth: 'none', quota: 'none', quotaSource: 'docs',
      note: 'Hook documentado, nao implementar (E).', latency: 'nrt', license: 'local/SDR', commercial: 'verify',
      ui: [f('sdr_ref', 'secretRef: SDR', 'string', 'request', 'secretRef', 'Referencia simbolica do dispositivo.', '', { secret: true, masked: true })] }
  ];

  var ALL = SOURCES.concat(DEFERRED);

  function get(id) { return ALL.find(function (s) { return s && s.id === id; }) || null; }
  function ids() { return ALL.map(function (s) { return s.id; }); }
  function allSources() { return ALL.slice(); }
  function contractFor(source) {
    if (!source) return null;
    return CONTRACTS[(source.cap || [])[0]] || (source.scope ? 'catalog.scene.v1' : null);
  }
  function defaultsFor(id) {
    var s = get(id);
    var out = Object.create(null);
    (s && s.ui || []).forEach(function (field) { out[field.key] = field.defaultValue; });
    return out;
  }
  /* Mescla declaracoes publicadas (source.type.v1 / source.instance.v1) com o
   * espelho. Nunca remove uma fonte declarada no registry; publicacoes apenas
   * complementam/sobrescrevem campos e registram a procedencia. */
  function mergePublished(published) {
    var extra = [];
    var list = Array.isArray(published) ? published : (published && Array.isArray(published.sources) ? published.sources : []);
    list.forEach(function (p) {
      if (!p || !p.id || typeof p.id !== 'string') return;
      extra.push(Object.assign({}, p, { provenance: p.provenance || 'relay:source.type.v1' }));
    });
    var byId = Object.create(null);
    ALL.forEach(function (s) { byId[s.id] = Object.assign({}, s, { provenance: s.provenance || 'mirror:' + META.registry }); });
    extra.forEach(function (p) { byId[p.id] = Object.assign({}, byId[p.id] || {}, p); });
    return Object.keys(byId).map(function (id) { return byId[id]; });
  }

  return {
    meta: META,
    contracts: CONTRACTS,
    sources: SOURCES,
    deferred: DEFERRED,
    all: ALL,
    allSources: allSources,
    get: get,
    ids: ids,
    contractFor: contractFor,
    defaultsFor: defaultsFor,
    mergePublished: mergePublished
  };
});
