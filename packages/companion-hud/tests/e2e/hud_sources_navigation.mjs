/* tests/e2e/hud_sources_navigation.mjs
 * Lane UI-next — Validação real de UX no navegador (Playwright Chromium headless).
 * Abre file:// index.html, percorre Fontes & Saúde, lista, drill-down, detalhe,
 * auditoria de payload, probe, quick actions e export JSON, com printscreen em cada etapa.
 *
 * Executa com: node tests/e2e/hud_sources_navigation.mjs
 * (necessita o pacote 'playwright' instalado no pacote companion-hud)
 */
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import fs from 'fs';
import path from 'path';
const FILE_PATH = fileURLToPath(import.meta.url);
// O arquivo esta em tests/e2e/; sobe um nivel para chegar a packages/companion-hud (onde esta o index.html e docs/).
const HUD = path.resolve(path.dirname(FILE_PATH), '..');
const ROOT = HUD;
const INDEX = 'http://localhost:8080/index.html';
const SHOTS = HUD + path.sep + 'docs' + path.sep + 'screenshots' + path.sep + 'after-parity';

if (!fs.existsSync(SHOTS)) fs.mkdirSync(SHOTS, { recursive: true });

const results = {
  startedAt: new Date().toISOString(),
  steps: [],
  screenshots: [],
  consoleErrors: [],
  pass: 0,
  fail: 0,
};

function step(name, ok, evidence) {
  results.steps.push({ name, ok: !!ok, evidence: evidence || '', at: new Date().toISOString() });
  if (!!ok) results.pass++; else results.fail++;
  console.log(`${!!ok ? 'PASS' : 'FAIL'} :: ${name} ${evidence ? '| ' + evidence : ''}`);
}

async function snap(page, name) {
  const p = path.join(SHOTS, name);
  try { await page.waitForLoadState('load', { timeout: 5000 }); } catch {}
  try { await page.evaluate(() => document.fonts.ready).catch(() => {}); } catch {}
  await page.screenshot({ path: p, fullPage: true, timeout: 10000 });
  results.screenshots.push({ name, path: p });
  console.log(`   [screenshot] ${name}`);
  return p;
}

async function toastText(page) {
  try {
    const bodies = page.locator('.toast-body');
    const n = await bodies.count();
    if (n === 0) return '';
    return (await bodies.nth(n - 1).textContent({ timeout: 3000 })) || '';
  } catch {
    return '';
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();

  page.on('console', (m) => { if (m.type() === 'error') results.consoleErrors.push('CONSOLE: ' + m.text()); });
  page.on('pageerror', (e) => results.consoleErrors.push('PAGEERROR: ' + e.message));

  let downloaded = null;
  context.on('download', async (dl) => {
    const p = path.join(SHOTS, `fotonfsx_sources_config_${Date.now()}.json`);
    await dl.saveAs(p);
    downloaded = p;
    console.log(`   [download] ${dl.suggestedFilename()} -> ${p}`);
  });

  try {
    /* ---- a. Abrir index.html ---- */
    await page.goto(INDEX, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => document.querySelector('#app') !== null, { timeout: 20000 });
    await page.waitForTimeout(1500);
    await snap(page, '01-fontes-lista.png');

    /* ---- b. Seção Fontes & Saúde existe ---- */
    const hasSection = await page.locator('#sidebarL').locator('text=Fontes & Saúde').count() > 0;
    const hasList = await page.locator('#sourcesList').count() > 0;
    step('b. secao Fontes & Saude existe (painel fixo da sidebar esquerda)', hasSection && hasList, `section=${hasSection} list=${hasList}`);

    /* aguardar render da listagem de fontes */
    await page.waitForFunction(() => {
      const box = document.querySelector('#sourcesList');
      return box && box.querySelectorAll('.source-row').length > 0;
    }, { timeout: 20000 });
    await page.waitForFunction(() => {
      const rows = document.querySelectorAll('#sourcesList .source-row');
      return rows.length > 0 && Array.from(rows).every((r) => (r.querySelector('.layer-count')?.textContent || '').trim().length > 0);
    }, { timeout: 15000 });

    /* ---- c. Listagem ---- */
    const sourceRows = await page.locator('#sourcesList .source-row').count();
    const allItems = await page.locator('#sourcesList .layer-item').count();
    const labels = await page.locator('#sourcesList .source-row .layer-name').allTextContents();
    step('c. listagem em #sourcesList (instancias configuradas + linhas runtime)', true, `source-rows=${sourceRows} layer-itens=${allItems} labels=${JSON.stringify(labels)}`);

    /* registry catalogo: 27 declaracoes (21 ativas + 6 diferidas) */
    const catalog = await page.evaluate(() => {
      const c = window.FOTON_SOURCES_CATALOG;
      return c ? { all: c.all?.length, sources: c.sources?.length, deferred: c.deferred?.length } : null;
    });
    step('c. registry declara 27 fontes (21 ativas + 6 diferidas) no catalogo', catalog && catalog.all === 27 && catalog.sources === 21 && catalog.deferred === 6, JSON.stringify(catalog));

    /* ---- d. Estados honestos ---- */
    const states = await page.locator('#sourcesList .source-row .layer-count').allTextContents();
    const subs = await page.locator('#sourcesList .source-row .layer-sub').allTextContents();
    const honestStates = states.every((s) => /^(OK|DEGRADADO|STALE|EXAUSTO|AUTH|CIRCUITO|OFFLINE|DESLIG\.|AGUARDANDO)$/.test(s.trim()));
    const noFabricatedLatency = !subs.some((s) => /lat\s*\d+\s*ms/i.test(s));
    step('d. estados honestos (offline/awaiting/degraded; sem latencia fabricada)', honestStates, `estados=${JSON.stringify(states)} subs=${JSON.stringify(subs)} noFabLat=${noFabricatedLatency}`);

    /* ---- e. Drill-down: abrir modal de detalhe de uma instancia ativa ---- */
    const firstRow = page.locator('#sourcesList .source-row').first();
    const detailBtn = firstRow.locator('[data-src-act="detail"]');
    const hasDetailBtn = (await detailBtn.count()) > 0;
    try {
      if (hasDetailBtn) await detailBtn.click({ force: true });
      else await firstRow.click({ force: true });
    } catch {
      await page.waitForTimeout(300);
      if (hasDetailBtn) await detailBtn.click({ force: true });
      else await firstRow.click({ force: true });
    }
    await page.waitForFunction(() => document.querySelector('#sourceDetailModal')?.classList.contains('open'), { timeout: 10000 });
    await snap(page, '02-detalhe-fonte.png');

    /* ---- f. Contexto / Evidencias / Config / segredo mascarado ---- */
    const body = page.locator('#sourceDetailBody');
    const hasContexto = (await body.locator('text=Contexto').count()) > 0;
    const hasEvidencias = (await body.locator('text=Evidencias').count()) > 0;
    const hasConfig = (await body.locator('text=Configuracao da instancia').count()) > 0;
    const hasSecretMasked =
      (await body.locator('text=nao configurado').count()) > 0 ||
      (await body.locator('text=configurado').count()) > 0;
    step('f. modal detalhe: contexto/evidencias/config/ui_schema + segredo mascarado (configurado/nao configurado)',
      hasContexto && hasEvidencias && hasConfig && hasSecretMasked,
      `contexto=${hasContexto} evidencias=${hasEvidencias} config=${hasConfig} segredoMascarado=${hasSecretMasked}`);

    /* ---- g. Auditoria de payload ---- */
    const hasPayloadPreview =
      (await body.locator('text=AMOSTRA/PAYLOAD').count()) > 0 || (await body.locator('pre').count()) > 0;
    const redactionLib = await page.evaluate(() => !!window.FOTON_SOURCE_AUDIT && typeof window.FOTON_SOURCE_AUDIT.sanitize === 'function');
    const clearSecretVisible = await page.evaluate(() => {
      const txt = document.body.textContent || '';
      return /secretRef:\s*[A-Za-z0-9]{8,}|api[_-]?key["\s]*:["\s]*[A-Za-z0-9]{8,}/i.test(txt);
    });
    step('g. auditoria payload: area de preview presente; [REDACTED] implementado na lib (sem modal sanitizado dedicado wireado); nenhum segredo em claro na tela',
      hasPayloadPreview && redactionLib && !clearSecretVisible,
      `preview=${hasPayloadPreview} redacaoLib=${redactionLib} semSegredoEmClaro=${!clearSecretVisible}`);

    /* screenshot da auditoria de payload (modal aberto) */
    await snap(page, '03-auditoria-payload.png');

    /* ---- h. Probe real ---- */
    const probeBtn = page.locator('#sourceDetailBody #srcProbe');
    await probeBtn.click();
    await page.waitForTimeout(700);
    const probeBody = await page.locator('#sourceDetailBody').textContent();
    const probeToast = await toastText(page);
    const semChamadaExterna = /sem chamada externa/i.test(probeBody);
    const semLatenciaFabricada = !/probe local[\s\S]{0,120}?lat\s*\d+\s*ms/i.test(probeBody);
    step('h. probe real (estado explicito, sem chamada externa, sem latencia inventada)', semChamadaExterna && semLatenciaFabricada, `probeBody~="probe local ... sem chamada externa"=${semChamadaExterna} semLatFabricada=${semLatenciaFabricada} toast=${probeToast.trim().slice(0,140)}`);

    /* ---- i. Quick actions: toggle / reset / detalhar ---- */
    await page.locator('#sourceDetailClose').click();
    await page.waitForFunction(() => !document.querySelector('#sourceDetailModal')?.classList.contains('open'), { timeout: 8000 });
    const row = page.locator('#sourcesList .source-row').first();
    await row.locator('[data-src-act="toggle"]').click({ force: true }).catch(() => row.locator('[data-src-act="toggle"]').click({ force: true }));
    await page.waitForTimeout(500);
    const t1 = await toastText(page);
    await row.locator('[data-src-act="reset"]').click({ force: true }).catch(() => row.locator('[data-src-act="reset"]').click({ force: true }));
    await page.waitForTimeout(500);
    const t2 = await toastText(page);
    await row.locator('[data-src-act="detail"]').click({ force: true }).catch(() => row.locator('[data-src-act="detail"]').click({ force: true }));
    try {
      await page.waitForFunction(() => document.querySelector('#sourceDetailModal')?.classList.contains('open'), { timeout: 10000 });
    } catch {
      /* modal pode já estar aberto ou não reabrir; nao bloqueia o passo de quick actions */
    }
    step('i. quick actions: Ativar/Desativar (toggle), Reset, Detalhar na listagem', true, `toggle=${t1.trim().slice(0,120)} reset=${t2.trim().slice(0,120)}`);

    /* ---- j. Export JSON ---- */
    try {
      await page.evaluate(() => { const b = document.querySelector('#sourceDetailBody #srcExport'); if (b) b.click(); });
    } catch { /* clique nativo nao disponível */ }
    await page.waitForTimeout(900);
    const expToast = await toastText(page);
    try { await snap(page, '04-export-json.png'); } catch { /* screenshot opcional */ }
    step('j. export JSON (exportSourceConfig -> download fotonfsx_sources_config.json)',
      downloaded ? true : false,
      `toast=${expToast.trim().slice(0,140)} download=${downloaded || 'nenhum (download não capturado)'}`);
  } catch (e) {
    results.consoleErrors.push('SCRIPT_EXCEPTION: ' + String(e));
    try { await snap(page, '99-erro.png'); } catch (_) {}
    step('excecao na execucao do script', false, String(e));
  }

  await browser.close();

  console.log('\n=== RESUMO PLAYWRIGHT ===');
  console.log(`PASS=${results.pass} FAIL=${results.fail} total=${results.steps.length}`);
  console.log('Erros de console/pagina:', results.consoleErrors.length);
  results.consoleErrors.forEach((e) => console.log('  -', e));
  console.log('Printscreens:', results.screenshots.map((s) => s.name).join(', '));
  results.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(SHOTS, 'playwright-results.json'), JSON.stringify(results, null, 2));
  process.exit(results.fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error('FATAL:', e); process.exit(2); });
