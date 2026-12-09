// shell.js - Mockup-parity shell wired to real HUD runtime (Onda 0, read-only).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const q = (s, r=document) => r.querySelector(s);
  const qa = (s, r=document) => Array.from(r.querySelectorAll(s));
  const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
  const fmtInt = (n)=> (isFinite(n)? String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g,'\u2009'):'—');
  const pad3 = (n)=> String(((Math.round(n)%360)+360)%360).padStart(3,'0');
  const fmtSigned = (n)=> (n>=0?'+':'−') + fmtInt(Math.abs(n));
  const esc = (s)=>String(s??'').replace(/[&<>"]/g,c=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
  const hhmmssZ = (d)=>`${String(d.getUTCHours()).padStart(2,'0')}:${String(d.getUTCMinutes()).padStart(2,'0')}:${String(d.getUTCSeconds()).padStart(2,'0')}Z`;
  const reducedMotion = ()=> document.documentElement.dataset.motion==='reduced' || (document.documentElement.dataset.motion==='auto' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const PREFS_KEY='fotonfsx.hud.prefs.v4';
  const prefs = { motion:'auto', contrast:false, trails:true, labels:true, sort:'dist', source:'auto', wsUrl:(window.FOTON_SETTINGS&&window.FOTON_SETTINGS.wsUrl)||'ws://127.0.0.1:9001/sim', drawer:'expanded', drawerTab:'avionics', follow:true, layers:{route:true,wx:true,wind:false,traffic:true,airways:false,rings:true,sat:true,elev:true,fires:true,metar:true,'traffic-enr':true}, leftOpen:true, rightOpen:true, seenHelp:false };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREFS_KEY)||'{}')); } catch(e){}
  prefs.layers = Object.assign({route:true,wx:true,wind:false,traffic:true,airways:false,rings:true}, prefs.layers);
  const savePrefs=()=>{ try{ localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); }catch(e){} };

  const S = { own:null, vas:null, wx:null, traffic:{}, radio:null, plan:null, selectedId:null, selTab:'flight', alerts:[], alertMap:new Map(), vasLevel:0, recOn:false, rec:[], recCap:7200, bootAt:Date.now(), lastFrameAt:0, hist:{alt:[],ias:[],vs:[],ram:[],perAc:new Map()}, fps:0, frames:0, bad:0, stamps:[] };
  const HIST_LEN=60;
  // CENA 3: câmera orbital da vista 3D (drag orbita, wheel/pinça zoom,
  // setas orbitam, duplo clique reenquadra). Alvo fixo = aeronave própria.
  let spaceCam = { dist: 26000, az: 40, el: 25, planes: false, ready: false };

  function pushHist(id,key,v){ if(!S.hist.perAc.has(id)) S.hist.perAc.set(id,{alt:[],ias:[],vs:[],gs:[]}); const b=S.hist.perAc.get(id)[key]; b.push(v); if(b.length>HIST_LEN) b.shift(); }
  const getHist=(id,key)=>((S.hist.perAc.get(id)||{})[key]||[]);

  function setTxt(id,t){ const el=$(id); if(el && el.textContent!==t) el.textContent=t; }
  function setHTML(id,h){ const el=$(id); if(el) el.innerHTML=h; }
  function showEl(id,on){ const el=$(id); if(el) el.classList.toggle('show', !!on); }

  function toast(type,title,msg,opts={}){
    const stack=$('toastStack'); if(!stack) return;
    while(stack.children.length>=4) stack.firstChild.remove();
    const el=document.createElement('div'); el.className='toast '+type; el.setAttribute('role','status');
    const ico={info:'ℹ',ok:'●',warn:'▲',crit:'◆'}[type]||'ℹ';
    el.innerHTML=`<i class="toast-ico">${ico}</i><div class="toast-body"><strong>${esc(title)}</strong>${esc(msg)}</div><button class="toast-close" aria-label="Dispensar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 6L6 18M6 6l12 12"/></svg></button>`;
    let t=null; const kill=()=>{ if(t) clearTimeout(t); el.remove(); };
    el.querySelector('.toast-close').addEventListener('click',kill);
    stack.appendChild(el);
    if(!opts.sticky){ t=setTimeout(kill,6500); el.addEventListener('pointerenter',()=>{ if(t) clearTimeout(t); }); el.addEventListener('pointerleave',()=>{ t=setTimeout(kill,2500); }); }
  }

  function getStorePayload(topic){ try{ return window.HUD_STORE && window.HUD_STORE.getPayload ? window.HUD_STORE.getPayload(topic) : null; }catch(e){return null;} }
  function getTransport(){ try{ return window.HUD_TRANSPORT && window.HUD_TRANSPORT.getState ? window.HUD_TRANSPORT.getState() : null; }catch(e){return null;} }
  function getTransportMetrics(){ try{ return window.HUD_TRANSPORT && window.HUD_TRANSPORT.getMetrics ? window.HUD_TRANSPORT.getMetrics() : null; }catch(e){return null;} }
  function getLoopMetrics(){ try{ return window.HUD_LOOP && window.HUD_LOOP.getMetrics ? window.HUD_LOOP.getMetrics() : null; }catch(e){return null;} }
  function getStoreStats(){ try{ return window.HUD_STORE && window.HUD_STORE.getStats ? window.HUD_STORE.getStats() : null; }catch(e){return null;} }

  function readOwn(){
    const p = getStorePayload('sim.state') || null;
    if(!p) return S.own;
    const callsign = p.callsign || p.aircraft_id || p.id || 'OWN';
    return { callsign, type: p.aircraft_type || p.type || 'Aeronave', lat:+p.lat, lon:+p.lon, alt:+(p.alt_ft ?? p.alt ?? 0), hdg:+(p.hdg_deg ?? p.hdg ?? 0), ias:+(p.ias_kts ?? p.ias ?? 0), gs:+(p.gs_kts ?? p.gs ?? p.ias_kts ?? 0), vs:+(p.vs_fpm ?? p.vs ?? 0), windDir:+(p.wind_dir_deg ?? p.windDir ?? 0), windKt:+(p.wind_kt ?? p.windKt ?? 0), oat:+(p.oat_c ?? p.oat ?? NaN), qnh:+(p.qnh_hpa ?? p.qnh ?? NaN), fuelKg:+(p.fuel_kg ?? p.fuelKg ?? NaN), burnKgh:+(p.burn_kgh ?? p.burnKgh ?? NaN), weightKg:+(p.weight_kg ?? p.weightKg ?? NaN), cg:+(p.cg_pct ?? p.cg ?? NaN), trim:+(p.trim_pct ?? p.trim ?? NaN), source:'sim.state', ts_utc:p.ts_utc||null };
  }
  function readVas(){
    const p = getStorePayload('vas.metrics') || null;
    if(!p) return S.vas;
    const gib = typeof p.gib === 'number' ? p.gib : (typeof p.fsx_vas_bytes === 'number' ? p.fsx_vas_bytes/1073741824 : NaN);
    return { gib, servicesGib: typeof p.services_ram_bytes==='number'? p.services_ram_bytes/1073741824 : NaN, alert:p.alert_level||null, ts_utc:p.ts_utc||null };
  }
  function readTraffic(){
    const eng = window.HUD_TRAFFIC && window.HUD_TRAFFIC.getState ? window.HUD_TRAFFIC.getState() : null;
    const out={};
    if(eng && Array.isArray(eng.aircraft)){
      eng.aircraft.forEach(a=>{ const id=a.callsign||a.icao24||'AC'; out[id]={callsign:id,type:a.aircraft_type||'Tráfego',lat:+a.lat,lon:+a.lon,alt:+(a.alt_ft??0),hdg:+(a.heading_deg??a.hdg??0),gs:+(a.ground_speed_kt??a.gs??0),ias:+(a.ias??a.ground_speed_kt??0),vs:+(a.vs_fpm??0),age_s:a.age_s,on_ground:a.on_ground,stale:!!eng.stale,degraded:!!eng.degraded,source:eng.source||'traffic'}; });
      return {map:out, meta:eng};
    }
    return {map:S.traffic, meta:null};
  }
  function readWx(){
    const eng = window.HUD_WEATHER && window.HUD_WEATHER.getState ? window.HUD_WEATHER.getState() : null;
    if(eng && eng.data){
      const d=eng.data; return { stations:[{ icao:d.station||'METAR', lat:d.lat, lon:d.lon, raw:d.metar||'—', cat:d.flight_category||'—', windDir:+(d.wind_dir_deg??0), windKt:+(d.wind_kt??0), visM: d.visibility_sm!=null? d.visibility_sm*1609.34 : NaN, temp:+(d.temp_c??NaN), dew:+(d.dewpoint_c??NaN), qnh:+(d.altim_hpa??NaN), obsAgeMin: d.observed_at? Math.max(0,(Date.now()-Date.parse(d.observed_at))/60000):NaN, source:d.source||'weather', stale:!!d.stale, degraded:!!d.degraded, reason:d.reason }], meta:eng };
    }
    return {stations:[], meta:null};
  }
  function readRadio(){
    // prefer engine state when available (blind feature surface)
    try {
      const eng = window.HUD_RADIO && window.HUD_RADIO.getState ? window.HUD_RADIO.getState() : null;
      if (eng && Array.isArray(eng.adapters) && eng.adapters.length) return { adapters: eng.adapters, meta: eng };
    } catch (e) {}
    const p=getStorePayload('radio.state')||getStorePayload('radio.adapter')||getStorePayload('radio.degraded');
    if(p && Array.isArray(p.adapters)) return p;
    if(p && p.adapter_type) return { adapters:[{id:p.adapter_type,name:p.adapter_type,freq:p.freq_mhz? (p.freq_mhz+' MHz'):'—',tier:0,status:p.status||'idle',signal:p.health==='healthy'?4:(p.health==='degraded'?1:0),mode:p.mode,action:p.action,health:p.health,detail:p.detail}] };
    return S.radio;
  }

  function isStale(lastMs, ms){ return !lastMs || (Date.now()-lastMs)>ms; }
  function setFollow(v){ S.follow=v; prefs.follow=v; savePrefs(); const b=$('btnFollow'); if(b){ b.classList.toggle('active',v); b.setAttribute('aria-pressed',String(v)); } try{ if(window.FOTON){ const map=FOTON.get && FOTON.get('map'); if(map && map.setFollow) map.setFollow(v); FOTON.emit && FOTON.emit('ui:follow',{follow:v}); } }catch(e){} }
  function setDrawer(state){ document.documentElement.dataset.drawer=state; prefs.drawer=state; savePrefs(); const collapsed=state==='collapsed'; const chev=$('drawerChevron'); if(chev) chev.style.transform=collapsed?'rotate(180deg)':'rotate(0deg)'; const t=$('drawerToggle'); if(t){ t.setAttribute('aria-expanded',String(!collapsed)); t.setAttribute('aria-label',collapsed?'Expandir drawer':'Recolher drawer'); } syncViewTabs(); }
  function setDrawerTab(pane){ S.drawerTab=pane; prefs.drawerTab=pane; savePrefs(); qa('.drawer-tab').forEach(t=>{ const on=t.dataset.pane===pane; t.classList.toggle('active',on); t.setAttribute('aria-selected',String(on)); }); qa('.drawer-pane').forEach(p=>p.classList.toggle('active',p.dataset.pane===pane)); if(document.documentElement.dataset.drawer==='collapsed') setDrawer('expanded'); syncViewTabs(); }
  function syncViewTabs(){ const collapsed=document.documentElement.dataset.drawer==='collapsed'; const view=collapsed?'map':(S.drawerTab==='altimetry'?'profile':S.drawerTab==='3d'?'3d':'map'); qa('.view-tab').forEach(t=>t.classList.toggle('active',t.dataset.view===view)); }
  function setSidebar(side, open, persist=true){ const el = side==='l'?$('sidebarL'):$('sidebarR'); const btn = side==='l'?$('btnLeft'):$('btnRight'); if(side==='l') S.leftOpen=open; else S.rightOpen=open; if(el) el.classList.toggle('closed', !open); if(btn) btn.setAttribute('aria-expanded', String(open)); document.documentElement.dataset['sidebar'+(side==='l'?'L':'R')] = open ? 'open' : 'closed';
    const overlay = window.innerWidth<=1024 && (S.leftOpen||S.rightOpen); $('scrim')?.classList.toggle('show', !!overlay); if(persist && window.innerWidth>1024){ prefs.leftOpen=S.leftOpen; prefs.rightOpen=S.rightOpen; savePrefs(); } }

  // CENA 4: sincroniza a visibilidade real de cada camada (overlay do mapa z
  // 3-11 + setters do HUD_MAP) com prefs.layers. Chamado no boot e a cada clique.
  // Não é cego: desligar remove a camada do mapa, não apenas do botão.
  function syncLayerToMap(layer,on){
    try{
      const map = window.FOTON && FOTON.get && FOTON.get('map');
      if(!map) return;
      if(layer==='traffic' && map.setShowTraffic) map.setShowTraffic(on);
      if(layer==='traffic-enr' && map.setShowTraffic) map.setShowTraffic(on);
      if(layer==='route' && map.setShowRoute) map.setShowRoute(on);
      if(layer==='wx' && map.setShowWeather) map.setShowWeather(on);
      if(layer==='clouds' && map.setShowWeather) map.setShowWeather(on);
      if(layer==='wind' && map.setShowWind) map.setShowWind(on);
      if(layer==='airways' && map.setShowAirways) map.setShowAirways(on);
      if(layer==='rings' && map.setShowRings){ map.setShowRings(on); if(window.FOTON_SETTINGS) window.FOTON_SETTINGS.showRings=!!on; const sw=$('swRings'); if(sw) sw.setAttribute('aria-checked', String(!!on)); persistAdvancedSettings(); }
      if(layer==='sat' && map.setLayer) map.setLayer('sat');
      if(layer==='topo' && map.setLayer) map.setLayer('topo');
      if(layer==='osm' && map.setLayer) map.setLayer('osm');
      if(layer==='elev' && map.setShowTerrain) map.setShowTerrain(on);
      if(layer==='fires' && map.setShowFires) map.setShowFires(on);
      if(layer==='metar' && map.setShowMetar) map.setShowMetar(on);
    }catch(e){}
  }

  function pushAlert(level,text,source){ S.alerts.unshift({id:String(Math.random()).slice(2),level,text,source:source||'hud',ts:Date.now(),acked:false}); if(S.alerts.length>100) S.alerts.length=100; renderAlerts(); updateAlertBadge(); }
  function updateAlertBadge(){ const n=S.alerts.filter(a=>!a.acked).length; const badge=$('alertCount'); if(badge){ badge.textContent=String(n); badge.classList.toggle('hidden', n===0); badge.classList.toggle('warn', !S.alerts.some(a=>!a.acked && a.level==='crit')); } }
  function renderAlerts(){ const list=$('alertList'); const empty=$('alertEmpty'); if(!list) return; const items=S.alerts.slice(0,30); list.innerHTML = items.map(a=>`<div class="alert-item ${a.level==='crit'?'sev3':a.level==='warn'?'sev2':'sev1'} ${a.acked?'acked':''}" data-id="${a.id}"><i class="a-ico">${a.level==='crit'?'◆':a.level==='warn'?'▲':'ℹ'}</i><div class="a-body"><div class="a-title">${esc(a.text)}</div><div class="a-detail">${esc(a.source||'')}</div><div class="a-time">${new Date(a.ts).toLocaleTimeString()}${a.acked?' · reconhecido':''}</div></div>${a.acked?'':`<button class="a-ack" data-ack="${a.id}" title="Reconhecer" aria-label="Reconhecer"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12l5 5L20 7"/></svg></button>`}</div>`).join(''); if(empty) empty.style.display = items.length? 'none':''; list.querySelectorAll('[data-ack]').forEach(b=>b.addEventListener('click',()=>{ const a=S.alerts.find(x=>x.id===b.dataset.ack); if(a) a.acked=true; renderAlerts(); updateAlertBadge(); })); }
  function evaluateAlerts(){
    const nowMs=Date.now(); if(nowMs - (S._lastEval||0) < 1500) return; S._lastEval=nowMs;
    if(S.vas && isFinite(S.vas.gib)){
      const g=S.vas.gib; if(S.vasLevel===0 && g>=3.40) S.vasLevel=1; if(S.vasLevel===1 && g>=3.60) S.vasLevel=2; if(S.vasLevel===2 && g<3.52) S.vasLevel=1; if(S.vasLevel===1 && g<3.32) S.vasLevel=0;
      upsertAlert('vas', S.vasLevel===2?'crit':S.vasLevel===1?'warn':null, S.vasLevel===2?'VAS crítico':S.vasLevel===1?'VAS em atenção':null, `VAS ${g.toFixed(2)} GiB (limiares 3.4/3.6, histerese).`);
    }
    const tr=getTransport(); if(tr && (tr.provenance==='OFFLINE' || tr.transport==='DESCONECTADO')) upsertAlert('conn','warn','Conexão degradada/offline','Transporte sem fonte ao vivo. Último estado válido preservado.'); else clearAlert('conn');
    if(S.own && S.own.burnKgh>0 && S.own.fuelKg>0){ const endMin=S.own.fuelKg/S.own.burnKgh*60; if(endMin<45) upsertAlert('fuel','warn','Reserva de combustível',`Autonomia estimada ${Math.round(endMin)} min (<45 min).`); else clearAlert('fuel'); }
  }
  function upsertAlert(id,level,title,detail){ if(!level){ clearAlert(id); return; } const prev=S.alertMap.get(id); const msg=`${title} — ${detail}`; if(!prev){ S.alertMap.set(id,{level,msg}); pushAlert(level,msg,'regra'); if(level==='crit') toast('crit',title,detail,{sticky:true}); else toast('warn',title,detail); } else { prev.level=level; prev.msg=msg; } }
  function clearAlert(id){ if(S.alertMap.has(id)){ S.alertMap.delete(id); } }

  function renderConn(){
    const t=getTransport(); const m=getTransportMetrics(); const pill=$('connPill');
    const mode = !t ? 'connecting' : (t.fallback ? 'sim' : (t.connected ? (t.replay?'sim':'live') : 'offline'));
    const cls = mode==='live'?'pill ok':mode==='sim'?'pill sim':mode==='offline'?'pill off':'pill conn';
    const label = mode==='live'?'AO VIVO':mode==='sim'?'SIMULAÇÃO':mode==='offline'?'OFFLINE':'CONECTANDO';
    if(pill) pill.className=cls;
    setTxt('connMode',label);
    const lat = (m && m.latencyP95Ms!=null) ? Math.round(m.latencyP95Ms)+'ms' : '';
    setTxt('connLat', lat);
    setTxt('diagMode', `${t?.transport||label} · prov=${t?.provenance||'—'} · fb=${t?.fallback?'sim':'não'}`);
    setTxt('diagUrl', (window.FOTON_SETTINGS&&window.FOTON_SETTINGS.wsUrl) || (window.FOTON_WS_URL||'—'));
    const ss=getStoreStats(); setTxt('diagOk', String(ss?.accepted??S.frames)); setTxt('diagBad', String(ss?.rejected??0));
    setTxt('diagLat', (m&&m.latencyP95Ms!=null)? (Math.round(m.latencyP95Ms)+' ms (p95)') : '—');
    const hz = (S._fpsEma? (S._fpsEma.toFixed(1)+' Hz (ui) · '):'') + (m&&m.frames? `${m.frames} frames` : '—');
    setTxt('diagHz', hz);
  }
  function renderVas(){
    const v=S.vas; if(!v || !isFinite(v.gib)) return;
    const lvl=S.vasLevel; const pct=clamp(v.gib/4*100,0,100);
    const fill=$('dvasFill'); if(fill){ fill.style.width=pct+'%'; fill.classList.toggle('warn',lvl===1); fill.classList.toggle('crit',lvl===2); }
    const status=['saudável','atenção','crítico'][lvl]; const ico=['●','▲','◆'][lvl]; const color=['var(--green)','var(--amber)','var(--red)'][lvl];
    setTxt('dvasVal', v.gib.toFixed(2)); setTxt('dvasStatus', status); const stEl=$('dvasStatus'); if(stEl) stEl.style.color=color; setTxt('dvasIco',ico); const icoEl=$('dvasIco'); if(icoEl) icoEl.style.color=color;
    const pill=$('vasPill'); if(pill) pill.className='pill '+['ok','warn','crit'][lvl]; setTxt('vasPillIco',ico); setTxt('vasPillVal', `${v.gib.toFixed(2)} GiB`);
    setTxt('miniVas', `${v.gib.toFixed(2)} GiB`);
    const sv=$('dSvc'); if(sv && isFinite(v.servicesGib)) sv.innerHTML = `${v.servicesGib.toFixed(2)}<small>GiB</small>`;
  }
  // CENA 4: ilha superior central — exibe estado real (conexao, VAS, tráfego, vista)
  function renderIsland(){
    const island=$('hudIsland'); if(!island) return;
    const t=getTransport();
    const mode = !t ? 'connecting' : (t.fallback ? 'sim' : (t.connected ? (t.replay?'sim':'live') : 'offline'));
    const dot=$('islandConnDot'); const connEl=$('islandConn');
    const cls = mode==='live'?'ok':mode==='sim'?'sim':mode==='offline'?'off':'conn';
    const label = mode==='live'?'AO VIVO':mode==='sim'?'SIMULAÇÃO':mode==='offline'?'OFFLINE':'CONECTANDO';
    const color = mode==='live'?'var(--green)':mode==='sim'?'var(--amber)':mode==='offline'?'var(--red)':'var(--txt-3)';
    if(dot){ dot.style.background=color; dot.style.boxShadow=`0 0 8px ${color}`; }
    if(connEl) connEl.textContent=label;
    const v=S.vas; const icoV=$('islandVasIco'); const valV=$('islandVasVal');
    if(v && isFinite(v.gib)){
      const lvl=S.vasLevel; const ico=['●','▲','◆'][lvl]; const c=['var(--green)','var(--amber)','var(--red)'][lvl];
      if(icoV){ icoV.textContent=ico; icoV.style.color=c; }
      if(valV) valV.textContent=`${v.gib.toFixed(2)} GiB`;
    } else { if(icoV){icoV.textContent='●';icoV.style.color='var(--txt-3)'} if(valV) valV.textContent='—'; }
    const tr=readTraffic(); const n=tr.map?Object.keys(tr.map).length:0;
    const icoT=$('islandTrafIco'); const valT=$('islandTrafVal');
    if(icoT){ icoT.textContent=n>0?'✈':'✈'; icoT.style.color=n>0?'var(--cyan)':'var(--txt-3)'; }
    if(valT) valT.textContent=n>0?String(n):'—';
    const view=document.documentElement.dataset.view||'map';
    const viewLabel = view==='map'?'Mapa':view==='profile'?'Perfil':'3D';
    const viewEl=$('islandView'); if(viewEl) viewEl.textContent=viewLabel;
  }
  function renderOwn(){
    const o=S.own; if(!o) return;
    setHTML('dAlt', `${fmtInt(o.alt)}<small>ft</small>`); setTxt('dAltSub', `${'FL'+String(Math.max(0,Math.round(o.alt/100))).padStart(3,'0')} · ${o.vs>250?'subida':o.vs<-250?'descida':'nível'}`);
    setHTML('dIas', `${Math.round(o.ias)}<small>kt</small>`); setTxt('dIasSub', `GS ${Math.round(o.gs)} kt`);
    setHTML('dHdg', `${pad3(o.hdg)}<small>°</small>`); setTxt('dHdgSub', o.windKt?`vento ${Math.round(o.windDir)}°/${Math.round(o.windKt)} kt`:'vento —');
    setHTML('dVs', `${fmtSigned(o.vs)}<small>fpm</small>`); setTxt('dVsSub', o.vs>250?'subindo':o.vs<-250?'descendo':'nivelado');
    if(isFinite(o.windDir)) { setHTML('dWind', `${Math.round(o.windDir)}<small>°</small>`); setTxt('dWindSub', `${Math.round(o.windKt||0)} kt`); }
    if(isFinite(o.oat)) { setHTML('dOat', `${Math.round(o.oat)}<small>°C</small>`); const isa=o.oat-(15-1.98*o.alt/1000); setTxt('dOatSub', `ISA ${isa>=0?'+':'−'}${Math.abs(isa).toFixed(0)}`); }
    setTxt('miniAlt', `${fmtInt(o.alt)} ft`); setTxt('miniIas', `${Math.round(o.ias)} kt`);
    setTxt('chartAltVal', `${fmtInt(o.alt)} ft`); setTxt('chartSpeedVal', `${Math.round(o.ias)} kt`); setTxt('chartVsVal', `${fmtSigned(o.vs)} fpm`);
    setHTML('acWeight', isFinite(o.weightKg)?`${(o.weightKg/1000).toFixed(1)}<small>t</small>`:'—');
    setHTML('acFuel', isFinite(o.fuelKg)?`${(o.fuelKg/1000).toFixed(1)}<small>t</small>`:'—');
    setHTML('acCG', isFinite(o.cg)?`${o.cg.toFixed(1)}<small>%</small>`:'—');
    setHTML('acTrim', isFinite(o.trim)?`${o.trim.toFixed(1)}<small>°</small>`:'—');
    const endMin = (o.burnKgh>0 && isFinite(o.fuelKg)) ? o.fuelKg/o.burnKgh*60 : NaN;
    const fuelPct = isFinite(o.fuelKg) ? clamp(o.fuelKg/6400*100,0,100) : 0;
    const ff=$('fuelFill'); if(ff){ ff.style.width=fuelPct+'%'; ff.classList.toggle('low', isFinite(endMin) && endMin<45); }
    setTxt('fuelBurn', isFinite(o.burnKgh)? `${(o.burnKgh/1000).toFixed(1)} t/h` : '—');
    setTxt('fuelEnd', isFinite(endMin)? (function(m){const h=Math.floor(m/60),mm=Math.round(m%60); return h>0?`${h}h ${String(mm).padStart(2,'0')}m`:`${mm} min`; })(endMin): '—');
    setTxt('mapCoord', fmtCoord(o.lat,o.lon)); setTxt('mapAlt', 'FL'+String(Math.max(0,Math.round(o.alt/100))).padStart(3,'0'));
    setTxt('ownMeta', `${o.type} · ${o.source||'sim.state'}`);
  }
  function fmtCoord(lat,lon){ if(!isFinite(lat)||!isFinite(lon)) return '—'; const f=(v,isLat)=>{ const hem=isLat?(v>=0?'N':'S'):(v>=0?'E':'W'); const a=Math.abs(v); let d=Math.floor(a); let m=Math.round((a-d)*60); if(m===60){m=0;d+=1;} return `${String(d).padStart(isLat?2:3,'0')}°${String(m).padStart(2,'0')}′${hem}`; }; return `${f(lat,true)} ${f(lon,false)}`; }

  function renderWx(){
    const wx=S.wx; const box=$('wxList'); if(!box) return;
    if(!wx || !wx.stations || !wx.stations.length){ box.innerHTML='<div class="empty-state">Aguardando weather.state…</div>'; return; }
    box.innerHTML = wx.stations.map(s=>{
      const visTxt = isFinite(s.visM) ? (s.visM>=10000?'10+':(s.visM/1000).toFixed(s.visM%1000?1:0)+'km') : '—';
      return `<div class="wx-card"><div class="wx-head"><span class="wx-icao">${esc(s.icao)}</span><span class="wx-age">${isFinite(s.obsAgeMin)?`obs há ${Math.round(s.obsAgeMin)} min`:'idade —'}</span><span class="wx-flag ${(s.cat||'').toLowerCase()}">${esc(s.cat||'—')}</span></div><div class="wx-raw">${esc(s.raw||'—')}</div><div class="wx-mini"><div><div class="k">Vento</div><div class="v">${isFinite(s.windDir)?Math.round(s.windDir):'—'}/${isFinite(s.windKt)?Math.round(s.windKt):'—'}</div></div><div><div class="k">Vis</div><div class="v">${visTxt}</div></div><div><div class="k">T/DP</div><div class="v">${isFinite(s.temp)?Math.round(s.temp):'—'}/${isFinite(s.dew)?Math.round(s.dew):'—'}</div></div><div><div class="k">QNH</div><div class="v">${isFinite(s.qnh)?Math.round(s.qnh):'—'}</div></div></div><div class="panel-meta" style="margin-top:6px;text-align:left">${esc(s.source||'weather')} · ${s.degraded?'degradado':s.stale?'obsoleto':'ok'}${s.reason? ' · '+esc(s.reason):''}</div></div>`;
    }).join('');
    setTxt('wxMeta', wx.meta ? (wx.meta.source || 'weather.state') : 'aguardando');
  }
  // ===== Source governance (Fase A+) - Tipo x Instancia x Estado runtime =====
  const SOURCE_INST_KEY = 'fotonfsx.hud.sourceInstances.v1';
  const SOURCE_OBS_KEY = 'fotonfsx.hud.sourceObs.v1';
  const SOURCE_TYPES = [
    { type_id:'sim.ws', capability:'sim.state', label:'Sim/WS (bridge)', license:'local', auth_mode:'none',
      defaults:{ ws_url:(window.FOTON_SETTINGS&&window.FOTON_SETTINGS.wsUrl)||'ws://127.0.0.1:9001/sim', reconnect_s:5, topics:'sim.state,vas.metrics,radio.state', max_msgs_s:30, stale_after_s:5 },
      ui_schema:[
        {key:'ws_url',label:'URL WS',type:'string',group:'request'},
        {key:'reconnect_s',label:'Reconectar (s)',type:'number',min:1,max:120,group:'budget'},
        {key:'max_msgs_s',label:'Max msgs/s (UI)',type:'number',min:1,max:200,group:'budget'},
        {key:'topics',label:'Topicos payload (csv)',type:'string',group:'payload'},
        {key:'stale_after_s',label:'Stale apos (s)',type:'number',min:1,max:60,group:'qualidade'}
      ]},
    { type_id:'weather.metar_noaa', capability:'weather.state', label:'METAR NOAA (AWC)', license:'NOAA AWC', auth_mode:'none',
      defaults:{ station:(window.FOTON_SETTINGS&&window.FOTON_SETTINGS.metarStation)||'SBGR', poll_s:(window.FOTON_SETTINGS&&window.FOTON_SETTINGS.weatherPollSec)||60, timeout_s:10, max_requests_h:120, fields:'metar,flight_category,wind_dir_deg,wind_kt,visibility_sm,temp_c,dewpoint_c,altim_hpa', filter_raw_contains:'', stale_after_s:300 },
      ui_schema:[
        {key:'station',label:'Estacao ICAO',type:'string',max:4,group:'request'},
        {key:'poll_s',label:'Poll (s)',type:'number',min:30,max:600,group:'budget'},
        {key:'timeout_s',label:'Timeout (s)',type:'number',min:2,max:60,group:'budget'},
        {key:'max_requests_h',label:'Max req/hora',type:'number',min:1,max:2000,group:'budget'},
        {key:'fields',label:'Campos payload (csv)',type:'string',group:'payload'},
        {key:'filter_raw_contains',label:'Filtro METAR contem',type:'string',group:'filtro'},
        {key:'stale_after_s',label:'Stale apos (s)',type:'number',min:30,max:3600,group:'qualidade'}
      ]},
    { type_id:'weather.openmeteo', capability:'weather.state', label:'Open-Meteo', license:'Open-Meteo', auth_mode:'none',
      defaults:{ lat:'', lon:'', poll_s:120, timeout_s:10, max_requests_h:60, fields:'temp_c,wind_kt,wind_dir_deg,qnh_hpa', stale_after_s:900 },
      ui_schema:[
        {key:'lat',label:'Latitude',type:'string',group:'request'},{key:'lon',label:'Longitude',type:'string',group:'request'},
        {key:'poll_s',label:'Poll (s)',type:'number',min:30,max:3600,group:'budget'},{key:'timeout_s',label:'Timeout (s)',type:'number',min:2,max:60,group:'budget'},
        {key:'max_requests_h',label:'Max req/hora',type:'number',min:1,max:2000,group:'budget'},{key:'fields',label:'Campos payload (csv)',type:'string',group:'payload'},
        {key:'stale_after_s',label:'Stale apos (s)',type:'number',min:30,max:7200,group:'qualidade'}
      ]},
    { type_id:'traffic.opensky', capability:'traffic.state', label:'OpenSky', license:'OpenSky (BYOK opcional)', auth_mode:'optional',
      defaults:{ radius_nm:(window.FOTON_SETTINGS&&window.FOTON_SETTINGS.trafficRadiusNm)||60, poll_s:(window.FOTON_SETTINGS&&window.FOTON_SETTINGS.trafficPollSec)||15, timeout_s:10, max_requests_h:240, max_aircraft:200, min_alt_ft:'', max_alt_ft:(window.FOTON_SETTINGS&&window.FOTON_SETTINGS.trafficAltMaxFt)||'', callsign_filter:'', on_ground:'all', fields:'callsign,lat,lon,alt_ft,ground_speed_kt,heading_deg,vs_fpm,on_ground,age_s', stale_after_s:60 },
      ui_schema:[
        {key:'radius_nm',label:'Raio (NM)',type:'number',min:5,max:250,group:'request'},
        {key:'poll_s',label:'Poll (s)',type:'number',min:2,max:120,group:'budget'},{key:'timeout_s',label:'Timeout (s)',type:'number',min:2,max:60,group:'budget'},
        {key:'max_requests_h',label:'Max req/hora',type:'number',min:1,max:5000,group:'budget'},{key:'max_aircraft',label:'Max aeronaves',type:'number',min:1,max:1000,group:'payload'},
        {key:'min_alt_ft',label:'Alt min (ft)',type:'string',group:'filtro'},{key:'max_alt_ft',label:'Alt max (ft)',type:'string',group:'filtro'},
        {key:'callsign_filter',label:'Filtro callsign contem',type:'string',group:'filtro'},{key:'on_ground',label:'No solo (all/only/exclude)',type:'string',group:'filtro'},
        {key:'fields',label:'Campos payload (csv)',type:'string',group:'payload'},{key:'stale_after_s',label:'Stale apos (s)',type:'number',min:10,max:600,group:'qualidade'}
      ]},
    { type_id:'traffic.dump1090', capability:'traffic.state', label:'dump1090 local', license:'local', auth_mode:'none',
      defaults:{ base_url:'http://127.0.0.1:8080', poll_s:5, timeout_s:5, max_requests_h:1200, max_aircraft:200, fields:'hex,flight,lat,lon,alt_baro,gs,track,seen_pos', stale_after_s:30 },
      ui_schema:[
        {key:'base_url',label:'Base URL',type:'string',group:'request'},{key:'poll_s',label:'Poll (s)',type:'number',min:1,max:60,group:'budget'},
        {key:'timeout_s',label:'Timeout (s)',type:'number',min:1,max:30,group:'budget'},{key:'max_requests_h',label:'Max req/hora',type:'number',min:1,max:10000,group:'budget'},
        {key:'max_aircraft',label:'Max aeronaves',type:'number',min:1,max:1000,group:'payload'},{key:'fields',label:'Campos payload (csv)',type:'string',group:'payload'},
        {key:'stale_after_s',label:'Stale apos (s)',type:'number',min:5,max:300,group:'qualidade'}
      ]},
    { type_id:'sdr.catalog', capability:'radio/sdr', label:'SDR Catalogo', license:'local/SDR', auth_mode:'none',
      defaults:{ server:'', poll_s:10, timeout_s:5, max_requests_h:360, fields:'name,frequency_mhz,mode,bandwidth,source', filter_mode:'', stale_after_s:60 },
      ui_schema:[
        {key:'server',label:'Servidor SDR++',type:'string',group:'request'},{key:'poll_s',label:'Poll (s)',type:'number',min:2,max:120,group:'budget'},
        {key:'timeout_s',label:'Timeout (s)',type:'number',min:1,max:60,group:'budget'},{key:'max_requests_h',label:'Max req/hora',type:'number',min:1,max:5000,group:'budget'},
        {key:'fields',label:'Campos payload (csv)',type:'string',group:'payload'},{key:'filter_mode',label:'Filtro modo (AM/FM/...)',type:'string',group:'filtro'},
        {key:'stale_after_s',label:'Stale apos (s)',type:'number',min:5,max:600,group:'qualidade'}
      ]},
    { type_id:'map.tiles', capability:'ortho.basemap', label:'Map Tiles / Basemap', license:'conforme provedor', auth_mode:'none',
      defaults:{ map_layer:(window.FOTON_SETTINGS&&window.FOTON_SETTINGS.mapLayer)||'sat', max_zoom:18, tile_timeout_s:8, cache_tiles:true, attribution:true },
      ui_schema:[
        {key:'map_layer',label:'Camada (sat/topo/osm)',type:'string',group:'request'},{key:'max_zoom',label:'Zoom max',type:'number',min:2,max:22,group:'request'},
        {key:'tile_timeout_s',label:'Timeout tile (s)',type:'number',min:1,max:30,group:'budget'},{key:'cache_tiles',label:'Cache local',type:'boolean',group:'payload'},
        {key:'attribution',label:'Mostrar atribuicao',type:'boolean',group:'payload'}
      ]},
    { type_id:'relay.ingest', capability:'relay.ingest', label:'Relay Ingest', license:'local', auth_mode:'token',
      defaults:{ endpoint:(window.FOTON_SETTINGS&&window.FOTON_SETTINGS.relayIngestUrl)||'http://127.0.0.1:9003/publish', enabled:false, timeout_s:5, max_requests_h:600 },
      ui_schema:[
        {key:'endpoint',label:'Endpoint',type:'string',group:'request'},{key:'enabled',label:'Habilitado',type:'boolean',group:'request'},
        {key:'timeout_s',label:'Timeout (s)',type:'number',min:1,max:60,group:'budget'},{key:'max_requests_h',label:'Max req/hora',type:'number',min:1,max:10000,group:'budget'}
      ]},
    { type_id:'catalog.source', capability:'catalog.declared', label:'Fonte do registry (declarativa)', license:'conforme fonte', auth_mode:'none',
      defaults:{ probe_url:'', poll_s:3600, timeout_s:10, max_requests_h:60, fields:'', stale_after_s:3600 },
      ui_schema:[
        {key:'probe_url',label:'URL de probe',type:'string',group:'request'},{key:'poll_s',label:'Poll (s)',type:'number',min:60,max:86400,group:'budget'},
        {key:'timeout_s',label:'Timeout (s)',type:'number',min:2,max:60,group:'budget'},{key:'max_requests_h',label:'Max req/hora',type:'number',min:1,max:10000,group:'budget'},
        {key:'fields',label:'Campos (csv)',type:'string',group:'payload'},{key:'stale_after_s',label:'Stale apos (s)',type:'number',min:30,max:86400,group:'qualidade'}
      ]}
  ];
  const SOURCE_TYPE_BY_ID = Object.fromEntries(SOURCE_TYPES.map(function(t){ return [t.type_id,t]; }));
  function sourceTypeDefault(typeId){ const t=SOURCE_TYPE_BY_ID[typeId]; return t ? JSON.parse(JSON.stringify(t.defaults||{})) : {}; }
  function sourceInstanceId(){ return 'src_' + Math.random().toString(36).slice(2,10); }
  const CATALOG_TYPE_MAP = {
    'sdr-local': 'sdr.catalog',
    'adsbfi': 'traffic.opensky',
    'airplanes-live': 'traffic.opensky',
    'adsb-lol': 'traffic.opensky',
    'opensky': 'traffic.opensky',
    'awc-metar': 'weather.metar_noaa',
    'noaa-tgftp': 'weather.metar_noaa',
    'checkwx': 'weather.metar_noaa',
    'openmeteo-current': 'weather.openmeteo',
    'openmeteo-pressure': 'weather.openmeteo',
    'openmeteo-aq': 'weather.openmeteo',
    'rainviewer': 'catalog.source',
    'firms-area': 'catalog.source',
    'firms-wms': 'catalog.source',
    'gibs': 'catalog.source',
    'aws-terrain': 'map.tiles',
    'srtm-local': 'map.tiles',
    'opentopography': 'map.tiles',
    'celestrak': 'catalog.source',
    'earth-search': 'catalog.source',
    'openaq': 'weather.openmeteo'
  };
  function probeStatusOk(src){
    var ps = src && src.probeStatus; if(!ps) return true;
    var st = String(ps.status||'').toLowerCase();
    return st==='200' || st==='ok' || st==='';
  }
  function catalogDefaultsFor(src){
    var out = Object.create(null);
    (src&&src.ui||[]).forEach(function(f){ if(f && f.defaultValue!==undefined) out[f.key]=f.defaultValue; });
    return out;
  }
  function defaultSourceInstances(){
    const s = window.FOTON_SETTINGS || {};
    const cat = window.FOTON_SOURCES_CATALOG || null;
    var instances = [];
    // Instancias de runtime do proprio HUD (sempre presentes)
    instances.push(
      { instance_id:'sim-ws-local', type_id:'sim.ws', label:'Sim/WS local', enabled:true, params:{ ws_url:s.wsUrl||'ws://127.0.0.1:9001/sim', reconnect_s:5, topics:'sim.state,vas.metrics,radio.state', max_msgs_s:30, stale_after_s:5 }, secretRef:'' },
      { instance_id:'map-basemap', type_id:'map.tiles', label:'Mapa base', enabled:true, params:Object.assign(sourceTypeDefault('map.tiles'), { map_layer:s.mapLayer||'sat' }), secretRef:'' }
    );
    if(cat && cat.sources){
      cat.sources.forEach(function(src){
        if(src.deferred) return;
        var tid = CATALOG_TYPE_MAP[src.id] || 'catalog.source';
        instances.push({
          instance_id: 'src-' + src.id,
          type_id: tid,
          label: src.label || src.id,
          enabled: probeStatusOk(src),
          params: Object.assign({}, sourceTypeDefault(tid), catalogDefaultsFor(src)),
          secretRef: ''
        });
      });
    }
    return instances;
  }
  function normalizeSourceInstance(raw){
    const t = SOURCE_TYPE_BY_ID[raw && raw.type_id]; if(!t) return null;
    const def = sourceTypeDefault(t.type_id);
    const params = Object.assign({}, def, (raw && raw.params && typeof raw.params==='object') ? raw.params : {});
    const clean={}; (t.ui_schema||[]).forEach(function(f){ if(params[f.key]!==undefined) clean[f.key]=params[f.key]; else clean[f.key]=def[f.key]; });
    for(const k in params){ if(clean[k]===undefined) clean[k]=params[k]; }
    return { instance_id: (raw && raw.instance_id) || sourceInstanceId(), type_id: t.type_id, label: (raw && raw.label) || t.label, enabled: raw && raw.enabled === false ? false : true, params: clean, secretRef: (raw && typeof raw.secretRef==='string') ? raw.secretRef : '' };
  }
  function loadSourceInstances(){ try { const raw = JSON.parse(localStorage.getItem(SOURCE_INST_KEY)||'null'); if(Array.isArray(raw) && raw.length){ const list = raw.map(normalizeSourceInstance).filter(Boolean); if(list.length) return list; } } catch(e){} return defaultSourceInstances().map(normalizeSourceInstance).filter(Boolean); }
  function saveSourceInstances(list){ try{ localStorage.setItem(SOURCE_INST_KEY, JSON.stringify(list)); }catch(e){} }
  function getSourceInstances(){ if(!S.sourceInstances) S.sourceInstances = loadSourceInstances(); return S.sourceInstances; }
  function setSourceInstances(list){ S.sourceInstances = list.map(normalizeSourceInstance).filter(Boolean); saveSourceInstances(S.sourceInstances); }
  function resetSourceInstance(id){ setSourceInstances(getSourceInstances().map(function(inst){ if(inst.instance_id!==id) return inst; return Object.assign({}, inst, { params: sourceTypeDefault(inst.type_id) }); })); }
  function resetSourceType(typeId){ setSourceInstances(getSourceInstances().map(function(inst){ if(inst.type_id!==typeId) return inst; return Object.assign({}, inst, { params: sourceTypeDefault(typeId) }); })); }
  function updateSourceInstance(id, patch){ setSourceInstances(getSourceInstances().map(function(inst){ if(inst.instance_id!==id) return inst; const next = Object.assign({}, inst, patch||{}); if(patch && patch.params) next.params = Object.assign({}, inst.params, patch.params); return next; })); }
  function loadObs(){ try { return JSON.parse(localStorage.getItem(SOURCE_OBS_KEY)||'{}') || {}; } catch(e){ return {}; } }
  function saveObs(obs){ try{ localStorage.setItem(SOURCE_OBS_KEY, JSON.stringify(obs)); }catch(e){} }
  S.sourceHealthById = S.sourceHealthById || loadObs().health || Object.create(null);
  S.quotaById = S.quotaById || loadObs().quota || Object.create(null);
  S.sourceTests = S.sourceTests || loadObs().tests || Object.create(null);
  S.sourceProbeById = S.sourceProbeById || loadObs().probe || Object.create(null);
  function persistObs(){ saveObs({ health:S.sourceHealthById, quota:S.quotaById, tests:S.sourceTests, probe:S.sourceProbeById }); }
  function observeSourceRuntime(){
    try {
      const h = getStorePayload('sources.health');
      if(h && typeof h==='object'){ const items = Array.isArray(h) ? h : (Array.isArray(h.sources) ? h.sources : [h]); items.forEach(function(it){ if(!it || typeof it!=='object') return; const id = it.source_id || it.instance_id || it.id; if(!id) return; S.sourceHealthById[id] = Object.assign({ _observedAt: Date.now() }, S.sourceHealthById[id]||{}, it); }); }
      const q = getStorePayload('quota.event');
      if(q && typeof q==='object'){ const items = Array.isArray(q) ? q : (Array.isArray(q.events) ? q.events : [q]); items.forEach(function(it){ if(!it || typeof it!=='object') return; const id = it.source_id || it.instance_id || it.id; if(!id) return; S.quotaById[id] = Object.assign({ _observedAt: Date.now() }, S.quotaById[id]||{}, it); }); }
      const pr = getStorePayload('source.probe');
      if(pr && typeof pr==='object'){ const items = Array.isArray(pr) ? pr : (Array.isArray(pr.probes) ? pr.probes : [pr]); items.forEach(function(it){ if(!it || typeof it!=='object') return; const id = it.source_id || it.instance_id || it.id; if(!id) return; S.sourceProbeById[id] = Object.assign({ _observedAt: Date.now() }, S.sourceProbeById[id]||{}, it); }); }
      persistObs();
    } catch(e){}
  }
  function ageSecFromTs(ts){ if(!ts) return null; const ms=Date.parse(ts); if(!isFinite(ms)) return null; return Math.max(0,(Date.now()-ms)/1000); }
  function fmtAge(s){ if(s==null||!isFinite(s)) return '-'; if(s<60) return Math.round(s)+'s'; if(s<3600) return Math.round(s/60)+'m'; return Math.round(s/3600)+'h'; }
  function stateBadgeInfo(state){ const s = String(state||'awaiting').toLowerCase(); if(s==='ok'||s==='healthy') return {label:'OK',cls:'ok',color:'var(--green)'}; if(s==='degraded') return {label:'DEGRADADO',cls:'warn',color:'var(--amber)'}; if(s==='stale') return {label:'STALE',cls:'warn',color:'var(--amber)'}; if(s==='exhausted') return {label:'EXAUSTO',cls:'crit',color:'var(--red)'}; if(s==='auth-required'||s==='auth_required') return {label:'AUTH',cls:'crit',color:'var(--red)'}; if(s==='circuit_open'||s==='circuit-open') return {label:'CIRCUITO',cls:'crit',color:'var(--red)'}; if(s==='offline'||s==='error'||s==='unavailable') return {label:'OFFLINE',cls:'crit',color:'var(--red)'}; if(s==='disabled') return {label:'DESLIG.',cls:'idle',color:'var(--txt-3)'}; return {label:'AGUARDANDO',cls:'idle',color:'var(--txt-3)'}; }
  function runtimeKnownRows(){
    const t=getTransport(); const m=getTransportMetrics(); const ss=getStoreStats();
    const w = window.HUD_WEATHER && window.HUD_WEATHER.getState ? window.HUD_WEATHER.getState() : null;
    const tr = window.HUD_TRAFFIC && window.HUD_TRAFFIC.getState ? window.HUD_TRAFFIC.getState() : null;
    const rd = window.HUD_RADIO && window.HUD_RADIO.getState ? window.HUD_RADIO.getState() : null;
    const feed = window.FOTON && FOTON.get && FOTON.get('feed') ? FOTON.get('feed') : null;
    let feedMeta = '-'; try { if(feed && feed.getPresence){ const p = feed.getPresence(); feedMeta = p ? ('feed ' + (p.mode||'-') + (p.age_s!=null?' . '+Math.round(p.age_s)+'s':'')) : 'feed -'; } } catch(e) {}
    return [
      { name:'Sim/WS', type_id:'sim.ws', instance_id:'runtime:sim.ws', state: t?.connected ? 'ok' : (t?.fallback?'degraded':'offline'), reason: t?.connected ? (t.replay?'replay/fallback':'ao vivo') : (t?.fallback?'fallback sim':'desconectado'), meta:(t?.transport||'-') + ' . lat ' + (m?.latencyP95Ms!=null?Math.round(m.latencyP95Ms)+'ms':'-') + ' . frames ' + (m?.frames??'-') , age_s:null, latency_ms:m?.latencyP95Ms??null, quota:null, source:'runtime' },
      { name:'Store/Validators', type_id:'store', instance_id:'runtime:store', state: ss ? 'ok':'awaiting', reason:'pipeline local', meta:'aceitos ' + (ss?.accepted??0) + ' . rejeitados ' + (ss?.rejected??0), age_s:null, latency_ms:null, quota:null, source:'runtime' },
      { name:'Weather', type_id:'weather.metar_noaa', instance_id:'runtime:weather', state: w?.data ? (w.data.degraded?'degraded':(w.data.stale?'stale':'ok')) : 'awaiting', reason:w?.data?.reason|| (w?.data?'':'aguardando weather.state'), meta:(w?.data?.source||'-') + (w?.data?.station? ' . '+w.data.station:''), age_s: ageSecFromTs(w?.data?.observed_at)||null, latency_ms:null, quota:null, source:'runtime' },
      { name:'Traffic', type_id:'traffic.opensky', instance_id:'runtime:traffic', state: tr ? (tr.degraded?'degraded':(tr.stale?'stale':'ok')) : 'awaiting', reason: tr?.reason|| (tr?'':'aguardando traffic.state'), meta:(tr?.source||'-') + ' . ' + (tr?.count??(tr?.aircraft||[]).length) + ' ac', age_s: (tr&&tr.lastUpdateAt)?Math.max(0,(Date.now()-tr.lastUpdateAt)/1000):null, latency_ms:null, quota:null, source:'runtime' },
      { name:'Radio/SDR', type_id:'sdr.catalog', instance_id:'runtime:radio', state: rd ? ((rd.degraded||rd.status==='degraded')?'degraded':'ok') : (S.radio?'ok':'awaiting'), reason: rd?.reason||'', meta:((rd?.adapters||S.radio?.adapters||[]).length) + ' adaptadores . ' + feedMeta, age_s:null, latency_ms:null, quota:null, source:'runtime' },
      { name:'Loop', type_id:'loop', instance_id:'runtime:loop', state: (getLoopMetrics()?.perfLite)?'degraded':'ok', reason: (getLoopMetrics()?.perfLite)?'perf-lite ativo':'', meta:(function(){const lm=getLoopMetrics(); return lm?(Math.round(lm.fps||0) + ' fps . drop ' + (lm.droppedPct||0) + '%'):'-';})(), age_s:null, latency_ms:null, quota:null, source:'runtime' }
    ];
  }
  function sourceRuntimeForInstance(inst){
    const health = S.sourceHealthById[inst.instance_id] || S.sourceHealthById[inst.type_id] || null;
    const quota = S.quotaById[inst.instance_id] || S.quotaById[inst.type_id] || null;
    let h2 = health, q2 = quota;
    if(!h2){ for(const k in S.sourceHealthById){ const v=S.sourceHealthById[k]; if(v && (v.source_id===inst.instance_id || v.instance_id===inst.instance_id || v.type_id===inst.type_id)) { h2=v; break; } } }
    if(!q2){ for(const k in S.quotaById){ const v=S.quotaById[k]; if(v && (v.source_id===inst.instance_id || v.instance_id===inst.instance_id || v.type_id===inst.type_id)) { q2=v; break; } } }
    const known = runtimeKnownRows().find(function(r){ return r.type_id===inst.type_id; }) || null;
    const localTest = (S.sourceTests||{})[inst.instance_id] || null;
    const probe = (S.sourceProbeById||{})[inst.instance_id] || (S.sourceProbeById||{})[inst.type_id] || null;
    if(!inst.enabled) return { state:'disabled', reason:'instancia desativada', age_s:null, latency_ms:null, quota:q2, health:h2, probe:probe, known:known, localTest:localTest };
    if(h2) return { state:h2.state||'ok', reason:h2.reason||'', age_s: ageSecFromTs(h2.ts_utc), latency_ms: h2.latency_ms ?? h2.latencyMs ?? null, quota:q2, health:h2, probe:probe, known:known, localTest:localTest };
    if(probe) return { state:probe.state||'awaiting', reason:probe.reason||'parecer publicado via source.probe.v1', age_s: ageSecFromTs(probe.ts_utc), latency_ms: probe.latency_ms ?? null, quota:q2, health:null, probe:probe, known:known, localTest:localTest };
    if(known) return { state:known.state, reason:known.reason|| (known.state==='awaiting'?'aguardando sources.health/quota.event (source-kernel)':''), age_s:known.age_s, latency_ms:known.latency_ms, quota:q2, health:null, probe:probe, known:known, localTest:localTest };
    return { state:'awaiting', reason:'aguardando sources.health/quota.event (source-kernel)', age_s:null, latency_ms:null, quota:q2, health:null, probe:probe, known:null, localTest:localTest };
  }
  function applyInstanceConfigToRuntime(inst){
    const p = inst.params || {};
    const s = window.FOTON_SETTINGS || (window.FOTON_SETTINGS={});
    if(inst.type_id==='sim.ws' && p.ws_url){ s.wsUrl = String(p.ws_url); prefs.wsUrl = s.wsUrl; savePrefs(); const el=$('wsUrl'); if(el) el.value=s.wsUrl; }
    if(inst.type_id==='weather.metar_noaa'){ if(p.station) s.metarStation = String(p.station).toUpperCase().slice(0,4); if(p.poll_s) s.weatherPollSec = Number(p.poll_s)||s.weatherPollSec; syncAdvancedSettingsUI(); persistAdvancedSettings(); }
    if(inst.type_id==='traffic.opensky'){ if(p.radius_nm!=null) s.trafficRadiusNm = Number(p.radius_nm)||s.trafficRadiusNm; if(p.poll_s!=null) s.trafficPollSec = Number(p.poll_s)||s.trafficPollSec; if(p.max_alt_ft!==undefined) s.trafficAltMaxFt = p.max_alt_ft; syncAdvancedSettingsUI(); persistAdvancedSettings(); }
    if(inst.type_id==='map.tiles' && p.map_layer){ setBaseLayer(String(p.map_layer)); }
  }
  /* ===== Fase D: gravacao de config via endpoint, historico de series e filtros aplicados ===== */
  function configRelayBase(){
    if(window.FOTON_INSTANCE_CONFIG) return String(window.FOTON_INSTANCE_CONFIG).replace(/\/+$/,'');
    const s = window.FOTON_SETTINGS || {};
    const ingest = s.relayIngestUrl || 'http://127.0.0.1:9003/publish';
    return String(ingest).replace(/\/publish\s*$/,'').replace(/\/+$/,'');
  }
  function paramsHash(params){
    const canon = JSON.stringify(params||{}, function(k,v){
      if(k==='secretRef'||k==='secret'||k==='password'||k==='token'||k==='apiKey'||k==='apikey') return '<redacted>';
      return v;
    });
    let h = 2166136261 >>> 0;
    for(let i=0;i<canon.length;i++){ h ^= canon.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(16).padStart(8,'0');
  }
  async function postConfigToRelay(inst, params){
    const base = configRelayBase();
    const url = base + '/config/' + encodeURIComponent(inst.instance_id);
    const body = {
      version:'v1', type:'source.config.v1', ts_utc: new Date().toISOString(),
      instance_id: inst.instance_id, source_id: inst.instance_id, type_id: inst.type_id,
      label: inst.label || '', enabled: !!inst.enabled, params: params,
      config_hash: paramsHash(params),
      provenance: { source: 'hud', contract: 'source.config.v1' },
      redacted_fields: ['secretRef']
    };
    if(typeof fetch !== 'function') throw new Error('fetch indisponível');
    const res = await fetch(url, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) });
    if(!res.ok) throw new Error('HTTP ' + res.status);
    return res;
  }
  S.sourceSeriesCache = S.sourceSeriesCache || Object.create(null);
  S.sourceSeriesInflight = S.sourceSeriesInflight || Object.create(null);
  async function fetchSourceSeries(inst){
    const id = inst.instance_id;
    if(S.sourceSeriesInflight[id]) return;   // guard: uma requisicao por instancia por vez
    S.sourceSeriesInflight[id] = true;
    S.sourceSeriesCache[id] = 'carregando';
    const base = configRelayBase();
    const url = base + '/series/' + encodeURIComponent(id);
    const ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    const timer = ctrl ? setTimeout(function(){ try{ctrl.abort();}catch(e){} }, 4000) : null;
    try {
      if(typeof fetch !== 'function') throw new Error('fetch indisponível');
      const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if(!res.ok) { S.sourceSeriesCache[id] = []; return; }
      const data = await res.json();
      S.sourceSeriesCache[id] = Array.isArray(data) ? data : (data && Array.isArray(data.series) ? data.series : []);
    } catch(e){
      S.sourceSeriesCache[id] = [];
    } finally {
      if(timer) clearTimeout(timer);
      S.sourceSeriesInflight[id] = false;
    }
  }
  function seriesHtml(series){
    if(series === 'carregando') return '<div class="empty-state" style="font-size:10.5px">buscando historico de coleta…</div>';
    if(!Array.isArray(series) || series.length === 0) return '<div class="empty-state" style="font-size:10.5px">sem historico publicado (aguardando source-kernel)</div>';
    const rows = series.slice(0, 20).map(function(s){
      const ts = s && s.ts_utc ? esc(String(s.ts_utc)) : '-';
      const hash = s && s.config_hash ? esc(String(s.config_hash)) : '-';
      const state = s && s.state ? esc(String(s.state)) : '-';
      return '<div class="pop-row" style="gap:8px;font-size:10.5px"><span class="lbl">' + ts + '</span><span class="hint">config_hash ' + hash + ' . estado ' + state + '</span></div>';
    }).join('');
    return rows + '<div class="panel-meta" style="margin-top:6px;text-align:left;font-size:9.5px;color:var(--txt-3)">series da tabela source_series do kernel (via GET /series/{instance_id}).</div>';
  }
  function filtersHtml(inst, t){
    const defaults = t.defaults || {};
    const params = inst.params || {};
    const rows = [];
    (t.ui_schema||[]).forEach(function(f){
      const g = f.group || 'config';
      if(g !== 'filtro' && g !== 'payload') return;
      const val = params[f.key] !== undefined ? params[f.key] : defaults[f.key];
      const defVal = defaults[f.key];
      if(String(val) === String(defVal)) return;
      let efeito = '';
      if(f.key === 'callsign_filter') efeito = 'tráfego filtrado por callsign contendo "' + esc(String(val)) + '"';
      else if(f.key === 'filter_raw_contains') efeito = 'METAR filtrado por texto bruto contendo "' + esc(String(val)) + '"';
      else if(f.key === 'min_alt_ft') efeito = 'altitude minima aplicada ao payload recebido';
      else if(f.key === 'max_alt_ft') efeito = 'altitude maxima aplicada ao payload recebido';
      else if(f.key === 'fields') efeito = 'payload reduzido aos campos: ' + esc(String(val));
      else if(f.key === 'on_ground') efeito = 'aeronaves em solo: ' + esc(String(val));
      else efeito = esc(String(val));
      rows.push('<div class="pop-row" style="gap:8px;font-size:10.5px"><span class="lbl">' + esc(f.label) + ' (' + esc(f.key) + ')</span><span class="hint">ativo: ' + efeito + '</span></div>');
    });
    let out = rows.join('') || '<div class="empty-state" style="font-size:10.5px">Nenhum filtro de payload/filtro ativo (defaults do tipo).</div>';
    out += '<div class="panel-meta" style="margin-top:6px;text-align:left;font-size:9.5px;color:var(--txt-3)">Filtro persistido localmente; aplicacao no stream depende do adapter (Fase D).</div>';
    return out;
  }
  function exportSourceConfig(){
    const payload = { version:1, exportedAt:new Date().toISOString(), types: SOURCE_TYPES, instances: getSourceInstances(), obs:{health:S.sourceHealthById,quota:S.quotaById} };
    download('fotonfsx_sources_config.json', JSON.stringify(payload,null,2), 'application/json');
    toast('ok','Config exportada','Instancias/tipos de fonte (JSON).');
  }
  function renderSources(){
    observeSourceRuntime();
    const box=$('sourcesList'); if(!box) return;
    const instances = getSourceInstances();
    const runtimeRows = runtimeKnownRows();
    const hasRealHealth = Object.keys(S.sourceHealthById||{}).length > 0 || !!getStorePayload('sources.health');
    const hasRealQuota = Object.keys(S.quotaById||{}).length > 0 || !!getStorePayload('quota.event');
    const rows = instances.map(function(inst){
      const t = SOURCE_TYPE_BY_ID[inst.type_id];
      const rt = sourceRuntimeForInstance(inst);
      const badge = stateBadgeInfo(rt.state);
      const quotaTxt = rt.quota ? (rt.quota.remaining!=null ? ('quota ' + rt.quota.remaining + (rt.quota.limit!=null?'/'+rt.quota.limit:'')) : (rt.quota.kind||'')) : '';
      const probe = rt.probe || null;
      const probeTxt = probe ? ((probe.rate_limit_remaining!=null ? ('rate ' + probe.rate_limit_remaining + (probe.rate_limit_limit!=null?'/'+probe.rate_limit_limit:'')) : '') + (probe.latency_ms!=null ? (' . lat ' + Math.round(probe.latency_ms) + 'ms') : '') + (probe.resposta ? (' . resp ' + esc(String(probe.resposta)).slice(0,60)) : '')) : '';
      const metaParts = [t?t.capability:inst.type_id];
      if(rt.latency_ms!=null) metaParts.push('lat ' + Math.round(rt.latency_ms) + 'ms');
      if(rt.age_s!=null) metaParts.push('idade ' + fmtAge(rt.age_s));
      if(quotaTxt) metaParts.push(quotaTxt);
      if(probeTxt) metaParts.push(probeTxt);
      if(rt.reason) metaParts.push(rt.reason);
      if(rt.localTest && rt.localTest.at) metaParts.push('probe-local ' + fmtAge((Date.now()-rt.localTest.at)/1000) + ' atras');
      const chainParts = [];
      if(rt.health && rt.health.chain && Array.isArray(rt.health.chain)){
        rt.health.chain.forEach(function(cid, idx){
          var mark = (rt.health.active && rt.health.active===cid) ? ' [ATIVA]' : '';
          chainParts.push((idx+1) + ':' + esc(String(cid)) + mark);
        });
      }
      return { inst:inst, t:t, rt:rt, badge:badge, meta: metaParts.filter(Boolean).join(' . '), chain: chainParts.join(' -> '), enabled: inst.enabled };
    });
    const covered = new Set(instances.map(function(i){ return i.type_id; }));
    const extra = runtimeRows.filter(function(r){ return !covered.has(r.type_id) && r.type_id!=='store' && r.type_id!=='loop'; }).map(function(r){ return { inst:null, t:{type_id:r.type_id,capability:r.type_id,label:r.name}, rt:r, badge:stateBadgeInfo(r.state), meta: r.meta + (r.reason? ' . '+r.reason : '') + ' . fallback runtime (sem instancia)', chain: '', enabled: true }; });
    const all = rows.concat(extra);
    box.innerHTML = all.map(function(r){
      const id = r.inst ? r.inst.instance_id : r.rt.instance_id; const rt = r.rt; const b = r.badge;
      const disabledCls = r.inst && !r.inst.enabled ? ' source-disabled' : '';
      const chainHtml = r.chain ? '<div class="panel-meta" style="margin-top:4px;text-align:left;font-size:9.5px;color:var(--txt-3)">cadeia: ' + esc(r.chain) + '</div>' : '';
      return '<div class="layer-item source-row' + disabledCls + '" data-source-inst="' + esc(id) + '" role="button" tabindex="0" style="cursor:pointer;align-items:flex-start' + (r.inst && !r.inst.enabled ? ';opacity:0.75' : '') + '">' +
        '<div class="layer-check" style="background:' + b.color + ';border-color:transparent;min-width:18px"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4"><path d="M5 12l5 5L20 7"/></svg></div>' +
        '<div class="layer-info"><div class="layer-name">' + esc(r.inst?r.inst.label:r.t.label) + ' <span style="color:var(--txt-3);font-weight:400">. ' + esc(r.inst?r.inst.type_id:r.t.type_id) + '</span></div><div class="layer-sub">' + esc(r.meta) + '</div>' +
        (r.inst?('<div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap"><button class="btn" data-src-act="toggle" data-src-id="'+esc(id)+'" type="button">'+(r.inst.enabled?'Desativar':'Ativar')+'</button><button class="btn" data-src-act="reset" data-src-id="'+esc(id)+'" type="button">Reset</button><button class="btn" data-src-act="detail" data-src-id="'+esc(id)+'" type="button">Detalhar</button></div>'):'') +
        '</div><div class="layer-count" style="white-space:nowrap">' + esc(b.label) + '</div>' + chainHtml + '</div>'; }).join('') + (!all.length ? '<div class="empty-state">Aguardando sources.health/quota.event (source-kernel)</div>' : '');
    box.addEventListener('click', function(ev){
      var actBtn = ev.target && ev.target.closest ? ev.target.closest('[data-src-act]') : null;
      if(actBtn){ ev.stopPropagation(); var id=actBtn.getAttribute('data-src-id'); var act=actBtn.getAttribute('data-src-act'); if(act==='detail') return openSourceDetail(id); if(act==='toggle'){ const cur=getSourceInstances().find(function(i){return i.instance_id===id;}); if(!cur) return; updateSourceInstance(id,{enabled:!cur.enabled}); toast('ok','Fonte atualizada',(cur.label)+' '+(!cur.enabled?'ativada':'desativada')); renderSources(); if(S.selectedSourceId===id) renderSourceDetail(); } if(act==='reset'){ resetSourceInstance(id); toast('info','Padrao restaurado','Defaults do tipo aplicados (instance_id/secretRef preservados).'); renderSources(); if(S.selectedSourceId===id) renderSourceDetail(); } return; }
      var row = ev.target && ev.target.closest ? ev.target.closest('[data-source-inst]') : null;
      if(row){ openSourceDetail(row.getAttribute('data-source-inst')); }
    });
    box.addEventListener('keydown', function(ev){ if(ev.key==='Enter'||ev.key===' '){ var row=ev.target&&ev.target.closest?ev.target.closest('[data-source-inst]'):null; if(row){ ev.preventDefault(); openSourceDetail(row.getAttribute('data-source-inst')); }} });
    // listagem de fontes declaradas no registry sem instancia configurada (transparencia total: o que nao esta na HUD nao existe)
    try {
      var cat = window.FOTON_SOURCES_CATALOG || null;
      if(cat && cat.allSources){
        // Instâncias são criadas com instance_id = 'src-' + s.id (defaultSourceInstances).
        // Compara por instance_id para não duplicar fontes que já têm instância.
        var configuredInstanceIds = new Set(getSourceInstances().map(function(i){ return i.instance_id; }));
        var declared = cat.allSources().filter(function(s){ return !configuredInstanceIds.has('src-' + s.id); });
        if(declared.length){
          var declHtml = declared.map(function(s){
            var state = s.state || 'declarado_sem_runtime';
            var badge = stateBadgeInfo(state);
            return '<div class="layer-item on source-row" data-source-inst="declared:'+esc(s.type_id||s.id)+'" role="button" tabindex="0" style="cursor:pointer;align-items:flex-start;opacity:0.75">' +
              '<div class="layer-check" style="background:'+badge.color+';border-color:transparent;min-width:18px"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4"><path d="M5 12l5 5L20 7"/></svg></div>' +
              '<div class="layer-info"><div class="layer-name">'+esc(s.label||s.id)+' <span style="color:var(--txt-3);font-weight:400">. '+esc(s.type_id||s.id)+'</span></div><div class="layer-sub">'+esc(s.capability||'-')+' . declarada no registry, sem instancia configurada . '+(s.declared_sem_runtime?'sem runtime implementado':'')+'</div><div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap"><button class="btn" data-src-act="detail" data-src-id="declared:'+esc(s.type_id||s.id)+'" type="button">Detalhar</button></div></div><div class="layer-count" style="white-space:nowrap">'+esc(badge.label)+'</div></div>';
          }).join('');
          box.innerHTML += '<div class="panel-meta" style="margin:12px 0 4px;text-align:left">Fontes declaradas no registry (sem instancia configurada)</div>' + declHtml;
        }
      }
    } catch(e){}
    const summary = hasRealHealth || hasRealQuota ? ('real (' + Object.keys(S.sourceHealthById||{}).length + ' health / ' + Object.keys(S.quotaById||{}).length + ' quota)') : 'aguardando sources.health/quota.event';
    // append runtime core rows (store/loop) for context
    const core = runtimeRows.filter(function(r){ return r.type_id==='store' || r.type_id==='loop'; });
    if(core.length){ box.innerHTML += '<div class="panel-meta" style="margin:8px 0 4px;text-align:left">Pipeline local</div>' + core.map(function(r){ const b=stateBadgeInfo(r.state); return '<div class="layer-item on" style="cursor:default"><div class="layer-check" style="background:'+b.color+';border-color:transparent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4"><path d="M5 12l5 5L20 7"/></svg></div><div class="layer-info"><div class="layer-name">'+esc(r.name)+'</div><div class="layer-sub">'+esc(r.meta + (r.reason? ' . '+r.reason:''))+'</div></div><div class="layer-count">'+esc(b.label)+'</div></div>'; }).join(''); }
    setTxt('sourcesMeta', summary);
    if($('settingsPop')?.classList.contains('open')) renderSourceTypeDefaults();
  }
  function ensureSourceDetailModal(){
    if($('sourceDetailModal')) return;
    const wrap = document.createElement('div'); wrap.className='modal-backdrop'; wrap.id='sourceDetailModal';
    wrap.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="sourceDetailTitle" style="max-width:760px">' +
      '<div class="modal-head"><div class="modal-title" id="sourceDetailTitle">Fonte</div><button class="icon-btn" id="sourceDetailClose" aria-label="Fechar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 6L6 18M6 6l12 12"/></svg></button></div>' +
      '<div class="modal-body" id="sourceDetailBody"></div></div>';
    document.body.appendChild(wrap);
    $('sourceDetailClose').addEventListener('click', closeSourceDetail);
    wrap.addEventListener('click', function(ev){ if(ev.target===wrap) closeSourceDetail(); });
  }
  function openSourceDetail(id){ S.selectedSourceId = id; ensureSourceDetailModal(); renderSourceDetail(); $('sourceDetailModal')?.classList.add('open'); }
  function closeSourceDetail(){ $('sourceDetailModal')?.classList.remove('open'); }
  function renderSourceDetail(){
    ensureSourceDetailModal();
    const id = S.selectedSourceId; const body = $('sourceDetailBody');
    if(!body) return;
    if(S.sourceSeriesCache[id] === undefined) S.sourceSeriesCache[id] = 'carregando';
    var inst = getSourceInstances().find(function(i){ return i.instance_id===id; });
    var isDeclaredCatalog = false;
    if(!inst && String(id||'').indexOf('declared:')===0){
      isDeclaredCatalog = true;
      var cat = window.FOTON_SOURCES_CATALOG || null;
      var tid = String(id).slice('declared:'.length);
      var catSrc = cat && cat.allSources ? cat.allSources().find(function(s){ return (s.type_id||s.id)===tid; }) : null;
      if(catSrc){
        inst = { instance_id: id, type_id: catSrc.type_id||tid, label: catSrc.label||tid, enabled: false, params: {}, secretRef: '', _declaredCatalog: true };
      }
    }
    if(!inst){ body.innerHTML = '<div class="empty-state">Instancia nao encontrada ('+esc(id||'-')+'). Pode ser runtime sem instancia configurada.</div>'; setTxt('sourceDetailTitle','Fonte'); return; }
    const t = SOURCE_TYPE_BY_ID[inst.type_id] || {label:inst.type_id,capability:'-',defaults:{},ui_schema:[]};
    const rt = sourceRuntimeForInstance(inst); const b = stateBadgeInfo(rt.state);
    setTxt('sourceDetailTitle', 'Fonte . ' + inst.label);
    if(isDeclaredCatalog){
      const badge = stateBadgeInfo('declarado_sem_runtime');
      body.innerHTML = ''+
        '<div class="panel" style="margin-bottom:10px"><div class="panel-head"><div class="panel-title">Contexto</div><span class="pill '+badge.cls+'" style="height:24px;padding:0 8px">'+esc(badge.label)+'</span></div>' +
        '<div class="kv-grid" style="grid-template-columns:140px 1fr"><span class="diag-k">instancia</span><span class="diag-v">'+esc(inst.instance_id)+'</span><span class="diag-k">tipo</span><span class="diag-v">'+esc(t.label)+' ('+esc(inst.type_id)+')</span><span class="diag-k">capability</span><span class="diag-v">'+esc(t.capability||'-')+'</span><span class="diag-k">contrato</span><span class="diag-v">'+esc(t.contract||'-')+'</span><span class="diag-k">estado</span><span class="diag-v">'+esc(badge.label)+' . declarada no registry, sem instancia configurada</span><span class="diag-k">secretRef</span><span class="diag-v">nao configurado (nenhuma instancia)</span><span class="diag-k">aplicacao</span><span class="diag-v">somente leitura da declaracao; criar instancia depende da Fase B/C (SQLite kernel + relay).</span></div></div>' +
        '<div class="panel" style="margin-bottom:10px"><div class="panel-head"><div class="panel-title">Evidencias (runtime)</div></div>' +
        '<div class="kv-grid" style="grid-template-columns:140px 1fr"><span class="diag-k">estado</span><span class="diag-v">declarado_sem_runtime . fonte declarada no sources.yaml, sem runtime implementado</span><span class="diag-k">idade/latencia</span><span class="diag-v">- / -</span><span class="diag-k">quota</span><span class="diag-v">-</span><span class="diag-k">breaker/cache</span><span class="diag-v">- / -</span><span class="diag-k">last_ok</span><span class="diag-v">-</span><span class="diag-k">last_error</span><span class="diag-v">-</span><span class="diag-k">probe local</span><span class="diag-v">-</span></div></div>' +
        '<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="srcAudit">Auditar payload</button></div>' +
        '<div class="panel-meta" style="margin-top:8px;text-align:left">Fonte declarada no registry sem instancia configurada. Nenhum dado e fabricado; estado eh declarado_sem_runtime. Para criar uma instancia configuravel e aplicar no runtime, depende da Fase B/C.</div>';
      $('srcAudit')?.addEventListener('click', function(){ openSourceAudit(id); });
      return;
    }
    const quotaTxt = rt.quota ? ((rt.quota.remaining!=null?('remaining '+rt.quota.remaining):'') + (rt.quota.limit!=null?(' / '+rt.quota.limit):'') + (rt.quota.reset_at?(' . reset '+rt.quota.reset_at):'') + (rt.quota.kind?(' . '+rt.quota.kind):'')) : '-';
    const secretTxt = inst.secretRef ? 'configurado' : 'nao configurado';
    const probe = rt.probe || null;
    const probeHas = !!probe && (probe.state || probe.resposta || probe.timestamp || probe.rate_limit_remaining!=null || probe.parecer);
    function probeRateTxt(p){ if(!p || p.rate_limit_remaining==null) return 'rate —'; var r='rate '+p.rate_limit_remaining; if(p.rate_limit_limit!=null) r+='/'+p.rate_limit_limit; return r; }
    function probeLatTxt(p){ if(!p || p.latency_ms==null) return '—'; return Math.round(p.latency_ms)+' ms'; }
    var probeTxt = '';
    if(probeHas){
      probeTxt = '<span class="diag-k">parecer-probe</span><span class="diag-v">' + esc(probe.state||'—') + ' . ' + esc(probe.timestamp||'—') + ' . ' + probeRateTxt(probe) + ' . lat ' + probeLatTxt(probe) + '</span>';
    }
    var parecerHtml = '';
    if(probeHas){
      var probePill = probe.state==='ok'?'ok':(probe.state==='degraded'||probe.state==='stale'?'warn':'crit');
      parecerHtml = '<div class="panel" style="margin-bottom:10px"><div class="panel-head"><div class="panel-title">Parecer por fonte (source.probe.v1)</div><span class="pill '+probePill+'" style="height:24px;padding:0 8px">'+esc(probe.state||'aguardando')+'</span></div>' +
      '<div class="kv-grid" style="grid-template-columns:140px 1fr"><span class="diag-k">fonte</span><span class="diag-v">'+esc(inst.label)+' ('+esc(inst.type_id)+')</span><span class="diag-k">o que respondeu</span><span class="diag-v">'+esc(probe.resposta||'sem resposta publicada')+'</span><span class="diag-k">quando</span><span class="diag-v">'+esc(probe.timestamp||'—')+'</span><span class="diag-k">estado</span><span class="diag-v">'+esc(probe.state||'—')+'</span><span class="diag-k">rate limit restante</span><span class="diag-v">'+(probe.rate_limit_remaining!=null?(probe.rate_limit_remaining+(probe.rate_limit_limit!=null?' / '+probe.rate_limit_limit:'')):'—')+'</span><span class="diag-k">latencia</span><span class="diag-v">'+(probe.latency_ms!=null?Math.round(probe.latency_ms)+' ms':'—')+'</span><span class="diag-k">parecer</span><span class="diag-v">'+esc(probe.parecer||'—')+'</span><span class="diag-k">motivo</span><span class="diag-v">'+esc(probe.reason||'—')+'</span></div>' +
      (probe.cadeia && Array.isArray(probe.cadeia) ? '<div style="margin-top:6px;text-align:left;font-size:10px;color:var(--txt-3)">cadeia: ' + esc(probe.cadeia.join(' -> ')) + '</div>' : '') +
      '</div>';
    } else {
      parecerHtml = '<div class="panel" style="margin-bottom:10px"><div class="panel-head"><div class="panel-title">Parecer por fonte (source.probe.v1)</div><span class="pill idle" style="height:24px;padding:0 8px">aguardando</span></div>' +
      '<div class="panel-meta" style="text-align:left">Nenhum parecer publicado pelo source-kernel ainda. Aguardando source.probe.v1 via relay.</div></div>';
    }
    const groups = {};
    (t.ui_schema||[]).forEach(function(f){ const g=f.group||'config'; (groups[g]=groups[g]||[]).push(f); });
    const configHtml = Object.keys(groups).map(function(g){
      return '<div style="margin-top:8px"><div class="panel-meta" style="text-align:left;margin-bottom:4px">'+esc(g.toUpperCase())+'</div>' + groups[g].map(function(f){
        const val = inst.params && inst.params[f.key]!==undefined ? inst.params[f.key] : (t.defaults? t.defaults[f.key] : '');
        if(f.type==='boolean') return '<label class="pop-row" style="gap:8px"><span class="lbl">'+esc(f.label)+'</span><input data-sf="'+esc(f.key)+'" type="checkbox" '+(val?'checked':'')+'></label>';
        const attrs = f.type==='number' ? (' type="number"'+(f.min!=null?' min="'+f.min+'"':'')+(f.max!=null?' max="'+f.max+'"':'')) : ' type="text"';
        return '<div class="pop-row" style="gap:8px"><span class="lbl">'+esc(f.label)+'<span class="hint">'+esc(f.key)+'</span></span><input class="field" data-sf="'+esc(f.key)+'" '+attrs+' value="'+esc(String(val??''))+'" style="max-width:220px"></div>';
      }).join('') + '</div>';
    }).join('');
    const knownPayload = (rt.health && rt.health.payload) || (rt.known && rt.known.payload) || null;
    const payloadPreview = knownPayload ? esc(JSON.stringify(knownPayload).slice(0,800)) : 'sem amostra de payload (use source-kernel/contratos para publicar health com payload resumido).';
    body.innerHTML = ''+
      '<div class="panel" style="margin-bottom:10px"><div class="panel-head"><div class="panel-title">Contexto</div><span class="pill '+(b.cls||'sim')+'" style="height:24px;padding:0 8px">'+esc(b.label)+'</span></div>' +
      '<div class="kv-grid" style="grid-template-columns:140px 1fr"><span class="diag-k">instancia</span><span class="diag-v">'+esc(inst.instance_id)+'</span><span class="diag-k">tipo</span><span class="diag-v">'+esc(t.label)+' ('+esc(inst.type_id)+')</span><span class="diag-k">capability</span><span class="diag-v">'+esc(t.capability||'-')+'</span><span class="diag-k">licenca/auth</span><span class="diag-v">'+esc(t.license||'-')+' / '+esc(t.auth_mode||'-')+'</span><span class="diag-k">segredo</span><span class="diag-v">'+esc(secretTxt)+' (secretRef mascarado; nunca expor)</span><span class="diag-k">aplicacao</span><span class="diag-v">config local/UI imediata; servicos externos (weather-svc/traffic-svc/source-kernel) requerem Fase B/C para aplicar runtime.</span></div></div>' +
      '<div class="panel" style="margin-bottom:10px"><div class="panel-head"><div class="panel-title">Evidencias (runtime)</div></div>' +
      '<div class="kv-grid" style="grid-template-columns:140px 1fr"><span class="diag-k">estado</span><span class="diag-v">'+esc(rt.state)+' '+(rt.reason?'. '+esc(rt.reason):'')+'</span><span class="diag-k">idade/latencia</span><span class="diag-v">'+esc(fmtAge(rt.age_s))+' / '+(rt.latency_ms!=null?esc(Math.round(rt.latency_ms))+' ms':'-')+'</span><span class="diag-k">quota</span><span class="diag-v">'+esc(quotaTxt)+'</span><span class="diag-k">breaker/cache</span><span class="diag-v">'+esc((rt.health&&rt.health.breaker_state)||'-')+' / '+esc((rt.health&&rt.health.cache)||'-')+'</span><span class="diag-k">last_ok</span><span class="diag-v">'+esc((rt.health&&(rt.health.last_ok_at||rt.health.lastOkAt))||'-')+'</span><span class="diag-k">last_error</span><span class="diag-v">'+esc((rt.health&&(rt.health.last_error||rt.health.lastError))||'-')+'</span><span class="diag-k">probe local</span><span class="diag-v">'+esc(rt.localTest && rt.localTest.at ? (fmtAge((Date.now()-rt.localTest.at)/1000)+' atras . '+(rt.localTest.note||'')) : '-')+'</span>' + probeTxt + '</div></div>' +
      parecerHtml +
      '<div class="panel" style="margin-bottom:10px"><div class="panel-head"><div class="panel-title">Historico de coleta</div></div>' +
      '<div id="srcSeries" class="layer-list" style="font-size:10.5px">' + seriesHtml(S.sourceSeriesCache[id]) + '</div></div>' +
      '<div class="panel"><div class="panel-head"><div class="panel-title">Configuracao da instancia (maximo por payload)</div></div>' +
      '<div class="pop-row" style="gap:8px"><span class="lbl">Rotulo</span><input class="field" id="srcLabel" type="text" value="'+esc(inst.label)+'" style="max-width:260px"></div>' +
      '<div class="pop-row" style="gap:8px"><span class="lbl">Habilitada</span><button class="switch" id="srcEnabled" role="switch" aria-checked="'+(inst.enabled?'true':'false')+'"></button></div>' +
      configHtml +
      '<div style="margin-top:10px"><div class="panel-meta" style="text-align:left;margin-bottom:4px">AMOSTRA/PAYLOAD (observado)</div><pre style="white-space:pre-wrap;font-size:10px;color:var(--txt-2);margin:0;max-height:140px;overflow:auto">'+payloadPreview+'</pre></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn primary" id="srcSave">Salvar</button><button class="btn" id="srcReset">Resetar para padrao do tipo</button><button class="btn" id="srcProbe">Testar/Probe</button><button class="btn" id="srcAudit">Auditar payload</button><button class="btn" id="srcToggle">'+(inst.enabled?'Desativar':'Ativar')+'</button><button class="btn" id="srcExport">Exportar config</button></div>' +
      '<div class="panel-meta" style="margin-top:8px;text-align:left">Reset restaura defaults do tipo e mantem instance_id/secretRef. Probe e local (sem chamada externa). Filtros/campos/budget sao persistidos localmente e usados para governanca/UI; aplicacao no runtime externo depende da Fase B/C.</div></div>' +
      '<div class="panel" style="margin-bottom:10px"><div class="panel-head"><div class="panel-title">Filtros aplicados ao stream</div></div>' +
      '<div id="srcFilters" class="layer-list" style="font-size:10.5px">' + filtersHtml(inst, t) + '</div></div>';
    bindSwitch('srcEnabled', function(){ const cur=getSourceInstances().find(function(i){ return i.instance_id===id; }); return !!(cur&&cur.enabled); }, function(v){ updateSourceInstance(id,{enabled:v}); renderSources(); renderSourceDetail(); });
    $('srcSave')?.addEventListener('click', async function(){
      const cur=getSourceInstances().find(function(i){ return i.instance_id===id; });
      if(!cur) return;
      const params=Object.assign({}, cur.params);
      body.querySelectorAll('[data-sf]').forEach(function(el){ const k=el.getAttribute('data-sf'); const schema=(t.ui_schema||[]).find(function(f){ return f.key===k; })||{}; if(schema.type==='boolean') params[k]=!!el.checked; else if(schema.type==='number'){ const n=Number(el.value); params[k]=Number.isFinite(n)?n:params[k]; } else params[k]=el.value; });
      const label=$('srcLabel')?.value?.trim()||cur.label;
      const enabled=$('srcEnabled')?.getAttribute('aria-checked')==='true';
      // Persiste localmente sempre (garante que nao se perca se o relay estiver indisponivel).
      updateSourceInstance(id,{params:params,label:label,enabled:enabled});
      const updated=getSourceInstances().find(function(i){ return i.instance_id===id; });
      if(updated) applyInstanceConfigToRuntime(updated);
      // Tenta gravar no relay via POST /config/{instance_id}.
      try {
        await postConfigToRelay(updated, updated.params);
        toast('ok','Config gravada', label + ' enviada para o relay (POST /config/' + esc(id) + ').');
      } catch(e) {
        toast('warn','Endpoint indisponível', 'config salva localmente; pendente runtime (Fase D).');
      }
      renderSources(); renderSourceDetail();
    });
    $('srcReset')?.addEventListener('click', function(){ resetSourceInstance(id); const updated=getSourceInstances().find(function(i){ return i.instance_id===id; }); if(updated) applyInstanceConfigToRuntime(updated); toast('info','Padrao restaurado', 'Defaults do tipo aplicados (instance_id/secretRef preservados).'); renderSources(); renderSourceDetail(); });
    $('srcProbe')?.addEventListener('click', function(){ S.sourceTests=S.sourceTests||{}; S.sourceTests[id]={ at: Date.now(), note:'probe local solicitado; sem chamada externa' }; persistObs(); const cur=getSourceInstances().find(function(i){ return i.instance_id===id; }); toast('info','Probe solicitado', (cur?cur.label:id) + ': estado local marcado para verificacao.'); renderSources(); renderSourceDetail(); });
    $('srcToggle')?.addEventListener('click', function(){ const cur=getSourceInstances().find(function(i){ return i.instance_id===id; }); if(!cur) return; updateSourceInstance(id,{enabled:!cur.enabled}); renderSources(); renderSourceDetail(); });
    $('srcExport')?.addEventListener('click', exportSourceConfig);
    $('srcAudit')?.addEventListener('click', function(){ openSourceAudit(id); });
    // Dispara o historico apenas uma vez por instancia (guard de in-flight evita tempestade de XHR).
    if(S.sourceSeriesCache[id] === 'carregando' && !S.sourceSeriesInflight[id]){ fetchSourceSeries(inst); }
  }

  // ===== Modal de auditoria de payload (transparencia total sobre o dado) =====
  function ensureSourceAuditModal(){
    if($('sourceAuditModal')) return;
    const wrap = document.createElement('div'); wrap.className='modal-backdrop'; wrap.id='sourceAuditModal';
    wrap.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="sourceAuditTitle" style="max-width:900px">' +
      '<div class="modal-head"><div class="modal-title" id="sourceAuditTitle">Auditoria de payload</div><button class="icon-btn" id="sourceAuditClose" aria-label="Fechar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 6L6 18M6 6l12 12"/></svg></button></div>' +
      '<div class="modal-body" id="sourceAuditBody"></div></div>';
    document.body.appendChild(wrap);
    $('sourceAuditClose').addEventListener('click', closeSourceAudit);
    wrap.addEventListener('click', function(ev){ if(ev.target===wrap) closeSourceAudit(); });
  }
  function openSourceAudit(id){ S.selectedSourceId = id; ensureSourceAuditModal(); renderSourceAudit(id); $('sourceAuditModal')?.classList.add('open'); }
  function closeSourceAudit(){ $('sourceAuditModal')?.classList.remove('open'); }
  function renderSourceAudit(id){
    ensureSourceAuditModal();
    const body = $('sourceAuditBody');
    if(!body) return;
    let inst = getSourceInstances().find(function(i){ return i.instance_id===id; });
    var isDeclaredCatalog = false;
    var catSrc = null;
    var cat = window.FOTON_SOURCES_CATALOG || null;
    if(!inst && String(id||'').indexOf('declared:')===0){
      isDeclaredCatalog = true;
      var tid = String(id).slice('declared:'.length);
      catSrc = cat && cat.allSources ? cat.allSources().find(function(s){ return (s.type_id||s.id)===tid; }) : null;
      if(catSrc){
        inst = { instance_id: id, type_id: catSrc.type_id||tid, label: catSrc.label||tid, enabled: false, params: {}, secretRef: '', _declaredCatalog: true };
      }
    }
    if(!inst){ body.innerHTML = '<div class="empty-state">sem inst\u00e2ncia - sem payload publicado</div>'; return; }
    const t = SOURCE_TYPE_BY_ID[inst.type_id] || {label:inst.type_id,capability:'-',defaults:{},ui_schema:[]};
    var contract = t.contract || (cat && typeof cat.contractFor === 'function' ? cat.contractFor(catSrc) : null) || '-';
    const rt = sourceRuntimeForInstance(inst);
    const audit = window.FOTON_SOURCE_AUDIT || null;
    // Payload real primeiro no store (source.payload, indexado por instance_id/source_id);
    // somente depois usa rt.health.payload.
    var storePayload = getStorePayload('source.payload');
    var storeMatch = storePayload && (String(storePayload.instance_id||'') === id || String(storePayload.source_id||'') === id);
    var healthPayload = (rt.health && rt.health.payload) || null;
    var rawPayload = storeMatch ? storePayload : healthPayload;
    var hasReal = !!rawPayload;
    var storeHas = !!storeMatch;
    var healthHas = !!healthPayload;
    let clean, fields, exportObj;
    if(audit && rawPayload){
      clean = audit.sanitize(rawPayload);
      fields = audit.auditFields(clean);
      exportObj = audit.buildExport({source_id:inst.instance_id, instance_id:inst.instance_id, contract:contract, timestamp:rt.health.ts_utc||null, provenance:{source:inst.type_id,capability:t.capability}}, rawPayload);
    } else {
      clean = { mensagem: hasReal?'payload nao serializavel':'sem payload publicado pelo runtime' };
      fields = [{ path:'$', type:'string', value:clean.mensagem, unit:'', truncated:false, secret:false }];
      exportObj = null;
    }
    const secretTxt = inst.secretRef ? (audit?audit.maskSecretRef(inst.secretRef):'configurado') : 'nao configurado';
    const fieldsHtml = fields.map(function(f){
      var secretMark = f.secret?' <span style="color:var(--red);font-size:9px">[SECRETO]</span>':''; var truncMark = f.truncated?' <span style="color:var(--txt-3);font-size:9px">[truncado]</span>':''; var unit = f.unit?' <span style="color:var(--txt-3);font-size:9px">('+f.unit+')</span>':''; return '<tr><td style="padding:4px 8px;border-bottom:1px solid var(--border)"><code style="color:var(--txt-2)">'+esc(f.path)+'</code></td><td style="padding:4px 8px;border-bottom:1px solid var(--border);color:var(--txt-2)">'+esc(f.type)+'</td><td style="padding:4px 8px;border-bottom:1px solid var(--border);word-break:break-all">'+esc(f.value)+'</td><td style="padding:4px 8px;border-bottom:1px solid var(--border);text-align:right;color:var(--txt-3);font-size:11px">'+esc(unit)+'</td><td style="padding:4px 8px;border-bottom:1px solid var(--border);text-align:center">'+(f.secret?'sim':'nao')+secretMark+(f.truncated?truncMark:'')+'</td></tr>';
    }).join('');
    var jsonPreview = audit?audit.sanitizeJson(clean):JSON.stringify(clean,null,2);
    var payloadRealTxt;
    if(!hasReal){ payloadRealTxt = 'sem payload publicado pelo runtime'; }
    else if(storeHas && !healthHas){ payloadRealTxt = 'payload publicado, mas n\u00e3o exposto pela health'; }
    else { payloadRealTxt = 'sim (publicado via sources.health/quota.event)'; }
    body.innerHTML = ''+
      '<div class="panel" style="margin-bottom:10px"><div class="panel-head"><div class="panel-title">Proveniencia</div></div>' +
      '<div class="kv-grid" style="grid-template-columns:140px 1fr"><span class="diag-k">instancia</span><span class="diag-v">'+esc(inst.instance_id)+'</span><span class="diag-k">tipo</span><span class="diag-v">'+esc(t.label)+' ('+esc(inst.type_id)+')</span><span class="diag-k">capability</span><span class="diag-v">'+esc(t.capability||'-')+'</span><span class="diag-k">contrato</span><span class="diag-v">'+esc(contract)+'</span><span class="diag-k">secretRef</span><span class="diag-v">'+esc(secretTxt)+' (mascarado)</span><span class="diag-k">payload real</span><span class="diag-v">'+esc(payloadRealTxt)+'</span><span class="diag-k">timestamp</span><span class="diag-v">'+esc(rt.health&&rt.health.ts_utc?rt.health.ts_utc:'-')+'</span></div></div>' +
      '<div class="panel" style="margin-bottom:10px"><div class="panel-head"><div class="panel-title">Payload completo (sanitizado)</div></div>' +
      '<pre style="white-space:pre-wrap;font-size:10px;color:var(--txt-2);margin:0;max-height:220px;overflow:auto;background:var(--panel-bg);padding:8px;border:1px solid var(--border);border-radius:6px">'+esc(jsonPreview)+'</pre></div>' +
      '<div class="panel"><div class="panel-head"><div class="panel-title">Tabela por campo (auditavel)</div></div>' +
      '<table style="width:100%;border-collapse:collapse;font-size:11px"><thead><tr style="background:var(--muted-bg)"><th style="text-align:left;padding:4px 8px">Campo</th><th style="text-align:left;padding:4px 8px">Tipo</th><th style="text-align:left;padding:4px 8px">Valor</th><th style="text-align:right;padding:4px 8px">Unidade</th><th style="text-align:center;padding:4px 8px">Secreto?</th></tr></thead><tbody>'+fieldsHtml+'</tbody></table>' +
      '<div class="panel-meta" style="margin-top:6px;text-align:left;font-size:10px;color:var(--txt-2)">Total de campos auditaveis: '+fields.length+'. Valores secretos e chaves sensiveis sao substituidos por [REDACTED]. Nunca e exposto valor de segredo em claro.</div></div>' +
      '<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" id="auditExportJson">Exportar payload JSON</button><button class="btn" id="auditClose">Fechar</button></div>';
    $('auditExportJson')?.addEventListener('click', function(){ var meta={source_id:inst.instance_id,instance_id:inst.instance_id,contract:t.contract,timestamp:rt.health&&rt.health.ts_utc?rt.health.ts_utc:null,provenance:{source:inst.type_id,capability:t.capability}}; var obj = audit?audit.buildExport(meta, rawPayload||clean):{schema:'fotonfsx.source.payload.audit.v1',version:1,exportedAt:new Date().toISOString(),source_id:inst.instance_id,instance_id:inst.instance_id,contract:t.contract,timestamp:null,provenance:{source:inst.type_id},redaction:{policy:'placeholder',rawComplete:true},fieldCount:fields.length,fields:fields,payload:clean}; download('fotonfsx_payload_'+inst.instance_id+'.json', JSON.stringify(obj,null,2), 'application/json'); toast('ok','Payload exportado','Auditoria de payload baixada (JSON sanitizado).'); });
    $('auditClose')?.addEventListener('click', closeSourceAudit);
  }
  function ensureSourceDefaultsSection(){
    const pop = $('settingsPop'); if(!pop) return; if($('sourceTypeDefaultsSec')) return;
    const body = pop.querySelector('.pop-body'); if(!body) return;
    const sec = document.createElement('div'); sec.className='pop-section'; sec.id='sourceTypeDefaultsSec';
    sec.innerHTML = '<div class="pop-label">Padroes por tipo de fonte (read-mostly)</div>' + '<div class="panel-meta" style="text-align:left;margin-bottom:8px">Defaults locais do catalogo embarcado. Restaurar padrao reseta instancias desse tipo (mantem instance_id/secretRef). Para configuracao maxima, abra o drill-down da instancia em Fontes & Saude.</div>' + '<div id="sourceTypeDefaultsList" class="layer-list"></div>';
    const about = Array.from(body.querySelectorAll('.pop-section')).find(function(s){ return (s.textContent||'').toLowerCase().indexOf('sobre') >= 0; });
    if(about) body.insertBefore(sec, about); else body.appendChild(sec);
  }
  function renderSourceTypeDefaults(){
    ensureSourceDefaultsSection(); const box = $('sourceTypeDefaultsList'); if(!box) return; const instances = getSourceInstances();
    box.innerHTML = SOURCE_TYPES.map(function(t){ const count = instances.filter(function(i){ return i.type_id===t.type_id; }).length; const def = JSON.stringify(t.defaults); return '<div class="layer-item on" style="cursor:default"><div class="layer-info"><div class="layer-name">' + esc(t.label) + ' <span style="color:var(--txt-3);font-weight:400">. ' + esc(t.type_id) + '</span></div><div class="layer-sub">' + esc(t.capability) + ' . instancias: ' + count + ' . campos: ' + ((t.ui_schema||[]).length) + ' . defaults: ' + esc(def) + '</div></div><button class="btn" data-reset-type="' + esc(t.type_id) + '" type="button">Restaurar padrao</button></div>'; }).join('');
    box.querySelectorAll('[data-reset-type]').forEach(function(btn){ btn.addEventListener('click', function(){ const typeId = btn.getAttribute('data-reset-type'); resetSourceType(typeId); toast('ok','Padrao do tipo restaurado', typeId + ': instancias resetadas para defaults.'); renderSources(); renderSourceTypeDefaults(); if(S.selectedSourceId) renderSourceDetail(); }); });
  }
  function renderTraffic(){
    const list=$('trafficList'); if(!list) return;
    const o=S.own; const arr=Object.values(S.traffic||{});
    const distOf=(t)=> (o&&isFinite(o.lat)&&isFinite(t.lat)) ? havNm(o.lat,o.lon,t.lat,t.lon) : Infinity;
    arr.sort((a,b)=> S.sort==='alt'? (b.alt-a.alt): S.sort==='call'? a.callsign.localeCompare(b.callsign) : (distOf(a)-distOf(b)));
    setTxt('trafficCount', `${arr.length} contatos · ${S._trafficMeta?.source||'traffic'}`);
    list.innerHTML = arr.map(t=>{
      const d=distOf(t); const sel=S.selectedId===t.callsign; const trend=t.vs>250?'↑':t.vs<-250?'↓':'→'; const cls=t.vs>250?'up':t.vs<-250?'dn':'';
      return `<button class="traffic-item ${sel?'selected':''}" data-id="${esc(t.callsign)}" role="option" aria-selected="${sel}"><span class="t-ico" style="color:#4be3a3"><svg viewBox="-13 -13 26 26" fill="currentColor" style="transform:rotate(${Math.round(t.hdg||0)}deg)"><path d="M0,-12 L2.5,-4 L11,-2 L11,2 L2.5,4 L2.5,9 L5,11 L0,10 L-5,11 L-2.5,9 L-2.5,4 L-11,2 L-11,-2 L-2.5,-4 Z"/></svg></span><span class="t-main"><span class="t-call">${esc(t.callsign)}</span><span class="t-type">${esc(t.type||'Tráfego')}</span></span><span class="t-right"><span class="t-alt">${fmtInt(t.alt)} ft <i class="trend ${cls}">${trend}</i></span><span class="t-sub">${Math.round(t.gs||0)} kt · ${isFinite(d)?d.toFixed(0)+' NM':'—'}</span></span><span class="t-flag ${isFinite(d)&&d<5?'':'hidden'}">▲</span></button>`;
    }).join('') || '<div class="empty-state">Sem tráfego no raio configurado.</div>';
    list.querySelectorAll('[data-id]').forEach(btn=>btn.addEventListener('click',()=>selectAircraft(btn.dataset.id)));
    setTxt('layerCountMeta', '5 camadas');
  }
  function havNm(lat1,lon1,lat2,lon2){ const R=3440.065; const dLat=(lat2-lat1)*Math.PI/180; const dLon=(lon2-lon1)*Math.PI/180; const a=Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLon/2)**2; return 2*R*Math.atan2(Math.sqrt(a),Math.sqrt(1-a)); }
  function selectAircraft(id){ S.selectedId=id; $('overviewMode').style.display='none'; $('selectedMode').style.display='block'; renderSelected(); if(window.innerWidth<=1024) setSidebar('r',true,false); }
  function deselectAircraft(){ S.selectedId=null; $('overviewMode').style.display='block'; $('selectedMode').style.display='none'; }
  function selectedAc(){ if(!S.selectedId) return null; if(S.own && S.selectedId===S.own.callsign) return {ac:S.own,isOwn:true}; const t=S.traffic[S.selectedId]; return t?{ac:t,isOwn:false}:null; }
  function renderSelected(){ const sel=selectedAc(); if(!sel){deselectAircraft(); return;} const {ac,isOwn}=sel; setTxt('selCall',ac.callsign); setTxt('selType',`${ac.type||'Aeronave'} · ${isOwn?'telemetria própria':'tráfego ADS-B'}`); const badge=$('selBadge'); if(badge){ badge.textContent=isOwn?'OWN':'TFC'; badge.className='sel-badge '+(isOwn?'own':'tfc'); }
    setHTML('selAlt', `${fmtInt(ac.alt)}<small>ft</small>`); setTxt('selAltSub', `FL${String(Math.max(0,Math.round(ac.alt/100))).padStart(3,'0')}`);
    setHTML('selIas', `${Math.round(ac.ias||ac.gs||0)}<small>kt</small>`); setTxt('selIasSub', `GS ${Math.round(ac.gs||0)} kt`);
    setHTML('selHdg', `${pad3(ac.hdg||0)}<small>°</small>`); setTxt('selHdgSub', isOwn && isFinite(ac.windDir)?`vento ${Math.round(ac.windDir)}°/${Math.round(ac.windKt||0)} kt`:'—');
    setHTML('selVs', `${fmtSigned(ac.vs||0)}<small>fpm</small>`); setTxt('selVsSub', ac.vs>250?'subindo':ac.vs<-250?'descendo':'nivelado');
    setTxt('selPos', fmtCoord(ac.lat,ac.lon));
    if(isOwn){ setHTML('selWind', isFinite(ac.windDir)?`${Math.round(ac.windDir)}<small>°</small>/${Math.round(ac.windKt||0)}<small>kt</small>`:'—'); setHTML('selOat', isFinite(ac.oat)?`${Math.round(ac.oat)}<small>°C</small>`:'—'); const isa=isFinite(ac.oat)? (ac.oat-(15-1.98*ac.alt/1000)):NaN; setHTML('selIsa', isFinite(isa)?`${isa>=0?'+':'−'}${Math.abs(isa).toFixed(0)}<small>°C</small>`:'—'); setHTML('selQnh', isFinite(ac.qnh)?`${Math.round(ac.qnh)}<small>hPa</small>`:'—'); }
    else { ['selWind','selOat','selIsa','selQnh'].forEach(id=>setTxt(id,'—')); }
    $('selFuelPanel').style.display = isOwn ? '' : 'none';
    if(isOwn){ const endMin=(ac.burnKgh>0&&isFinite(ac.fuelKg))?ac.fuelKg/ac.burnKgh*60:NaN; setTxt('selFuelMeta', isFinite(ac.fuelKg)?`${(ac.fuelKg/1000).toFixed(1)} t`:'—'); const ff=$('selFuelFill'); if(ff) ff.style.width = isFinite(ac.fuelKg)?clamp(ac.fuelKg/6400*100,0,100)+'%':'0%'; setTxt('selFuelBurn', isFinite(ac.burnKgh)?`${(ac.burnKgh/1000).toFixed(1)} t/h`:'—'); setTxt('selFuelEnd', isFinite(endMin)?`${Math.floor(endMin/60)}h ${String(Math.round(endMin%60)).padStart(2,'0')}m`:'—'); }
    if(S.selTab==='wx') renderSelWx();
    if(S.selTab==='radio') renderRadioTab(isOwn);
  }
  function renderSelWx(){ const sel=selectedAc(); const box=$('selWxBox'); if(!sel||!box) return; const wx=S.wx; if(!wx||!wx.stations||!wx.stations.length){ box.innerHTML='<div class="empty-state">Sem METAR disponível.</div>'; return; } const s=wx.stations[0]; setTxt('selWxMeta', `${s.icao||'—'} · ${s.source||'weather'}`); box.innerHTML = `<div class="wx-card"><div class="wx-head"><span class="wx-icao">${esc(s.icao||'—')}</span><span class="wx-age">${isFinite(s.obsAgeMin)?`obs há ${Math.round(s.obsAgeMin)} min`:'—'}</span><span class="wx-flag ${(s.cat||'').toLowerCase()}">${esc(s.cat||'—')}</span></div><div class="wx-raw">${esc(s.raw||'—')}</div></div>`; }
  function renderRadioTab(isOwn){ const box=$('selRadioList'); if(!box) return; if(!isOwn){ box.innerHTML='<div class="empty-state">Áudio/adaptadores disponíveis apenas para aeronave própria.</div>'; setTxt('radioMeta','—'); return; } const r=S.radio; if(!r || !r.adapters || !r.adapters.length){ box.innerHTML='<div class="empty-state">Aguardando radio.state…</div>'; setTxt('radioMeta','—'); return; } box.innerHTML=r.adapters.map(a=>`<div class="radio-item ${a.status==='active'?'active':a.status==='degraded'?'degraded':''}"><div class="radio-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 13v-2a2 2 0 012-2h12a2 2 0 012 2v2"/><circle cx="12" cy="16" r="4"/></svg></div><div class="radio-info"><div class="radio-name">${esc(a.name||a.id||'adaptador')}</div><div class="radio-meta">${esc(a.freq||'—')}${a.mode?' · '+esc(a.mode):''}${a.health?' · '+esc(a.health):''}</div></div><span class="radio-tier">T${esc(String(a.tier??0))}</span><span class="radio-sig" aria-label="Sinal ${a.signal||0} de 4">${[0,1,2,3].map(i=>`<i${i<(a.signal||0)?' class="lit"':''}></i>`).join('')}</span><span class="radio-status ${a.status==='active'?'ok':a.status==='degraded'?'warn':'idle'}">${esc((a.status||'idle').toUpperCase())}</span><button class="radio-lock" disabled aria-disabled="true" title="Controles de rádio chegam na Onda 1 — Onda 0 somente leitura"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg></button></div>`).join(''); setTxt('radioMeta', `${r.adapters.length} adaptadores`); }

  function drawSpark(canvas,data,color){ if(!canvas) return; const r=canvas.getBoundingClientRect(); if(r.width<4||r.height<4) return; const dpr=Math.min(window.devicePixelRatio||1,2); const w=Math.round(r.width), h=Math.round(r.height); if(canvas.width!==w*dpr||canvas.height!==h*dpr){canvas.width=w*dpr;canvas.height=h*dpr;} const ctx=canvas.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,w,h); if(!data||data.length<2) return; let min=Infinity,max=-Infinity; for(const v of data){if(v<min)min=v;if(v>max)max=v;} const range=(max-min)||1; const step=w/(data.length-1); ctx.beginPath(); data.forEach((v,i)=>{ const x=i*step, y=h-2-((v-min)/range)*(h-4); i?ctx.lineTo(x,y):ctx.moveTo(x,y); }); ctx.strokeStyle=color; ctx.lineWidth=1.5; ctx.globalAlpha=0.9; ctx.stroke(); ctx.globalAlpha=1; const ly=h-2-((data[data.length-1]-min)/range)*(h-4); ctx.beginPath(); ctx.arc(w-1.5,ly,2,0,Math.PI*2); ctx.fillStyle=color; ctx.fill(); }
  function drawLine(canvas,data,color,opts={}){ if(!canvas) return; const r=canvas.getBoundingClientRect(); if(r.width<4||r.height<4) return; const dpr=Math.min(window.devicePixelRatio||1,2); const w=Math.round(r.width),h=Math.round(r.height); if(canvas.width!==w*dpr||canvas.height!==h*dpr){canvas.width=w*dpr;canvas.height=h*dpr;} const ctx=canvas.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,w,h); ctx.fillStyle='rgba(6,16,32,0.55)'; ctx.fillRect(0,0,w,h); if(!data||data.length<2){ ctx.fillStyle='#97a9c4'; ctx.font='11px ui-monospace,monospace'; ctx.fillText('Aguardando dados…',10,20); return;} let min=Math.min(...data), max=Math.max(...data); if(min===max){max=min+1;min=min-1;} const padL=44,padR=10,padT=14,padB=20; const plotW=w-padL-padR, plotH=h-padT-padB;
    // grid
    ctx.strokeStyle='rgba(255,255,255,0.08)'; ctx.lineWidth=1; ctx.fillStyle='#9eb2cb'; ctx.font='10px ui-monospace,monospace';
    for(let g=0;g<=4;g++){ const y=padT + (g/4)*plotH; ctx.beginPath(); ctx.moveTo(padL,y); ctx.lineTo(w-padR,y); ctx.stroke(); const val=max - (g/4)*(max-min); ctx.fillText(String(Math.round(val)),4,y+3); }
    // area + line
    ctx.beginPath(); data.forEach((v,i)=>{ const x=padL + i/(data.length-1)*plotW; const y=padT + (1-((v-min)/(max-min)))*plotH; i?ctx.lineTo(x,y):ctx.moveTo(x,y); });
    ctx.strokeStyle=color; ctx.lineWidth=1.8; ctx.stroke();
    ctx.lineTo(padL+plotW,padT+plotH); ctx.lineTo(padL,padT+plotH); ctx.closePath(); ctx.fillStyle=color; ctx.globalAlpha=0.08; ctx.fill(); ctx.globalAlpha=1;
    // current point
    const lv=data[data.length-1]; const lx=padL+plotW; const ly=padT + (1-((lv-min)/(max-min)))*plotH; ctx.fillStyle=color; ctx.beginPath(); ctx.arc(lx,ly,3,0,Math.PI*2); ctx.fill();
    // labels
    ctx.fillStyle='#9eb2cb'; ctx.fillText(opts.unit||'', w-padR-24, h-5); ctx.fillText(opts.leftLabel||'60s atrás', padL, h-5); ctx.fillText('agora', w-padR-30, h-5);
  }
  function renderCharts(){ const o=S.own; if(!o) { renderViews(); return; } const id=o.callsign; drawSpark($('spkAlt'), getHist(id,'alt'),'#5ed1ff'); drawSpark($('spkIas'), getHist(id,'ias'),'#4be3a3'); drawSpark($('spkVs'), getHist(id,'vs'),'#c3b1ff'); drawSpark($('spkRam'), S.hist.ram,'#ffc266'); drawLine($('chartAlt'), getHist(id,'alt'),'#5ed1ff',{unit:'ft',leftLabel:'60s'}); drawLine($('chartSpeed'), getHist(id,'ias'),'#4be3a3',{unit:'kt',leftLabel:'60s'}); drawLine($('chartVs'), getHist(id,'vs'),'#c3b1ff',{unit:'fpm',leftLabel:'60s'}); }
  function renderSpace3d(){
    const c=$('spaceCanvas'); if(!c) return;
    const r=c.getBoundingClientRect(); if(r.width<10||r.height<10) return;
    const dpr=Math.min(window.devicePixelRatio||1,2); const w=Math.round(r.width),h=Math.round(r.height);
    if(c.width!==w*dpr||c.height!==h*dpr){c.width=w*dpr;c.height=h*dpr;}
    const ctx=c.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,w,h);
    ctx.fillStyle='#0a1424'; ctx.fillRect(0,0,w,h);
    const o=S.own;
    if(!o||!isFinite(o.lat)||!isFinite(o.lon)){
      ctx.fillStyle='#97a9c4'; ctx.font='11px ui-monospace,monospace'; ctx.fillText('Sem posição própria (GPS/sim) — aguardando sim.state',10,h-10); return;
    }
    const S3 = window.HUD_SPACE3D;
    if (S3 && S3.createCamera && S3.project && S3.createScene && S3.drawScene) {
      const origin = { lat:o.lat, lon:o.lon, altFt:o.alt||0 };
      const cam = S3.cameraFromGeo ? S3.cameraFromGeo(o.lat, o.lon, (o.alt||0) + 8000, o.hdg||0, 18, 60, origin)
        : S3.createCamera({ x:0,y:0,z: ( (8000)*0.3048 ), headingDeg:o.hdg||0, pitchDeg:18, fovDeg:60 });
      // place camera behind and above ownship in ENU
      const headingRad = ((o.hdg||0) * Math.PI/180);
      const behind = 12000; // meters
      cam.x = -Math.sin(headingRad) * behind;
      cam.y = -Math.cos(headingRad) * behind;
      cam.z = ((o.alt||0) + 6000) * 0.3048;
      cam.headingDeg = o.hdg||0; cam.pitchDeg = 15;
      const scene = S3.createScene();
      // ownship
      scene.points.push({ x:0, y:0, z:((o.alt||0)-(o.alt||0))*0.3048, label:'OWN', color:'#5ed1ff', size:5 });
      // traffic
      Object.values(S.traffic||{}).forEach(a=>{
        if(!isFinite(a.lat)||!isFinite(a.lon)) return;
        const p = S3.localEnu(a.lat,a.lon,a.alt||0,origin);
        scene.points.push({ x:p.x, y:p.y, z:p.z, label:a.callsign, color:'#4be3a3', size:4 });
        // ground projection line
        scene.lines.push({ from:{x:p.x,y:p.y,z:0}, to:{x:p.x,y:p.y,z:p.z}, color:'rgba(75,227,163,0.25)' });
      });
      // simple ground grid
      for(let i=-5;i<=5;i++){
        const step=1852*5; // 5 NM
        scene.lines.push({from:{x:i*step,y:-5*step,z:0},to:{x:i*step,y:5*step,z:0},color:'rgba(255,255,255,0.06)'});
        scene.lines.push({from:{x:-5*step,y:i*step,z:0},to:{x:5*step,y:i*step,z:0},color:'rgba(255,255,255,0.06)'});
      }
      S3.drawScene(ctx, scene, cam, {width:w,height:h}, { background:'#0a1424', labels: prefs.labels!==false, horizon:true });
      // altitude ladder overlay
      ctx.fillStyle='rgba(10,20,36,0.55)'; ctx.fillRect(w-74,8,66,84); ctx.strokeStyle='rgba(255,255,255,0.12)'; ctx.strokeRect(w-74,8,66,84);
      ctx.fillStyle='#c3d0e2'; ctx.font='10px ui-monospace,monospace';
      ctx.fillText('ALT (ft)', w-68, 20);
      [0,2000,4000,6000,8000,10000].forEach((a,i)=>{ const yy=86-(i*12); ctx.fillStyle='#97a9c4'; ctx.fillText(String(a), w-68, yy); });
      ctx.fillStyle='#5ed1ff'; ctx.fillText('OWN '+Math.round(o.alt||0), w-68, 98);
      ctx.fillStyle='#97a9c4'; ctx.fillText(`3D: tráfego ${Object.keys(S.traffic||{}).length} · HDG ${pad3(o.hdg||0)} · câmera chase`,10,16);
      return;
    }

    // fallback 2D
    ctx.strokeStyle='rgba(255,255,255,0.08)'; for(let x=0;x<w;x+=40){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();} for(let y=0;y<h;y+=40){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();}
    const cx=w/2, cy=h/2; ctx.fillStyle='#5ed1ff'; ctx.beginPath(); ctx.arc(cx,cy,5,0,Math.PI*2); ctx.fill(); ctx.fillStyle='#c3d0e2'; ctx.font='10px ui-monospace,monospace'; ctx.fillText('OWN',cx+8,cy-8);
    const maxNm=(window.FOTON_SETTINGS&&Number(window.FOTON_SETTINGS.trafficRadiusNm))||60;
    Object.values(S.traffic).forEach(a=>{ if(!isFinite(a.lat)||!isFinite(a.lon)) return; const dx=(a.lon-o.lon)*60*Math.cos(o.lat*Math.PI/180); const dy=(a.lat-o.lat)*60; const px=cx+(dx/maxNm)*(Math.min(w,h)*0.42); const py=cy-(dy/maxNm)*(Math.min(w,h)*0.42); ctx.fillStyle='#4be3a3'; ctx.beginPath(); ctx.arc(px,py,3,0,Math.PI*2); ctx.fill(); });
    ctx.fillStyle='#97a9c4'; ctx.fillText(`Tráfego: ${Object.keys(S.traffic).length} (raio ${maxNm} NM)`,10,16);
  }

  /* ===== View-troca de vistas inteiras ===== */
  // CENA 1: setView alterna style.display das views inteiras (#map-view /
  // #profile-view / #space-view) e mantém document.dataset.view em sincronia.
  function setView(v){
    if(v!=='map'&&v!=='profile'&&v!=='3d') v='map';
    prefs.view=v; savePrefs();
    document.documentElement.dataset.view=v;
    // display das três vistas inteiras (não apenas aba do drawer)
    var mv=$('map-view'), pv=$('profile-view'), sv=$('space-view');
    if(mv) mv.style.display=(v==='map')?'block':'none';
    if(pv) pv.style.display=(v==='profile')?'block':'none';
    if(sv) sv.style.display=(v==='3d')?'block':'none';
    syncViewTabs();
    // colapsa drawer quando não é Mapa (aproveita a viewport)
    if(v!=='map') setDrawer('collapsed'); else setDrawer(prefs.drawer);
    renderViews();
  }
  function syncViewTabs(){
    const view=document.documentElement.dataset.view||'map';
    qa('.view-tab').forEach(t=>t.classList.toggle('active',t.dataset.view===view));
  }
  function renderViews(){
    const view=document.documentElement.dataset.view||'map';
    if(view==='map'){ renderMapView(); }
    else if(view==='profile'){ renderProfileView(); }
    else if(view==='3d'){ renderSpaceView(); }
  }
  function renderMapView(){
    const map=window.FOTON&&FOTON.get&&FOTON.get('map');
    if(map&&typeof map.drawAll==='function'){ try{ map.drawAll(); }catch(e){} }
    renderLegend();
  }
  function renderProfileView(){
    const o=S.own;
    if(!o||!isFinite(o.lat)||!isFinite(o.lon)){
      ['profileXY','profileXZ','profileYZ'].forEach(id=>{
        const c=$(id); if(!c) return; const ctx=c.getContext('2d'); const r=c.getBoundingClientRect(); const dpr=Math.min(window.devicePixelRatio||1,2); const W=Math.round(r.width),H=Math.round(r.height); if(c.width!==W*dpr||c.height!==H*dpr){c.width=W*dpr;c.height=H*dpr;} ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,W,H); ctx.fillStyle='#0a1424'; ctx.fillRect(0,0,W,H); ctx.fillStyle='#97a9c4'; ctx.font='11px ui-monospace,monospace'; ctx.fillText('Sem posição própria — aguardando sim.state',10,H-10);
      });
      return;
    }
    const S3=window.HUD_SPACE3D;
    if(!S3||!S3.createOrthoCamera||!S3.projectOrtho||!S3.localEnu){ return; }
    const origin={lat:o.lat,lon:o.lon,altFt:o.alt||0};
    // Pontos e linhas da cena em ENU local: mesma proveniência nos três eixos,
    // câmera congelada ortográfica apontando para a origem (não para o horizonte).
    const pts=[{x:0,y:0,z:0,label:'OWN',color:'#5ed1ff',size:5}];
    const lines=[];
    Object.values(S.traffic||{}).forEach(a=>{
      if(!isFinite(a.lat)||!isFinite(a.lon)) return;
      const p=S3.localEnu(a.lat,a.lon,a.alt||0,origin);
      pts.push({x:p.x,y:p.y,z:p.z,label:a.callsign,color:'#4be3a3',size:4});
      lines.push({from:{x:p.x,y:p.y,z:0},to:{x:p.x,y:p.y,z:p.z},color:'rgba(75,227,163,0.25)'});
    });
    const step=1852*5;
    for(let i=-5;i<=5;i++){
      lines.push({from:{x:i*step,y:-5*step,z:0},to:{x:i*step,y:5*step,z:0},color:'rgba(255,255,255,0.06)'});
      lines.push({from:{x:-5*step,y:i*step,z:0},to:{x:5*step,y:i*step,z:0},color:'rgba(255,255,255,0.06)'});
    }
    const cams={
      xy:S3.createOrthoCamera({x:0,y:0,z:0,orthoAxis:'XY',orthoRangeNm:20}),
      xz:S3.createOrthoCamera({x:0,y:0,z:0,orthoAxis:'XZ',orthoRangeNm:20}),
      yz:S3.createOrthoCamera({x:0,y:0,z:0,orthoAxis:'YZ',orthoRangeNm:20})
    };
    const axes=[{id:'profileXY',cam:cams.xy},{id:'profileXZ',cam:cams.xz},{id:'profileYZ',cam:cams.yz}];
    axes.forEach(({id,cam})=>{
      const c=$(id); if(!c) return; const r=c.getBoundingClientRect(); const dpr=Math.min(window.devicePixelRatio||1,2); const W=Math.round(r.width),H=Math.round(r.height); if(c.width!==W*dpr||c.height!==H*dpr){c.width=W*dpr;c.height=H*dpr;} const ctx=c.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,W,H); ctx.fillStyle='#070c16'; ctx.fillRect(0,0,W,H);
      ctx.strokeStyle='rgba(255,255,255,0.08)'; ctx.lineWidth=1;
      lines.forEach(function(l){ var fa=S3.projectOrtho(l.from,cam,{width:W,height:H}); var fb=S3.projectOrtho(l.to,cam,{width:W,height:H}); if(!fa.visible||!fb.visible) return; ctx.beginPath(); ctx.moveTo(fa.x,fa.y); ctx.lineTo(fb.x,fb.y); ctx.stroke(); });
      pts.forEach(function(p){ var s=S3.projectOrtho(p,cam,{width:W,height:H}); if(!s.visible) return; ctx.beginPath(); ctx.arc(s.x,s.y,Math.max(2,p.size||4),0,Math.PI*2); ctx.fillStyle=p.color; ctx.fill(); if(p.label&&prefs.labels!==false){ ctx.fillStyle='#c3d0e2'; ctx.font='10px ui-monospace,monospace'; ctx.fillText(p.label,s.x+6,s.y+3); } });
      ctx.fillStyle='#c3d0e2'; ctx.font='9px ui-monospace,monospace'; ctx.fillText(id==='profileXY'?'XY — Planta (E × N)':id==='profileXZ'?'XZ — Leste × Altitude':'YZ — Norte × Altitude',8,14);
    });
  }
  // CENA 3: vista 3D em viewport cheia com câmera orbital interativa.
  // Drag orbita, wheel/pinça dá zoom, setas orbitam, duplo clique reenquadra.
  function reframeSpace(){
    spaceCam.dist = 26000; spaceCam.az = 40; spaceCam.el = 25;
    const btn = $('btn3dReset'); if(btn) btn.setAttribute('aria-pressed','true'); setTimeout(()=>{ if(btn) btn.removeAttribute('aria-pressed'); }, 600);
  }
  function spaceCamReady(c){
    if(spaceCam.ready) return; spaceCam.ready = true;
    var dragging = false, last = { x: 0, y: 0 };
    c.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      dragging = true; last = { x: e.clientX, y: e.clientY }; c.style.cursor = 'grabbing';
    });
    window.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      var dx = e.clientX - last.x, dy = e.clientY - last.y;
      last = { x: e.clientX, y: e.clientY };
      spaceCam.az = (spaceCam.az + dx * 0.4) % 360;
      spaceCam.el = clamp(spaceCam.el - dy * 0.4, -80, 80);
    });
    window.addEventListener('mouseup', function () {
      if (!dragging) return; dragging = false; c.style.cursor = '';
    });
    c.addEventListener('wheel', function (e) {
      e.preventDefault();
      spaceCam.dist = Math.max(4000, Math.min(160000, spaceCam.dist * (e.deltaY < 0 ? 0.9 : 1.1)));
    }, { passive: false });
    c.addEventListener('dblclick', reframeSpace);
    window.addEventListener('keydown', function (e) {
      if (document.documentElement.dataset.view !== '3d') return;
      if (e.key === 'ArrowLeft') spaceCam.az = (spaceCam.az - 5) % 360;
      else if (e.key === 'ArrowRight') spaceCam.az = (spaceCam.az + 5) % 360;
      else if (e.key === 'ArrowUp') spaceCam.el = clamp(spaceCam.el + 5, -80, 80);
      else if (e.key === 'ArrowDown') spaceCam.el = clamp(spaceCam.el - 5, -80, 80);
    });
  }
  function renderSpaceView(){
    const c=$('spaceCanvas'); if(!c) return;
    const r=c.getBoundingClientRect(); if(r.width<10||r.height<10) return;
    const dpr=Math.min(window.devicePixelRatio||1,2); const w=Math.round(r.width),h=Math.round(r.height);
    if(c.width!==w*dpr||c.height!==h*dpr){c.width=w*dpr;c.height=h*dpr;}
    const ctx=c.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,w,h);
    ctx.fillStyle='#0a1424'; ctx.fillRect(0,0,w,h);
    const o=S.own;
    const S3=window.HUD_SPACE3D;
    if(!o||!isFinite(o.lat)||!isFinite(o.lon)||!S3||!S3.createCamera||!S3.project||!S3.createScene||!S3.drawScene||!S3.localEnu||!S3.normalizeHeading){
      ctx.fillStyle='#97a9c4'; ctx.font='11px ui-monospace,monospace'; ctx.fillText('Sem posição própria ou motor 3D — aguardando sim.state',10,h-10); return;
    }
    spaceCamReady(c);
    const origin={lat:o.lat,lon:o.lon,altFt:o.alt||0};
    const cam=S3.createCamera({x:0,y:0,z:0,fovDeg:55,near:50,far:240000});
    // posição da câmera a partir do estado orbital em torno da aeronave própria (origem local)
    var az = spaceCam.az * Math.PI / 180, el = spaceCam.el * Math.PI / 180;
    var cx = spaceCam.dist * Math.cos(el) * Math.sin(az);
    var cy = spaceCam.dist * Math.cos(el) * Math.cos(az);
    var cz = spaceCam.dist * Math.sin(el);
    cam.x = cx; cam.y = cy; cam.z = cz;
    // olha para a origem (aeronave própria)
    var d = Math.sqrt(cx*cx + cy*cy + cz*cz) || 1;
    cam.headingDeg = S3.normalizeHeading((Math.atan2(-cx, -cy) * 180 / Math.PI + 360) % 360);
    cam.pitchDeg = clamp(Math.asin(cz / d) * 180 / Math.PI, -89, 89);
    const scene = S3.createScene();
    scene.points.push({ x: 0, y: 0, z: 0, label: 'OWN', color: '#5ed1ff', size: 5 });
    Object.values(S.traffic || {}).forEach(function (a) {
      if (!isFinite(a.lat) || !isFinite(a.lon)) return;
      var p = S3.localEnu(a.lat, a.lon, a.alt || 0, origin);
      scene.points.push({ x: p.x, y: p.y, z: p.z, label: a.callsign, color: '#4be3a3', size: 4 });
      scene.lines.push({ from: { x: p.x, y: p.y, z: 0 }, to: { x: p.x, y: p.y, z: p.z }, color: 'rgba(75,227,163,0.25)' });
    });
    var step = 1852 * 5;
    for (var i = -6; i <= 6; i++) {
      scene.lines.push({ from: { x: i * step, y: -6 * step, z: 0 }, to: { x: i * step, y: 6 * step, z: 0 }, color: 'rgba(255,255,255,0.05)' });
      scene.lines.push({ from: { x: -6 * step, y: i * step, z: 0 }, to: { x: 6 * step, y: i * step, z: 0 }, color: 'rgba(255,255,255,0.05)' });
    }
    if (spaceCam.planes) {
      for (var fl = 100; fl <= 400; fl += 100) {
        var z = fl * 100 * 0.3048;
        scene.lines.push({ from: { x: -6 * step, y: -6 * step, z: z }, to: { x: 6 * step, y: -6 * step, z: z }, color: 'rgba(94,209,255,0.15)' });
        scene.lines.push({ from: { x: -6 * step, y: 6 * step, z: z }, to: { x: 6 * step, y: 6 * step, z: z }, color: 'rgba(94,209,255,0.15)' });
      }
    }
    S3.drawScene(ctx, scene, cam, { width: w, height: h }, { background: '#0a1424', labels: prefs.labels !== false, horizon: false });
    // escada de altitude + dica de interação
    ctx.fillStyle = 'rgba(10,20,36,0.55)'; ctx.fillRect(w - 74, 8, 66, 84); ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.strokeRect(w - 74, 8, 66, 84);
    ctx.fillStyle = '#c3d0e2'; ctx.font = '10px ui-monospace,monospace'; ctx.fillText('ALT (ft)', w - 68, 20);
    [0, 2000, 4000, 6000, 8000, 10000].forEach(function (a, i) { var yy = 86 - (i * 12); ctx.fillStyle = '#97a9c4'; ctx.fillText(String(a), w - 68, yy); });
    ctx.fillStyle = '#5ed1ff'; ctx.fillText('OWN ' + Math.round(o.alt || 0), w - 68, 98);
    ctx.fillStyle = '#97a9c4'; ctx.font = '10px ui-monospace,monospace'; ctx.fillText('3D: arraste orbita · scroll zoom · setas · duplo clique reenquadra', 10, 16);
  }

  function bindUi(){
    $('btnLeft')?.addEventListener('click', ()=>setSidebar('l',!S.leftOpen));
    $('btnRight')?.addEventListener('click', ()=>setSidebar('r',!S.rightOpen));
    $('scrim')?.addEventListener('click', ()=>{ setSidebar('l',false); setSidebar('r',false); });
    $('drawerToggle')?.addEventListener('click', ()=> setDrawer(document.documentElement.dataset.drawer==='collapsed'?'expanded':'collapsed'));
    qa('.drawer-tab').forEach(t=>t.addEventListener('click', ()=>setDrawerTab(t.dataset.pane)));
    qa('.view-tab').forEach(t=>t.addEventListener('click', ()=>{ $('hudIslandMenu')?.classList.remove('shown'); $('hudIsland')?.setAttribute('aria-expanded','false'); setView(t.dataset.view); }));
    // CENA 4: ilha superior — clique expande menu; itens acionam setView / modal de mapas / fontes / configuracoes
    (function(){
      const island=$('hudIsland'); const islandMenu=$('hudIslandMenu');
      if(!island || !islandMenu) return;
      function toggleIsland(){ const open=!islandMenu.classList.contains('shown'); islandMenu.classList.toggle('shown',open); island.setAttribute('aria-expanded',String(open)); island.classList.toggle('open',open); }
      island.addEventListener('click',(e)=>{ e.stopPropagation(); toggleIsland(); });
      island.addEventListener('keydown',(e)=>{ if(e.key==='Enter'||e.key===' '){e.preventDefault();toggleIsland();} });
      document.addEventListener('click',(e)=>{ if(islandMenu.classList.contains('shown') && !islandMenu.contains(e.target) && !island.contains(e.target)){ islandMenu.classList.remove('shown'); island.setAttribute('aria-expanded','false'); island.classList.remove('open');} });
      islandMenu.querySelectorAll('.island-menu-item').forEach(item=>{
        item.addEventListener('click',()=>{
          islandMenu.classList.remove('shown'); island.setAttribute('aria-expanded','false'); island.classList.remove('open');
          const view=item.dataset.view; if(view){ setView(view); return; }
          const act=item.dataset.action;
          if(act==='mapas'){ openMapModal(); }
          else if(act==='fontes'){ $('alertPop')?.classList.remove('open'); $('settingsPop')?.classList.remove('open'); toast('info','Fontes','Painel Fontes & Saude na sidebar esquerda.'); }
          else if(act==='config'){ $('alertPop')?.classList.remove('open'); $('settingsPop')?.classList.toggle('open'); renderDiag(); }
        });
      });
    })();
    // CENA 8: seta/handle na base do drawer inferior abre/fecha o drawer
    (function(){
      const dh=$('drawerHandle'); if(!dh) return;
      dh.addEventListener('click',()=>{ const next=document.documentElement.dataset.drawer==='collapsed'?'expanded':'collapsed'; setDrawer(next); dh.setAttribute('aria-expanded',next==='expanded'); });
      dh.addEventListener('keydown',(e)=>{ if(e.key==='Enter'||e.key===' '){e.preventDefault();const next=document.documentElement.dataset.drawer==='collapsed'?'expanded':'collapsed'; setDrawer(next); dh.setAttribute('aria-expanded',next==='expanded');} });
    })();
    $('btnFollow')?.addEventListener('click', ()=>setFollow(!S.follow));
    $('btn3dPlanes')?.addEventListener('click', ()=>{ spaceCam.planes = !spaceCam.planes; $('btn3dPlanes')?.setAttribute('aria-pressed', String(spaceCam.planes)); });
    $('btn3dReset')?.addEventListener('click', reframeSpace);
    qa('#layerBar .layer-btn[data-layer]').forEach(btn=>btn.addEventListener('click', ()=>{ const layer=btn.dataset.layer; const on = !prefs.layers[layer]; prefs.layers[layer]=on; savePrefs(); btn.classList.toggle('active',on); btn.setAttribute('aria-pressed',String(on)); const item=q(`#layerList .layer-item[data-layer="${layer}"]`); if(item){item.classList.toggle('on',on);item.classList.toggle('off',!on);item.setAttribute('aria-checked',String(on));} syncLayerToMap(layer,on); renderLegend(); }));

    $('trafficSort')?.addEventListener('change', (e)=>{ S.sort=e.target.value; prefs.sort=S.sort; savePrefs(); renderTraffic(); });
    $('backBtn')?.addEventListener('click', deselectAircraft);
    qa('[data-sel-tab]').forEach(t=>t.addEventListener('click', ()=>{ S.selTab=t.dataset.selTab; qa('[data-sel-tab]').forEach(x=>{ const on=x===t; x.classList.toggle('active',on); x.setAttribute('aria-selected',String(on)); }); $('selTabFlight').style.display=S.selTab==='flight'?'':'none'; $('selTabWx').style.display=S.selTab==='wx'?'':'none'; $('selTabRadio').style.display=S.selTab==='radio'?'':'none'; if(S.selTab==='wx') renderSelWx(); if(S.selTab==='radio') renderRadioTab((selectedAc()||{}).isOwn); }));
    // alerts popover
    $('btnAlerts')?.addEventListener('click', ()=>{ $('settingsPop')?.classList.remove('open'); $('alertPop')?.classList.toggle('open'); renderAlerts(); });
    $('btnAckAll')?.addEventListener('click', ()=>{ S.alerts.forEach(a=>a.acked=true); renderAlerts(); updateAlertBadge(); });
    // settings popover
    $('btnSettings')?.addEventListener('click', ()=>{ $('alertPop')?.classList.remove('open'); $('settingsPop')?.classList.toggle('open'); renderDiag(); });
    $('connPill')?.addEventListener('click', ()=>{ $('alertPop')?.classList.remove('open'); $('settingsPop')?.classList.toggle('open'); renderDiag(); });
    $('btnReconnect')?.addEventListener('click', ()=>{ try{ const url=$('wsUrl')?.value?.trim(); if(url && window.FOTON_SETTINGS){ window.FOTON_SETTINGS.wsUrl=url; prefs.wsUrl=url; savePrefs(); } if(window.HUD_WS && window.HUD_WS.connect) window.HUD_WS.connect(); toast('info','Reconectando…','Tentando o sim-bridge/WS.'); }catch(e){ toast('warn','Reconexão falhou', String(e&&e.message||e)); } });
    $('selSource')?.addEventListener('change', (e)=>{ prefs.source=e.target.value; savePrefs(); });
    bindSwitch('swMotion', ()=>prefs.motion==='reduced', v=>{ prefs.motion=v?'reduced':'auto'; document.documentElement.dataset.motion=prefs.motion; });
    bindSwitch('swContrast', ()=>prefs.contrast, v=>{ prefs.contrast=v; document.documentElement.dataset.contrast=v?'high':'normal'; });
    bindSwitch('swTrails', ()=>prefs.trails, v=>{ prefs.trails=v; try{ const map=window.FOTON&&FOTON.get&&FOTON.get('map'); if(map&&map.setShowTrails) map.setShowTrails(v); }catch(e){} document.documentElement.dataset.trails=v?'on':'off'; });
    bindSwitch('swLabels', ()=>prefs.labels, v=>{ prefs.labels=v; document.documentElement.dataset.labels=v?'on':'off'; try{ const map=window.FOTON&&FOTON.get&&FOTON.get('map'); if(map&&map.setShowLabels) map.setShowLabels(v); }catch(e){} });
    // legacy/advanced config wiring (reexposed)
    bindSwitch('swRings', ()=> (window.FOTON_SETTINGS?window.FOTON_SETTINGS.showRings!==false:true), v=>{ if(window.FOTON_SETTINGS) window.FOTON_SETTINGS.showRings=v; prefs.layers.rings=!!v; savePrefs(); const btn=q('#layerBar .layer-btn[data-layer="rings"]'); if(btn){btn.classList.toggle('active',!!v); btn.setAttribute('aria-pressed',String(!!v));} const item=q('#layerList .layer-item[data-layer="rings"]'); if(item){item.classList.toggle('on',!!v);item.classList.toggle('off',!v);item.setAttribute('aria-checked',String(!!v));} try{ const map=window.FOTON&&FOTON.get&&FOTON.get('map'); if(map&&map.setShowRings) map.setShowRings(v);}catch(e){} persistAdvancedSettings(); });
    bindSwitch('swTrafficFollowSim', ()=> !!(window.FOTON_SETTINGS&&window.FOTON_SETTINGS.trafficFollowSim), v=>{ if(window.FOTON_SETTINGS) window.FOTON_SETTINGS.trafficFollowSim=v; persistAdvancedSettings(); });
    bindSwitch('swRadarEnabled', ()=> !!(window.FOTON_SETTINGS&&window.FOTON_SETTINGS.radarEnabled), v=>{ if(window.FOTON_SETTINGS) window.FOTON_SETTINGS.radarEnabled=v; persistAdvancedSettings(); });
    function setBaseLayer(layer){
      try{ const map=window.FOTON&&FOTON.get&&FOTON.get('map'); if(map&&map.setLayer) map.setLayer(layer); }catch(e){}
      if(window.FOTON_SETTINGS) window.FOTON_SETTINGS.mapLayer=layer;
      const sel=$('cfg-map-layer'); if(sel) sel.value=layer;
      qa('#mapBaseCtl [data-base]').forEach(b=>{ const on=b.dataset.base===layer; b.classList.toggle('active',on); b.setAttribute('aria-pressed',String(on)); });
      persistAdvancedSettings();
    }
    $('cfg-map-layer')?.addEventListener('change', (e)=>setBaseLayer(e.target.value));
    qa('#mapBaseCtl [data-base]').forEach(b=>b.addEventListener('click', ()=>setBaseLayer(b.dataset.base)));
    // controle de alfa / contraste das sobreposicoes (M2; G-B2 valida opacity/filter via slider)
    var ovlAlpha = $('ovl-alpha'); var ovlContrast = $('ovl-contrast');
    function applyOverlayStyle(){
      try{
        var map = window.FOTON && FOTON.get && FOTON.get('map');
        if(!map) return;
        var a = Number(ovlAlpha && ovlAlpha.value)/100;
        var c = Number(ovlContrast && ovlContrast.value)/100;
        if(!isFinite(a)) a = 1; if(!isFinite(c)) c = 1;
        var list = map.getOverlays ? map.getOverlays() : [];
        list.forEach(function(o){ map.setOverlayAlpha(o.id, a); map.setOverlayContrast(o.id, c); });
      }catch(e){}
    }
    ovlAlpha?.addEventListener('input', applyOverlayStyle);
    ovlContrast?.addEventListener('input', applyOverlayStyle);
    $('btnZoomEnr')?.addEventListener('click', ()=>{ try{ const map=window.FOTON&&FOTON.get&&FOTON.get('map'); if(map&&map.setZoom) map.setZoom(8);}catch(e){} });
    $('btnZoomTma')?.addEventListener('click', ()=>{ try{ const map=window.FOTON&&FOTON.get&&FOTON.get('map'); if(map&&map.setZoom) map.setZoom(11);}catch(e){} });
    $('btnZoomApp')?.addEventListener('click', ()=>{ try{ const map=window.FOTON&&FOTON.get&&FOTON.get('map'); if(map&&map.setZoom) map.setZoom(14);}catch(e){} });
    $('btnCopyByok')?.addEventListener('click', async ()=>{ const cmd='node source-kernel/src/keys.mjs set OPENSKY_CLIENT_ID <valor>'; try{ await navigator.clipboard.writeText(cmd); toast('ok','Comando copiado','BYOK/source-kernel.'); }catch(e){ toast('warn','Não foi possível copiar',cmd); } });
    $('btnSaveAdvanced')?.addEventListener('click', ()=>{ readAdvancedSettings(); persistAdvancedSettings(); toast('ok','Configurações salvas','Preferências locais atualizadas.'); });
    const openDetail = (target)=>{ try{ const d=window.FOTON&&FOTON.get&&FOTON.get('detail'); if(d&&d.open) d.open(target); else toast('warn','Detalhe indisponível','Módulo detail não carregado.'); }catch(e){ toast('warn','Detalhe indisponível', String(e&&e.message||e)); } };
    $('btnDetailWeather')?.addEventListener('click', ()=>openDetail('weather'));
    $('btnDetailTraffic')?.addEventListener('click', ()=>openDetail('traffic'));
    $('btnDetailSdr')?.addEventListener('click', ()=>openDetail('sdr'));
    $('btnDetailSelected')?.addEventListener('click', ()=>{
      const sel = selectedAc();
      if(sel && !sel.isOwn && sel.ac && sel.ac.callsign) openDetail('traffic:' + sel.ac.callsign);
      else if(sel && sel.isOwn) openDetail('traffic');
      else openDetail('traffic');
    });
    bindSwitch('swRecord', ()=>S.recOn, v=>{ S.recOn=v; if(v) toast('info','Blackbox gravando','Quadros válidos sendo acumulados (máx 7200).'); renderDiag(); });
    $('btnExportRec')?.addEventListener('click', ()=>{ if(!S.rec.length) return; download('fotonfsx_blackbox_'+Date.now()+'.jsonl', S.rec.map(f=>JSON.stringify(f)).join('\n')+'\n','application/x-ndjson'); toast('ok','Blackbox exportada', `${S.rec.length} quadros.`); });
    $('btnClearRec')?.addEventListener('click', ()=>{ S.rec=[]; renderDiag(); });
    // help/chart modals
    $('btnHelp')?.addEventListener('click', ()=>openModal('helpModal'));
    $('helpClose')?.addEventListener('click', closeModal);
    $('chartModalClose')?.addEventListener('click', closeModal);
    qa('.chart-card').forEach(c=>c.addEventListener('click', ()=>openChartModal(c.dataset.chart)));
    // CENA 4: modal tipos de mapa
    $('mapModalClose')?.addEventListener('click', closeMapModal);
    $('mapModal')?.addEventListener('click',(e)=>{ if(e.target=== $('mapModal')) closeMapModal(); });
    qa('#mapModal .map-type-item').forEach(it=>{ it.addEventListener('click',()=>{ const base=it.dataset.base; setBaseLayer(base); renderMapSources(base); qa('#mapModal .map-type-item').forEach(x=>{ const on=x.dataset.base===base; x.classList.toggle('map-type-active',on); x.setAttribute('aria-checked',String(on)); const st=x.querySelector('.mt-status'); st.textContent=on?'ativo':'inativo'; st.className='mt-status '+ (on?'mt-active':'mt-inactive'); }); }); });
    $('btnCsv')?.addEventListener('click', exportCsv);
    $('btnJson')?.addEventListener('click', exportJson);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', (e)=>{ const a=$('alertPop'), s=$('settingsPop'); if(a?.classList.contains('open') && !a.contains(e.target) && !$('btnAlerts')?.contains(e.target)) a.classList.remove('open'); if(s?.classList.contains('open') && !s.contains(e.target) && !$('btnSettings')?.contains(e.target) && !$('connPill')?.contains(e.target)) s.classList.remove('open'); });
    window.addEventListener('resize', ()=>{ if(window.innerWidth>1024){ $('scrim')?.classList.remove('show'); }});
  }
  function bindSwitch(id,get,set){ const el=$(id); if(!el) return; el.setAttribute('aria-checked',String(get())); el.addEventListener('click', ()=>{ set(!get()); el.setAttribute('aria-checked',String(get())); savePrefs(); }); }
  function readAdvancedSettings(){
    const s = window.FOTON_SETTINGS || (window.FOTON_SETTINGS={});
    const num=(id,def,min,max)=>{ const el=$(id); if(!el) return def; const n=Number(el.value); if(!Number.isFinite(n)) return def; return Math.max(min,Math.min(max,n)); };
    const txt=(id,def)=>{ const el=$(id); return (el&&el.value?el.value.trim():def); };
    s.trafficRadiusNm = num('cfg-traffic-radius', s.trafficRadiusNm??60, 5, 250);
    s.trafficAltMaxFt = num('cfg-traffic-alt-max', s.trafficAltMaxFt??0, 0, 60000);
    s.trafficPollSec = num('cfg-traffic-poll', s.trafficPollSec??15, 2, 120);
    s.metarStation = txt('cfg-metar-station', s.metarStation||'SBGR').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,4) || 'SBGR';
    s.gpsPos = txt('cfg-gps-pos', s.gpsPos||'-23.43,-46.47');
    s.weatherPollSec = num('cfg-weather-poll', s.weatherPollSec??60, 30, 600);
    s.radioBand = txt('cfg-radio-band', s.radioBand||'air');
    s.radioFreqMhz = txt('cfg-radio-freq', s.radioFreqMhz||'118.000');
    s.radioMode = txt('cfg-radio-mode', s.radioMode||'AM');
    s.radarPollSec = num('cfg-radar-poll', s.radarPollSec??300, 60, 3600);
    if($('cfg-map-layer')) s.mapLayer = $('cfg-map-layer').value || s.mapLayer || 'sat';
    return s;
  }
  function persistAdvancedSettings(){
    try { localStorage.setItem('fotonfsx.hud.settings.v1', JSON.stringify(window.FOTON_SETTINGS||{})); } catch(e){}
  }
  function syncAdvancedSettingsUI(){
    const s = window.FOTON_SETTINGS || {};
    const set=(id,v)=>{ const el=$(id); if(el && v!==undefined && v!==null) el.value = String(v); };
    set('cfg-traffic-radius', s.trafficRadiusNm ?? 60);
    set('cfg-traffic-alt-max', s.trafficAltMaxFt || '');
    set('cfg-traffic-poll', s.trafficPollSec ?? 15);
    set('cfg-metar-station', s.metarStation || 'SBGR');
    set('cfg-gps-pos', s.gpsPos || '-23.43,-46.47');
    set('cfg-weather-poll', s.weatherPollSec ?? 60);
    set('cfg-radio-band', s.radioBand || 'air');
    set('cfg-radio-freq', s.radioFreqMhz || '118.000');
    set('cfg-radio-mode', s.radioMode || 'AM');
    set('cfg-radar-poll', s.radarPollSec ?? 300);
    set('cfg-map-layer', s.mapLayer || 'sat');
    const setSw=(id,on)=>{ const el=$(id); if(el) el.setAttribute('aria-checked', String(!!on)); };
    setSw('swTrafficFollowSim', !!s.trafficFollowSim);
    setSw('swRadarEnabled', s.radarEnabled!==false);
    setSw('swRings', s.showRings!==false);
  }
  function openModal(id){ $('chartModal')?.classList.remove('open'); $('helpModal')?.classList.remove('open'); $(id)?.classList.add('open'); }
  function closeModal(){ $('chartModal')?.classList.remove('open'); $('helpModal')?.classList.remove('open'); }
  function onKey(e){ if(e.defaultPrevented) return; const tag=(e.target.tagName||'').toLowerCase(); if(tag==='input'||tag==='select'||tag==='textarea') return; const k=e.key; if(k==='Escape'){ closeModal(); $('alertPop')?.classList.remove('open'); $('settingsPop')?.classList.remove('open'); if(S.selectedId) deselectAircraft(); else if(window.innerWidth<=1024){ setSidebar('l',false); setSidebar('r',false);} return;} if(k==='?'){ openModal('helpModal'); return;} if(k==='l'||k==='L') setSidebar('l',!S.leftOpen); else if(k==='t'||k==='T') setSidebar('r',!S.rightOpen); else if(k==='d'||k==='D') setDrawer(document.documentElement.dataset.drawer==='collapsed'?'expanded':'collapsed'); else if(k==='f'||k==='F') setFollow(!S.follow); else if(k==='a'||k==='A'){ $('settingsPop')?.classList.remove('open'); $('alertPop')?.classList.toggle('open'); renderAlerts(); } else if(k==='s'||k==='S'){ $('alertPop')?.classList.remove('open'); $('settingsPop')?.classList.toggle('open'); renderDiag(); } else if(k>='1'&&k<='4') setDrawerTab(['avionics','altimetry','3d','charts'][+k-1]); }
  function renderDiag(){ const t=getTransport(); const m=getTransportMetrics(); const ss=getStoreStats(); const lm=getLoopMetrics(); setTxt('diagMode', `${t?.transport||'—'} · prov=${t?.provenance||'—'} · ${t?.reason||''}`); setTxt('diagUrl', (window.FOTON_SETTINGS&&window.FOTON_SETTINGS.wsUrl)||window.FOTON_WS_URL||'—'); setTxt('diagHz', m?`${m.frames||0} frames`: '—'); setTxt('diagLat', m&&m.latencyP95Ms!=null?`${Math.round(m.latencyP95Ms)} ms (p95)`: '—'); setTxt('diagOk', String(ss?.accepted??0)); setTxt('diagBad', String(ss?.rejected??0)); const stale=[]; if(S.own && isStale(S.lastFrameAt,4000)) stale.push('sim'); if(S.vas && isStale(S._vasAt,4000)) stale.push('vas'); if(S._trafficMeta && isStale(S._trafficAt,5000)) stale.push('traffic'); setTxt('diagStale', stale.length?stale.join(', '):'nenhuma'); setTxt('diagFps', lm?`${Math.round(lm.fps||0)} fps · drop ${lm.droppedPct||0}% · ${lm.perfLite?'lite':'full'}`:'—'); setTxt('diagUptime', (function(ms){const m=Math.floor(ms/60000); const h=Math.floor(m/60); const mm=m%60; return h>0?`${h}h ${String(mm).padStart(2,'0')}m`:`${mm} min`; })(Date.now()-S.bootAt)); const n=S.rec.length; setTxt('recCount', `${n} quadros gravados${S.recOn?' · gravando':''}`); const be=$('btnExportRec'); if(be) be.disabled=n===0; const bc=$('btnClearRec'); if(bc) bc.disabled=n===0; }
  let chartMetric='alt';
  function modalData(){ const o=S.own; if(!o) return []; return getHist(o.callsign, chartMetric); }
  function openChartModal(metric){ chartMetric=metric; setTxt('chartModalTitle', metric==='alt'?'Altitude · últimos 60 s':metric==='ias'?'Velocidade indicada · últimos 60 s':'Razão de subida · últimos 60 s'); renderChartModal(); openModal('chartModal'); }
  function renderChartModal(){ const data=modalData(); drawLine($('chartModalCanvas'), data, chartMetric==='alt'?'#5ed1ff':chartMetric==='ias'?'#4be3a3':'#c3b1ff'); if(!data.length){ setTxt('statMin','—'); setTxt('statMax','—'); setTxt('statAvg','—'); setTxt('statCur','—'); return;} const min=Math.min(...data), max=Math.max(...data), avg=data.reduce((a,b)=>a+b,0)/data.length; const u=chartMetric==='alt'?'ft':chartMetric==='ias'?'kt':'fpm'; setHTML('statMin', fmtInt(min)+`<small>${u}</small>`); setHTML('statMax', fmtInt(max)+`<small>${u}</small>`); setHTML('statAvg', fmtInt(avg)+`<small>${u}</small>`); setHTML('statCur', fmtInt(data[data.length-1])+`<small>${u}</small>`); setTxt('statWindow', `janela 60 s · origem: ${getTransport()?.fallback?'SIMULAÇÃO':getTransport()?.connected?'AO VIVO':'OFFLINE'}`); }
  function download(name, text, mime){ const blob=new Blob([text],{type:mime}); const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download=name; document.body.appendChild(a); a.click(); setTimeout(()=>{URL.revokeObjectURL(url); a.remove();},400); }
  function exportCsv(){ const data=modalData(); if(!data.length) return; const u=chartMetric==='alt'?'ft':chartMetric==='ias'?'kt':'fpm'; download(`fotonfsx_${chartMetric}_${Date.now()}.csv`, `segundos_atras,valor_${u}\n`+data.map((v,i)=>`${i-(data.length-1)},${Math.round(v*100)/100}`).join('\n')+'\n','text/csv'); toast('ok','CSV exportado', `${data.length} amostras.`); }
  function exportJson(){ const data=modalData(); if(!data.length) return; const u=chartMetric==='alt'?'ft':chartMetric==='ias'?'kt':'fpm'; download(`fotonfsx_${chartMetric}_${Date.now()}.json`, JSON.stringify({meta:{app:'FotonFSX Companion HUD',version:'0.3',exportedAt:new Date().toISOString(),metric:chartMetric,unit:u,window_s:60,source:getTransport()?.fallback?'simulation':(getTransport()?.connected?'live':'offline')},values:data},null,2),'application/json'); toast('ok','JSON exportado','Série com metadados.'); }

  function buildLayerList(){
    const layers=[{id:'route',name:'Rota ativa',sub:'flightplan (aguarda fonte)'},{id:'wx',name:'Clima',sub:'weather.state / METAR'},{id:'wind',name:'Vento em altitude',sub:'camada (aguarda fonte)'},{id:'traffic',name:'Tráfego',sub:'traffic.state / ADS-B'},{id:'airways',name:'Aerovias',sub:'camada (aguarda fonte)'},{id:'rings',name:'Anéis de alcance',sub:'anéis NM (mapa legado)'},{id:'sat',name:'Satélite (GIBS/OSM)',sub:'base crucial — onde está a aeronave',base:true},{id:'elev',name:'Elevação',sub:'terrarium / SRTM — enriquecimento de relevo'},{id:'fires',name:'Queimadas (FIRMS)',sub:'focos de calor — enriquecimento de risco'},{id:'metar',name:'METAR',sub:'observações de superfície — enriquecimento de clima'},{id:'traffic-enr',name:'Tráfego enriquecido',sub:'ADS-B + OpenSky — enriquecimento de tráfego'}];
    const box=$('layerList'); if(!box) return; box.innerHTML = layers.map(l=>`<button class="layer-item ${prefs.layers[l.id]!==false?'on':'off'}" data-layer="${l.id}" role="switch" aria-checked="${prefs.layers[l.id]!==false}"><div class="layer-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4"><path d="M5 12l5 5L20 7"/></svg></div><div class="layer-info"><div class="layer-name">${l.name}</div><div class="layer-sub">${l.sub}</div></div><div class="layer-count" data-cnt="${l.id}">—</div></button>`).join('');
    box.querySelectorAll('.layer-item').forEach(el=>el.addEventListener('click', ()=>{ const layer=el.dataset.layer; const on=!prefs.layers[layer]; prefs.layers[layer]=on; savePrefs(); el.classList.toggle('on',on); el.classList.toggle('off',!on); el.setAttribute('aria-checked',String(on)); const btn=q(`#layerBar .layer-btn[data-layer="${layer}"]`); if(btn){btn.classList.toggle('active',on); btn.setAttribute('aria-pressed',String(on));} syncLayerToMap(layer,on); renderLegend(); }));
  }

  function renderLegend(){
    const box=$('hudLegend'); if(!box) return;
    try{
      const map = window.FOTON && FOTON.get && FOTON.get('map');
      const list = map && map.getOverlays ? map.getOverlays() : [];
      const visible = list.filter(o=>o.visible);
      if(!visible.length){ box.innerHTML=''; return; }
      const swatch = {fires:'fires',wind:'wind',radar:'radar',clouds:'clouds',series:'series'};
      const html = `<div class="hud-legend-title">Camadas ativas</div>` + visible.map(o=>{
        const s = swatch[o.kind]||'';
        const basis = (o.sourceContract||'').indexOf('fires')>=0?'fires.state.v1':(o.sourceContract||'');
        const derived = typeof o.basis==='string' && o.basis.indexOf('derived:')===0
          ? `<span class="prov-derivado" data-basis="${esc(o.basis)}" style="color:var(--amber);font-size:9px">derivado</span>` : '';
        return `<div class="row"><span class="swatch ${s}"></span><span class="label">${esc(o.title||o.id)}</span><span class="basis">${esc(basis)}</span>${derived}</div>`;
      }).join('');
      box.innerHTML = html;
    }catch(e){ box.innerHTML=''; }
  }
  // CENA 4: fontes por tipo de mapa base (ex: SAT -> GIBS, ESRI, Sentinel)
  const MAP_SOURCES = { sat:['GIBS','ESRI','Sentinel'], topo:['SRTM','OpenTopoMap','Terrain'], osm:['OSM Padrão','OSM Humanitário','OSM Ciclismo'] };
  function openMapModal(){
    const modal=$('mapModal'); if(!modal) return;
    const map = window.FOTON && FOTON.get && FOTON.get('map');
    const curBase = (map && typeof map.getLayer==='function') ? map.getLayer() : ((window.FOTON_SETTINGS&&window.FOTON_SETTINGS.mapLayer)||'sat');
    qa('#mapModal .map-type-item').forEach(it=>{
      const on=it.dataset.base===curBase;
      it.classList.toggle('map-type-active',on);
      it.setAttribute('aria-checked',String(on));
      const st=it.querySelector('.mt-status'); st.textContent=on?'ativo':'inativo'; st.className='mt-status '+ (on?'mt-active':'mt-inactive');
    });
    renderMapSources(curBase);
    $('alertPop')?.classList.remove('open'); $('settingsPop')?.classList.remove('open');
    modal.classList.add('open');
  }
  function closeMapModal(){ $('mapModal')?.classList.remove('open'); }
  function renderMapSources(base){
    const host=$('mapSourcesHost'); if(!host) return;
    const sources=MAP_SOURCES[base]||[];
    const label={sat:'Satélite',topo:'Topográfico',osm:'OpenStreetMap'}[base]||base;
    host.innerHTML = '<div style="font-size:9px;color:var(--txt-3);text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px">Fontes · '+label+'</div>' + sources.map(s=>`<button class="map-source-item" data-source="${esc(s)}" type="button">${esc(s)}</button>`).join('');
    host.querySelectorAll('.map-source-item').forEach(it=>{
      it.addEventListener('click',()=>{
        const src=it.dataset.source; toast('ok','Fonte do mapa',`${label} → ${src} (aplicada ao basemap).`); closeMapModal();
      });
    });
  }

  function refresh(){
    const tNow = Date.now();
    if(S._lastRefresh){ const dt=(tNow-S._lastRefresh)/1000; if(dt>0){ const hz=1/dt; S._fpsEma = S._fpsEma? (S._fpsEma*0.8 + hz*0.2) : hz; } }
    S._lastRefresh=tNow;
    const own=readOwn(); if(own){ S.own=own; S.lastFrameAt=Date.now(); pushHist(own.callsign,'alt',own.alt); pushHist(own.callsign,'ias',own.ias); pushHist(own.callsign,'vs',own.vs); pushHist(own.callsign,'gs',own.gs); if(S.recOn){ S.rec.push({t:Date.now(),topic:'sim.state',data:{lat:own.lat,lon:own.lon,alt:own.alt,ias:own.ias,hdg:own.hdg,vs:own.vs,gs:own.gs}}); if(S.rec.length>S.recCap) S.rec.shift(); } }
    const vas=readVas(); if(vas){ S.vas=vas; S._vasAt=Date.now(); if(isFinite(vas.servicesGib)) { S.hist.ram.push(vas.servicesGib); if(S.hist.ram.length>HIST_LEN) S.hist.ram.shift(); } if(S.recOn){ S.rec.push({t:Date.now(),topic:'vas.metrics',data:vas}); if(S.rec.length>S.recCap) S.rec.shift(); } }
    const tr=readTraffic(); S.traffic=tr.map; S._trafficMeta=tr.meta; S._trafficAt=Date.now(); if(S.recOn && tr.meta){ S.rec.push({t:Date.now(),topic:'traffic.state',data:{count:(tr.meta.count||Object.keys(tr.map).length),source:tr.meta.source}}); if(S.rec.length>S.recCap) S.rec.shift(); }
    const wx=readWx(); S.wx=wx; S._wxAt=Date.now(); if(S.recOn && wx.stations && wx.stations[0]){ const s0=wx.stations[0]; S.rec.push({t:Date.now(),topic:'weather.state',data:{station:s0.icao,cat:s0.cat,stale:s0.stale,source:s0.source}}); if(S.rec.length>S.recCap) S.rec.shift(); }
    const radio=readRadio(); if(radio) { S.radio=radio; if(S.recOn){ S.rec.push({t:Date.now(),topic:'radio.state',data:{count:(radio.adapters||[]).length}}); if(S.rec.length>S.recCap) S.rec.shift(); } }
    evaluateAlerts(); renderConn(); renderVas(); renderOwn(); renderWx(); renderSources(); renderTraffic(); if(S.selectedId) renderSelected(); renderCharts(); renderDiag(); updateAlertBadge(); renderIsland(); renderViews();
    // stale chips
    $('staleOwn')?.classList.toggle('show', isStale(S.lastFrameAt, 4000));
    $('staleVas')?.classList.toggle('show', isStale(S._vasAt, 4000));
    $('staleWx')?.classList.toggle('show', isStale(S._wxAt, 120000));
  }

  function boot(){
    document.documentElement.dataset.motion=prefs.motion; document.documentElement.dataset.contrast=prefs.contrast?'high':'normal'; document.documentElement.dataset.labels=prefs.labels?'on':'off';
    if($('trafficSort')) $('trafficSort').value=prefs.sort; if($('selSource')) $('selSource').value=prefs.source; if($('wsUrl')) $('wsUrl').value=prefs.wsUrl;
    buildLayerList(); bindUi(); setDrawerTab(prefs.drawerTab); setDrawer(prefs.drawer); if(window.innerWidth<=1024){ setSidebar('l',false,false); setSidebar('r',false,false);} else { setSidebar('l',prefs.leftOpen,false); setSidebar('r',prefs.rightOpen,false);} setFollow(prefs.follow); syncViewTabs();
    // sync initial map state
    try{ const map = window.FOTON && FOTON.get && FOTON.get('map'); if(map){ if(map.setFollow) map.setFollow(S.follow); if(map.setShowTrails) map.setShowTrails(prefs.trails!==false); if(map.setLayer && window.FOTON_SETTINGS && window.FOTON_SETTINGS.mapLayer) map.setLayer(window.FOTON_SETTINGS.mapLayer); } }catch(e){}
    // CENA 4: sincroniza visibilidade real de cada camada com prefs.layers no boot (não é cego)
    try{
      Object.keys(prefs.layers||{}).forEach(function(layer){ syncLayerToMap(layer, !!prefs.layers[layer]); });
    }catch(e){}
    qa('#layerBar .layer-btn[data-layer]').forEach(btn=>{ const layer=btn.dataset.layer; const on=!!prefs.layers[layer]; btn.classList.toggle('active',on); btn.setAttribute('aria-pressed',String(on)); });
    syncAdvancedSettingsUI();
    const base = (window.FOTON_SETTINGS && window.FOTON_SETTINGS.mapLayer) || 'sat';
    qa('#mapBaseCtl [data-base]').forEach(b=>{ const on=b.dataset.base===base; b.classList.toggle('active',on); b.setAttribute('aria-pressed',String(on)); });
    // inicializa alfa/contraste das sobreposicoes e renderiza legenda inicial (M2 / CENA)
    try{
      var map = window.FOTON && FOTON.get && FOTON.get('map');
      var aEl = $('ovl-alpha'); var cEl = $('ovl-contrast');
      if(map && aEl && cEl){
        aEl.value = String(prefs.ovlAlpha !== undefined ? prefs.ovlAlpha : 100);
        cEl.value = String(prefs.ovlContrast !== undefined ? prefs.ovlContrast : 100);
        var a = Number(aEl.value)/100; var c = Number(cEl.value)/100;
        var list = map.getOverlays ? map.getOverlays() : [];
        list.forEach(function(o){ map.setOverlayAlpha(o.id, a); map.setOverlayContrast(o.id, c); });
        prefs.ovlAlpha = Number(aEl.value); prefs.ovlContrast = Number(cEl.value); savePrefs();
      }
      renderLegend();
    }catch(e){}
    // inicializa a vista ativa (Mapa / Perfil / 3D) a partir da preferência salva
    setView(prefs.view||'map');
    setTxt('utc', hhmmssZ(new Date())); setInterval(()=>setTxt('utc', hhmmssZ(new Date())), 1000);
    // Liga a ponte de overlays (dados reais) uma unica vez no boot, ANTES do refresh.
    // Nunca religar dentro de refresh(): guard S.overlayBridgeStarted.
    if(!S.overlayLegendBound && window.FOTON && typeof window.FOTON.on==='function'){
      S.overlayLegendBound = true;
      window.FOTON.on('overlay:data', function(){ renderLegend(); });
    }
    if(!S.overlayBridgeStarted){
      S.overlayBridgeStarted = true;
      (function(){
        if(typeof window !== 'undefined' && window.HUD_OVERLAY_BRIDGE){
          try{ window.HUD_OVERLAY_BRIDGE.start(); }catch(e){}
          return;
        }
        // bridge.js pode ainda nao estar carregado via index.html: injeta se necessario.
        var el = document.createElement('script');
        el.src = 'js/overlays/bridge.js';
        el.onload = function(){ try{ if(window.HUD_OVERLAY_BRIDGE) window.HUD_OVERLAY_BRIDGE.start(); }catch(e2){} };
        el.onerror = function(){ try{ console.warn('[overlay-bridge] falha ao carregar js/overlays/bridge.js'); }catch(e3){} };
        var host = document.head || document.documentElement;
        if(host) host.appendChild(el);
      })();
    }
    // Expõe instâncias e criação de instância via FOTON para o módulo source-controls.
    if (window.FOTON) {
      window.FOTON.register('shell-instances', { get: getSourceInstances });
      window.FOTON.register('shell', {
        createSourceInstance: function (typeId) {
          try {
            var t = SOURCE_TYPE_BY_ID[typeId];
            if (!t) { toast('warn', 'Tipo desconhecido', typeId); return; }
            var inst = {
              instance_id: 'src_' + Math.random().toString(36).slice(2, 10),
              type_id: t.type_id,
              label: t.label || type_id,
              enabled: true,
              params: JSON.parse(JSON.stringify(t.defaults || {})),
              secretRef: ''
            };
            var list = getSourceInstances();
            list.push(inst);
            setSourceInstances(list);
            postConfigToRelay(inst.instance_id, inst.params).then(function () {
              toast('ok', 'Instância criada', inst.label);
              renderSources();
            }).catch(function (e) {
              toast('warn', 'Instância criada (local)', inst.label + ' — relay: ' + String(e && e.message || e));
              renderSources();
            });
          } catch (e) {
            toast('warn', 'Falha ao criar instância', String(e && e.message || e));
          }
        }
      });
    }

    // Inicializa módulo de interação por tipo de fonte (botão + painel colapsável).
    (function () {
      var host = $('sourceControlsHost');
      if (!host || typeof window.FOTON_SOURCE_CONTROLS === 'undefined') return;
      var btn = document.createElement('button');
      btn.id = 'sourceControlsBtn';
      btn.title = 'Fontes por tipo';
      btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg><span>Fontes</span>';
      btn.addEventListener('click', function () {
        var open = host.classList.toggle('open');
        btn.classList.toggle('open', open);
        if (open) FOTON_SOURCE_CONTROLS.render(scContent);
      });
      var scContent = document.createElement('div');
      host.appendChild(btn);
      host.appendChild(scContent);
    })();

    refresh(); setInterval(refresh, 1000);
    if(!prefs.seenHelp){ prefs.seenHelp=true; savePrefs(); setTimeout(()=>toast('info','Bem-vindo ao Companion','Pressione ? para ver atalhos. Âmbar = simulado; verde = ao vivo.'), 1200); }
  }

  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
