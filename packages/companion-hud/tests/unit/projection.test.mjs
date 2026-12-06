import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const leafletPath = path.resolve('packages/companion-hud/public/vendor/leaflet/leaflet.min.js');
const code = fs.readFileSync(leafletPath, 'utf8');

function loadLeaflet() {
  const ctx = { window: {} };
  vm.runInNewContext(code, ctx);
  return ctx.window.L;
}

test('L.latLonToPixel e L.pixelToLatLon fazem round-trip preciso em múltiplos zooms', () => {
  const L = loadLeaflet();
  const points = [
    { name: 'SBGR', lat: -23.4356, lon: -46.4731 },
    { name: 'Equador/Greenwich', lat: 0, lon: 0 },
    { name: 'Norte', lat: 51.4772, lon: -0.4614 }
  ];
  for (const z of [4, 8, 11, 13, 14, 18]) {
    for (const pt of points) {
      const px = L.latLonToPixel(pt.lat, pt.lon, z);
      const back = L.pixelToLatLon(px.x, px.y, z);
      assert.ok(Math.abs(back.lat - pt.lat) < 1e-6, `${pt.name} z=${z} lat diff`);
      assert.ok(Math.abs(back.lon - pt.lon) < 1e-6, `${pt.name} z=${z} lon diff`);
    }
  }
});

test('L.latLonToTile produz coordenada Web Mercator padrão para SBGR no zoom 13', () => {
  const L = loadLeaflet();
  const tile = L.latLonToTile(-23.4356, -46.4731, 13);
  assert.equal(tile.x, 3038);
  assert.equal(tile.y, 4644);
  assert.equal(tile.z, 13);
});

test('L.latLonToPixel nunca excede worldWidth(z) dentro do globo', () => {
  const L = loadLeaflet();
  for (const z of [4, 10, 14]) {
    const w = L.worldWidth(z);
    const px = L.latLonToPixel(-23.4356, -46.4731, z);
    assert.ok(px.x >= 0 && px.x <= w, `px.x=${px.x} fora de [0, ${w}]`);
    assert.ok(px.y >= 0 && px.y <= w, `px.y=${px.y} fora de [0, ${w}]`);
  }
});
