import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const localRequire = createRequire(import.meta.url);
const makeSpace3d = localRequire('../../js/render/space3d.js');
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

test('cameraFromGeo converte lat/lon/alt para ENU local antes de criar a câmera', () => {
  const S = makeSpace3d();
  const origin = { lat: -16.0, lon: -49.0, altFt: 0 };

  const camera = S.cameraFromGeo(-16.0, -49.0, 3000, 90, 0, 60, origin);
  const expected = S.localEnu(-16.0, -49.0, 3000, origin);
  assert.equal(camera.x, expected.x);
  assert.equal(camera.y, expected.y);
  assert.ok(Math.abs(camera.z - 914.4) < 0.1);
  assert.equal(camera.headingDeg, 90);
  assert.notDeepEqual({ x: camera.x, y: camera.y, z: camera.z }, { x: 0, y: 0, z: 0 });

  const elsewhere = S.cameraFromGeo(-15.0, -48.0, 1000, 0, 0, 60, origin);
  assert.ok(elsewhere.x > 0, `x=${elsewhere.x}`);
  assert.ok(elsewhere.y > 0, `y=${elsewhere.y}`);

  const withDefaultOrigin = S.cameraFromGeo(1, 1, 0, 0, 0, 60);
  const defaultEnu = S.localEnu(1, 1, 0);
  assert.equal(withDefaultOrigin.x, defaultEnu.x);
  assert.equal(withDefaultOrigin.y, defaultEnu.y);
});
