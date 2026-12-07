/*
 * radio.test.mjs — M1.1: engine puro + tap read-only do rádio ativo.
 * Gate A: com o tier superior fora do ar, o engine cai para T0 chatter +
 * sim-comms em < 5 s, sem inventar telemetria e mantendo SIM | LIVE | OFFLINE.
 * UMD: `require` devolve a factory; o teste a invoca sem `window`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const localRequire = createRequire(import.meta.url);
const makeEngine = localRequire('../../js/radio/engine.js');
const makeClient = localRequire('../../js/radio/client.js');
const makeValidators = localRequire('../../js/core/validators.js');

const V = makeValidators();
const ISO = '2026-12-06T12:00:00.000Z';

function makeClock(start = 1_000_000) {
  let t = start;
  return { now: () => t };
}

function makeRadio(clock) {
  return makeEngine(null, { validators: V, clock: clock.now })
    .create({ clock: clock.now, validators: V });
}

function response(overrides = {}) {
  return {
    kind: 'response', adapter_type: 'chatter', mode: 'sim-comms',
    ts_utc: ISO, ok: true, status: 'playing', health: 'healthy',
    ...overrides
  };
}

function frame(payload, topic = 'radio.state', receivedAt = 0, extra = {}) {
  return { topic, payload, source: 'radio-svc', seq: 1, receivedAt, ...extra };
}

function apply(engine, payload, at, topic = 'radio.state') {
  const result = engine.applyFrame(frame(payload, topic, at));
  assert.equal(result.ok, true, 'payload deveria ser válido: ' + JSON.stringify(result.errors));
  return result;
}


test('catálogo expõe T0..T4, modos, comandos e prazos do contrato', () => {
  const engine = makeRadio(makeClock());
  assert.equal(engine.contract, 'radio-engine/v1');
  assert.deepEqual(engine.tiers.map((t) => t.adapter_type), [
    'chatter', 'liveatc', 'sdr-local', 'sdr-web', 'mumble-propagation'
  ]);
  assert.deepEqual(engine.tiers.map((t) => t.tier), [0, 1, 2, 3, 4]);
  assert.deepEqual(engine.modes, ['sim-comms', 'radio-overlay', 'radio-only']);
  assert.deepEqual(engine.actions, ['tune', 'play', 'pause', 'mute', 'status', 'health']);
  assert.equal(engine.fallbackStaleMs, 4000);
  assert.equal(engine.fallbackDeadlineMs, 5000);
  assert.ok(engine.fallbackStaleMs < engine.fallbackDeadlineMs);
});

test('chatter tocando vira ON/SIM; tier externo vira ON/LIVE', () => {
  const clock = makeClock(10_000);
  const engine = makeRadio(clock);
  engine.setLink('CONECTADO');
  apply(engine, response(), 10_000);

  let snap = engine.snapshot(10_000);
  assert.equal(snap.visual, 'ON');
  assert.equal(snap.status, 'ok');
  assert.equal(snap.provenance, 'SIM');
  assert.equal(snap.effectiveTier, 0);
  assert.equal(snap.effectiveAdapterType, 'chatter');
  assert.equal(snap.effectiveMode, 'sim-comms');
  assert.equal(snap.presentCount, 1);
  assert.equal(snap.activeStatus, 'playing');
  assert.match(snap.meta, /1 adapter/);

  engine.selectTier(1);
  apply(engine, response({ adapter_type: 'liveatc' }), 10_100);
  snap = engine.snapshot(10_100);
  assert.equal(snap.visual, 'ON');
  assert.equal(snap.provenance, 'LIVE');
  assert.equal(snap.effectiveTier, 1);
});

test('adapter saudável parado ou mudo vira IDLE sem degradar o cartão', () => {
  const clock = makeClock(11_000);
  const engine = makeRadio(clock);
  engine.setLink('CONECTADO');
  apply(engine, response({ status: 'idle' }), 11_000);
  assert.equal(engine.snapshot(11_000).visual, 'IDLE');
  apply(engine, response({ status: 'paused' }), 11_100);
  assert.equal(engine.snapshot(11_100).visual, 'IDLE');
  apply(engine, response({ status: 'muted' }), 11_200);
  const snap = engine.snapshot(11_200);
  assert.equal(snap.visual, 'IDLE');
  assert.equal(snap.status, 'ok');
  assert.equal(snap.activeStatus, 'muted');
});

test('sem link fica STBY/OFFLINE; cache não sobrevive à queda do relay', () => {
  const clock = makeClock(12_000);
  const engine = makeRadio(clock);
  engine.setMode('radio-only');

  let snap = engine.snapshot(12_000);
  assert.equal(snap.visual, 'STBY');
  assert.equal(snap.status, 'absent');
  assert.equal(snap.provenance, 'OFFLINE');
  assert.equal(snap.effectiveMode, 'sim-comms');
  assert.match(snap.reason, /relay desconectado/);

  engine.setLink('CONECTADO');
  apply(engine, response(), 12_100);
  assert.equal(engine.snapshot(12_100).visual, 'ON');
  engine.setLink('DESCONECTADO');
  snap = engine.snapshot(12_100);
  assert.equal(snap.visual, 'STBY');
  assert.equal(snap.provenance, 'OFFLINE');
});

test('tier selecionado sem telemetria fica pendente, não inventa ON', () => {
  const clock = makeClock(13_000);
  const engine = makeRadio(clock);
  engine.setLink('CONECTADO');
  apply(engine, response(), 13_000);
  engine.selectTier(3);
  const snap = engine.snapshot(13_000);
  assert.equal(snap.visual, 'STBY');
  assert.equal(snap.pending, true);
  assert.match(snap.reason, /aguardando T3/);
  assert.equal(snap.presentCount, 1);
});


test('payload inválido é rejeitado e nunca vira estado', () => {
  const clock = makeClock(14_000);
  const engine = makeRadio(clock);
  engine.setLink('CONECTADO');

  const result = engine.applyFrame(frame({ adapters: [] }, 'radio.state', 14_000));
  assert.equal(result.ok, false);
  assert.ok(result.errors.length > 0);

  const snap = engine.snapshot(14_000);
  assert.equal(snap.visual, 'STBY');
  assert.equal(snap.presentCount, 0);
  assert.equal(snap.invalidCount, 1);
  assert.match(snap.reason, /inválido/);
  assert.equal(snap.lastInvalid.topic, 'radio.state');
});

test('comando como estado, tipo desconhecido e alias mumble são tratados', () => {
  const clock = makeClock(15_000);
  const engine = makeRadio(clock);
  engine.setLink('CONECTADO');

  const command = {
    kind: 'command', adapter_type: 'chatter', mode: 'sim-comms', ts_utc: ISO, action: 'play'
  };
  assert.equal(V.validateRadioAdapter(command).ok, true);
  const asState = engine.applyFrame(frame(command, 'radio.state', 15_000));
  assert.equal(asState.ok, false);
  assert.match(asState.errors.join(' '), /response/);
  assert.equal(engine.snapshot(15_000).presentCount, 0);

  apply(engine, response({ adapter_type: 'mumble' }), 15_100);
  assert.equal(engine.snapshot(15_100).presentCount, 1);

  const unknown = engine.applyFrame(frame(
    { ...response(), adapter_type: 'satellite' }, 'radio.state', 15_200
  ));
  assert.equal(unknown.ok, false);
  assert.equal(engine.snapshot(15_200).presentCount, 1, 'não inventa adapter novo');
});


test('Gate A: tier superior indisponível cai para T0 chatter + sim-comms', () => {
  const clock = makeClock(20_000);
  const engine = makeRadio(clock);
  engine.setLink('CONECTADO');
  apply(engine, response({ status: 'playing' }), 20_000);
  engine.selectTier(2);
  apply(engine, response({
    adapter_type: 'sdr-local', ok: false, status: 'error', health: 'unavailable',
    detail: 'dongle removido'
  }), 20_000);

  const snap = engine.snapshot(20_000);
  assert.equal(snap.fallbackActive, true);
  assert.equal(snap.visual, 'DEG');
  assert.equal(snap.status, 'degraded');
  assert.equal(snap.effectiveTier, 0);
  assert.equal(snap.effectiveAdapterType, 'chatter');
  assert.equal(snap.effectiveMode, 'sim-comms');
  assert.equal(snap.provenance, 'SIM');
  assert.match(snap.fallbackReason, /sdr-local/);
  assert.match(snap.fallbackReason, /fallback T0 chatter/);
  assert.match(snap.fallbackReason, /sim-comms/);
});

test('fallback por staleness acontece antes do prazo de 5 s', () => {
  const clock = makeClock(30_000);
  const engine = makeRadio(clock);
  engine.setLink('CONECTADO');
  apply(engine, response({ status: 'playing' }), 30_000);
  engine.selectTier(3);
  apply(engine, response({ adapter_type: 'sdr-web', status: 'playing' }), 30_000);

  assert.equal(engine.snapshot(30_000 + 3_999).fallbackActive, false);
  const snap = engine.snapshot(30_000 + 4_001);
  assert.equal(snap.fallbackActive, true);
  assert.equal(snap.effectiveTier, 0);
  assert.equal(snap.visual, 'DEG');
  assert.match(snap.fallbackReason, /sem atualização/);
  assert.ok(4_001 < snap.fallbackDeadlineMs, 'decisão precisa caber no prazo de 5 s');
});

test('sem T0 saudável o fallback escolhe o tier saudável mais próximo', () => {
  const clock = makeClock(40_000);
  const engine = makeRadio(clock);
  engine.setLink('CONECTADO');
  engine.selectTier(2);
  apply(engine, response({ adapter_type: 'liveatc', status: 'playing' }), 40_000);
  apply(engine, response({
    adapter_type: 'sdr-local', ok: false, status: 'degraded', health: 'degraded'
  }), 40_000);

  const snap = engine.snapshot(40_000);
  assert.equal(snap.fallbackActive, true);
  assert.equal(snap.effectiveTier, 1);
  assert.equal(snap.effectiveAdapterType, 'liveatc');
  assert.equal(snap.effectiveMode, 'sim-comms');
  assert.equal(snap.provenance, 'LIVE');
});

test('se nem T0 está saudável o fallback aponta T0 e mantém DEG', () => {
  const clock = makeClock(50_000);
  const engine = makeRadio(clock);
  engine.setLink('CONECTADO');
  engine.selectTier(3);
  apply(engine, response({ ok: false, status: 'error', health: 'unavailable' }), 50_000);
  apply(engine, response({
    adapter_type: 'sdr-web', ok: false, status: 'error', health: 'unavailable'
  }), 50_000);

  const snap = engine.snapshot(50_000);
  assert.equal(snap.fallbackActive, true);
  assert.equal(snap.effectiveTier, 0);
  assert.equal(snap.visual, 'DEG');
  assert.equal(snap.status, 'degraded');
});

test('tópico radio.degraded marca o adapter e o painel nomeia a razão', () => {
  const clock = makeClock(60_000);
  const engine = makeRadio(clock);
  engine.setLink('CONECTADO');
  apply(engine, response({ status: 'playing' }), 60_000);
  apply(engine, response({ status: 'playing', detail: 'antena desconectada' }),
    60_000, 'radio.degraded');

  const snap = engine.snapshot(60_000);
  assert.equal(snap.adapters[0].visual, 'DEG');
  assert.equal(snap.visual, 'DEG');
  assert.match(snap.reason, /antena desconectada/);
});


test('tune exige frequência na faixa aeronáutica e valida o comando', () => {
  const clock = makeClock(70_000);
  const engine = makeRadio(clock);
  const ok = engine.buildCommand('tune', { freq_mhz: 118.4 });
  assert.equal(ok.ok, true);
  assert.equal(ok.command.kind, 'command');
  assert.equal(ok.command.action, 'tune');
  assert.equal(ok.command.freq_mhz, 118.4);
  assert.equal(ok.command.ts_utc, new Date(70_000).toISOString());
  assert.equal(engine.buildCommand('tune').ok, false, 'tune sem freq');
  assert.equal(engine.buildCommand('tune', { freq_mhz: 200 }).ok, false, 'fora da faixa');
  assert.equal(engine.buildCommand('tune', { freq_mhz: 'abc' }).ok, false);
});

test('play/pause/mute/status/health registram intenção local; tune fixa frequência', () => {
  const clock = makeClock(80_000);
  const engine = makeRadio(clock);
  for (const action of ['play', 'pause', 'mute', 'status', 'health']) {
    const built = engine.buildCommand(action);
    assert.equal(built.ok, true, action + ' deveria ser válido');
    assert.equal(engine.applyCommand(built.command).ok, true);
    assert.equal(engine.snapshot(80_000).lastCommand.action, action);
  }
  const tune = engine.buildCommand('tune', { freq_mhz: 121.9 });
  engine.applyCommand(tune.command);
  const snap = engine.snapshot(80_000);
  assert.equal(snap.lastCommand.freq_mhz, 121.9);
  assert.equal(snap.tunedFreq, 121.9);
  assert.equal(snap.reportedFreq, null, 'não inventa frequência reportada');
});

test('comando inválido, ação desconhecida e ganho fora da faixa são rejeitados', () => {
  const clock = makeClock(90_000);
  const engine = makeRadio(clock);
  assert.equal(engine.buildCommand('destroy').ok, false);
  assert.equal(engine.buildCommand('play', { gain_db: 20 }).ok, false);
  assert.equal(engine.buildCommand('play', { mode: 'turbo' }).ok, false);
  assert.equal(engine.buildCommand('play', { adapter_type: 'satellite' }).ok, false);
  assert.equal(engine.applyCommand(null).ok, false);
  assert.equal(engine.applyCommand({ kind: 'response' }).ok, false);
});

test('seletores de tier/modo/link validam e reset devolve o estado inicial', () => {
  const clock = makeClock(95_000);
  const engine = makeRadio(clock);
  assert.equal(engine.selectTier(5).ok, false);
  assert.equal(engine.selectTier(1.5).ok, false);
  assert.equal(engine.selectTier('1').ok, false);
  assert.equal(engine.selectTier(4).ok, true);
  assert.equal(engine.setMode('turbo').ok, false);
  assert.equal(engine.setMode('radio-only').ok, true);
  assert.equal(engine.snapshot(95_000).mode, 'radio-only');
  assert.equal(engine.setLink('OFFLINE').ok, false);
  assert.equal(engine.setLink('CONECTANDO').ok, true);
  assert.equal(engine.snapshot(95_000).link, 'CONECTANDO');

  engine.setLink('CONECTADO');
  engine.selectTier(2);
  engine.setMode('radio-overlay');
  apply(engine, response(), 95_000);
  engine.applyCommand(engine.buildCommand('play').command);
  engine.reset();
  const snap = engine.snapshot(95_000);
  assert.equal(snap.link, 'DESCONECTADO');
  assert.equal(snap.selectedTier, 0);
  assert.equal(snap.mode, 'sim-comms');
  assert.equal(snap.presentCount, 0);
  assert.equal(snap.lastCommand, null);
  assert.equal(snap.tunedFreq, null);
});


function makeBus() {
  const events = [];
  return { events, emit(event, payload) { events.push({ event, payload }); }, register() {} };
}

function makeRadioClient(clock, bus) {
  const engine = makeRadio(clock);
  engine.setLink('CONECTADO');
  const client = makeClient(null, { validators: V }).create({
    engine, validators: V, foton: bus, clock: clock.now,
    url: 'ws://localhost:9001/kneeboard'
  });
  return { engine, client };
}

test('client ignora outros tópicos e rejeita envelope quebrado', () => {
  const clock = makeClock(110_000);
  const bus = makeBus();
  const { client } = makeRadioClient(clock, bus);
  assert.equal(client._handleMessage(JSON.stringify({ topic: 'sim.state', payload: {} })).ignored, true);
  assert.equal(bus.events.length, 0);
  assert.equal(client._handleMessage('não é json').ok, false);
  assert.equal(client._handleMessage(JSON.stringify({ payload: {} })).ok, false);
  assert.equal(client._handleMessage(JSON.stringify({ topic: 'radio.state' })).ok, false);
  const status = client.getStatus();
  assert.equal(status.rejected, 3);
  assert.equal(status.messages, 0);
});

test('client entrega radio.state ao engine/store e marca SIM ou LIVE', () => {
  const clock = makeClock(120_000);
  const bus = makeBus();
  const { engine, client } = makeRadioClient(clock, bus);

  const first = client._handleMessage(JSON.stringify({
    topic: 'radio.state', payload: response(), source: 'radio-svc', seq: 7, ts_utc: ISO
  }));
  assert.equal(first.ok, true);
  assert.equal(engine.snapshot(120_000).visual, 'ON');
  assert.equal(client.getStatus().messages, 1);
  assert.equal(bus.events.length, 1);
  const event = bus.events[0];
  assert.equal(event.event, 'transport:frame');
  assert.equal(event.payload.topic, 'radio.state');
  assert.equal(event.payload.provenance, 'SIM');
  assert.equal(event.payload.seq, 7);
  assert.equal(V.validateFrame(event.payload).ok, true, 'store precisa aceitar o quadro');

  client._handleMessage(JSON.stringify({
    topic: 'radio.state', payload: response({ adapter_type: 'liveatc' })
  }));
  assert.equal(bus.events[1].payload.provenance, 'LIVE');
});

test('client rejeita payload inválido, alimenta o engine e avisa o painel', () => {
  const clock = makeClock(140_000);
  const bus = makeBus();
  const { engine, client } = makeRadioClient(clock, bus);
  const invalids = [];
  client.onInvalid((item) => invalids.push(item));
  const result = client._handleMessage(JSON.stringify({
    topic: 'radio.state', payload: { adapters: [] }
  }));
  assert.equal(result.ok, false);
  assert.equal(client.getStatus().rejected, 1);
  assert.equal(invalids.length, 1);
  assert.equal(bus.events.length, 0, 'payload inválido não vai para o store');
  assert.equal(engine.snapshot(140_000).presentCount, 0);
  assert.match(engine.snapshot(140_000).reason, /inválido/);
});

test('client abre, recebe, reconecta e encerra o WebSocket', () => {
  const clock = makeClock(150_000);
  const bus = makeBus();
  const timers = [];
  const sockets = [];
  function FakeWebSocket(url) {
    this.url = url;
    this.readyState = 0;
    sockets.push(this);
  }
  FakeWebSocket.prototype.close = function () {
    this.readyState = 3;
    if (this.onclose) this.onclose();
  };

  const engine = makeRadio(clock);
  const client = makeClient(null, { validators: V }).create({
    engine, validators: V, foton: bus, clock: clock.now,
    WebSocket: FakeWebSocket,
    location: { hostname: 'localhost', search: '' },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: () => {},
    firstDelayMs: 0
  });
  const frames = [];
  const statuses = [];
  client.onFrame((item) => frames.push(item));
  client.onStatus((item) => statuses.push(item));

  assert.equal(client.connect(), true);
  assert.equal(sockets.length, 0, 'primeira conexão é agendada');
  timers.shift()();
  assert.equal(sockets.length, 1);
  assert.equal(client.getStatus().state, 'CONECTANDO');

  sockets[0].readyState = 1;
  sockets[0].onopen();
  assert.equal(client.getStatus().state, 'CONECTADO');
  assert.equal(client.getStatus().attempts, 0);

  sockets[0].onmessage({ data: JSON.stringify({ topic: 'radio.state', payload: response() }) });
  assert.equal(frames.length, 1);
  assert.equal(engine.snapshot(150_000).visual, 'ON');

  sockets[0].readyState = 3;
  sockets[0].onclose();
  assert.equal(client.getStatus().state, 'DESCONECTADO');
  assert.equal(client.getStatus().attempts, 1);
  assert.ok(timers.length > 0, 'reconexão agendada');

  client.stop();
  assert.equal(client.getStatus().state, 'DESCONECTADO');
  assert.ok(statuses.length >= 3);
});

test('client sem WebSocket degrada em vez de fingir conexão', () => {
  const clock = makeClock(160_000);
  const engine = makeRadio(clock);
  const client = makeClient(null, { validators: V }).create({
    engine, validators: V, foton: makeBus(), clock: clock.now,
    WebSocket: null,
    location: { hostname: 'localhost', search: '' },
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout: () => {}
  });
  client.connect();
  const status = client.getStatus();
  assert.equal(status.state, 'DESCONECTADO');
  assert.match(status.lastError, /WebSocket indisponível/);
});

test('resolveUrl aceita override local e ignora override remoto', () => {
  const api = makeClient(null, { validators: V });
  assert.equal(
    api.resolveUrl({ hostname: '127.0.0.1', search: '?radio_ws=ws://localhost:9100/radio' }),
    'ws://localhost:9100/radio'
  );
  assert.equal(
    api.resolveUrl({ hostname: 'hud.example.com', search: '?radio_ws=ws://localhost:9100/radio' }),
    'ws://hud.example.com:9001/kneeboard'
  );
  assert.equal(
    api.resolveUrl({ hostname: 'localhost', search: '?radio_ws=javascript:alert(1)' }),
    'ws://localhost:9001/kneeboard'
  );
});
