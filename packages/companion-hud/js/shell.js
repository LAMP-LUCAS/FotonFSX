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
  const prefs = { motion:'auto', contrast:false, trails:true, labels:true, sort:'dist', source:'auto', wsUrl:(window.FOTON_SETTINGS&&window.FOTON_SETTINGS.wsUrl)||'ws://127.0.0.1:9001/sim', drawer:'expanded', drawerTab:'avionics', follow:true, layers:{route:true,wx:true,wind:false,traffic:true,airways:false,rings:true}, leftOpen:true, rightOpen:true, seenHelp:false };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREFS_KEY)||'{}')); } catch(e){}
  prefs.layers = Object.assign({route:true,wx:true,wind:false,traffic:true,airways:false,rings:true}, prefs.layers);
  const savePrefs=()=>{ try{ localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); }catch(e){} };

  const S = { own:null, vas:null, wx:null, traffic:{}, radio:null, plan:null, selectedId:null, selTab:'flight', alerts:[], alertMap:new Map(), vasLevel:0, recOn:false, rec:[], recCap:7200, bootAt:Date.now(), lastFrameAt:0, hist:{alt:[],ias:[],vs:[],ram:[],perAc:new Map()}, fps:0, frames:0, bad:0, stamps:[] };
  const HIST_LEN=60;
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
  function renderSources(){
    const box=$('sourcesList'); if(!box) return;
    const t=getTransport(); const m=getTransportMetrics(); const ss=getStoreStats();
    const w = window.HUD_WEATHER && window.HUD_WEATHER.getState ? window.HUD_WEATHER.getState() : null;
    const tr = window.HUD_TRAFFIC && window.HUD_TRAFFIC.getState ? window.HUD_TRAFFIC.getState() : null;
    const rd = window.HUD_RADIO && window.HUD_RADIO.getState ? window.HUD_RADIO.getState() : null;
    const feed = window.FOTON && FOTON.get && FOTON.get('feed') ? FOTON.get('feed') : null;
    let feedMeta = '—';
    try { if(feed && feed.getPresence){ const p = feed.getPresence(); feedMeta = p?`feed ${p.mode||'—'} · ${p.age_s!=null?Math.round(p.age_s)+'s':''}`:'feed —'; } } catch(e) {}
    const rows = [
      {name:'Sim/WS', state: t?.connected ? (t.replay?'SIM (replay)':'LIVE') : (t?.fallback?'SIM (fallback)':'OFFLINE'), meta:`${t?.transport||'—'} · lat ${m?.latencyP95Ms!=null?Math.round(m.latencyP95Ms)+'ms':'—'} · frames ${m?.frames??'—'}`},
      {name:'Store/Validators', state: ss ? 'OK' : '—', meta:`aceitos ${ss?.accepted??0} · rejeitados ${ss?.rejected??0}`},
      {name:'Weather', state: w?.data ? (w.data.degraded?'DEGRADED':(w.data.stale?'STALE':'OK')) : 'AUSENTE', meta:`${w?.data?.source||'—'}${w?.data?.reason? ' · '+w.data.reason:''}`},
      {name:'Traffic', state: tr ? (tr.degraded?'DEGRADED':(tr.stale?'STALE':'OK')) : 'AUSENTE', meta:`${tr?.source||'—'} · ${tr?.count??(tr?.aircraft||[]).length} ac`},
      {name:'Radio/SDR', state: rd ? ((rd.degraded||rd.status==='degraded')?'DEGRADED':'OK') : (S.radio?'OK':'AUSENTE'), meta:`${(rd?.adapters||S.radio?.adapters||[]).length} adaptadores · ${feedMeta}`},
      {name:'Loop', state: (getLoopMetrics()?.perfLite)?'LITE':'OK', meta: (()=>{const lm=getLoopMetrics(); return lm?`${Math.round(lm.fps||0)} fps · drop ${lm.droppedPct||0}%`:'—';})()}
    ];
    box.innerHTML = rows.map(r=>`<div class="layer-item on" style="cursor:default"><div class="layer-check" style="background:${/OFFLINE|AUSENTE|DEGRADED|STALE/.test(r.state)?'var(--amber)':'var(--green)'};border-color:transparent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4"><path d="M5 12l5 5L20 7"/></svg></div><div class="layer-info"><div class="layer-name">${esc(r.name)}</div><div class="layer-sub">${esc(r.meta)}</div></div><div class="layer-count">${esc(r.state)}</div></div>`).join('');
    setTxt('sourcesMeta', 'reexposto');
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
  function renderCharts(){ const o=S.own; if(!o) { renderSpace3d(); return; } const id=o.callsign; drawSpark($('spkAlt'), getHist(id,'alt'),'#5ed1ff'); drawSpark($('spkIas'), getHist(id,'ias'),'#4be3a3'); drawSpark($('spkVs'), getHist(id,'vs'),'#c3b1ff'); drawSpark($('spkRam'), S.hist.ram,'#ffc266'); drawLine($('chartAlt'), getHist(id,'alt'),'#5ed1ff',{unit:'ft',leftLabel:'60s'}); drawLine($('chartSpeed'), getHist(id,'ias'),'#4be3a3',{unit:'kt',leftLabel:'60s'}); drawLine($('chartVs'), getHist(id,'vs'),'#c3b1ff',{unit:'fpm',leftLabel:'60s'});
    const pCanvas=$('profileCanvas'); drawLine(pCanvas, getHist(id,'alt'),'#4be3a3',{unit:'ft',leftLabel:'perfil 60s'});
    // overlay profile labels
    if(pCanvas){ const ctx=pCanvas.getContext('2d'); const r=pCanvas.getBoundingClientRect(); const w=Math.round(r.width), h=Math.round(r.height); ctx.save(); ctx.setTransform(Math.min(window.devicePixelRatio||1,2),0,0,Math.min(window.devicePixelRatio||1,2),0,0); ctx.fillStyle='#c3d0e2'; ctx.font='11px ui-monospace,monospace'; ctx.fillText(`ALT ${fmtInt(o.alt)} ft  |  VS ${fmtSigned(o.vs)} fpm  |  HDG ${pad3(o.hdg)}°`, 52, 14); ctx.restore(); }
    renderSpace3d(); }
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

  function bindUi(){
    $('btnLeft')?.addEventListener('click', ()=>setSidebar('l',!S.leftOpen));
    $('btnRight')?.addEventListener('click', ()=>setSidebar('r',!S.rightOpen));
    $('scrim')?.addEventListener('click', ()=>{ setSidebar('l',false); setSidebar('r',false); });
    $('drawerToggle')?.addEventListener('click', ()=> setDrawer(document.documentElement.dataset.drawer==='collapsed'?'expanded':'collapsed'));
    qa('.drawer-tab').forEach(t=>t.addEventListener('click', ()=>setDrawerTab(t.dataset.pane)));
    qa('.view-tab').forEach(t=>t.addEventListener('click', ()=>{ const v=t.dataset.view; if(v==='map') setDrawer('collapsed'); else if(v==='profile') setDrawerTab('altimetry'); else if(v==='3d') setDrawerTab('3d'); }));
    $('btnFollow')?.addEventListener('click', ()=>setFollow(!S.follow));
    qa('#layerBar .layer-btn[data-layer]').forEach(btn=>btn.addEventListener('click', ()=>{ const layer=btn.dataset.layer; const on = !prefs.layers[layer]; prefs.layers[layer]=on; savePrefs(); btn.classList.toggle('active',on); btn.setAttribute('aria-pressed',String(on)); const item=q(`#layerList .layer-item[data-layer="${layer}"]`); if(item){item.classList.toggle('on',on);item.classList.toggle('off',!on);item.setAttribute('aria-checked',String(on));} syncLayerToMap(layer,on); }));
    function syncLayerToMap(layer,on){ try{ const map = window.FOTON && FOTON.get && FOTON.get('map'); if(!map) return; if(layer==='traffic' && map.setShowTraffic) map.setShowTraffic(on); if(layer==='route' && map.setShowRoute) map.setShowRoute(on); if(layer==='wx' && map.setShowWeather) map.setShowWeather(on); if(layer==='wind' && map.setShowWind) map.setShowWind(on); if(layer==='airways' && map.setShowAirways) map.setShowAirways(on); if(layer==='rings' && map.setShowRings){ map.setShowRings(on); if(window.FOTON_SETTINGS) window.FOTON_SETTINGS.showRings=!!on; const sw=$('swRings'); if(sw) sw.setAttribute('aria-checked', String(!!on)); persistAdvancedSettings(); } }catch(e){} }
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
    const layers=[{id:'route',name:'Rota ativa',sub:'flightplan (aguarda fonte)'},{id:'wx',name:'Clima',sub:'weather.state / METAR'},{id:'wind',name:'Vento em altitude',sub:'camada (aguarda fonte)'},{id:'traffic',name:'Tráfego',sub:'traffic.state / ADS-B'},{id:'airways',name:'Aerovias',sub:'camada (aguarda fonte)'},{id:'rings',name:'Anéis de alcance',sub:'anéis NM (mapa legado)'}];
    const box=$('layerList'); if(!box) return; box.innerHTML = layers.map(l=>`<button class="layer-item ${prefs.layers[l.id]?'on':'off'}" data-layer="${l.id}" role="switch" aria-checked="${prefs.layers[l.id]}"><div class="layer-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4"><path d="M5 12l5 5L20 7"/></svg></div><div class="layer-info"><div class="layer-name">${l.name}</div><div class="layer-sub">${l.sub}</div></div><div class="layer-count" data-cnt="${l.id}">—</div></button>`).join('');
    box.querySelectorAll('.layer-item').forEach(el=>el.addEventListener('click', ()=>{ const layer=el.dataset.layer; const on=!prefs.layers[layer]; prefs.layers[layer]=on; savePrefs(); el.classList.toggle('on',on); el.classList.toggle('off',!on); el.setAttribute('aria-checked',String(on)); const btn=q(`#layerBar .layer-btn[data-layer="${layer}"]`); if(btn){btn.classList.toggle('active',on); btn.setAttribute('aria-pressed',String(on));} syncLayerToMap(layer,on); }));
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
    evaluateAlerts(); renderConn(); renderVas(); renderOwn(); renderWx(); renderSources(); renderTraffic(); if(S.selectedId) renderSelected(); renderCharts(); renderDiag(); updateAlertBadge();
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
    try{ const map = window.FOTON && FOTON.get && FOTON.get('map'); if(map){ if(map.setFollow) map.setFollow(S.follow); if(map.setShowTraffic) map.setShowTraffic(!!prefs.layers.traffic); if(map.setShowRings) map.setShowRings((window.FOTON_SETTINGS?window.FOTON_SETTINGS.showRings!==false:true)); if(map.setShowTrails) map.setShowTrails(prefs.trails!==false); if(map.setLayer && window.FOTON_SETTINGS && window.FOTON_SETTINGS.mapLayer) map.setLayer(window.FOTON_SETTINGS.mapLayer); } }catch(e){}
    qa('#layerBar .layer-btn[data-layer]').forEach(btn=>{ const layer=btn.dataset.layer; const on=!!prefs.layers[layer]; btn.classList.toggle('active',on); btn.setAttribute('aria-pressed',String(on)); });
    syncAdvancedSettingsUI();
    const base = (window.FOTON_SETTINGS && window.FOTON_SETTINGS.mapLayer) || 'sat';
    qa('#mapBaseCtl [data-base]').forEach(b=>{ const on=b.dataset.base===base; b.classList.toggle('active',on); b.setAttribute('aria-pressed',String(on)); });
    setTxt('utc', hhmmssZ(new Date())); setInterval(()=>setTxt('utc', hhmmssZ(new Date())), 1000);
    refresh(); setInterval(refresh, 1000);
    if(!prefs.seenHelp){ prefs.seenHelp=true; savePrefs(); setTimeout(()=>toast('info','Bem-vindo ao Companion','Pressione ? para ver atalhos. Âmbar = simulado; verde = ao vivo.'), 1200); }
  }

  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
