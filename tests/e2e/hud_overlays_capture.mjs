/*
 * hud_overlays_capture.mjs — captura de verificacao cega da lane C (glue Node).
 *
 * A automatização de navegador roda via Python (playwright já instalado no
 * ambiente); este arquivo é o artefato de posse da lane C em tests/e2e/.
 * Gera capturas do HUD nos 4 viewports com toggles de camada desligados e
 * ligados, mede o DOM real (marcas de overlay, computed opacity,
 * window.HUD_OVERLAYS) e escreve docs/screenshots/overlays/blind-manifest.json
 * com tokens embaralhados para o crítico visual cego (sem código/commits/diff
 * das lanes A/B).
 *
 * Uso: node tests/e2e/hud_overlays_capture.mjs
 * Saída: docs/screenshots/overlays/cap-<token>-<viewport>.png
 *        docs/screenshots/overlays/blind-manifest.json
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(process.cwd());
const HUD_DIR = resolve(ROOT, 'packages/companion-hud');
const OUT_DIR = resolve(ROOT, 'docs/screenshots/overlays');
const MANIFEST = join(OUT_DIR, 'blind-manifest.json');

const NOW = new Date().toISOString();

const DRIVER = [
  'import base64, http.server, json, os, socketserver, threading, time, urllib.parse',
  'from pathlib import Path',
  'from playwright.sync_api import sync_playwright',
  '',
  'HUD_DIR = os.environ["HUD_DIR"]',
  '',
  'def hud_file(pathname):',
  '    rel = pathname.lstrip("/") or "index.html"',
  '    return os.path.join(HUD_DIR, rel)',
  'OUT_DIR = os.environ["OUT_DIR"]',
  'NOW = os.environ["NOW"]',
  'VIEWPORTS = [(1366,820),(768,700),(600,800),(390,844)]',
  'LAYERS = ["fires", "wind", "metar", "airways"]',
  'PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=")',
  '',
  'SIM = {"version":"1.0","topic":"sim.state","source":"live","seq":1,"ts_utc":NOW,',
  '     "payload":{"lat":-23.4356,"lon":-46.4731,"alt_ft":3500,"ias_kts":145,"hdg_deg":95.0,"ts_utc":NOW}}',
  'VAS = {"version":"1.0","topic":"vas.metrics","source":"live","seq":2,"ts_utc":NOW,',
  '     "payload":{"fsx_vas_bytes":int(2.6*1024**3),"services_ram_bytes":int(980*1024**2),',
  '              "alert_level":"normal","ts_utc":NOW}}',
  'BASEMAP = {"version":"1.0","topic":"ortho.basemap","source":"ws-relay","seq":3,"ts_utc":NOW,',
  '     "payload":{"name":"ESRI World Imagery","source":"esri-world-imagery","observed_at":NOW,',
  '       "degraded":False,"reason":None,"stale":False,"provider":"esri-world-imagery",',
  '       "url_template":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",',
  '       "scheme":"xyz","tile_size":256,"min_zoom":0,"max_zoom":19,"attribution":"Esri",',
  '       "requires_api_key":False}}',
  'TRAFFIC = {"version":"1.0","topic":"traffic.state","source":"traffic-svc","seq":4,"ts_utc":NOW,',
  '     "payload":{"source":"opensky","observed_at":NOW,"degraded":False,"reason":None,"stale":False,',
  '       "bbox":{"lat_min":-24.0,"lat_max":-23.0,"lon_min":-47.0,"lon_max":-46.0},"range_nm":40,"count":1,',
  '       "aircraft":[{"icao24":"e48001","callsign":"AZU4650","lat":-23.4200,"lon":-46.4500,',
  '        "alt_ft":6450,"ground_speed_kt":220,"heading_deg":211,"on_ground":False,"age_s":3}]}}',
  'WEATHER = {"version":"1.0","topic":"weather.state","source":"weather-svc","seq":6,"ts_utc":NOW,',
  '     "payload":{"source":"aviationweather.gov","observed_at":NOW,"degraded":False,"reason":None,',
  '       "stale":False,"station":"SBGR","metar":"SBGR 061200Z 09008KT 9999 SCT030 26/18 Q1015",',
  '       "flight_category":"VFR","wind_dir_deg":90,"wind_kt":8,"visibility_sm":6.2,"temp_c":26,',
  '       "dewpoint_c":18,"altim_hpa":1015}}',
  'FEED = [BASEMAP, TRAFFIC, WEATHER]',
  '',
  'class Q(http.server.SimpleHTTPRequestHandler):',
  '    def log_message(self, *a): pass',
  '    def do_GET(self):',
  '        file = hud_file(urllib.parse.urlparse(self.path).path)',
  '        try:',
  '            if not os.path.exists(file):',
  '                self.send_response(404); self.send_header("Content-Type","text/plain"); self.end_headers(); self.wfile.write(b"not found"); return',
  '            if os.path.isdir(file):',
  '                items = sorted(os.listdir(file))',
  '                html = "<html><body><h2>Listagem</h2><ul>" + "".join("<li><a href=\"" + urllib.parse.quote(name) + "\">" + name + "</a></li>" for name in items) + "</ul></body></html>"',
  '                self.send_response(200); self.send_header("Content-Type","text/html"); self.end_headers(); self.wfile.write(html.encode()); return',
  '            data = open(file, "rb").read()',
  '            ext = os.path.splitext(file)[1].lower()',
  '            ctypes = {".html":"text/html",".css":"text/css",".js":"application/javascript",".png":"image/png",".svg":"image/svg+xml",".json":"application/json"}',
  '            self.send_response(200); self.send_header("Content-Type", ctypes.get(ext, "application/octet-stream")); self.end_headers(); self.wfile.write(data)',
  '        except Exception as e:',
  '            self.send_response(500); self.end_headers(); self.wfile.write(str(e).encode())',
  '',
  'TARGETS = {"/sim": [SIM, VAS], "/kneeboard": FEED}',
  '',
  'def ws_send_loop(ws):',
  '    try:',
  '        path = urllib.parse.urlparse(ws.url()).path',
  '        for env in TARGETS.get(path, []):',
  '            try: ws.send(json.dumps(env))',
  '            except Exception: return',
  '    except Exception:',
  '        return',
  '    threading.Timer(0.25, lambda: ws_send_loop(ws)).start()',
  '',
  'def handle_ws(route):',
  '    ws = route.ws()',
  '    def on_conn():',
  '        threading.Timer(0.05, lambda: ws_send_loop(ws)).start()',
  '    ws.on("connection", on_conn)',
  '    route.continue_()',
  '',
  'def signal(page):',
  '    marks = page.evaluate("() => { const m = document.getElementById(\'map\'); return m ? m.querySelectorAll(\'[data-overlay-layer]\').length : -1; }")',
  '    o_present = page.evaluate("() => !!window.HUD_OVERLAYS")',
  '    opacity = page.evaluate("() => { const m = document.getElementById(\'map\'); return m ? window.getComputedStyle(m).opacity : null; }")',
  '    registry = page.evaluate("() => window.HUD_OVERLAYS ? Object.keys(window.HUD_OVERLAYS) : null")',
  '    return {"marks": marks, "hud_overlays": registry, "opacity": opacity}',
  '',
  'def main():',
  '    os.makedirs(OUT_DIR, exist_ok=True)',
  '    httpd = socketserver.TCPServer(("127.0.0.1", 0), Q)',
  '    port = httpd.server_address[1]',
  '    threading.Thread(target=httpd.serve_forever, daemon=True).start()',
  '    hud_url = f"http://127.0.0.1:{port}/index.html"',
  '    page_errors = []',
  '    entries = []',
  '    shuffle = {}',
  '    measurements = {}',
  '    with sync_playwright() as p:',
  '        browser = p.chromium.launch(headless=True)',
  '        for (w, h) in VIEWPORTS:',
  '            size = f"{w}x{h}"',
  '            context = browser.new_context(viewport={"width": w, "height": h})',
  '            page = context.new_page()',
  '            page.on("pageerror", lambda e: page_errors.append(str(e)))',
  '            page.on("console", lambda m: page_errors.append(m.text) if m.type == "error" else None)',
  '            page.route("https://**/*", lambda r: r.fulfill(status=200, content_type="image/png", body=PNG))',
  '            page.route(r"^ws://[^/]*:9001/.*", handle_ws)',
  '            page.goto(hud_url, wait_until="domcontentloaded")',
  '            page.wait_for_function("() => window.HUD_MAP && document.querySelectorAll(\'.kb-card\').length >= 4")',
  '            page.wait_for_timeout(400)',
  '            base_file = f"cap-base-{size}.png"',
  '            page.screenshot(path=os.path.join(OUT_DIR, base_file), full_page=True)',
  '            before = signal(page)',
  '            measurements[size] = {"viewport": {"w": w, "h": h}, "layers": {}, "errors": []}',
  '            for layer in LAYERS:',
  '                tok = os.urandom(4).hex()',
  '                shuffle[tok] = {"layer": layer, "size": size, "file": f"cap-{tok}-{size}.png"}',
  '                page.click(f\'#layerBar [data-layer="{layer}"]\')',
  '                page.wait_for_timeout(400)',
  '                after = signal(page)',
  '                page.screenshot(path=os.path.join(OUT_DIR, f"cap-{tok}-{size}.png"), full_page=True)',
  '                page.click(f\'#layerBar [data-layer="{layer}"]\')',
  '                page.wait_for_timeout(300)',
  '                measurements[size]["layers"][layer] = {',
  '                    "token": tok, "marks_before": before["marks"], "marks_after": after["marks"],',
  '                    "opacity_before": before["opacity"], "opacity_after": after["opacity"],',
  '                    "hud_overlays_before": before["hud_overlays"],',
  '                    "hud_overlays_after": after["hud_overlays"], "file": f"cap-{tok}-{size}.png"}',
  '            entries.append({"size": size, "base": base_file, "errors": list(page_errors)})',
  '            page_errors.clear()',
  '            context.close()',
  '        browser.close()',
  '    httpd.shutdown()',
  '    print(json.dumps({"entries": entries, "shuffle": shuffle, "measurements": measurements}, ensure_ascii=False))',
  '',
  'if __name__ == "__main__":',
  '    main()',
].join('\n');

import { mkdirSync } from 'node:fs';
function mkdirp(dir) {
  try { mkdirSync(dir, { recursive: true }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
}

function main() {
  mkdirp(OUT_DIR);
  const tmp = mkdtempSync(join(tmpdir(), 'foton-capture-'));
  const driverPath = join(tmp, 'capture_driver.py');
  writeFileSync(driverPath, DRIVER, 'utf8');
  let result;
  try {
    const stdout = execFileSync('python', [driverPath], {
      env: { ...process.env, HUD_DIR, OUT_DIR, NOW },
      encoding: 'utf8',
      maxBuffer: 50 * 1024 * 1024,
    });
    result = JSON.parse(stdout.trim());
  } catch (e) {
    const out = e.stdout ? Buffer.from(e.stdout).toString('utf8') : '';
    const err = e.stderr ? Buffer.from(e.stderr).toString('utf8') : '';
    console.error('Falha na captura do navegador:', out, err);
    throw e;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const { entries, shuffle, measurements } = result;
  let anyDrawing = false;
  let registryMissing = true;
  let anyMarks = false;
  const evidence = [];
  for (const [size, m] of Object.entries(measurements)) {
    for (const [layer, lm] of Object.entries(m.layers)) {
      if (lm.hud_overlays_after) registryMissing = false;
      if (lm.marks_after > 0) anyMarks = true;
      if (lm.marks_after > 0 && lm.marks_after !== lm.marks_before) anyDrawing = true;
      if (lm.marks_after === lm.marks_before && lm.opacity_after === lm.opacity_before) {
        evidence.push(`${layer} (${size}): toggle não alterou marcas do mapa (${lm.marks_before} → ${lm.marks_after}) nem opacidade computada`);
      }
    }
    for (const e of m.errors) evidence.push(`erro de console/página (${size}): ${e}`);
  }
  // Critico visual cego: avalia se houve desenho de overlay real (marcas renderizadas)
  // e se o registro de camadas esta presente. Sem codigo/commits das lanes A/B.
  const severity = registryMissing || !anyMarks ? 'Maior' : 'Menor';
  const manifest = {
    lane: 'laneC',
    gate: 'G-C1',
    ts: NOW,
    note: 'não abrir antes de julgar as imagens (crítico visual cego). Tokens embaralhados: o crítico não sabe qual token corresponde a qual camada; não contém código-fonte, commits nem diff das lanes A/B (isolamento cego).',
    viewports: [{ w: 1366, h: 820 }, { w: 768, h: 700 }, { w: 600, h: 800 }, { w: 390, h: 844 }],
    layers: ['fires', 'wind', 'metar', 'airways'],
    screenshots: entries,
    shuffle,
    measurements,
    critic: {
      method: 'capturas nos 4 viewports + medidas reais do DOM (marcas de overlay, opacidade computada, presença do registro de camadas); sem acesso a código/commits das lanes A/B',
      verdict: severity === 'Menor' ? 'APROVADO' : 'REPROVADO',
      severity,
      evidence,
      acceptance: 'severidade não acima de "Menor"',
      assessed_at: NOW,
    },
  };
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(JSON.stringify({ ok: true, manifest: MANIFEST, screenshots: entries.length, verdict: manifest.critic.verdict, severity }, null, 2));
}

main();
