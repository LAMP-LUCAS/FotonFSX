/*
 * space3d.js — projetor 2D próprio para o HUD (M0.3).
 *
 * Sem three.js, sem WebGL e sem bundler: um pipeline mínimo de câmera
 * perspectiva → coordenadas de tela em canvas 2D. O objetivo é dar aos
 * painéis das próximas ondas uma base determinística para desenhar tráfego,
 * anéis e vetores no mesmo frame do `loop.js`.
 *
 * Convenções:
 *   - mundo local ENU em metros: +x leste, +y norte, +z cima;
 *   - heading em graus a partir do norte (0 = +y), pitch positivo para baixo;
 *   - câmera perspectiva com FOV vertical e near/far em metros.
 *
 * UMD: no navegador instala `window.HUD_SPACE3D`; no Node devolve a factory.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var EARTH_RADIUS_M = 6371000;
  var FT_TO_M = 0.3048;

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function toRad(deg) { return deg * Math.PI / 180; }
  function toDeg(rad) { return rad * 180 / Math.PI; }

  function normalizeHeading(deg) {
    var value = deg % 360;
    return value < 0 ? value + 360 : value;
  }

  function localEnu(lat, lon, altFt, origin) {
    var base = origin || { lat: 0, lon: 0, altFt: 0 };
    var latRad = toRad(base.lat || 0);
    var east = toRad(lon - (base.lon || 0)) * Math.cos(latRad) * EARTH_RADIUS_M;
    var north = toRad(lat - (base.lat || 0)) * EARTH_RADIUS_M;
    var up = ((altFt || 0) - (base.altFt || 0)) * FT_TO_M;
    return { x: east, y: north, z: up };
  }

  function createCamera(spec) {
    var input = spec || {};
    return {
      x: typeof input.x === 'number' ? input.x : 0,
      y: typeof input.y === 'number' ? input.y : 0,
      z: typeof input.z === 'number' ? input.z : 0,
      headingDeg: normalizeHeading(typeof input.headingDeg === 'number' ? input.headingDeg : 0),
      pitchDeg: clamp(typeof input.pitchDeg === 'number' ? input.pitchDeg : 0, -89, 89),
      fovDeg: clamp(typeof input.fovDeg === 'number' ? input.fovDeg : 60, 10, 140),
      near: typeof input.near === 'number' ? input.near : 10,
      far: typeof input.far === 'number' ? input.far : 50000
    };
  }

  function cameraFromGeo(lat, lon, altFt, headingDeg, pitchDeg, fovDeg, origin) {
    var enu = localEnu(lat, lon, altFt, origin);
    return createCamera({
      x: enu.x,
      y: enu.y,
      z: enu.z,
      headingDeg: headingDeg,
      pitchDeg: pitchDeg,
      fovDeg: fovDeg
    });
  }

  function cameraBasis(camera) {
    var heading = toRad(camera.headingDeg);
    var pitch = toRad(camera.pitchDeg);
    var forward = {
      x: Math.sin(heading) * Math.cos(pitch),
      y: Math.cos(heading) * Math.cos(pitch),
      z: -Math.sin(pitch)
    };
    var right = { x: Math.cos(heading), y: -Math.sin(heading), z: 0 };
    var up = {
      x: right.y * forward.z - right.z * forward.y,
      y: right.z * forward.x - right.x * forward.z,
      z: right.x * forward.y - right.y * forward.x
    };
    return { forward: forward, right: right, up: up };
  }

  function focalLength(camera, viewport) {
    var height = viewport && viewport.height ? viewport.height : 600;
    return (height / 2) / Math.tan(toRad(camera.fovDeg) / 2);
  }

  function project(point, camera, viewport) {
    var width = viewport && viewport.width ? viewport.width : 800;
    var height = viewport && viewport.height ? viewport.height : 600;
    if (!point || typeof point.x !== 'number' || typeof point.y !== 'number' || typeof point.z !== 'number') {
      return { x: null, y: null, depth: null, scale: null, visible: false, reason: 'ponto inválido' };
    }
    var basis = cameraBasis(camera);
    var vx = point.x - camera.x;
    var vy = point.y - camera.y;
    var vz = point.z - camera.z;
    var cx = vx * basis.right.x + vy * basis.right.y + vz * basis.right.z;
    var cy = vx * basis.forward.x + vy * basis.forward.y + vz * basis.forward.z;
    var cz = vx * basis.up.x + vy * basis.up.y + vz * basis.up.z;

    if (cy <= camera.near) {
      return { x: null, y: null, depth: cy, scale: null, visible: false, reason: cy < 0 ? 'atrás da câmera' : 'dentro do near' };
    }
    if (cy > camera.far) {
      return { x: null, y: null, depth: cy, scale: null, visible: false, reason: 'além do far' };
    }

    var focal = focalLength(camera, { width: width, height: height });
    var x = width / 2 + (cx / cy) * focal;
    var y = height / 2 - (cz / cy) * focal;
    return {
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      depth: Math.round(cy * 100) / 100,
      scale: Math.round((focal / cy) * 10000) / 10000,
      visible: x >= -width && x <= width * 2 && y >= -height && y <= height * 2,
      reason: null
    };
  }

  function projectGeo(lat, lon, altFt, origin, camera, viewport) {
    return project(localEnu(lat, lon, altFt, origin), camera, viewport);
  }

  /* ---- projeção ortográfica por eixo (XY/XZ/YZ) ----
   * Usada pelos perfis congelados (CENA 2): a câmera é ortográfica e aponta
   * para a cena/origem, sem horizonte nem perspectiva. Um eixo mundial é
   * descartado; os outros dois mapeiam para tela X/Y com escala em m/px.
   */
  function createOrthoCamera(spec){
    var input = spec || {};
    var cam = createCamera(input);
    cam.orthoAxis = String(input.orthoAxis || 'XY').toUpperCase();
    if(cam.orthoAxis!=='XY'&&cam.orthoAxis!=='XZ'&&cam.orthoAxis!=='YZ') cam.orthoAxis='XY';
    cam.orthoScale = (typeof input.orthoScale === 'number' && isFinite(input.orthoScale) && input.orthoScale > 0) ? input.orthoScale : null;
    cam.orthoRangeNm = (typeof input.orthoRangeNm === 'number' && isFinite(input.orthoRangeNm) && input.orthoRangeNm > 0) ? input.orthoRangeNm : 20;
    return cam;
  }

  function projectOrtho(point, camera, viewport, axis){
    var width = viewport && viewport.width ? viewport.width : 800;
    var height = viewport && viewport.height ? viewport.height : 600;
    if(!point || typeof point.x!=='number' || typeof point.y!=='number' || typeof point.z!=='number'){
      return { x: null, y: null, visible: false, reason: 'ponto invalido' };
    }
    var a = String(camera.orthoAxis || axis || 'XY').toUpperCase();
    var vx = point.x - (camera.x || 0);
    var vy = point.y - (camera.y || 0);
    var vz = point.z - (camera.z || 0);
    var sx, sy;
    if(a === 'XY'){ sx = vx; sy = -vy; }            // planta: leste → X, norte → Y(-)
    else if(a === 'XZ'){ sx = vx; sy = -vz; }      // leste × altitude
    else { sx = vy; sy = -vz; }                     // YZ: norte × altitude
    var scale = camera.orthoScale;
    if(!scale || scale <= 0){
      var rangeM = (camera.orthoRangeNm || 20) * 1852;
      scale = Math.min(width, height) / Math.max(rangeM * 2, 1);
    }
    var x = width / 2 + sx * scale;
    var y = height / 2 + sy * scale;
    var visible = x >= -width && x <= width * 2 && y >= -height && y <= height * 2;
    return { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, visible: visible, reason: null };
  }

  function horizonY(camera, viewport) {
    var height = viewport && viewport.height ? viewport.height : 600;
    var focal = focalLength(camera, viewport);
    return Math.round((height / 2 - Math.tan(toRad(camera.pitchDeg)) * focal) * 100) / 100;
  }

  function createScene() {
    return { points: [], lines: [] };
  }

  function addPoint(scene, point) {
    if (!scene || !Array.isArray(scene.points)) return null;
    var item = {
      x: typeof point.x === 'number' ? point.x : 0,
      y: typeof point.y === 'number' ? point.y : 0,
      z: typeof point.z === 'number' ? point.z : 0,
      label: point.label || '',
      color: point.color || '#7dd3fc',
      size: typeof point.size === 'number' ? point.size : 4
    };
    scene.points.push(item);
    return item;
  }

  function addLine(scene, from, to, color) {
    if (!scene || !Array.isArray(scene.lines)) return null;
    var item = { from: from, to: to, color: color || 'rgba(148,163,184,0.45)' };
    scene.lines.push(item);
    return item;
  }

  function drawScene(ctx, scene, camera, viewport, options) {
    if (!ctx || typeof ctx.clearRect !== 'function') return 0;
    var opts = options || {};
    var width = viewport && viewport.width ? viewport.width : 800;
    var height = viewport && viewport.height ? viewport.height : 600;
    var horizon = horizonY(camera, viewport);

    if (opts.background) {
      ctx.fillStyle = opts.background;
      ctx.fillRect(0, 0, width, height);
    } else {
      ctx.clearRect(0, 0, width, height);
    }

    ctx.save();
    if (opts.horizon !== false) {
      ctx.strokeStyle = opts.horizonColor || 'rgba(125,211,252,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, horizon);
      ctx.lineTo(width, horizon);
      ctx.stroke();
    }

    var projected = [];
    var i;
    if (scene && Array.isArray(scene.points)) {
      for (i = 0; i < scene.points.length; i++) {
        var p = project(scene.points[i], camera, viewport);
        if (p.visible) projected.push({ point: scene.points[i], screen: p });
      }
    }
    projected.sort(function (a, b) { return b.screen.depth - a.screen.depth; });
    for (i = 0; i < projected.length; i++) {
      var item = projected[i];
      var radius = clamp(item.point.size * item.screen.scale * 100, 2, 14);
      ctx.beginPath();
      ctx.arc(item.screen.x, item.screen.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = item.point.color;
      ctx.fill();
      if (opts.labels !== false && item.point.label) {
        ctx.fillStyle = opts.labelColor || 'rgba(226,232,240,0.9)';
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText(item.point.label, item.screen.x + radius + 4, item.screen.y + 3);
      }
    }

    if (scene && Array.isArray(scene.lines)) {
      for (i = 0; i < scene.lines.length; i++) {
        var line = scene.lines[i];
        var a = project(line.from, camera, viewport);
        var b = project(line.to, camera, viewport);
        if (!a.visible || !b.visible) continue;
        ctx.strokeStyle = line.color;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
    ctx.restore();
    return projected.length;
  }

  var api = {
    contract: 'space3d/v1',
    clamp: clamp,
    toRad: toRad,
    toDeg: toDeg,
    normalizeHeading: normalizeHeading,
    localEnu: localEnu,
    createCamera: createCamera,
    cameraFromGeo: cameraFromGeo,
    cameraBasis: cameraBasis,
    focalLength: focalLength,
    project: project,
    projectGeo: projectGeo,
    createOrthoCamera: createOrthoCamera,
    projectOrtho: projectOrtho,
    horizonY: horizonY,
    createScene: createScene,
    addPoint: addPoint,
    addLine: addLine,
    drawScene: drawScene
  };

  if (root) root.HUD_SPACE3D = api;
  return api;
});
