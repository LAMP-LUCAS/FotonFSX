/*
 * panels/radio.js — M1.1: painel de Rádio ativo.
 *
 * Registro por convenção: o loader da o0 descobre este arquivo em
 * `js/kneeboard/panels/` e o injeta sem editar `index.html`. O painel carrega
 * os próprios módulos de domínio (`js/radio/engine.js` e `js/radio/client.js`)
 * e então chama `HUD_KNEEBOARD.registerPanel`.
 *
 * Regras duras:
 *  - nenhum comando é enviado ao simulador (HUD read-only); tune/play/pause/
 *    mute constroem e validam comandos `radio.adapter.v1` localmente;
 *  - payload inválido nunca vira estado: o painel degrada nomeando a razão;
 *  - proveniência SIM | LIVE | OFFLINE fica sempre visível ao lado do estado
 *    ON | IDLE | DEG | STBY (o badge legado da topbar não é tocado);
 *  - fallback automático para T0 chatter + sim-comms em < 5 s quando o tier
 *    selecionado cai, com banner perceptível.
 */
(function () {
  'use strict';

  if (!window.HUD_KNEEBOARD || !window.HUD_KNEEBOARD.registerPanel) {
    console.error('[kneeboard/radio] registry.js precisa carregar antes');
    return;
  }

  var KB = window.HUD_KNEEBOARD;
  var U = KB.util;
  var DEPS = ['js/radio/engine.js', 'js/radio/client.js'];

  var refs = {};
  var engine = null;
  var client = null;
  var lastCommandNote = '';

  function ensureStylesheet() {
    if (document.querySelector('link[data-radio-css="1"]')) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'css/radio.css';
    link.setAttribute('data-radio-css', '1');
    (document.head || document.documentElement).appendChild(link);
  }

  function loadDeps(done) {
    var index = 0;
    function next() {
      if (index >= DEPS.length) { done(); return; }
      var src = DEPS[index++];
      var script = document.createElement('script');
      script.src = src;
      script.async = false; // preserva a ordem engine -> client
      script.onload = next;
      script.onerror = function () {
        console.error('[kneeboard/radio] falha ao carregar ' + src);
        next();
      };
      (document.head || document.documentElement).appendChild(script);
    }
    next();
  }

  function ensureRuntime() {
    if (engine && client) return true;
    if (!window.HUD_RADIO_ENGINE || !window.HUD_RADIO_CLIENT) return false;
    engine = window.HUD_RADIO_ENGINE.create({ validators: window.HUD_VALIDATORS });
    client = window.HUD_RADIO_CLIENT.create({
      engine: engine,
      validators: window.HUD_VALIDATORS
    });
    client.onFrame(function () { if (KB.refresh) KB.refresh(); });
    client.onInvalid(function () { if (KB.refresh) KB.refresh(); });
    client.onStatus(function () { if (KB.refresh) KB.refresh(); });
    client.connect();
    return true;
  }

  function validFreqInput() {
    var value = parseFloat(refs.freq.value);
    return isFinite(value) && value >= 108 && value <= 137;
  }

  function issue(action) {
    if (!engine) return;
    var extra = {};
    if (action === 'tune') {
      var value = parseFloat(refs.freq.value);
      if (!isFinite(value) || value < 108 || value > 137) {
        lastCommandNote = 'Tune rejeitado: frequência deve estar entre 108.000 e 137.000 MHz';
        if (KB.refresh) KB.refresh();
        return;
      }
      extra.freq_mhz = value;
    }
    var built = engine.buildCommand(action, extra);
    if (!built.ok) {
      lastCommandNote = 'Comando ' + action + ' rejeitado: ' + built.errors.join('; ');
    } else {
      var applied = engine.applyCommand(built.command);
      if (applied.ok) {
        lastCommandNote = 'comando local: ' + action +
          (built.command.freq_mhz !== undefined ? ' ' + Number(built.command.freq_mhz).toFixed(3) + ' MHz' : '') +
          ' (não enviado ao simulador)';
      } else {
        lastCommandNote = 'Comando ' + action + ' rejeitado: ' + applied.errors.join('; ');
      }
    }
    if (KB.refresh) KB.refresh();
  }

  function buildDom(body, api) {
    refs.card = api.card;
    refs.card.setAttribute('data-radio-compact', '1');

    var root = U.el('div', 'kb-radio is-stby');
    refs.root = root;

    refs.compact = U.el('div', 'kb-radio-compact is-stby', 'RÁDIO · STBY · OFFLINE');
    refs.compact.setAttribute('role', 'status');
    refs.compact.setAttribute('aria-live', 'polite');

    var full = U.el('div', 'kb-radio-full');
    refs.full = full;

    var chips = U.el('div', 'kb-radio-chips');
    refs.prov = U.el('span', 'kb-radio-chip kb-radio-prov is-offline', 'OFFLINE');
    refs.prov.setAttribute('data-provenance', 'OFFLINE');
    refs.prov.setAttribute('title', 'Proveniência do dado de rádio: SIM | LIVE | OFFLINE');
    refs.visual = U.el('span', 'kb-radio-chip kb-radio-visual is-stby', 'STBY');
    refs.link = U.el('span', 'kb-radio-chip kb-radio-link is-absent', 'relay desconectado');
    refs.tierActive = U.el('span', 'kb-radio-chip kb-radio-tier-active', 'T0 · chatter · sim-comms');
    chips.appendChild(refs.prov);
    chips.appendChild(refs.visual);
    chips.appendChild(refs.link);
    chips.appendChild(refs.tierActive);

    var controls = U.el('div', 'kb-radio-controls');

    var tierWrap = U.el('label', 'kb-radio-field');
    tierWrap.appendChild(U.el('span', 'kb-radio-label', 'Tier'));
    refs.tier = U.el('select', 'kb-radio-select');
    refs.tier.setAttribute('data-radio-control', 'tier');
    refs.tier.setAttribute('aria-label', 'Selecionar tier de rádio (T0 a T4)');
    var tiers = window.HUD_RADIO_ENGINE.tiers;
    for (var i = 0; i < tiers.length; i++) {
      var option = document.createElement('option');
      option.value = String(tiers[i].tier);
      option.textContent = tiers[i].short + ' · ' + tiers[i].adapter_type;
      refs.tier.appendChild(option);
    }
    tierWrap.appendChild(refs.tier);

    var modeWrap = U.el('label', 'kb-radio-field');
    modeWrap.appendChild(U.el('span', 'kb-radio-label', 'Modo'));
    refs.mode = U.el('select', 'kb-radio-select');
    refs.mode.setAttribute('data-radio-control', 'mode');
    refs.mode.setAttribute('aria-label', 'Selecionar modo operacional do rádio');
    var modes = window.HUD_RADIO_ENGINE.modes;
    for (var m = 0; m < modes.length; m++) {
      var modeOption = document.createElement('option');
      modeOption.value = modes[m];
      modeOption.textContent = modes[m];
      refs.mode.appendChild(modeOption);
    }
    modeWrap.appendChild(refs.mode);
    controls.appendChild(tierWrap);
    controls.appendChild(modeWrap);

    var freqRow = U.el('div', 'kb-radio-freq-row');
    var freqWrap = U.el('label', 'kb-radio-field kb-radio-field-grow');
    freqWrap.appendChild(U.el('span', 'kb-radio-label', 'Frequência MHz'));
    refs.freq = U.el('input', 'kb-radio-input');
    refs.freq.type = 'number';
    refs.freq.min = '108';
    refs.freq.max = '137';
    refs.freq.step = '0.001';
    refs.freq.placeholder = '118.400';
    refs.freq.setAttribute('data-radio-control', 'freq');
    refs.freq.setAttribute('aria-label', 'Frequência aeronáutica em MHz (108 a 137)');
    freqWrap.appendChild(refs.freq);
    refs.tune = U.el('button', 'kb-radio-btn', 'Tune');
    refs.tune.type = 'button';
    refs.tune.setAttribute('data-radio-control', 'tune');
    refs.tune.setAttribute('aria-label', 'Sintonizar a frequência informada');
    freqRow.appendChild(freqWrap);
    freqRow.appendChild(refs.tune);
    controls.appendChild(freqRow);

    var transport = U.el('div', 'kb-radio-transport');
    refs.play = U.el('button', 'kb-radio-btn', 'Play');
    refs.play.type = 'button';
    refs.play.setAttribute('data-radio-control', 'play');
    refs.play.setAttribute('aria-label', 'Reproduzir o adapter ativo');
    refs.pause = U.el('button', 'kb-radio-btn', 'Pause');
    refs.pause.type = 'button';
    refs.pause.setAttribute('data-radio-control', 'pause');
    refs.pause.setAttribute('aria-label', 'Pausar o adapter ativo');
    refs.mute = U.el('button', 'kb-radio-btn', 'Mute');
    refs.mute.type = 'button';
    refs.mute.setAttribute('data-radio-control', 'mute');
    refs.mute.setAttribute('aria-pressed', 'false');
    refs.mute.setAttribute('aria-label', 'Silenciar ou reativar o adapter ativo');
    transport.appendChild(refs.play);
    transport.appendChild(refs.pause);
    transport.appendChild(refs.mute);
    controls.appendChild(transport);

    refs.fallback = U.el('div', 'kb-radio-fallback');
    refs.fallback.setAttribute('role', 'status');
    refs.fallback.setAttribute('aria-live', 'polite');
    refs.fallback.style.display = 'none';

    var listHead = U.el('div', 'kb-radio-list-head');
    listHead.appendChild(U.el('span', 'kb-radio-list-title', 'Adapters'));
    refs.listCount = U.el('span', 'kb-radio-list-count', '0/5');
    listHead.appendChild(refs.listCount);

    refs.list = U.el('div', 'kb-radio-list');
    refs.list.setAttribute('role', 'list');
    refs.rows = {};
    for (var r = 0; r < tiers.length; r++) {
      var def = tiers[r];
      var row = U.el('div', 'kb-radio-row is-stby');
      row.setAttribute('role', 'listitem');
      row.setAttribute('data-radio-tier-row', def.short);
      row.setAttribute('data-radio-row-state', 'STBY');
      var tierChip = U.el('span', 'kb-radio-tier', def.short);
      var name = U.el('span', 'kb-radio-name', def.adapter_type);
      var freq = U.el('span', 'kb-radio-freq', '--.---');
      var state = U.el('span', 'kb-radio-state is-stby', 'STBY');
      var health = U.el('span', 'kb-radio-health', '--');
      row.appendChild(tierChip);
      row.appendChild(name);
      row.appendChild(freq);
      row.appendChild(state);
      row.appendChild(health);
      refs.list.appendChild(row);
      refs.rows[def.adapter_type] = { row: row, freq: freq, state: state, health: health };
    }

    refs.statusLine = U.el('div', 'kb-radio-status is-stby', 'STBY — sem contrato radio.adapter.v1');
    refs.statusLine.setAttribute('role', 'status');
    refs.statusLine.setAttribute('aria-live', 'polite');
    refs.note = U.el('div', 'kb-radio-note',
      'somente leitura: comandos são validados localmente e não são enviados ao simulador');

    full.appendChild(chips);
    full.appendChild(controls);
    full.appendChild(refs.fallback);
    full.appendChild(listHead);
    full.appendChild(refs.list);
    full.appendChild(refs.statusLine);
    full.appendChild(refs.note);

    root.appendChild(refs.compact);
    root.appendChild(full);
    body.appendChild(root);

    refs.tier.addEventListener('change', function () {
      if (!engine) return;
      engine.selectTier(Number(refs.tier.value));
      if (KB.refresh) KB.refresh();
    });
    refs.mode.addEventListener('change', function () {
      if (!engine) return;
      engine.setMode(refs.mode.value);
      if (KB.refresh) KB.refresh();
    });
    refs.tune.addEventListener('click', function () { issue('tune'); });
    refs.play.addEventListener('click', function () { issue('play'); });
    refs.pause.addEventListener('click', function () { issue('pause'); });
    refs.mute.addEventListener('click', function () {
      var muted = refs.mute.getAttribute('aria-pressed') === 'true';
      issue(muted ? 'play' : 'mute');
    });
    refs.freq.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        issue('tune');
      }
    });
    refs.freq.addEventListener('input', function () {
      refs.tune.disabled = !validFreqInput();
    });
  }

  function computeView(ctx) {
    var nowMs = ctx && typeof ctx.now === 'number' ? ctx.now : Date.now();
    if (!engine) {
      return {
        status: 'absent',
        reason: 'módulo de rádio não carregado (engine/client ausentes)',
        meta: 'fonte: radio.adapter.v1',
        data: null
      };
    }
    var snap = engine.snapshot(nowMs);
    // O status do cartão é a saúde do painel, não o visual do rádio:
    //  - relay fora do ar  → absent (sem fonte);
    //  - relay conectado mas radio-svc ainda sem telemetria → degraded
    //    (fonte esperada e silenciosa), nunca "ok" inventado.
    // Isso mantém o Gate visual da F1 (zero cartões absent com relay ok)
    // sem esconder o estado STBY do rádio, que fica no chip do corpo.
    var status = snap.status;
    if (status === 'absent' && snap.link !== 'DESCONECTADO') status = 'degraded';
    return { status: status, reason: snap.reason, meta: snap.meta, data: snap };
  }

  function updateCard(d) {
    if (!refs.card) return;
    refs.card.setAttribute('data-radio-visual', d.visual);
    refs.card.setAttribute('data-radio-provenance', d.provenance);
    refs.card.setAttribute('data-radio-fallback', d.fallbackActive ? '1' : '0');
    refs.card.setAttribute('data-radio-tier', 'T' + d.effectiveTier);
    refs.card.setAttribute('data-radio-compact', d.visual === 'STBY' ? '1' : '0');
    if (refs.root) refs.root.className = 'kb-radio is-' + d.visual.toLowerCase();
  }

  function updateChips(d) {
    refs.prov.textContent = d.provenance;
    refs.prov.setAttribute('data-provenance', d.provenance);
    refs.prov.className = 'kb-radio-chip kb-radio-prov is-' + d.provenance.toLowerCase();

    refs.visual.textContent = d.visual;
    refs.visual.className = 'kb-radio-chip kb-radio-visual is-' + d.visual.toLowerCase();

    refs.link.textContent = d.link === 'CONECTADO' ? 'relay conectado'
      : (d.link === 'CONECTANDO' ? 'relay conectando' : 'relay desconectado');
    refs.link.className = 'kb-radio-chip kb-radio-link is-' +
      (d.link === 'CONECTADO' ? 'ok' : (d.link === 'CONECTANDO' ? 'degraded' : 'absent'));

    refs.tierActive.textContent = d.effectiveShort + ' · ' + d.effectiveAdapterType +
      (d.fallbackActive ? ' (fallback)' : '') + ' · ' + d.effectiveMode;
    refs.tierActive.className = 'kb-radio-chip kb-radio-tier-active' +
      (d.fallbackActive ? ' is-degraded' : '');
  }

  function updateControls(d) {
    refs.tier.value = String(d.selectedTier);
    refs.mode.value = d.mode;

    if (document.activeElement !== refs.freq) {
      var freq = d.tunedFreq !== null && d.tunedFreq !== undefined ? Number(d.tunedFreq) : null;
      refs.freq.value = freq !== null && isFinite(freq) ? freq.toFixed(3) : '';
    }

    var hasSource = d.link === 'CONECTADO' && d.presentCount > 0;
    var allowed = hasSource && !d.fallbackActive && d.visual !== 'DEG';
    refs.mode.disabled = !hasSource;
    refs.freq.disabled = !hasSource;
    refs.tune.disabled = !hasSource || !validFreqInput();
    refs.play.disabled = !allowed || d.activeStatus === 'playing';
    refs.pause.disabled = !allowed || d.activeStatus !== 'playing';
    refs.mute.disabled = !allowed;
    refs.mute.setAttribute('aria-pressed', d.activeStatus === 'muted' ? 'true' : 'false');
    refs.mute.textContent = d.activeStatus === 'muted' ? 'Unmute' : 'Mute';
  }

  function updateFallback(d) {
    if (d.fallbackActive) {
      refs.fallback.style.display = '';
      refs.fallback.className = 'kb-radio-fallback is-degraded';
      refs.fallback.textContent = 'FALLBACK · ' + d.fallbackReason;
    } else {
      refs.fallback.style.display = 'none';
      refs.fallback.textContent = '';
    }
  }

  function updateRows(d) {
    for (var i = 0; i < d.adapters.length; i++) {
      var state = d.adapters[i];
      var row = refs.rows[state.adapter_type];
      if (!row) continue;
      row.freq.textContent = state.freq_mhz !== null
        ? Number(state.freq_mhz).toFixed(3) + ' MHz'
        : '--.--- MHz';
      row.state.textContent = state.visual;
      row.state.className = 'kb-radio-state is-' + state.visual.toLowerCase();
      row.health.textContent = state.health ? String(state.health).toUpperCase() : '--';
      row.row.className = 'kb-radio-row' +
        (state.tier === d.effectiveTier ? ' is-active' : '') +
        (state.tier === d.selectedTier ? ' is-selected' : '') +
        (state.visual === 'DEG' ? ' is-degraded' : '') +
        (state.visual === 'STBY' ? ' is-stby' : '');
      row.row.setAttribute('data-radio-row-state', state.visual);
      row.row.setAttribute('aria-label', state.short + ' ' + state.adapter_type + ' ' +
        state.visual + (state.health ? ' ' + state.health : '') +
        (state.freq_mhz !== null ? ' ' + Number(state.freq_mhz).toFixed(3) + ' MHz' : ''));
    }
    refs.listCount.textContent = d.presentCount + '/5';
  }

  function updateStatus(d) {
    var line;
    if (d.visual === 'ON') {
      line = 'ON — ' + d.effectiveShort + ' ' + d.effectiveAdapterType +
        (d.activeFreq !== null ? ' · ' + Number(d.activeFreq).toFixed(3) + ' MHz' : '') +
        (d.meta ? ' · ' + d.meta : '');
    } else if (d.visual === 'IDLE') {
      line = 'IDLE — ' + d.effectiveShort + ' ' + d.effectiveAdapterType +
        ' (' + (d.activeStatus || 'idle') + ')' + (d.meta ? ' · ' + d.meta : '');
    } else if (d.visual === 'DEG') {
      line = 'DEG — ' + (d.reason || 'fonte degradada');
    } else {
      line = 'STBY — ' + (d.reason || 'sem contrato radio.adapter.v1');
    }
    refs.statusLine.textContent = line;
    refs.statusLine.className = 'kb-radio-status is-' + d.visual.toLowerCase();

    refs.compact.textContent = 'RÁDIO · ' + d.visual + ' · ' + d.provenance +
      (d.fallbackActive ? ' · FALLBACK ' + d.effectiveShort : '');
    refs.compact.className = 'kb-radio-compact is-' + d.visual.toLowerCase();

    var note = lastCommandNote;
    if (d.lastInvalid && d.visual === 'STBY') {
      note = 'payload inválido: ' + d.lastInvalid.errors.join('; ');
    }
    if (!note) {
      note = 'somente leitura: comandos são validados localmente e não são enviados ao simulador';
    }
    refs.note.textContent = note;
  }

  function renderUnavailable(view) {
    if (refs.card) {
      refs.card.setAttribute('data-radio-visual', 'STBY');
      refs.card.setAttribute('data-radio-provenance', 'OFFLINE');
      refs.card.setAttribute('data-radio-fallback', '0');
      refs.card.setAttribute('data-radio-compact', '1');
    }
    if (refs.compact) refs.compact.textContent = 'RÁDIO · STBY · OFFLINE';
    if (refs.statusLine) refs.statusLine.textContent = 'STBY — ' + (view.reason || 'módulo de rádio indisponível');
    if (refs.note) refs.note.textContent = 'painel sem motor de rádio; nenhum dado é inventado';
  }

  function render(view) {
    var data = view.data;
    if (!data) {
      renderUnavailable(view);
      return;
    }
    updateCard(data);
    updateChips(data);
    updateControls(data);
    updateFallback(data);
    updateRows(data);
    updateStatus(data);
  }

  function mount(body, api) {
    ensureStylesheet();
    refs.card = api.card;
    // Se engine/client não carregarem, monta estrutura mínima compatível com
    // renderUnavailable() para que o ciclo de render não deixe refs órfãos.
    if (!window.HUD_RADIO_ENGINE || !window.HUD_RADIO_CLIENT) {
      refs.card.setAttribute('data-radio-compact', '1');
      refs.card.setAttribute('data-radio-visual', 'STBY');
      refs.card.setAttribute('data-radio-provenance', 'OFFLINE');
      refs.card.setAttribute('data-radio-fallback', '0');
      refs.compact = U.el('div', 'kb-radio-compact is-stby', 'RÁDIO · STBY · OFFLINE');
      refs.statusLine = U.el('div', 'kb-radio-status is-stby',
        'STBY — módulo de rádio não carregado (engine/client ausentes)');
      refs.note = U.el('div', 'kb-radio-note', 'painel sem motor de rádio; nenhum dado é inventado');
      body.appendChild(refs.compact);
      body.appendChild(refs.statusLine);
      body.appendChild(refs.note);
      return;
    }
    buildDom(body, api);
    ensureRuntime();
    if (KB.refresh) KB.refresh();
  }

  function boot() {
    ensureStylesheet();
    KB.registerPanel({
      id: 'radio',
      title: 'Rádio',
      order: 50,
      mount: mount,
      computeView: computeView,
      render: render
    });
  }

  if (window.HUD_RADIO_ENGINE && window.HUD_RADIO_CLIENT) boot();
  else loadDeps(boot);
})();
