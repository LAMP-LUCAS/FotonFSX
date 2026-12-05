/*
 * panels/sdr.js — M3.5: monitor SDR (seletor de stream + play/pause).
 *
 * Fonte: contrato `sdr.monitor.v1` publicado pela Lane A (URL + metadados).
 * L-W3 (ratificada): sem demodulação, sem chamada a API externa. Os
 * controles atuam SOMENTE no elemento <audio> do navegador.
 *
 * Regras duras:
 *  - nenhum play automático: o áudio só começa por gesto do operador;
 *  - sem contrato válido, o painel mostra AUSENTE — silêncio nunca é
 *    interpretado como dado válido;
 *  - play/pause não escrevem nada no sim.
 */
(function () {
  'use strict';

  if (!window.HUD_KNEEBOARD || !window.HUD_KNEEBOARD.registerPanel) {
    console.error('[kneeboard/sdr] registry.js precisa carregar antes');
    return;
  }

  var KB = window.HUD_KNEEBOARD;
  var U = KB.util;
  var FEED_STALE_MS = 120 * 1000;

  var refs = {};
  var audio = null;
  var runtime = { state: 'parado', error: null };
  var optionsSignature = '';
  var selectedId = null;
  var controlsAllowed = null; // null | true | false
  var lastStatus = null;
  var currentUrl = null;

  // Formatos que o elemento <audio> do navegador consegue tocar. `html` é
  // página interativa do provedor: mostramos o link como metadado, mas não
  // fingimos que há player embutido nem tocamos nada automaticamente.
  var AUDIO_FORMATS = { mp3: true, aac: true, ogg: true, opus: true, m4a: true };

  function isPlayable(stream) {
    if (!stream || !U.isHttpUrl(stream.url)) return false;
    if (!stream.type) return true;
    return !!AUDIO_FORMATS[String(stream.type).toLowerCase()];
  }

  function normalizeStream(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var url = U.pick(raw, ['url', 'stream_url', 'playback_url', 'src', 'href']);
    var id = U.pick(raw, ['id', 'stream_id', 'key', 'slug']);
    if (id === undefined) id = url;
    if (id === undefined) return null;

    // Contrato ratificado: frequency_khz (kHz). Campos em MHz continuam
    // aceitos por tolerância, sem inventar valor quando ausente.
    var freqMhz = null;
    var freqKhz = U.coerceNum(U.pick(raw, ['frequency_khz', 'freq_khz']));
    if (freqKhz !== null) {
      freqMhz = freqKhz / 1000;
    } else {
      freqMhz = U.coerceNum(U.pick(raw, ['frequency', 'freq_mhz', 'frequency_mhz']));
    }

    return {
      id: String(id),
      name: String(U.pick(raw, ['name', 'label', 'title', 'description']) || 'stream'),
      url: typeof url === 'string' ? url.trim() : null,
      type: U.pick(raw, ['type', 'format', 'codec', 'mime']) || null,
      provider: U.pick(raw, ['provider', 'service']) || null,
      airport: U.pick(raw, ['airport', 'icao', 'station']) || null,
      frequency: freqMhz,
      verified: typeof raw.verified === 'boolean' ? raw.verified : null,
      notes: U.pick(raw, ['notes', 'note', 'description']) || null,
      flag: U.flagsDegraded(raw)
    };
  }

  function streamsFrom(payload) {
    var arrays = [payload.streams, payload.channels, payload.feeds, payload.sources];
    var list = [];
    var present = false;
    for (var i = 0; i < arrays.length; i++) {
      if (U.isArr(arrays[i])) {
        present = true;
        for (var j = 0; j < arrays[i].length; j++) {
          var s = normalizeStream(arrays[i][j]);
          if (s) list.push(s);
        }
      }
    }
    if (!present && (payload.url || payload.stream_url)) {
      var single = normalizeStream(payload);
      if (single) {
        list.push(single);
        present = true;
      }
    }
    return { list: list, present: present };
  }

  function streamLabel(stream) {
    var bits = [stream.name];
    if (stream.airport) bits.push(stream.airport);
    if (stream.frequency !== null && stream.frequency !== undefined) bits.push(U.fmtNum(stream.frequency, 3) + ' MHz');
    if (stream.type) bits.push(stream.type);
    if (stream.verified === false) bits.push('não verificado');
    if (!U.isHttpUrl(stream.url)) bits.push('sem URL');
    return bits.join(' · ');
  }

  function computeView(ctx) {
    var presence = ctx.feed.presence('sdr.monitor', {
      label: 'sdr.monitor.v1',
      graceMs: 8000,
      maxAgeMs: FEED_STALE_MS
    });

    var view = { status: presence.status, reason: presence.reason, meta: '', data: null };
    if (presence.status === 'absent') {
      view.meta = 'fonte: sdr.monitor.v1 · sem contrato';
      return view;
    }

    var payload = presence.entry ? presence.entry.payload : null;
    if (!payload) return view;

    var parsed = streamsFrom(payload);
    var contractFlag = U.flagsDegraded(payload);
    var requested = U.pick(payload, ['selected_id', 'selected', 'default_id', 'active_id']);
    if (requested && typeof requested === 'object') requested = U.pick(requested, ['id', 'stream_id', 'key']);

    var valid = parsed.list.filter(function (s) { return U.isHttpUrl(s.url); });
    var playable = valid.filter(isPlayable);
    var reasons = [];
    if (!parsed.present) reasons.push('contrato sdr.monitor.v1 sem lista de streams');
    else if (!parsed.list.length) reasons.push('contrato sdr.monitor.v1 com lista de streams vazia');
    else if (!valid.length) reasons.push('nenhum stream com URL http(s) publicada');
    if (contractFlag) reasons.push(contractFlag);
    if (presence.status === 'degraded' && presence.reason) reasons.push(presence.reason);
    view.status = reasons.length || presence.status !== 'ok' ? 'degraded' : 'ok';
    if (reasons.length) {
      view.reason = reasons.join(' · ');
    } else if (presence.status === 'degraded') {
      view.reason = presence.reason;
    }

    var desiredId = selectedId ? String(selectedId) : null;
    if (!desiredId && requested !== undefined && requested !== null) desiredId = String(requested);
    var chosen = null;
    if (desiredId) {
      for (var i = 0; i < parsed.list.length; i++) {
        if (parsed.list[i].id === desiredId) { chosen = parsed.list[i]; break; }
      }
    }
    if (!chosen && requested !== undefined && requested !== null) {
      for (var k = 0; k < parsed.list.length; k++) {
        if (parsed.list[k].id === String(requested)) { chosen = parsed.list[k]; break; }
      }
    }
    if (!chosen && playable.length) chosen = playable[0];
    if (!chosen && valid.length) chosen = valid[0];
    if (!chosen && parsed.list.length) chosen = parsed.list[0];

    var sdrSource = (payload && (payload.source || payload.provider)) || (presence.entry && presence.entry.source) || 'sdr.monitor.v1';
    var sdrObservedMs = U.parseTime(U.pick(payload, ['observed_at', 'timestamp', 'time', 'ts_utc']));
    var sdrAge = presence.ageMs;
    var sdrAgeText = null;
    if (view.status !== 'ok' && sdrObservedMs !== null) {
      // Degradado: a idade que importa é a do catálogo publicado, não a do
      // recebimento — nunca rotular catálogo velho como "atualizado agora".
      sdrAge = ctx.now - sdrObservedMs;
      sdrAgeText = 'catálogo obs ' + U.fmtClock(sdrObservedMs) + ' (' + U.fmtAge(sdrAge) + ')';
    } else if (sdrAge !== null) {
      sdrAgeText = (view.status !== 'ok' ? 'sem atualização ' : 'atualizado ') + U.fmtAge(sdrAge);
    }
    view.meta = 'fonte: ' + sdrSource +
      ' · ' + parsed.list.length + ' stream' + (parsed.list.length === 1 ? '' : 's') +
      (sdrAgeText ? ' · ' + sdrAgeText : '');
    view.data = {
      streams: parsed.list,
      selected: chosen,
      selectedValid: isPlayable(chosen),
      note: chosen && U.isHttpUrl(chosen.url) && !isPlayable(chosen)
        ? 'stream ' + String(chosen.type || 'html').toUpperCase() + ' — página interativa do provedor; player embutido indisponível'
        : null,
      runtime: runtime.state,
      runtimeError: runtime.error,
      source: (presence.entry && presence.entry.source) || null
    };
    return view;
  }

  function showNoStreamOption(label) {
    U.clear(refs.select);
    var opt = document.createElement('option');
    opt.value = '';
    opt.textContent = label;
    opt.disabled = true;
    opt.selected = true;
    refs.select.appendChild(opt);
    optionsSignature = '';
  }

  function syncOptions(d, view) {
    if (!d.streams.length) {
      showNoStreamOption('— sem stream no contrato —');
      selectedId = null;
      return;
    }
    var signature = d.streams.map(function (s) { return s.id + '|' + s.url + '|' + s.name; }).join('||');
    if (signature !== optionsSignature) {
      optionsSignature = signature;
      U.clear(refs.select);
      for (var i = 0; i < d.streams.length; i++) {
        var opt = document.createElement('option');
        opt.value = d.streams[i].id;
        opt.textContent = d.streams[i].name + (d.streams[i].airport && d.streams[i].name.indexOf(d.streams[i].airport) === -1 ? ' · ' + d.streams[i].airport : '');
        refs.select.appendChild(opt);
      }
    }
    if (d.selected) {
      selectedId = d.selected.id;
      refs.select.value = selectedId;
    } else {
      selectedId = null;
    }
  }

  function setControls(allowed, view) {
    refs.select.disabled = !allowed;
    refs.play.disabled = !allowed || !view.data || !view.data.selectedValid;
    refs.pause.disabled = !allowed || (runtime.state !== 'tocando' && runtime.state !== 'carregando');
  }

  function clearAudio() {
    if (!audio) return;
    try { audio.pause(); } catch (e) { /* noop */ }
    if (audio.getAttribute('src')) {
      audio.removeAttribute('src');
      try { audio.load(); } catch (e) { /* noop */ }
    }
    runtime.state = 'parado';
    runtime.error = null;
  }

  function render(view, ctx) {
    var d = view.data;

    if (view.status === 'absent') {
      clearAudio();
      currentUrl = null;
      lastStatus = view.status;
      selectedId = null;
      showNoStreamOption('— stream ausente —');
      controlsAllowed = false;
      refs.select.disabled = true;
      refs.play.disabled = true;
      refs.pause.disabled = true;
      U.setText(refs.player, 'player: sem contrato — nada é tocado');
      U.setText(refs.detail, '');
      refs.warn.style.display = '';
      refs.warn.className = 'kb-inline-warn is-absent';
      U.setText(refs.warn, 'SEM FONTE — ' + (view.reason || 'sdr.monitor.v1 ausente no relay') + '. Stream ausente não vira silêncio válido.');
      refs.root.classList.add('is-empty');
      return;
    }

    if (!d) {
      clearAudio();
      currentUrl = null;
      lastStatus = view.status;
      showNoStreamOption('— aguardando contrato —');
      controlsAllowed = false;
      refs.select.disabled = true;
      refs.play.disabled = true;
      refs.pause.disabled = true;
      U.setText(refs.player, 'player: aguardando contrato');
      U.setText(refs.detail, '');
      refs.warn.style.display = '';
      refs.warn.className = 'kb-inline-warn is-degraded';
      U.setText(refs.warn, 'AGUARDANDO — ' + (view.reason || 'sdr.monitor.v1 no relay'));
      refs.root.classList.add('is-empty');
      return;
    }

    refs.root.classList.remove('is-empty');
    lastStatus = view.status;
    syncOptions(d, view);

    var allowed = view.status === 'ok' && d.selectedValid;
    if (allowed !== controlsAllowed) {
      controlsAllowed = allowed;
      if (!allowed) clearAudio();
    }

    // Aponta o alvo do play, mas NUNCA chama play() nem carrega áudio aqui:
    // o primeiro byte só é buscado por gesto explícito do operador.
    currentUrl = allowed && d.selected && U.isHttpUrl(d.selected.url) ? d.selected.url : null;
    setControls(allowed, view);

    if (runtime.state === 'tocando') U.setText(refs.player, 'player: tocando — ' + (d.selected ? d.selected.name : ''));
    else if (runtime.state === 'carregando') U.setText(refs.player, 'player: abrindo stream — aguardando áudio de ' + (d.selected ? d.selected.name : 'stream'));
    else if (runtime.state === 'erro') U.setText(refs.player, 'player: erro — ' + (runtime.error || 'falha ao abrir o stream'));
    else if (allowed) U.setText(refs.player, 'player: parado — play manual (sem autoplay)');
    else if (view.status === 'ok' && d.note) U.setText(refs.player, 'player: ' + d.note);
    else U.setText(refs.player, 'player: bloqueado — contrato não está ok');

    var detail = [];
    if (d.selected) {
      detail.push(streamLabel(d.selected));
      if (d.selected.flag) detail.push('flag: ' + d.selected.flag);
    }
    if (d.note) detail.push(d.note);
    U.setText(refs.detail, detail.join(' · '));

    if (view.status === 'degraded') {
      refs.warn.style.display = '';
      refs.warn.className = 'kb-inline-warn is-degraded';
      U.setText(refs.warn, 'DEGRADADO — ' + (view.reason || 'fonte degradada') + '. Play/pause desabilitados; nenhum áudio iniciado.');
    } else {
      refs.warn.style.display = 'none';
      U.setText(refs.warn, '');
    }
  }

  function play() {
    if (!audio || !currentUrl) {
      runtime.state = 'erro';
      runtime.error = 'nenhum stream válido selecionado';
      if (KB.refresh) KB.refresh();
      return;
    }
    if (audio.getAttribute('src') !== currentUrl) {
      audio.setAttribute('src', currentUrl);
      try { audio.load(); } catch (e) { /* noop */ }
      runtime.state = 'parado';
      runtime.error = null;
    }
    var promise = audio.play();
    runtime.state = 'carregando';
    runtime.error = null;
    if (KB.refresh) KB.refresh();
    if (promise && typeof promise.catch === 'function') {
      promise.catch(function (err) {
        if (err && err.name === 'AbortError') {
          // Pausa durante o carregamento é ação do operador, não erro de fonte.
          runtime.state = 'parado';
          runtime.error = null;
        } else {
          runtime.state = 'erro';
          runtime.error = err && err.message ? err.message : 'play() rejeitado pelo navegador';
        }
        if (KB.refresh) KB.refresh();
      });
    }
  }

  KB.registerPanel({
    id: 'sdr',
    title: 'Monitor SDR',
    order: 40,
    mount: function (body) {
      var root = U.el('div', 'kb-sdr');
      refs.root = root;

      var controls = U.el('div', 'kb-sdr-controls');
      refs.select = U.el('select', 'kb-sdr-select');
      refs.select.setAttribute('aria-label', 'Selecionar stream SDR');
      refs.select.disabled = true;

      refs.play = U.el('button', 'kb-sdr-btn kb-sdr-play', 'Play');
      refs.play.type = 'button';
      refs.play.setAttribute('aria-label', 'Tocar stream selecionado');
      refs.play.disabled = true;

      refs.pause = U.el('button', 'kb-sdr-btn kb-sdr-pause', 'Pause');
      refs.pause.type = 'button';
      refs.pause.setAttribute('aria-label', 'Pausar stream');
      refs.pause.disabled = true;

      controls.appendChild(refs.select);
      controls.appendChild(refs.play);
      controls.appendChild(refs.pause);

      refs.player = U.el('div', 'kb-sdr-player', 'player: sem contrato — nada é tocado');
      refs.detail = U.el('div', 'kb-sdr-detail', '');
      refs.warn = U.el('div', 'kb-inline-warn');
      refs.warn.style.display = 'none';

      audio = document.createElement('audio');
      audio.preload = 'none';
      audio.className = 'kb-sdr-audio';

      audio.addEventListener('playing', function () {
        runtime.state = 'tocando';
        runtime.error = null;
        if (KB.refresh) KB.refresh();
      });
      audio.addEventListener('pause', function () {
        if (runtime.state !== 'erro') runtime.state = 'parado';
        if (KB.refresh) KB.refresh();
      });
      audio.addEventListener('error', function () {
        if (!audio.getAttribute('src')) return;
        runtime.state = 'erro';
        runtime.error = 'stream não abriu (' + (audio.error ? 'código ' + audio.error.code : 'erro') + ')';
        if (KB.refresh) KB.refresh();
      });

      refs.play.addEventListener('click', play);
      refs.pause.addEventListener('click', function () {
        if (audio) {
          try { audio.pause(); } catch (e) { /* noop */ }
        }
        runtime.state = 'parado';
        runtime.error = null;
        if (KB.refresh) KB.refresh();
      });
      refs.select.addEventListener('change', function () {
        selectedId = refs.select.value;
        if (audio) {
          try { audio.pause(); } catch (e) { /* noop */ }
        }
        if (KB.refresh) KB.refresh();
      });

      root.appendChild(controls);
      root.appendChild(refs.player);
      root.appendChild(refs.detail);
      root.appendChild(refs.warn);
      root.appendChild(audio);
      body.appendChild(root);
    },
    computeView: computeView,
    render: render
  });
})();
