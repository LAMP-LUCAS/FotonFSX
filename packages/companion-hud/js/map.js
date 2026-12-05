/*!
 * Plêiades FSX — Companion HUD (Onda 0)
 * Mapa Leaflet-like vendorizado — sem CDN em runtime (S3: mapa)
 *
 * - Container #map ocupando 100vh
 * - Tiles OSM (https://tile.openstreetmap.org/{z}/{x}/{y}.png — tiles de imagem, não CDN de JS/CSS)
 * - Marcador avião (triângulo vermelho + ponto) com interpolação requestAnimationFrame
 * - Projeção Web Mercator (lat/lon WGS84 -> pixels de tile)
 *
 * Variáveis globais: window.map, window.onMapReady (callback opcional)
 */

(function () {
  'use strict';

  var TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  var TILE_SIZE = 256;
  var SMOOTH = 0.20;          // fração da distância ao alvo percorrida por frame (~20%)
  var MIN_MOVE = 1e-5;        // limiar para dar a interpolação de posição como chegada
  var MIN_HDG = 0.5;          // limiar (graus) para dar a interpolação de proa como chegada
  var MAX_LAT = 85.0511;      // limite da projeção Web Mercator

  var map = {
    initialized: false,
    container: null,
    tileLayer: null,
    marker: null,
    planeIcon: null,
    dotIcon: null,
    attribution: null,

    zoom: 5,

    currentLat: 0,
    currentLon: 0,
    currentHdg: 0,
    targetLat: 0,
    targetLon: 0,
    targetHdg: 0,
    hasTarget: false,

    _lastCenterTile: null,
    _seeded: false,
    _rafId: null,

    init: function () {
      if (this.initialized) return;
      this.initialized = true;

      this._injectCss();

      this.container = document.getElementById('map');
      if (!this.container) {
        console.warn('[companion-hud/map] container #map não encontrado');
        return;
      }

      var s = this.container.style;
      s.position = s.position || 'relative';
      s.width = s.width || '100%';
      s.height = s.height || '100vh';
      s.overflow = s.overflow || 'hidden';

      // camada de tiles
      this.tileLayer = document.createElement('div');
      this.tileLayer.className = 'leaflet-tile-layer';
      s = this.tileLayer.style;
      s.position = 'absolute';
      s.top = '0'; s.left = '0';
      s.width = '100%'; s.height = '100%';
      s.zIndex = '1';
      this.container.appendChild(this.tileLayer);

      // marcador (container absoluto; se move sobre os tiles)
      this.marker = document.createElement('div');
      this.marker.className = 'leaflet-marker';
      s = this.marker.style;
      s.position = 'absolute';
      s.zIndex = '500';
      s.pointerEvents = 'none';
      s.width = '24px'; s.height = '24px';
      s.marginLeft = '-12px';
      s.marginTop = '-24px';
      this.container.appendChild(this.marker);

      // ícone avião (triângulo vermelho, 0° = norte/aponta para cima)
      this.planeIcon = document.createElement('div');
      this.planeIcon.className = 'leaflet-marker-icon leaflet-marker-plane';
      s = this.planeIcon.style;
      s.position = 'absolute';
      s.top = '2px'; s.left = '2px';
      s.width = '0'; s.height = '0';
      s.borderLeft = '10px solid transparent';
      s.borderRight = '10px solid transparent';
      s.borderBottom = '18px solid #d0021b';
      s.borderTop = '6px solid transparent';
      s.transformOrigin = 'center';
      s.boxShadow = '0 0 8px rgba(0,0,0,0.7)';
      this.marker.appendChild(this.planeIcon);

      // ponto central da aeronave
      this.dotIcon = document.createElement('div');
      this.dotIcon.className = 'leaflet-marker-icon leaflet-marker-dot';
      s = this.dotIcon.style;
      s.position = 'absolute';
      s.top = '7px'; s.left = '7px';
      s.width = '10px'; s.height = '10px';
      s.borderRadius = '50%';
      s.background = '#d0021b';
      s.border = '2px solid #fff';
      s.boxShadow = '0 0 6px rgba(0,0,0,0.7)';
      this.marker.appendChild(this.dotIcon);

      // atribuição OSM
      this.attribution = document.createElement('div');
      this.attribution.className = 'leaflet-attribution';
      this.attribution.textContent = '© OpenStreetMap contributors';
      s = this.attribution.style;
      s.position = 'absolute';
      s.bottom = '6px'; s.right = '6px';
      s.zIndex = '600';
      s.fontSize = '10px';
      s.color = '#d0d0d0';
      s.background = 'rgba(0,0,0,0.55)';
      s.padding = '2px 6px';
      s.borderRadius = '3px';
      s.pointerEvents = 'auto';
      s.userSelect = 'none';
      this.container.appendChild(this.attribution);

      // tiles iniciais + loop de interpolação
      this._loadTiles();
      this._animate();

      if (typeof window.onMapReady === 'function') {
        try { window.onMapReady(map); } catch (e) {
          console.warn('[companion-hud/map] onMapReady falhou:', e);
        }
      }
    },

    _injectCss: function () {
      if (document.getElementById('leaflet-min-css')) return;
      var link = document.createElement('link');
      link.id = 'leaflet-min-css';
      link.rel = 'stylesheet';
      link.href = '/public/vendor/leaflet/leaflet.min.css';
      document.head.appendChild(link);
    },

    /* ---------- projeção Web Mercator ---------- */
    _latRad: function (deg) { return deg * Math.PI / 180; },

    _mercatorY: function (lat) {
      return Math.log(Math.tan(Math.PI / 4 + this._latRad(lat) / 2));
    },

    // lat/lon -> pixel do mundo no zoom z (origem canto superior esquerdo; y cresce para o sul)
    _latLonToPixel: function (lat, lon, z) {
      var size = TILE_SIZE * (1 << z);
      var origin = size / 2;
      var scale = size / (2 * Math.PI);
      return {
        x: origin + this._latRad(lon) * scale,
        y: origin - this._mercatorY(lat) * scale
      };
    },

    // coordenada do tile (coluna, linha) que contém o ponto
    _tileCoord: function (lat, lon, z) {
      var p = this._latLonToPixel(lat, lon, z);
      return {
        x: Math.floor(p.x / TILE_SIZE),
        y: Math.floor(p.y / TILE_SIZE),
        z: z
      };
    },

    _loadTiles: function () {
      if (!this.tileLayer || !this.container) return;
      this.tileLayer.innerHTML = '';
      var z = this.zoom;
      var cw = this.container.clientWidth || window.innerWidth;
      var ch = this.container.clientHeight || window.innerHeight;
      var center = this._tileCoord(this.currentLat, this.currentLon, z);
      var cols = Math.ceil(cw / TILE_SIZE) + 2;
      var rows = Math.ceil(ch / TILE_SIZE) + 2;
      var startX = center.x - Math.floor(cols / 2);
      var startY = center.y - Math.floor(rows / 2);
      var cx = cw / 2;
      var cy = ch / 2;
      var fragment = document.createDocumentFragment();
      for (var i = 0; i < cols; i++) {
        for (var j = 0; j < rows; j++) {
          var x = startX + i;
          var y = startY + j;
          var tile = document.createElement('div');
          tile.className = 'leaflet-tile';
          tile.style.position = 'absolute';
          tile.style.width = TILE_SIZE + 'px';
          tile.style.height = TILE_SIZE + 'px';
          tile.style.overflow = 'hidden';
          var left = (x * TILE_SIZE) - (center.x * TILE_SIZE) + cx - TILE_SIZE / 2;
          var top = (y * TILE_SIZE) - (center.y * TILE_SIZE) + cy - TILE_SIZE / 2;
          tile.style.left = left + 'px';
          tile.style.top = top + 'px';
          var img = document.createElement('img');
          img.src = TILE_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y);
          img.style.width = TILE_SIZE + 'px';
          img.style.height = TILE_SIZE + 'px';
          img.style.display = 'block';
          img.alt = '';
          tile.appendChild(img);
          fragment.appendChild(tile);
        }
      }
      this.tileLayer.appendChild(fragment);
      this._lastCenterTile = { x: center.x, y: center.y, z: z };
    },

    /* ---------- API pública ---------- */
    setPosition: function (lat, lon, hdgDeg) {
      lat = Number(lat);
      lon = Number(lon);
      if (isNaN(lat) || isNaN(lon)) return;
      lat = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
      lon = ((lon % 360) + 360) % 360;
      if (lon > 180) lon -= 360;

      this.targetLat = lat;
      this.targetLon = lon;
      if (hdgDeg !== undefined && hdgDeg !== null) {
        this.targetHdg = ((Number(hdgDeg) % 360) + 360) % 360;
      }
      this.hasTarget = true;

      // semeia a posição atual na primeira amostra (evita salto visível no início)
      if (!this._seeded) {
        this.currentLat = lat;
        this.currentLon = lon;
        this.currentHdg = this.targetHdg;
        this._seeded = true;
        this._updateMarker();
      }
    },

    setHeading: function (hdgDeg) {
      var h = Number(hdgDeg);
      if (isNaN(h)) return;
      this.targetHdg = ((h % 360) + 360) % 360;
    },

    /* ---------- loop de animação / interpolação ---------- */
    _animate: function () {
      var self = map;

      if (self.hasTarget) {
        // interpolação linear suavizada (20% por frame) na posição
        var dLat = self.targetLat - self.currentLat;
        var dLon = self.targetLon - self.currentLon;
        if (Math.abs(dLat) > MIN_MOVE || Math.abs(dLon) > MIN_MOVE) {
          self.currentLat += dLat * SMOOTH;
          self.currentLon += dLon * SMOOTH;
          self._updateMarker();
        }
      }

      if (self.hasTarget) {
        // interpolação da proa pelo caminho mais curto
        var dh = self.targetHdg - self.currentHdg;
        while (dh > 180) dh -= 360;
        while (dh < -180) dh += 360;
        if (Math.abs(dh) > MIN_HDG) {
          self.currentHdg += dh * SMOOTH;
          self._updateMarkerRotation();
        }
      }

      self._rafId = requestAnimationFrame(function () { self._animate(); });
    },

    _updateMarker: function () {
      if (!this.marker || !this.container) return;
      var p = this._latLonToPixel(this.currentLat, this.currentLon, this.zoom);
      var cx = this.container.clientWidth / 2;
      var cy = this.container.clientHeight / 2;
      this.marker.style.left = (p.x - cx) + 'px';
      this.marker.style.top = (p.y - cy) + 'px';
      this._updateMarkerRotation();

      // recarrega tiles quando o tile central muda (mapa segue a aeronave)
      var tc = this._tileCoord(this.currentLat, this.currentLon, this.zoom);
      if (!this._lastCenterTile ||
          tc.x !== this._lastCenterTile.x ||
          tc.y !== this._lastCenterTile.y) {
        this._loadTiles();
      }
    },

    _updateMarkerRotation: function () {
      if (!this.planeIcon) return;
      this.planeIcon.style.transform = 'rotate(' + this.currentHdg + 'deg)';
    },

    destroy: function () {
      if (this._rafId) cancelAnimationFrame(this._rafId);
      this._rafId = null;
      this.initialized = false;
    }
  };

  window.map = map;

  // auto-init quando o DOM estiver pronto
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { map.init(); });
  } else {
    map.init();
  }
})();
